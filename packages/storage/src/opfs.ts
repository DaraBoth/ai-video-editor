/**
 * Storage access helpers — all paths resolve against the active storage root
 * (OPFS by default, or a user-picked local folder; see root.ts).
 *
 * Two write lanes (ARCHITECTURE.md §2):
 *  - Async API (`readJson`/`writeJson`/`readFileBlob`) — main thread + workers;
 *    `createWritable` gives atomic replace-on-close semantics for snapshots.
 *  - `createStorageWriter` — streamed sequential writes. Uses OPFS sync access
 *    handles when available (worker + OPFS root), otherwise a writable stream
 *    (works on local folders and on the main thread). Partial writes are
 *    retried; zero progress (disk full) throws instead of silently corrupting
 *    the file — a full disk must fail the import, not poison the copy.
 */
import { splitPath } from './paths';
import { getStorageRoot } from './root';

interface SyncAccessHandle {
  write(buffer: ArrayBuffer | ArrayBufferView, options?: { at?: number }): number;
  read(buffer: ArrayBuffer | ArrayBufferView, options?: { at?: number }): number;
  getSize(): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

interface FileHandleWithSync extends FileSystemFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandle>;
}

export async function getDirHandle(
  path: string,
  options: { create?: boolean } = {},
): Promise<FileSystemDirectoryHandle> {
  let dir = await getStorageRoot();
  for (const segment of splitPath(path)) {
    dir = await dir.getDirectoryHandle(segment, { create: options.create ?? false });
  }
  return dir;
}

export async function getFileHandle(
  path: string,
  options: { create?: boolean } = {},
): Promise<FileSystemFileHandle> {
  const segments = splitPath(path);
  const name = segments.pop();
  if (!name) throw new Error(`invalid storage file path: ${path}`);
  const dir = await getDirHandle(segments.join('/'), options);
  return dir.getFileHandle(name, { create: options.create ?? false });
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await getFileHandle(path);
    return true;
  } catch {
    return false;
  }
}

export async function readFileBlob(path: string): Promise<Blob | null> {
  try {
    const handle = await getFileHandle(path);
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function readJson<T>(path: string): Promise<T | null> {
  const blob = await readFileBlob(path);
  if (!blob) return null;
  try {
    return JSON.parse(await blob.text()) as T;
  } catch {
    return null;
  }
}

/** Atomic write: createWritable stages to a temp file and swaps on close. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  const handle = await getFileHandle(path, { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(value));
  await writable.close();
}

export async function deleteEntry(
  path: string,
  options: { recursive?: boolean } = {},
): Promise<void> {
  const segments = splitPath(path);
  const name = segments.pop();
  if (!name) throw new Error(`invalid storage path: ${path}`);
  const dir = await getDirHandle(segments.join('/'));
  await dir.removeEntry(name, { recursive: options.recursive ?? false });
}

/** Writable chunk — plain ArrayBuffer or a view over one (not SharedArrayBuffer). */
export type WritableChunk = ArrayBuffer | Uint8Array<ArrayBuffer>;

export interface StorageWriter {
  write(chunk: WritableChunk): Promise<void>;
  readonly bytesWritten: number;
  close(): Promise<void>;
  /** Close and delete the partial file (error path). */
  abort(): Promise<void>;
}

class SyncBackedWriter implements StorageWriter {
  private offset: number;

  constructor(
    private readonly handle: SyncAccessHandle,
    private readonly path: string,
    startOffset: number,
  ) {
    this.offset = startOffset;
  }

  write(chunk: WritableChunk): Promise<void> {
    let view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    // Sync handles may write fewer bytes than requested (e.g. disk full):
    // retry the remainder, and fail loudly on zero progress.
    while (view.byteLength > 0) {
      const written = this.handle.write(view, { at: this.offset });
      if (written === 0) {
        throw new Error(`storage write stalled at ${this.offset} bytes (disk full?): ${this.path}`);
      }
      this.offset += written;
      view = view.subarray(written);
    }
    return Promise.resolve();
  }

  get bytesWritten(): number {
    return this.offset;
  }

  close(): Promise<void> {
    this.handle.flush();
    this.handle.close();
    return Promise.resolve();
  }

  async abort(): Promise<void> {
    this.handle.close();
    await deleteEntry(this.path).catch(() => undefined);
  }
}

class StreamBackedWriter implements StorageWriter {
  private offset: number;

  constructor(
    private readonly writable: FileSystemWritableFileStream,
    startOffset: number,
  ) {
    this.offset = startOffset;
  }

  async write(chunk: WritableChunk): Promise<void> {
    await this.writable.write({ type: 'write', position: this.offset, data: chunk });
    this.offset += chunk.byteLength;
  }

  get bytesWritten(): number {
    return this.offset;
  }

  async close(): Promise<void> {
    await this.writable.close();
  }

  async abort(): Promise<void> {
    await this.writable.abort().catch(() => undefined);
  }
}

/**
 * Streamed sequential writer. OPFS sync lane when available (fastest),
 * writable-stream lane otherwise (local folders, main thread).
 */
export async function createStorageWriter(
  path: string,
  options: { append?: boolean } = {},
): Promise<StorageWriter> {
  const fileHandle = (await getFileHandle(path, { create: true })) as FileHandleWithSync;

  if (typeof fileHandle.createSyncAccessHandle === 'function') {
    try {
      const sync = await fileHandle.createSyncAccessHandle();
      if (options.append) return new SyncBackedWriter(sync, path, sync.getSize());
      sync.truncate(0);
      return new SyncBackedWriter(sync, path, 0);
    } catch {
      // Non-OPFS root or handle contention — fall through to the stream lane.
    }
  }

  const existingSize = options.append ? (await fileHandle.getFile()).size : 0;
  const writable = await fileHandle.createWritable({
    keepExistingData: options.append ?? false,
  });
  return new StreamBackedWriter(writable, existingSize);
}

/** Durable append (ops.log): flushed/closed before returning (§2.3). */
export async function appendLines(path: string, lines: string[]): Promise<void> {
  const writer = await createStorageWriter(path, { append: true });
  try {
    const encoder = new TextEncoder();
    for (const line of lines) await writer.write(encoder.encode(`${line}\n`));
    await writer.close();
  } catch (err) {
    await writer.abort().catch(() => undefined);
    throw err;
  }
}

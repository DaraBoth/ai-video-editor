/**
 * OPFS access helpers.
 *
 * Two lanes (ARCHITECTURE.md §2):
 *  - Async API (`readJson`/`writeJson`/`readFileBlob`) — works on main thread
 *    AND workers; `createWritable` gives atomic replace-on-close semantics,
 *    which is what project.json snapshots need.
 *  - Sync lane (`OpfsSyncWriter`, `appendLines`) — WORKER-ONLY
 *    (createSyncAccessHandle); used for streamed multi-GB imports and ops.log
 *    appends where throughput/durability matter.
 */
import { splitPath } from './paths';

interface SyncAccessHandle {
  write(buffer: ArrayBuffer | ArrayBufferView, options?: { at?: number }): number;
  read(buffer: ArrayBuffer | ArrayBufferView, options?: { at?: number }): number;
  getSize(): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

interface FileHandleWithSync extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

export async function getOpfsRoot(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory();
}

export async function getDirHandle(
  path: string,
  options: { create?: boolean } = {},
): Promise<FileSystemDirectoryHandle> {
  let dir = await getOpfsRoot();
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
  if (!name) throw new Error(`invalid OPFS file path: ${path}`);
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
  if (!name) throw new Error(`invalid OPFS path: ${path}`);
  const dir = await getDirHandle(segments.join('/'));
  await dir.removeEntry(name, { recursive: options.recursive ?? false });
}

/**
 * WORKER-ONLY streaming writer over a sync access handle — constant memory
 * regardless of source size, ~disk-speed throughput (§2.2).
 */
export class OpfsSyncWriter {
  private constructor(
    private readonly handle: SyncAccessHandle,
    private offset: number,
  ) {}

  static async open(path: string, options: { append?: boolean } = {}): Promise<OpfsSyncWriter> {
    const fileHandle = (await getFileHandle(path, { create: true })) as FileHandleWithSync;
    if (typeof fileHandle.createSyncAccessHandle !== 'function') {
      throw new Error('createSyncAccessHandle unavailable — OpfsSyncWriter is worker-only');
    }
    const sync = await fileHandle.createSyncAccessHandle();
    if (options.append) return new OpfsSyncWriter(sync, sync.getSize());
    sync.truncate(0);
    return new OpfsSyncWriter(sync, 0);
  }

  write(chunk: ArrayBuffer | Uint8Array): void {
    const written = this.handle.write(chunk, { at: this.offset });
    this.offset += written;
  }

  get bytesWritten(): number {
    return this.offset;
  }

  close(): void {
    this.handle.flush();
    this.handle.close();
  }
}

/** WORKER-ONLY durable append (ops.log): fsync'd before returning (§2.3). */
export async function appendLines(path: string, lines: string[]): Promise<void> {
  const writer = await OpfsSyncWriter.open(path, { append: true });
  try {
    const encoder = new TextEncoder();
    for (const line of lines) writer.write(encoder.encode(`${line}\n`));
  } finally {
    writer.close();
  }
}

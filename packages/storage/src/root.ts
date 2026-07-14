/**
 * Storage root provider. Default is OPFS (browser-managed, lives inside the
 * browser profile). The user can point the app at a REAL local folder via the
 * File System Access API — every path in `opfsPaths` then resolves inside that
 * folder instead. Each JS context (main thread, io/render/export workers)
 * holds its own module instance, so the chosen handle must be pushed to each
 * (FileSystemDirectoryHandle is structured-cloneable via postMessage).
 */

export type StorageRootKind = 'opfs' | 'local';

let customRoot: FileSystemDirectoryHandle | null = null;

export function setStorageRoot(handle: FileSystemDirectoryHandle | null): void {
  customRoot = handle;
}

export function getStorageRootKind(): StorageRootKind {
  return customRoot ? 'local' : 'opfs';
}

export function getStorageRootName(): string | null {
  return customRoot?.name ?? null;
}

export async function getStorageRoot(): Promise<FileSystemDirectoryHandle> {
  return customRoot ?? navigator.storage.getDirectory();
}

/**
 * Runtime capability probes for the storage layer.
 * `probeOpfsSyncAccess` MUST run inside a worker — createSyncAccessHandle is
 * a worker-only API; the io.worker reports the result during boot.
 */

interface SyncAccessHandleLike {
  close(): void;
}

interface FileHandleWithSync {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
}

export function hasOpfs(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'storage' in navigator &&
    typeof navigator.storage?.getDirectory === 'function'
  );
}

/** Worker-only: verifies sync access handles actually open on this browser. */
export async function probeOpfsSyncAccess(): Promise<boolean> {
  if (!hasOpfs()) return false;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('.probe', { create: true });
    const fileHandle = await dir.getFileHandle('probe.bin', { create: true });
    const withSync = fileHandle as unknown as FileHandleWithSync;
    if (typeof withSync.createSyncAccessHandle !== 'function') return false;
    const handle = await withSync.createSyncAccessHandle();
    handle.close();
    await root.removeEntry('.probe', { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export interface StorageEstimate {
  quotaBytes: number | null;
  usageBytes: number | null;
  persisted: boolean | null;
}

export async function getStorageEstimate(): Promise<StorageEstimate> {
  if (typeof navigator === 'undefined' || !('storage' in navigator)) {
    return { quotaBytes: null, usageBytes: null, persisted: null };
  }
  const [estimate, persisted] = await Promise.all([
    navigator.storage.estimate().catch(() => null),
    navigator.storage.persisted?.().catch(() => null) ?? Promise.resolve(null),
  ]);
  return {
    quotaBytes: estimate?.quota ?? null,
    usageBytes: estimate?.usage ?? null,
    persisted,
  };
}

/** Ask the browser to exempt our data from automatic eviction (precious tier). */
export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

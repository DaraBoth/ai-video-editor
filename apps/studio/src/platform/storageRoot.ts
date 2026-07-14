/**
 * Storage-location management: pick a real local folder (File System Access
 * API), persist its handle in IndexedDB, restore + re-check permission at
 * boot, and push the active root into every context that touches storage
 * (main thread module + io/render workers; export workers get it per-request).
 *
 * Why: OPFS lives inside the browser profile (usually C:). A user-picked
 * folder puts multi-GB footage on whatever drive has space.
 */
import { setStorageRoot } from '@ave/storage';
import { getWorkerFleet } from './workers';

const DB_NAME = 'ave-config';
const STORE = 'kv';
const KEY = 'storageRoot';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
  });
}

async function idbSet(value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('indexedDB write failed'));
  });
  db.close();
}

async function idbGet<T>(): Promise<T | null> {
  const db = await openDb();
  const value = await new Promise<T | null>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve((request.result as T) ?? null);
    request.onerror = () => reject(request.error ?? new Error('indexedDB read failed'));
  });
  db.close();
  return value;
}

async function idbDelete(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('indexedDB delete failed'));
  });
  db.close();
}

let currentRoot: FileSystemDirectoryHandle | null = null;

export function getCurrentRootHandle(): FileSystemDirectoryHandle | null {
  return currentRoot;
}

/** Apply a root everywhere (null = back to OPFS). */
export async function applyStorageRoot(handle: FileSystemDirectoryHandle | null): Promise<void> {
  currentRoot = handle;
  setStorageRoot(handle); // main-thread storage module
  const fleet = getWorkerFleet();
  await Promise.all([
    fleet.io.setRoot({ root: handle }),
    fleet.render.setRoot({ root: handle }),
  ]);
}

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/** User gesture required. Returns the folder name, or null on cancel. */
export async function pickStorageFolder(): Promise<string | null> {
  const handle = await window
    .showDirectoryPicker({ id: 'ave-storage', mode: 'readwrite', startIn: 'videos' })
    .catch(() => null);
  if (!handle) return null;
  await idbSet(handle);
  await applyStorageRoot(handle);
  return handle.name;
}

export interface RestoredRoot {
  folderName: string;
  /** 'granted' → active; 'prompt' → needs a user-gesture reconnect. */
  permission: PermissionState;
}

/** Boot-time restore. Applies the root automatically when permission holds. */
export async function restoreStorageRoot(): Promise<RestoredRoot | null> {
  const handle = await idbGet<FileSystemDirectoryHandle>().catch(() => null);
  if (!handle) return null;
  const permission = await handle.queryPermission({ mode: 'readwrite' });
  if (permission === 'granted') {
    await applyStorageRoot(handle);
  }
  return { folderName: handle.name, permission };
}

/** User gesture required: re-request permission for the persisted folder. */
export async function reconnectStorageRoot(): Promise<boolean> {
  const handle = await idbGet<FileSystemDirectoryHandle>().catch(() => null);
  if (!handle) return false;
  const permission = await handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return false;
  await applyStorageRoot(handle);
  return true;
}

/** Revert to browser storage (OPFS) and forget the folder. */
export async function forgetStorageRoot(): Promise<void> {
  await idbDelete().catch(() => undefined);
  await applyStorageRoot(null);
}

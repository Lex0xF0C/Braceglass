/**
 * Projects saved in this browser with IndexedDB (plan: M4 "Projects"). Nothing leaves the browser;
 * clearing the site's data removes them.
 */

import type { Project } from '@braceglass/core';

const DB_NAME = 'braceglass';
const DB_VERSION = 1;
const STORE = 'projects';

export interface SavedProject extends Project {
  /** Milliseconds since the epoch. */
  readonly savedAt: number;
}

export interface SavedProjectInfo {
  readonly name: string;
  readonly savedAt: number;
  readonly documents: number;
  readonly schemas: number;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  const open = indexedDB.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE)) {
      open.result.createObjectStore(STORE, { keyPath: 'name' });
    }
  };
  return request(open);
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(STORE, mode);
    const result = await request(run(transaction.objectStore(STORE)));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB aborted'));
    });
    return result;
  } finally {
    db.close();
  }
}

/** Saves (or replaces) a project under its name. */
export function saveProject(project: Project): Promise<IDBValidKey> {
  const record: SavedProject = { ...project, savedAt: Date.now() };
  return withStore('readwrite', (store) => store.put(record));
}

export async function listProjects(): Promise<SavedProjectInfo[]> {
  const records = (await withStore('readonly', (store) => store.getAll())) as SavedProject[];
  return records
    .map((record) => ({
      name: record.name,
      savedAt: record.savedAt,
      documents: record.documents.length,
      schemas: record.schemas.length,
    }))
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadProject(name: string): Promise<SavedProject | null> {
  const record = (await withStore('readonly', (store) => store.get(name))) as
    SavedProject | undefined;
  return record ?? null;
}

export function deleteProject(name: string): Promise<undefined> {
  return withStore('readwrite', (store) => store.delete(name));
}

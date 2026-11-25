/**
 * On-Device Unified Gallery IndexedDB Store
 *
 * Persists all generated images & videos (Forge, ComfyUI, sd.cpp, or imported files)
 * across reloads and Android APK restarts without hitting the 5MB localStorage cap.
 */

import type { GalleryItem } from '../types/studio';

const DB_NAME = 'kora_studio_gallery_v1';
const DB_VERSION = 1;
const STORE_NAME = 'items';

function openGalleryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadGalleryItemsFromIdb(): Promise<GalleryItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openGalleryDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const items = await new Promise<GalleryItem[]>((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as GalleryItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  } catch {
    return [];
  }
}

export async function saveGalleryItemToIdb(item: GalleryItem): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function deleteGalleryItemFromIdb(id: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function clearGalleryFromIdb(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

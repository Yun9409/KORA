import type { GeneratedImageItem } from '../types/studio';

const DB_NAME = 'kora_image_gallery_v1';
const STORE_IMAGES = 'images';
const MAX_STORED_IMAGES = 120;

function openGalleryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_IMAGES)) {
        const store = db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB gallery open failed'));
  });
}

export async function loadGalleryImagesFromIdb(): Promise<GeneratedImageItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openGalleryDb();
    return await new Promise<GeneratedImageItem[]>((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readonly');
      const req = tx.objectStore(STORE_IMAGES).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result)
          ? (req.result as GeneratedImageItem[])
          : [];
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        db.close();
        resolve(list);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

export async function saveGalleryImageToIdb(item: GeneratedImageItem): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      const store = tx.objectStore(STORE_IMAGES);
      store.put(item);

      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const all = Array.isArray(allReq.result)
          ? (allReq.result as GeneratedImageItem[])
          : [];
        if (all.length > MAX_STORED_IMAGES) {
          all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          for (let i = MAX_STORED_IMAGES; i < all.length; i++) {
            store.delete(all[i].id);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage errors
  }
}

export async function deleteGalleryImageFromIdb(id: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      tx.objectStore(STORE_IMAGES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function clearGalleryImagesInIdb(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      tx.objectStore(STORE_IMAGES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

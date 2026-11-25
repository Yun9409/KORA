import type { CharxAsset } from '../types/studio';

const ASSET_DB_NAME = 'kora_studio_assets_v1';
const ASSET_STORE_NAME = 'char_assets';

interface StoredCharMedia {
  charId: string;
  avatar: string;
  assets: CharxAsset[];
  updatedAt: number;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(ASSET_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
        db.createObjectStore(ASSET_STORE_NAME, { keyPath: 'charId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

/**
 * Saves full-resolution CharX / PNG / .risum assets & avatar for a character card into IndexedDB
 * so large cards (e.g., 1,000+ images) persist permanently across reloads & Android APK restarts.
 */
export async function saveCharAssetsToIdb(
  charId: string,
  assets: CharxAsset[],
  avatar: string
): Promise<void> {
  if (!charId) return;
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      const record: StoredCharMedia = {
        charId,
        avatar,
        assets,
        updatedAt: Date.now(),
      };
      tx.objectStore(ASSET_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage errors gracefully if private browsing restricts IDB
  }
}

/**
 * Loads all stored character media records from IndexedDB on app startup.
 */
export async function loadAllCharAssetsFromIdb(): Promise<
  Record<string, { avatar: string; assets: CharxAsset[] }>
> {
  const result: Record<string, { avatar: string; assets: CharxAsset[] }> = {};
  try {
    const db = await openAssetDb();
    const records = await new Promise<StoredCharMedia[]>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredCharMedia[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    for (const rec of records) {
      result[rec.charId] = {
        avatar: rec.avatar || '',
        assets: Array.isArray(rec.assets) ? rec.assets : [],
      };
    }
  } catch {
    // Return empty map if IDB unavailable
  }
  return result;
}

/**
 * Frees mobile storage by deleting a character's IndexedDB assets when the card is removed.
 */
export async function deleteCharAssetsFromIdb(charId: string): Promise<void> {
  if (!charId) return;
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).delete(charId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

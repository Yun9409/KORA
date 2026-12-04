import type { GallerySourceType, GeneratedImageItem } from '../types/studio';
import { KoraOnDevice, isNativeAndroidApp } from './nativeBridge';

const DB_NAME = 'kora_image_gallery_v1';
const STORE_IMAGES = 'images';

export function getGallerySourceCategory(item: GeneratedImageItem): GallerySourceType {
  if (item.source) return item.source;
  const id = (item.id || '').toLowerCase();
  const model = (item.model || '').toLowerCase();
  const sampler = (item.sampler || '').toLowerCase();
  if (item.backend === 'nightmare' || id.includes('nightmare') || model.includes('nightmare') || model.includes('나이트메어')) {
    return 'nightmare';
  }
  if (
    id.startsWith('webui-') ||
    id.startsWith('ext-webui-') ||
    sampler.includes('webui') ||
    model.includes('웹ui') ||
    model.includes('webui') ||
    item.backend === 'comfyui' ||
    item.backend === 'forge'
  ) {
    return 'webui';
  }
  if (id.startsWith('import-') || sampler === 'import') {
    return 'import';
  }
  return 'chat';
}

let inFlightNativeSync: Promise<{
  addedCount: number;
  hasMore: boolean;
  items: GeneratedImageItem[];
}> | null = null;

export async function syncUnifiedGalleryFromNative(
  currentItems?: GeneratedImageItem[],
): Promise<{ addedCount: number; hasMore: boolean; items: GeneratedImageItem[] }> {
  if (inFlightNativeSync) {
    return inFlightNativeSync;
  }

  inFlightNativeSync = (async () => {
    const base = currentItems ? [...currentItems] : await loadGalleryImagesFromIdb();
    if (!isNativeAndroidApp()) {
      return { addedCount: 0, hasMore: false, items: base };
    }

    const seenIds = new Set(base.map((item) => item.id));
    const newItems: GeneratedImageItem[] = [];
    let hasMore = false;

    // 1. Drain newly auto-captured WebUI Browser queue images
    try {
      const drained = await KoraOnDevice.drainCapturedWebUiImages();
      for (const img of drained.images || []) {
        if (!img?.dataUrl || seenIds.has(img.id)) continue;
        seenIds.add(img.id);
        const item: GeneratedImageItem = {
          id: img.id || `webui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: img.dataUrl,
          prompt: img.prompt || 'WebUI 저장 이미지',
          negativePrompt: '',
          width: img.width || 1024,
          height: img.height || 1024,
          steps: 0,
          cfgScale: 0,
          sampler: 'webui-browser',
          seed: 0,
          model: img.model || 'WebUI 브라우저',
          backend: 'comfyui',
          source: 'webui',
          sourceUrl: img.sourceUrl || '',
          createdAt: img.createdAt || new Date().toISOString(),
        };
        await saveGalleryImageToIdb(item);
        newItems.push(item);
      }
    } catch {
      // Ignore bridge errors gracefully
    }

    // 2. Scan Nightmare & WebUI output folders / MediaStore
    try {
      const scanned = await KoraOnDevice.scanExternalGalleryImages({
        existingIds: Array.from(seenIds),
        limit: 24,
      });
      hasMore = Boolean(scanned.hasMore);
      for (const img of scanned.images || []) {
        if (!img?.dataUrl || seenIds.has(img.id)) continue;
        seenIds.add(img.id);
        const isNightmare = img.source === 'nightmare';
        const item: GeneratedImageItem = {
          id: img.id,
          dataUrl: img.dataUrl,
          prompt: img.prompt || (isNightmare ? 'Nightmare 생성 이미지' : 'WebUI 생성 이미지'),
          negativePrompt: '',
          width: img.width || 1024,
          height: img.height || 1024,
          steps: 0,
          cfgScale: 0,
          sampler: isNightmare ? 'nightmare' : 'webui-browser',
          seed: 0,
          model: img.model || (isNightmare ? 'Nightmare' : 'WebUI 브라우저'),
          backend: isNightmare ? 'nightmare' : 'comfyui',
          source: isNightmare ? 'nightmare' : 'webui',
          fileName: img.fileName || '',
          createdAt: img.createdAt || new Date().toISOString(),
        };
        await saveGalleryImageToIdb(item);
        newItems.push(item);
      }
    } catch {
      // Ignore scan errors gracefully
    }

    if (newItems.length === 0) {
      return { addedCount: 0, hasMore, items: base };
    }
    const merged = [...newItems, ...base].sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:gallery-updated', {
          detail: { addedCount: newItems.length },
        }),
      );
    }
    return { addedCount: newItems.length, hasMore, items: merged };
  })().finally(() => {
    inFlightNativeSync = null;
  });

  return inFlightNativeSync;
}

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
      tx.objectStore(STORE_IMAGES).put(item);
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

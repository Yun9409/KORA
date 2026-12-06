import { Capacitor } from '@capacitor/core';
import type { GallerySourceType, GeneratedImageItem } from '../types/studio';
import { KoraOnDevice, isNativeAndroidApp } from './nativeBridge';

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

export function isVideoGalleryItem(item?: Partial<GeneratedImageItem> | null): boolean {
  if (!item) return false;
  if (item.mediaType === 'video') return true;
  if (item.mimeType && item.mimeType.toLowerCase().startsWith('video/')) return true;
  if (item.dataUrl && item.dataUrl.toLowerCase().startsWith('data:video/')) return true;
  if (item.fileName && VIDEO_EXT_RE.test(item.fileName)) return true;
  if (item.nativePath && VIDEO_EXT_RE.test(item.nativePath)) return true;
  return false;
}

export function resolveGalleryPosterUrl(item?: Partial<GeneratedImageItem> | null): string {
  if (!item) return '';
  if (item.thumbnailDataUrl && item.thumbnailDataUrl.startsWith('data:image/')) {
    return item.thumbnailDataUrl;
  }
  if (item.dataUrl && item.dataUrl.startsWith('data:image/')) {
    return item.dataUrl;
  }
  return '';
}

export function resolveGalleryVideoUrl(item: GeneratedImageItem): string {
  if (item.dataUrl && item.dataUrl.toLowerCase().startsWith('data:video/')) {
    return item.dataUrl;
  }
  if (isNativeAndroidApp() && item.nativePath) {
    try {
      return Capacitor.convertFileSrc(item.nativePath);
    } catch {
      // Fallback to dataUrl below
    }
  }
  return item.dataUrl || '';
}

const DB_NAME = 'kora_image_gallery_v1';
const STORE_IMAGES = 'images';
const TOMBSTONE_STORAGE_KEY = 'kora_gallery_deleted_v1';
const TOMBSTONE_MAX_ENTRIES = 10000;
const NATIVE_SYNC_BATCH_LIMIT = 28;
const NATIVE_SYNC_MAX_BATCHES = 200;

const EXCLUDED_GAME_PATH_RE =
  /(^|\/)(\.rpgmaker_games|rpgmaker_games|\.koragames|koragames|pc_games|winlator|kora_fonts|risu_ota|kora_web_ota|risuai|kora_locale|kora_locale_backup|www\/img|img\/(pictures|characters|faces|tilesets|enemies|battlebacks\d*|parallaxes|system|titles\d*|animations|sv_actors|sv_enemies)|data\/(fgimage|bgimage|image)|graphics\/(pictures|characters|faces|tilesets|battlers|animations|titles\d*|system|parallaxes)|streamingassets|resources\/app)(\/|$)|_data\//i;

export function isExcludedGameGalleryItem(item?: Partial<GeneratedImageItem> | null): boolean {
  if (!item) return false;
  const rawPath = (item.nativePath || '').replace(/\\/g, '/').trim();
  if (rawPath && EXCLUDED_GAME_PATH_RE.test(rawPath)) {
    return true;
  }
  return false;
}

interface GalleryTombstones {
  ids: string[];
  fileKeys: string[];
}

let tombstoneCache: GalleryTombstones | null = null;

function loadGalleryTombstones(): GalleryTombstones {
  if (tombstoneCache) return tombstoneCache;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(TOMBSTONE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GalleryTombstones>;
        tombstoneCache = {
          ids: Array.isArray(parsed.ids) ? parsed.ids.filter((v): v is string => typeof v === 'string') : [],
          fileKeys: Array.isArray(parsed.fileKeys) ? parsed.fileKeys.filter((v): v is string => typeof v === 'string') : [],
        };
        return tombstoneCache;
      }
    }
  } catch {
    // Ignore storage read error
  }
  tombstoneCache = { ids: [], fileKeys: [] };
  return tombstoneCache;
}

function saveGalleryTombstones(data: GalleryTombstones): void {
  const next: GalleryTombstones = {
    ids: data.ids.slice(-TOMBSTONE_MAX_ENTRIES),
    fileKeys: data.fileKeys.slice(-TOMBSTONE_MAX_ENTRIES),
  };
  tombstoneCache = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOMBSTONE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage write error
  }
}

function extractCandidateFileName(item: Partial<GeneratedImageItem>): string {
  if (item.fileName && item.fileName.trim()) {
    return item.fileName.trim().split(/[/\\]/).pop() || '';
  }
  const m = (item.prompt || '').match(/원본\s*다운로드\s*\(([^)]+)\)/);
  return m?.[1]?.trim().split(/[/\\]/).pop() || '';
}

function recordDeletedGalleryTombstones(items: GeneratedImageItem[]): void {
  if (items.length === 0) return;
  const cur = loadGalleryTombstones();
  const idSet = new Set(cur.ids);
  const fileKeySet = new Set(cur.fileKeys);
  for (const item of items) {
    if (item.id) idSet.add(item.id);
    const fn = extractCandidateFileName(item).toLowerCase();
    if (fn) {
      const cat = getGallerySourceCategory(item);
      fileKeySet.add(`${cat}:${fn}`);
      fileKeySet.add(`any:${fn}`);
    }
  }
  saveGalleryTombstones({
    ids: Array.from(idSet),
    fileKeys: Array.from(fileKeySet),
  });
}

function isGalleryItemTombstoned(
  id: string,
  source?: string,
  fileName?: string,
): boolean {
  const cur = loadGalleryTombstones();
  if (id && cur.ids.includes(id)) return true;
  const fn = (fileName || '').trim().split(/[/\\]/).pop()?.toLowerCase() || '';
  if (fn) {
    if (cur.fileKeys.includes(`any:${fn}`)) return true;
    if (source && cur.fileKeys.includes(`${source}:${fn}`)) return true;
  }
  return false;
}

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

export interface SyncUnifiedGalleryOptions {
  drainAll?: boolean;
  onBatch?: (
    items: GeneratedImageItem[],
    progress: { addedCount: number; prunedCount: number; hasMore: boolean },
  ) => void;
}

export interface SyncUnifiedGalleryResult {
  addedCount: number;
  prunedCount: number;
  hasMore: boolean;
  items: GeneratedImageItem[];
}

let inFlightNativeSync: Promise<SyncUnifiedGalleryResult> | null = null;

function sortGalleryNewestFirst(list: GeneratedImageItem[]): GeneratedImageItem[] {
  return [...list].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function syncUnifiedGalleryFromNative(
  currentItems?: GeneratedImageItem[],
  options?: SyncUnifiedGalleryOptions,
): Promise<SyncUnifiedGalleryResult> {
  if (inFlightNativeSync) {
    return inFlightNativeSync;
  }

  const drainAll = Boolean(options?.drainAll);
  const onBatch = options?.onBatch;

  inFlightNativeSync = (async () => {
    const rawBase = currentItems ? [...currentItems] : await loadGalleryImagesFromIdb();
    const clientPruneIds: string[] = [];
    let workingBase = rawBase.filter((item) => {
      if (isExcludedGameGalleryItem(item)) {
        if (item.id) clientPruneIds.push(item.id);
        return false;
      }
      return !isGalleryItemTombstoned(
        item.id,
        getGallerySourceCategory(item),
        extractCandidateFileName(item),
      );
    });

    if (clientPruneIds.length > 0) {
      await deleteGalleryImagesFromIdbOnly(clientPruneIds);
    }

    if (!isNativeAndroidApp()) {
      return {
        addedCount: 0,
        prunedCount: clientPruneIds.length,
        hasMore: false,
        items: sortGalleryNewestFirst(workingBase),
      };
    }

    const seenIds = new Set(workingBase.map((item) => item.id));
    const allNewItems: GeneratedImageItem[] = [];
    let totalPruned = clientPruneIds.length;
    let hasMore = false;

    const emitSnapshot = () => {
      const merged = sortGalleryNewestFirst([...allNewItems, ...workingBase]);
      onBatch?.(merged, {
        addedCount: allNewItems.length,
        prunedCount: totalPruned,
        hasMore,
      });
      return merged;
    };

    // 1. Drain newly auto-captured WebUI Browser queue images
    try {
      const drained = await KoraOnDevice.drainCapturedWebUiImages();
      for (const img of drained.images || []) {
        const id = img?.id || '';
        const fn = img?.fileName || '';
        const isVid =
          img?.mediaType === 'video' ||
          Boolean(img?.mimeType?.startsWith('video/')) ||
          Boolean(fn && VIDEO_EXT_RE.test(fn)) ||
          Boolean(img?.dataUrl?.startsWith('data:video/'));
        if (
          (!img?.dataUrl && !img?.thumbnailDataUrl && !(isVid && img?.nativePath)) ||
          seenIds.has(id) ||
          isGalleryItemTombstoned(id, 'webui', fn)
        ) {
          continue;
        }
        const item: GeneratedImageItem = {
          id: id || `webui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: img.dataUrl || img.thumbnailDataUrl || '',
          ...(isVid ? { mediaType: 'video' as const } : {}),
          ...(img.mimeType ? { mimeType: img.mimeType } : {}),
          ...(img.thumbnailDataUrl ? { thumbnailDataUrl: img.thumbnailDataUrl } : {}),
          ...(typeof img.durationSec === 'number' && img.durationSec > 0 ? { durationSec: img.durationSec } : {}),
          prompt: img.prompt || (isVid ? 'WebUI 생성 영상' : 'WebUI 저장 이미지'),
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
          ...(fn ? { fileName: fn } : {}),
          ...(img.nativePath ? { nativePath: img.nativePath } : {}),
          sourceUrl: img.sourceUrl || '',
          createdAt: img.createdAt || new Date().toISOString(),
        };
        if (isExcludedGameGalleryItem(item) || isGalleryItemTombstoned(item.id, 'webui', fn)) {
          continue;
        }
        seenIds.add(item.id);
        await saveGalleryImageToIdb(item);
        allNewItems.push(item);
      }
      if (allNewItems.length > 0) {
        emitSnapshot();
      }
    } catch {
      // Ignore bridge errors gracefully
    }

    // 2. Scan Nightmare & WebUI output folders / MediaStore in safe incremental batches (no 24/99-image cap)
    try {
      const maxBatches = drainAll ? NATIVE_SYNC_MAX_BATCHES : 1;
      for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
        const tombstones = loadGalleryTombstones();
        const existingItemsPayload =
          batchIdx === 0
            ? workingBase
                .filter(
                  (it) =>
                    it.id.startsWith('ext-nightmare-') ||
                    it.id.startsWith('ext-webui-') ||
                    Boolean(it.nativePath) ||
                    Boolean(it.mediaUri),
                )
                .map((it) => ({
                  id: it.id,
                  source: getGallerySourceCategory(it),
                  fileName: extractCandidateFileName(it) || undefined,
                  nativePath: it.nativePath || undefined,
                  mediaUri: it.mediaUri || undefined,
                }))
            : undefined;

        const scanned = await KoraOnDevice.scanExternalGalleryImages({
          existingIds: Array.from(new Set([...seenIds, ...tombstones.ids])),
          ...(existingItemsPayload && existingItemsPayload.length > 0
            ? { existingItems: existingItemsPayload }
            : {}),
          limit: NATIVE_SYNC_BATCH_LIMIT,
        });

        // Remove any leaked game-asset entries flagged by native scan from IndexedDB ONLY (never touch disk)
        if (Array.isArray(scanned.pruneIds) && scanned.pruneIds.length > 0) {
          const pruneSet = new Set(scanned.pruneIds.filter((v): v is string => typeof v === 'string' && v.length > 0));
          if (pruneSet.size > 0) {
            await deleteGalleryImagesFromIdbOnly(Array.from(pruneSet));
            const beforeLen = workingBase.length;
            workingBase = workingBase.filter((it) => !pruneSet.has(it.id));
            totalPruned += Math.max(0, beforeLen - workingBase.length);
            for (const pid of pruneSet) {
              seenIds.delete(pid);
            }
          }
        }

        hasMore = Boolean(scanned.hasMore);
        const batchImages = Array.isArray(scanned.images) ? scanned.images : [];
        let batchAdded = 0;

        for (const img of batchImages) {
          const isNightmare = img?.source === 'nightmare';
          const src = isNightmare ? 'nightmare' : 'webui';
          const isVid =
            img?.mediaType === 'video' ||
            Boolean(img?.mimeType?.startsWith('video/')) ||
            Boolean(img?.fileName && VIDEO_EXT_RE.test(img.fileName)) ||
            Boolean(img?.dataUrl?.startsWith('data:video/'));
          if (
            (!img?.dataUrl && !img?.thumbnailDataUrl && !(isVid && img?.nativePath)) ||
            seenIds.has(img.id) ||
            isGalleryItemTombstoned(img.id, src, img.fileName)
          ) {
            continue;
          }
          const item: GeneratedImageItem = {
            id: img.id,
            dataUrl: img.dataUrl || img.thumbnailDataUrl || '',
            ...(isVid ? { mediaType: 'video' as const } : {}),
            ...(img.mimeType ? { mimeType: img.mimeType } : {}),
            ...(img.thumbnailDataUrl ? { thumbnailDataUrl: img.thumbnailDataUrl } : {}),
            ...(typeof img.durationSec === 'number' && img.durationSec > 0 ? { durationSec: img.durationSec } : {}),
            prompt:
              img.prompt ||
              (isNightmare
                ? isVid
                  ? 'Nightmare 생성 영상'
                  : 'Nightmare 생성 이미지'
                : isVid
                  ? 'WebUI 생성 영상'
                  : 'WebUI 생성 이미지'),
            negativePrompt: '',
            width: img.width || 1024,
            height: img.height || 1024,
            steps: 0,
            cfgScale: 0,
            sampler: isNightmare ? 'nightmare' : 'webui-browser',
            seed: 0,
            model: img.model || (isNightmare ? 'Nightmare' : 'WebUI 브라우저'),
            backend: isNightmare ? 'nightmare' : 'comfyui',
            source: src,
            fileName: img.fileName || '',
            ...(img.nativePath ? { nativePath: img.nativePath } : {}),
            ...(img.mediaUri ? { mediaUri: img.mediaUri } : {}),
            createdAt: img.createdAt || new Date().toISOString(),
          };
          if (isExcludedGameGalleryItem(item) || isGalleryItemTombstoned(item.id, src, img.fileName)) {
            continue;
          }
          seenIds.add(item.id);
          await saveGalleryImageToIdb(item);
          allNewItems.push(item);
          batchAdded += 1;
        }

        if (batchAdded > 0 || (Array.isArray(scanned.pruneIds) && scanned.pruneIds.length > 0)) {
          emitSnapshot();
        }

        if (!hasMore || batchImages.length === 0 || batchAdded === 0) {
          break;
        }
      }
    } catch {
      // Ignore scan errors gracefully
    }

    const filteredBase = workingBase.filter(
      (item) =>
        !isExcludedGameGalleryItem(item) &&
        !isGalleryItemTombstoned(
          item.id,
          getGallerySourceCategory(item),
          extractCandidateFileName(item),
        ),
    );
    const filteredNew = allNewItems.filter(
      (item) =>
        !isExcludedGameGalleryItem(item) &&
        !isGalleryItemTombstoned(
          item.id,
          getGallerySourceCategory(item),
          extractCandidateFileName(item),
        ),
    );

    const merged = sortGalleryNewestFirst([...filteredNew, ...filteredBase]);
    if ((filteredNew.length > 0 || totalPruned > 0) && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:gallery-updated', {
          detail: { addedCount: filteredNew.length, prunedCount: totalPruned },
        }),
      );
    }
    return {
      addedCount: filteredNew.length,
      prunedCount: totalPruned,
      hasMore,
      items: merged,
    };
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

export async function deleteGalleryImagesFromIdbOnly(ids: string[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || !ids || ids.length === 0) return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      const store = tx.objectStore(STORE_IMAGES);
      for (const id of ids) {
        if (id) store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore IDB prune error
  }
}

export async function loadGalleryImagesFromIdb(): Promise<GeneratedImageItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openGalleryDb();
    const { list, leakedIds } = await new Promise<{
      list: GeneratedImageItem[];
      leakedIds: string[];
    }>((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readonly');
      const req = tx.objectStore(STORE_IMAGES).getAll();
      req.onsuccess = () => {
        const rawList = Array.isArray(req.result)
          ? (req.result as GeneratedImageItem[])
          : [];
        const leaked: string[] = [];
        const clean = rawList.filter((item) => {
          if (isExcludedGameGalleryItem(item)) {
            if (item.id) leaked.push(item.id);
            return false;
          }
          return !isGalleryItemTombstoned(
            item.id,
            getGallerySourceCategory(item),
            extractCandidateFileName(item),
          );
        });
        clean.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        db.close();
        resolve({ list: clean, leakedIds: leaked });
      };
      req.onerror = () => {
        db.close();
        resolve({ list: [], leakedIds: [] });
      };
    });
    if (leakedIds.length > 0) {
      void deleteGalleryImagesFromIdbOnly(leakedIds);
    }
    return list;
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

export async function deleteGalleryItemsCompletely(
  targets: GeneratedImageItem[],
): Promise<{ deletedCount: number; nativeDeleted: number }> {
  if (targets.length === 0) return { deletedCount: 0, nativeDeleted: 0 };

  // 1. Persist tombstones immediately so concurrent/subsequent native syncs cannot resurrect deleted items
  recordDeletedGalleryTombstones(targets);

  // 2. Delete all target records from IndexedDB
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openGalleryDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_IMAGES, 'readwrite');
        const store = tx.objectStore(STORE_IMAGES);
        for (const item of targets) {
          if (item.id) store.delete(item.id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch {
      // Ignore IDB delete error
    }
  }

  // 3. Delete source files & MediaStore rows in Android native layer
  let nativeDeleted = 0;
  if (isNativeAndroidApp()) {
    try {
      const res = await KoraOnDevice.deleteExternalGalleryImages({
        items: targets.map((item) => ({
          id: item.id,
          source: getGallerySourceCategory(item),
          fileName: extractCandidateFileName(item) || undefined,
          nativePath: item.nativePath || undefined,
          mediaUri: item.mediaUri || undefined,
        })),
      });
      nativeDeleted = (res.deletedFiles || 0) + (res.deletedMediaRows || 0);
    } catch {
      // Keep local deletion & tombstones intact even if OS denies scoped storage delete on third-party files
    }
  }

  // 4. Best-effort delete against local Nightmare API (port 8820) when applicable
  const nightmareTargets = targets.filter(
    (t) =>
      getGallerySourceCategory(t) === 'nightmare' &&
      Boolean(extractCandidateFileName(t)) &&
      (!t.sourceUrl || /^https?:\/\/(127\.0\.0\.1|localhost):8820\b/i.test(t.sourceUrl)),
  );
  if (nightmareTargets.length > 0 && typeof fetch === 'function') {
    await Promise.allSettled(
      nightmareTargets.slice(0, 12).map((t) => {
        const fn = encodeURIComponent(extractCandidateFileName(t));
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1500);
        return fetch(`http://127.0.0.1:8820/api/outputs/${fn}`, {
          method: 'DELETE',
          signal: ctrl.signal,
        }).finally(() => clearTimeout(timer));
      }),
    );
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('kora:gallery-updated', {
        detail: { deletedIds: targets.map((t) => t.id) },
      }),
    );
  }

  return { deletedCount: targets.length, nativeDeleted };
}

export async function clearAllGalleryItemsCompletely(
  currentItems: GeneratedImageItem[],
): Promise<{ deletedCount: number; nativeDeleted: number }> {
  const idbItems = await loadGalleryImagesFromIdb();
  const byId = new Map<string, GeneratedImageItem>();
  for (const it of [...currentItems, ...idbItems]) {
    if (it?.id) byId.set(it.id, it);
  }
  const res = await deleteGalleryItemsCompletely(Array.from(byId.values()));
  await clearGalleryImagesInIdb();
  return res;
}

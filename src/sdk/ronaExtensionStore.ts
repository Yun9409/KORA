import { strFromU8 } from 'fflate';
import type { RonaExtensionManifest } from './ronaSdkTypes';

const RONA_EXT_IDB_NAME = 'rona_extensions_v1';
const RONA_EXT_IDB_VERSION = 1;
const STORE_BUNDLES = 'bundles';
const STORE_ASSETS = 'assets';
const STORE_KV = 'kv';
const STORE_BLOBS = 'blobs';

const MAX_INLINE_TEXT_ASSET_BYTES = 512 * 1024;

export interface RonaBundledTextFile {
  path: string;
  mime: string;
  content: string;
}

export interface RonaExternalAssetEntry {
  path: string;
  mime: string;
  bytes: Uint8Array;
}

export interface RonaExtensionBundle {
  packId: string;
  slug: string;
  manifest: RonaExtensionManifest;
  entryType: 'html' | 'url';
  entryPath: string;
  entryUrl?: string;
  entryHtml: string;
  files: Record<string, RonaBundledTextFile>;
  bundledPaths?: string[];
  iconDataUrl?: string;
  updatedAt: string;
}

export type ParsedRonaExtensionZip = Omit<RonaExtensionBundle, 'packId' | 'updatedAt'> & {
  externalAssets: RonaExternalAssetEntry[];
};

interface RonaAssetRecord {
  key: string;
  packId: string;
  path: string;
  mime: string;
  bytes: Uint8Array;
  updatedAt: string;
}

interface RonaKvRecord {
  nsKey: string;
  namespace: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

interface RonaBlobRecord {
  nsKey: string;
  namespace: string;
  key: string;
  mimeType: string;
  dataBase64: string;
  updatedAt: string;
}

export function guessRonaAssetMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.txt') || lower.endsWith('.csv') || lower.endsWith('.md')) return 'text/plain';
  return 'application/octet-stream';
}

export function normalizeExtensionRelativePath(raw: string): string {
  const cleaned = (raw || '')
    .split(/[?#]/)[0]
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const parts = cleaned.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function slugifyId(raw: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || 'rona-app';
}

function stripNestedRootPrefix(files: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const keys = Object.keys(files).filter((k) => !k.endsWith('/') && !k.startsWith('__MACOSX/'));
  if (keys.length === 0) return {};
  const firstSegs = new Set(
    keys.map((k) => {
      const idx = k.indexOf('/');
      return idx > 0 ? k.slice(0, idx) : '';
    })
  );
  if (firstSegs.size === 1) {
    const onlySeg = Array.from(firstSegs)[0];
    if (onlySeg) {
      const stripped: Record<string, Uint8Array> = {};
      for (const k of keys) {
        stripped[k.slice(onlySeg.length + 1)] = files[k];
      }
      return stripped;
    }
  }
  const clean: Record<string, Uint8Array> = {};
  for (const k of keys) {
    clean[k] = files[k];
  }
  return clean;
}

function isInlineTextMime(mime: string): boolean {
  return (
    mime === 'text/css' ||
    mime === 'application/javascript' ||
    mime === 'application/json' ||
    mime === 'image/svg+xml' ||
    mime === 'text/plain'
  );
}

/**
 * Parses a RONA SDK `.zip` extension (`manifest.json` / `rona.json`, or `index.html` using `window.rona`).
 */
export function detectAndParseRonaExtensionZip(
  rawEntries: Record<string, Uint8Array>,
  fallbackName: string
): ParsedRonaExtensionZip | null {
  const normalized = stripNestedRootPrefix(rawEntries);
  const fileKeys = Object.keys(normalized);
  if (fileKeys.length === 0) return null;

  const manifestKey =
    fileKeys.find((k) => /^manifest\.json$/i.test(k)) ||
    fileKeys.find((k) => /^rona\.json$/i.test(k));

  let manifest: RonaExtensionManifest = { name: fallbackName };
  if (manifestKey) {
    try {
      const parsed = JSON.parse(strFromU8(normalized[manifestKey])) as Partial<RonaExtensionManifest>;
      if (parsed && typeof parsed === 'object') {
        manifest = {
          ...parsed,
          name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName,
        };
      }
    } catch {
      // Fall back to default manifest
    }
  }

  const iconKey =
    (manifest.icon && fileKeys.find((k) => k.toLowerCase() === manifest.icon!.replace(/^\.\//, '').toLowerCase())) ||
    fileKeys.find((k) => /^icon\.(png|jpe?g|webp|svg)$/i.test(k));
  const iconDataUrl = iconKey
    ? `data:${guessRonaAssetMime(iconKey)};base64,${bytesToBase64(normalized[iconKey])}`
    : undefined;

  if (typeof manifest.entryUrl === 'string' && /^https?:\/\//i.test(manifest.entryUrl.trim())) {
    const url = manifest.entryUrl.trim();
    return {
      slug: slugifyId(manifest.id || manifest.name || fallbackName),
      manifest,
      entryType: 'url',
      entryPath: manifestKey || 'manifest.json',
      entryUrl: url,
      entryHtml: '',
      files: {},
      iconDataUrl,
      externalAssets: [],
    };
  }

  const preferredEntry = manifest.entry?.replace(/^\.\//, '').toLowerCase();
  const htmlKey =
    (preferredEntry && fileKeys.find((k) => k.toLowerCase() === preferredEntry)) ||
    fileKeys.find((k) => /^index\.html?$/i.test(k)) ||
    fileKeys.find((k) => /\.html?$/i.test(k));

  if (!htmlKey) return null;
  const entryHtml = strFromU8(normalized[htmlKey]);

  const inlineFiles: Record<string, RonaBundledTextFile> = {};
  const externalAssets: RonaExternalAssetEntry[] = [];

  for (const key of fileKeys) {
    if (key === htmlKey) continue;
    const bytes = normalized[key];
    const mime = guessRonaAssetMime(key);
    if (isInlineTextMime(mime) && bytes.byteLength <= MAX_INLINE_TEXT_ASSET_BYTES) {
      inlineFiles[key] = {
        path: key,
        mime,
        content: strFromU8(bytes),
      };
    } else {
      externalAssets.push({ path: key, mime, bytes });
    }
  }

  return {
    slug: slugifyId(manifest.id || manifest.name || fallbackName),
    manifest,
    entryType: 'html',
    entryPath: htmlKey,
    entryHtml,
    files: inlineFiles,
    bundledPaths: fileKeys,
    iconDataUrl,
    externalAssets,
  };
}

function resolveRelativePath(baseDir: string, rel: string): string {
  const cleaned = rel.split(/[?#]/)[0].replace(/^\.\//, '');
  return normalizeExtensionRelativePath(baseDir ? `${baseDir}/${cleaned}` : cleaned);
}

/**
 * Injects the RONA SDK bootstrap script into `<head>` (or top of HTML) and inlines
 * local lightweight stylesheets, scripts, and small images for sandboxed `srcDoc` execution.
 */
export function buildRonaSandboxedSrcDoc(
  bundle: Pick<RonaExtensionBundle, 'entryPath' | 'entryHtml' | 'files'>,
  bootstrapScript: string
): string {
  const baseDir = bundle.entryPath.includes('/')
    ? bundle.entryPath.slice(0, bundle.entryPath.lastIndexOf('/'))
    : '';
  const files = bundle.files || {};
  const lookup = (ref: string): RonaBundledTextFile | null => {
    if (!ref || /^(https?:|data:|blob:|mailto:|#)/i.test(ref.trim())) return null;
    const resolved = resolveRelativePath(baseDir, ref.trim());
    return files[resolved] || files[normalizeExtensionRelativePath(ref)] || null;
  };

  let out = bundle.entryHtml;

  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const file = lookup(hrefMatch[1]);
    if (!file) return match;
    return `<style>\n${file.content}\n</style>`;
  });

  out = out.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, pre: string, src: string, post: string) => {
      const file = lookup(src);
      if (!file) return match;
      const attrs = `${pre} ${post}`.replace(/\s+/g, ' ').trim();
      const safeCode = file.content.replace(/<\/script>/gi, '<\\/script>');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  const safeBootstrap = bootstrapScript.replace(/<\/script>/gi, '<\\/script>');
  const bootstrapTag = `<script data-rona-sdk-bootstrap="1">\n${safeBootstrap}\n</script>`;

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${bootstrapTag}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${bootstrapTag}</head>`);
  } else {
    out = `${bootstrapTag}\n${out}`;
  }

  return out;
}

function openRonaExtensionsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(RONA_EXT_IDB_NAME, RONA_EXT_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'packId' });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const s = db.createObjectStore(STORE_ASSETS, { keyPath: 'key' });
        s.createIndex('by_pack', 'packId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        const s = db.createObjectStore(STORE_KV, { keyPath: 'nsKey' });
        s.createIndex('by_ns', 'namespace', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const s = db.createObjectStore(STORE_BLOBS, { keyPath: 'nsKey' });
        s.createIndex('by_ns', 'namespace', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('RONA 확장 저장소를 열 수 없습니다.'));
  });
}

export async function saveRonaExtensionToIdb(bundle: RonaExtensionBundle): Promise<void> {
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLES, 'readwrite');
      tx.objectStore(STORE_BUNDLES).put(bundle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('RONA 확장 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function saveRonaExtensionAssetsToIdb(
  packId: string,
  assets: RonaExternalAssetEntry[]
): Promise<void> {
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      const store = tx.objectStore(STORE_ASSETS);
      const idx = store.index('by_pack');
      const cursorReq = idx.openCursor(IDBKeyRange.only(packId));
      cursorReq.onsuccess = () => {
        const cur = cursorReq.result;
        if (cur) {
          cur.delete();
          cur.continue();
          return;
        }
        const now = new Date().toISOString();
        for (const asset of assets) {
          const normPath = normalizeExtensionRelativePath(asset.path);
          store.put({
            key: `${packId}::${normPath}`,
            packId,
            path: normPath,
            mime: asset.mime,
            bytes: asset.bytes,
            updatedAt: now,
          } satisfies RonaAssetRecord);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('RONA 확장 에셋 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadRonaExtensionFromIdb(
  packId: string
): Promise<RonaExtensionBundle | null> {
  const db = await openRonaExtensionsDb();
  try {
    return await new Promise<RonaExtensionBundle | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLES, 'readonly');
      const req = tx.objectStore(STORE_BUNDLES).get(packId);
      req.onsuccess = () => resolve((req.result as RonaExtensionBundle) || null);
      req.onerror = () => reject(req.error || new Error('RONA 확장 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadRonaExtensionAssetFromIdb(
  packId: string,
  relPath: string
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const norm = normalizeExtensionRelativePath(relPath);
  if (!norm) return null;
  const db = await openRonaExtensionsDb();
  try {
    return await new Promise<{ mime: string; bytes: Uint8Array } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).get(`${packId}::${norm}`);
      req.onsuccess = () => {
        const rec = req.result as RonaAssetRecord | undefined;
        resolve(rec ? { mime: rec.mime, bytes: rec.bytes } : null);
      };
      req.onerror = () => reject(req.error || new Error('RONA 확장 에셋 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function deleteRonaExtensionData(packId: string): Promise<void> {
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_BUNDLES, STORE_ASSETS, STORE_KV, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_BUNDLES).delete(packId);

      const assetCursor = tx.objectStore(STORE_ASSETS).index('by_pack').openCursor(IDBKeyRange.only(packId));
      assetCursor.onsuccess = () => {
        const cur = assetCursor.result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };

      const appNs = `app:${packId}`;
      for (const storeName of [STORE_KV, STORE_BLOBS] as const) {
        const nsCursor = tx.objectStore(storeName).index('by_ns').openCursor(IDBKeyRange.only(appNs));
        nsCursor.onsuccess = () => {
          const cur = nsCursor.result;
          if (cur) {
            cur.delete();
            cur.continue();
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('RONA 확장 삭제 실패'));
    });
  } finally {
    db.close();
  }
}

function resolveStorageNamespace(packId: string, scope?: 'app' | 'shared'): string {
  return scope === 'shared' ? 'shared' : `app:${packId}`;
}

export async function ronaStorageGet(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<unknown> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(`${ns}::${key}`);
      req.onsuccess = () => {
        const rec = req.result as RonaKvRecord | undefined;
        resolve(rec ? rec.value : null);
      };
      req.onerror = () => reject(req.error || new Error('Storage get failed'));
    });
  } finally {
    db.close();
  }
}

export async function ronaStorageSet(
  packId: string,
  key: string,
  value: unknown,
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({
        nsKey: `${ns}::${key}`,
        namespace: ns,
        key,
        value,
        updatedAt: new Date().toISOString(),
      } satisfies RonaKvRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Storage set failed'));
    });
  } finally {
    db.close();
  }
}

export async function ronaStorageRemove(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).delete(`${ns}::${key}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Storage remove failed'));
    });
  } finally {
    db.close();
  }
}

export async function ronaStorageKeys(
  packId: string,
  scope?: 'app' | 'shared'
): Promise<string[]> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).index('by_ns').getAll(IDBKeyRange.only(ns));
      req.onsuccess = () => {
        const list = (req.result as RonaKvRecord[]) || [];
        resolve(list.map((r) => r.key));
      };
      req.onerror = () => reject(req.error || new Error('Storage keys failed'));
    });
  } finally {
    db.close();
  }
}

export async function ronaStorageGetBlob(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<{ dataBase64: string; mimeType: string } | null> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    return await new Promise<{ dataBase64: string; mimeType: string } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(`${ns}::${key}`);
      req.onsuccess = () => {
        const rec = req.result as RonaBlobRecord | undefined;
        resolve(rec ? { dataBase64: rec.dataBase64, mimeType: rec.mimeType } : null);
      };
      req.onerror = () => reject(req.error || new Error('Storage getBlob failed'));
    });
  } finally {
    db.close();
  }
}

export async function ronaStorageSetBlob(
  packId: string,
  key: string,
  dataBase64: string,
  mimeType = 'application/octet-stream',
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      tx.objectStore(STORE_BLOBS).put({
        nsKey: `${ns}::${key}`,
        namespace: ns,
        key,
        mimeType,
        dataBase64,
        updatedAt: new Date().toISOString(),
      } satisfies RonaBlobRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Storage setBlob failed'));
    });
  } finally {
    db.close();
  }
}

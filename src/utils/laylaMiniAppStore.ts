import { strFromU8 } from 'fflate';
import { isSafeHttpUrl, normalizeUrl } from './localBackends';
import { downloadBlobCrossPlatform } from './nativeFileDownload';

const LAYLA_IDB_NAME = 'kora_layla_miniapps_v1';
const LAYLA_IDB_VERSION = 1;
const STORE_BUNDLES = 'bundles';
const STORE_PRIVATE_FILES = 'private_files';
const STORE_DATABASES = 'databases';

const MAX_INLINE_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;

export interface LaylaAppMetadata {
  title: string;
  tagline?: string;
  description?: string;
  iconUri?: string;
  backgroundImgUri?: string;
}

export interface LaylaBundledFile {
  mime: string;
  bytes: Uint8Array;
}

export interface LaylaMiniAppBundle {
  packId: string;
  slug: string;
  metadata: LaylaAppMetadata;
  entryType: 'html' | 'url';
  entryPath: string;
  entryHtml: string;
  entryUrl?: string;
  iconDataUrl?: string;
  hasTaskJs?: boolean;
  files: Record<string, LaylaBundledFile>;
  updatedAt: string;
}

export type ParsedLaylaZipPackage = Omit<LaylaMiniAppBundle, 'packId' | 'updatedAt'>;

export interface LaylaPrivateFileRecord {
  key: string;
  packId: string;
  path: string;
  mime: string;
  bytes: Uint8Array;
  updatedAt: string;
}

export interface LaylaDbSnapshot {
  packId: string;
  tables: Record<string, unknown>;
  updatedAt: string;
}

export function guessLaylaAssetMime(filePath: string): string {
  const clean = filePath.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.html') || clean.endsWith('.htm')) return 'text/html';
  if (clean.endsWith('.js') || clean.endsWith('.mjs')) return 'application/javascript';
  if (clean.endsWith('.css')) return 'text/css';
  if (clean.endsWith('.json')) return 'application/json';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.mp3')) return 'audio/mpeg';
  if (clean.endsWith('.wav')) return 'audio/wav';
  if (clean.endsWith('.ogg')) return 'audio/ogg';
  if (clean.endsWith('.mp4')) return 'video/mp4';
  if (clean.endsWith('.webm')) return 'video/webm';
  if (clean.endsWith('.woff')) return 'font/woff';
  if (clean.endsWith('.woff2')) return 'font/woff2';
  if (clean.endsWith('.ttf')) return 'font/ttf';
  if (clean.endsWith('.wasm')) return 'application/wasm';
  if (clean.endsWith('.csv')) return 'text/csv';
  if (clean.endsWith('.txt') || clean.endsWith('.md')) return 'text/plain';
  return 'application/octet-stream';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary);
}

export function base64ToBytes(rawBase64: string): Uint8Array {
  const cleaned = rawBase64.replace(/^data:[^;,]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Strictly validates and normalizes a relative POSIX path inside a mini-app's sandbox.
 * Rejects NULs, backslashes, absolute paths, URL schemes, percent-encoded traversal, and `.` / `..` segments.
 */
export function normalizeMiniAppRelativePath(raw: string, allowEmpty = false): string {
  if (typeof raw !== 'string') {
    throw new Error('Invalid path: expected string.');
  }
  if (raw.includes('\0') || /%00/i.test(raw)) {
    throw new Error('Invalid path: NUL byte is not allowed.');
  }
  if (raw.includes('\\') || /%5c/i.test(raw)) {
    throw new Error('Invalid path: backslash is not allowed.');
  }
  const trimmed = raw.trim();
  if (allowEmpty && (trimmed === '' || trimmed === '.')) {
    return '';
  }
  if (!trimmed) {
    throw new Error('Invalid path: empty path is not allowed.');
  }
  if (trimmed.startsWith('/')) {
    throw new Error('Invalid path: absolute path is not allowed.');
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error('Invalid path: URI scheme is not allowed.');
  }
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    throw new Error('Invalid path: malformed percent encoding.');
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.startsWith('/')) {
    throw new Error('Invalid path: unsafe encoded character.');
  }
  const rawSegments = trimmed.split('/');
  const decodedSegments = decoded.split('/');
  for (const seg of [...rawSegments, ...decodedSegments]) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error('Invalid path: empty, "." or ".." path segment is not allowed.');
    }
  }
  return rawSegments.join('/');
}

function slugifyAppName(name: string): string {
  const ascii = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || 'layla-app';
}

function isAllowedExternalUrl(url: string): boolean {
  if (!url || !isSafeHttpUrl(url)) return false;
  try {
    const parsed = new URL(url);
    if (typeof window !== 'undefined' && window.location?.origin) {
      if (parsed.origin === window.location.origin) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function stripSingleRootPrefix(
  rawFiles: Record<string, Uint8Array>
): Record<string, Uint8Array> {
  const keys = Object.keys(rawFiles);
  if (keys.length === 0) return rawFiles;
  const firstSlash = keys[0].indexOf('/');
  if (firstSlash <= 0) return rawFiles;
  const prefix = keys[0].slice(0, firstSlash + 1);
  if (!keys.every((k) => k.startsWith(prefix))) {
    return rawFiles;
  }
  const hasRootEntry =
    keys.includes(`${prefix}app.json`) ||
    keys.includes(`${prefix}index.html`) ||
    keys.includes(`${prefix}index.htm`) ||
    keys.includes(`${prefix}index.url`);
  if (!hasRootEntry) return rawFiles;

  const stripped: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(rawFiles)) {
    const rest = k.slice(prefix.length);
    if (rest) stripped[rest] = v;
  }
  return stripped;
}

/**
 * Detects whether an unzipped archive is a Layla Mini-App (`.zip` with `app.json`, `index.url`, or Layla SDK HTML)
 * and parses its metadata, entry, and bundled assets. Returns `null` for standard KORA packs.
 */
export function detectAndParseLaylaZip(
  entries: Record<string, Uint8Array>,
  fallbackName: string
): ParsedLaylaZipPackage | null {
  const cleanRaw: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(entries)) {
    if (!k || k.endsWith('/') || k.startsWith('__MACOSX/')) continue;
    const normalizedKey = k.replace(/^\.\//, '');
    if (normalizedKey) cleanRaw[normalizedKey] = v;
  }

  if (Object.keys(cleanRaw).some((k) => /(^|\/)kora-pack\.json$/i.test(k))) {
    return null;
  }

  const normalizedFiles = stripSingleRootPrefix(cleanRaw);
  const fileKeys = Object.keys(normalizedFiles);
  if (fileKeys.length === 0) return null;

  const appJsonKey = fileKeys.find((k) => k.toLowerCase() === 'app.json');
  const indexUrlKey = fileKeys.find((k) => k.toLowerCase() === 'index.url');
  const indexHtmlKey =
    fileKeys.find((k) => k.toLowerCase() === 'index.html') ||
    fileKeys.find((k) => k.toLowerCase() === 'index.htm');

  let looksLikeLaylaHtml = false;
  let rawEntryHtml = '';
  if (indexHtmlKey) {
    rawEntryHtml = strFromU8(normalizedFiles[indexHtmlKey]);
    looksLikeLaylaHtml =
      /ReactNativeWebView|@layla-network\/sdk|window\.layla\b/i.test(rawEntryHtml);
  }

  if (!appJsonKey && !indexUrlKey && !looksLikeLaylaHtml) {
    return null;
  }

  let metadata: LaylaAppMetadata = {
    title: fallbackName || 'Layla Mini-App',
  };
  if (appJsonKey) {
    try {
      const parsed = JSON.parse(strFromU8(normalizedFiles[appJsonKey])) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        metadata = {
          title:
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim()
              : metadata.title,
          tagline: typeof parsed.tagline === 'string' ? parsed.tagline.trim() : undefined,
          description:
            typeof parsed.description === 'string' ? parsed.description.trim() : undefined,
          iconUri: typeof parsed.iconUri === 'string' ? parsed.iconUri.trim() : undefined,
          backgroundImgUri:
            typeof parsed.backgroundImgUri === 'string'
              ? parsed.backgroundImgUri.trim()
              : undefined,
        };
      }
    } catch {
      throw new Error('Layla app.json 구문이 올바르지 않습니다.');
    }
  }

  const files: Record<string, LaylaBundledFile> = {};
  for (const [k, bytes] of Object.entries(normalizedFiles)) {
    files[k] = {
      mime: guessLaylaAssetMime(k),
      bytes,
    };
  }

  let iconDataUrl: string | undefined;
  const iconCandidates = [
    metadata.iconUri?.replace(/^\.\//, ''),
    'icon.png',
    'icon.jpg',
    'icon.jpeg',
    'icon.webp',
    'icon.svg',
  ].filter((x): x is string => Boolean(x));

  for (const candidate of iconCandidates) {
    const matchedKey = fileKeys.find((k) => k.toLowerCase() === candidate.toLowerCase());
    if (matchedKey) {
      const iconBytes = normalizedFiles[matchedKey];
      if (iconBytes.byteLength > 0 && iconBytes.byteLength <= MAX_ICON_BYTES) {
        const mime = guessLaylaAssetMime(matchedKey);
        iconDataUrl = `data:${mime};base64,${bytesToBase64(iconBytes)}`;
        break;
      }
    }
  }

  const hasTaskJs = fileKeys.some((k) => k.toLowerCase() === 'task.js');
  const slug = slugifyAppName(metadata.title);

  if (indexUrlKey && !indexHtmlKey) {
    const firstLine = strFromU8(normalizedFiles[indexUrlKey])
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    const normalized = normalizeUrl(firstLine || '');
    if (!isAllowedExternalUrl(normalized)) {
      throw new Error('Layla index.url에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
    }
    return {
      slug,
      metadata,
      entryType: 'url',
      entryPath: indexUrlKey,
      entryHtml: '',
      entryUrl: normalized,
      iconDataUrl,
      hasTaskJs,
      files,
    };
  }

  if (!indexHtmlKey) {
    throw new Error('Layla 미니앱 ZIP 안에 index.html 또는 index.url이 없습니다.');
  }

  return {
    slug,
    metadata,
    entryType: 'html',
    entryPath: indexHtmlKey,
    entryHtml: rawEntryHtml,
    iconDataUrl,
    hasTaskJs,
    files,
  };
}

function resolveRelativeAssetPath(baseDir: string, rawRef: string): string {
  const cleaned = rawRef.split(/[?#]/)[0].trim().replace(/^\.\//, '');
  if (!baseDir) return cleaned;
  const parts = `${baseDir}/${cleaned}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function lookupBundledFile(
  files: Record<string, LaylaBundledFile>,
  baseDir: string,
  ref: string
): LaylaBundledFile | null {
  const trimmed = ref.trim();
  if (!trimmed || /^(https?:|data:|blob:|mailto:|javascript:|#)/i.test(trimmed)) {
    return null;
  }
  const resolved = resolveRelativeAssetPath(baseDir, trimmed);
  const direct =
    files[resolved] ||
    files[trimmed.replace(/^\//, '')] ||
    files[trimmed.replace(/^\.\//, '')];
  if (direct) return direct;
  const lowerResolved = resolved.toLowerCase();
  for (const [k, v] of Object.entries(files)) {
    if (k.toLowerCase() === lowerResolved) return v;
  }
  return null;
}

function inlineCssUrls(
  cssText: string,
  cssBaseDir: string,
  files: Record<string, LaylaBundledFile>
): string {
  return cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (match, quote: string, ref: string) => {
    const file = lookupBundledFile(files, cssBaseDir, ref);
    if (!file || file.bytes.byteLength > MAX_INLINE_ASSET_BYTES) return match;
    return `url(${quote}data:${file.mime};base64,${bytesToBase64(file.bytes)}${quote})`;
  });
}

/**
 * Builds a self-contained HTML `srcDoc` for a Layla mini-app, inlining bundled stylesheets, scripts,
 * and media up to 2 MiB per asset and injecting the `@layla-network/sdk` bootstrap into `<head>`.
 */
export function buildLaylaSandboxedSrcDoc(
  bundle: LaylaMiniAppBundle,
  bootstrapScript: string
): string {
  const baseDir = bundle.entryPath.includes('/')
    ? bundle.entryPath.slice(0, bundle.entryPath.lastIndexOf('/'))
    : '';
  let out = bundle.entryHtml || '<!doctype html><html><head></head><body></body></html>';

  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const file = lookupBundledFile(bundle.files, baseDir, hrefMatch[1]);
    if (!file || file.bytes.byteLength > MAX_INLINE_ASSET_BYTES) return match;
    const resolved = resolveRelativeAssetPath(baseDir, hrefMatch[1]);
    const cssBaseDir = resolved.includes('/') ? resolved.slice(0, resolved.lastIndexOf('/')) : '';
    const cssText = inlineCssUrls(strFromU8(file.bytes), cssBaseDir, bundle.files);
    return `<style>\n${cssText.replace(/<\/style>/gi, '<\\/style>')}\n</style>`;
  });

  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_match, attrs: string, css: string) => {
    return `<style${attrs}>${inlineCssUrls(css, baseDir, bundle.files)}</style>`;
  });

  out = out.replace(
    /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, pre: string, src: string, post: string) => {
      const file = lookupBundledFile(bundle.files, baseDir, src);
      if (!file || file.bytes.byteLength > MAX_INLINE_ASSET_BYTES) return match;
      const attrs = `${pre} ${post}`.replace(/\s+/g, ' ').trim();
      const safeCode = strFromU8(file.bytes).replace(/<\/script/gi, '<\\/script');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  out = out.replace(
    /(<(?:img|audio|video|source)\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
    (match, prefix: string, src: string, suffix: string) => {
      const file = lookupBundledFile(bundle.files, baseDir, src);
      if (!file || file.bytes.byteLength > MAX_INLINE_ASSET_BYTES) return match;
      return `${prefix}data:${file.mime};base64,${bytesToBase64(file.bytes)}${suffix}`;
    }
  );

  const safeBootstrap = bootstrapScript.replace(/<\/script/gi, '<\\/script');
  const bootstrapTag = `<script data-kora-layla-bootstrap="1">\n${safeBootstrap}\n</script>`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b([^>]*)>/i, `<head$1>\n${bootstrapTag}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b([^>]*)>/i, `<html$1>\n<head>${bootstrapTag}</head>`);
  } else {
    out = `${bootstrapTag}\n${out}`;
  }

  return out;
}

function openLaylaDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LAYLA_IDB_NAME, LAYLA_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'packId' });
      }
      if (!db.objectStoreNames.contains(STORE_PRIVATE_FILES)) {
        const store = db.createObjectStore(STORE_PRIVATE_FILES, { keyPath: 'key' });
        store.createIndex('by_pack', 'packId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_DATABASES)) {
        db.createObjectStore(STORE_DATABASES, { keyPath: 'packId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Layla 미니앱 저장소를 열 수 없습니다.'));
  });
}

export async function saveLaylaBundleToIdb(bundle: LaylaMiniAppBundle): Promise<void> {
  const db = await openLaylaDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLES, 'readwrite');
      tx.objectStore(STORE_BUNDLES).put(bundle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Layla 번들 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadLaylaBundleFromIdb(
  packId: string
): Promise<LaylaMiniAppBundle | null> {
  const db = await openLaylaDb();
  try {
    return await new Promise<LaylaMiniAppBundle | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLES, 'readonly');
      const req = tx.objectStore(STORE_BUNDLES).get(packId);
      req.onsuccess = () => resolve((req.result as LaylaMiniAppBundle) || null);
      req.onerror = () => reject(req.error || new Error('Layla 번들 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function deleteLaylaMiniAppData(packId: string): Promise<void> {
  const db = await openLaylaDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_BUNDLES, STORE_PRIVATE_FILES, STORE_DATABASES],
        'readwrite'
      );
      tx.objectStore(STORE_BUNDLES).delete(packId);
      tx.objectStore(STORE_DATABASES).delete(packId);
      const fileStore = tx.objectStore(STORE_PRIVATE_FILES);
      const idx = fileStore.index('by_pack');
      const cursorReq = idx.openCursor(IDBKeyRange.only(packId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Layla 미니앱 데이터 삭제 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadLaylaDbSnapshot(packId: string): Promise<LaylaDbSnapshot | null> {
  const db = await openLaylaDb();
  try {
    return await new Promise<LaylaDbSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE_DATABASES, 'readonly');
      const req = tx.objectStore(STORE_DATABASES).get(packId);
      req.onsuccess = () => resolve((req.result as LaylaDbSnapshot) || null);
      req.onerror = () => reject(req.error || new Error('Layla DB 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function saveLaylaDbSnapshot(
  packId: string,
  tables: Record<string, unknown>
): Promise<void> {
  const db = await openLaylaDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DATABASES, 'readwrite');
      tx.objectStore(STORE_DATABASES).put({
        packId,
        tables,
        updatedAt: new Date().toISOString(),
      } satisfies LaylaDbSnapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Layla DB 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function saveMiniAppPrivateFile(
  packId: string,
  filename: string,
  contentBase64: string,
  options?: { append?: boolean; share?: boolean }
): Promise<{ filename: string; success: boolean; size?: number; message?: string }> {
  const cleanPath = normalizeMiniAppRelativePath(filename, false);
  const incomingBytes = base64ToBytes(contentBase64);
  const key = `${packId}:${cleanPath}`;
  const mime = guessLaylaAssetMime(cleanPath);

  const db = await openLaylaDb();
  let finalBytes = incomingBytes;
  try {
    if (options?.append) {
      const existing = await new Promise<LaylaPrivateFileRecord | null>((resolve, reject) => {
        const tx = db.transaction(STORE_PRIVATE_FILES, 'readonly');
        const req = tx.objectStore(STORE_PRIVATE_FILES).get(key);
        req.onsuccess = () => resolve((req.result as LaylaPrivateFileRecord) || null);
        req.onerror = () => reject(req.error || new Error('기존 파일 읽기 실패'));
      });
      if (existing?.bytes) {
        const combined = new Uint8Array(existing.bytes.byteLength + incomingBytes.byteLength);
        combined.set(existing.bytes, 0);
        combined.set(incomingBytes, existing.bytes.byteLength);
        finalBytes = combined;
      }
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRIVATE_FILES, 'readwrite');
      tx.objectStore(STORE_PRIVATE_FILES).put({
        key,
        packId,
        path: cleanPath,
        mime,
        bytes: finalBytes,
        updatedAt: new Date().toISOString(),
      } satisfies LaylaPrivateFileRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('파일 저장 실패'));
    });
  } finally {
    db.close();
  }

  if (options?.share) {
    const basename = cleanPath.split('/').pop() || 'layla-file';
    const copyBytes = new Uint8Array(finalBytes.byteLength);
    copyBytes.set(finalBytes);
    await downloadBlobCrossPlatform(new Blob([copyBytes], { type: mime }), basename, 'KoraMiniApp');
  }

  return {
    filename: cleanPath,
    success: true,
    size: finalBytes.byteLength,
  };
}

export async function readMiniAppPrivateFile(
  packId: string,
  filename: string
): Promise<{ filename: string; content_base64: string | null; message?: string }> {
  const cleanPath = normalizeMiniAppRelativePath(filename, false);
  const key = `${packId}:${cleanPath}`;
  const db = await openLaylaDb();
  try {
    const record = await new Promise<LaylaPrivateFileRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PRIVATE_FILES, 'readonly');
      const req = tx.objectStore(STORE_PRIVATE_FILES).get(key);
      req.onsuccess = () => resolve((req.result as LaylaPrivateFileRecord) || null);
      req.onerror = () => reject(req.error || new Error('파일 읽기 실패'));
    });
    if (!record) {
      return {
        filename: cleanPath,
        content_base64: null,
        message: 'File not found',
      };
    }
    return {
      filename: cleanPath,
      content_base64: `data:${record.mime || 'application/octet-stream'};base64,${bytesToBase64(record.bytes)}`,
    };
  } finally {
    db.close();
  }
}

export async function listMiniAppPrivateDir(
  packId: string,
  dirPath: string
): Promise<Array<{ path: string; is_dir: boolean }>> {
  const cleanDir = normalizeMiniAppRelativePath(dirPath, true);
  const prefix = cleanDir ? `${cleanDir}/` : '';
  const db = await openLaylaDb();
  try {
    const records = await new Promise<LaylaPrivateFileRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PRIVATE_FILES, 'readonly');
      const idx = tx.objectStore(STORE_PRIVATE_FILES).index('by_pack');
      const req = idx.getAll(IDBKeyRange.only(packId));
      req.onsuccess = () => resolve((req.result as LaylaPrivateFileRecord[]) || []);
      req.onerror = () => reject(req.error || new Error('디렉터리 조회 실패'));
    });

    const entriesMap = new Map<string, boolean>();
    for (const rec of records) {
      if (!rec.path.startsWith(prefix)) continue;
      const rest = rec.path.slice(prefix.length);
      if (!rest) continue;
      const slashIdx = rest.indexOf('/');
      if (slashIdx >= 0) {
        const childDir = `${prefix}${rest.slice(0, slashIdx)}`;
        entriesMap.set(childDir, true);
      } else {
        const childFile = `${prefix}${rest}`;
        if (!entriesMap.has(childFile)) {
          entriesMap.set(childFile, false);
        }
      }
    }

    return Array.from(entriesMap.entries())
      .map(([path, is_dir]) => ({ path, is_dir }))
      .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.path.localeCompare(b.path));
  } finally {
    db.close();
  }
}

export async function deleteMiniAppPrivateFileOrDir(
  packId: string,
  targetPath: string
): Promise<void> {
  const cleanPath = normalizeMiniAppRelativePath(targetPath, false);
  const dirPrefix = `${cleanPath}/`;
  const db = await openLaylaDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRIVATE_FILES, 'readwrite');
      const store = tx.objectStore(STORE_PRIVATE_FILES);
      const idx = store.index('by_pack');
      const cursorReq = idx.openCursor(IDBKeyRange.only(packId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const rec = cursor.value as LaylaPrivateFileRecord;
        if (rec.path === cleanPath || rec.path.startsWith(dirPrefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('파일 삭제 실패'));
    });
  } finally {
    db.close();
  }
}

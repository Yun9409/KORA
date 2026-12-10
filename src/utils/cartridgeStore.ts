import { strFromU8, Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import type {
  CartridgeIconKey,
  KoraCartridge,
  KoraPackManifest,
} from '../types/cartridge';
import { isSafeHttpUrl, normalizeUrl } from './localBackends';

function isAllowedExternalEndpoint(url: string): boolean {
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
import { downloadBlobCrossPlatform } from './nativeFileDownload';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb';

const CARTRIDGES_STORAGE_KEY = 'kora_cartridges_registry_v1';
const PACK_IDB_NAME = 'kora_cartridge_blobs_v1';
const PACK_IDB_STORE = 'bundles';
const PACK_IDB_VERSION = 1;

export interface StoredWebAppBundle {
  packId: string;
  entryHtml: string;
  updatedAt: string;
}

// Ordered so every horizontal, vertical, and diagonal neighbor in both 2-col mobile & 3-col desktop grids
// maintains strong hue separation (>= 52°) while pairing semantically with its module icon.
export const BUILTIN_CARTRIDGES: KoraCartridge[] = [
  {
    id: 'pack-risu',
    name: 'RisuAI',
    subtitle: '캐릭터 채팅',
    version: 'builtin',
    author: 'RisuAI',
    kind: 'builtin_risu',
    icon: 'layers',
    accent: '#388BFF',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-group',
    name: '그룹 채팅',
    subtitle: '다중 캐릭터 대화',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_group',
    icon: 'users',
    accent: '#10DFA0',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-workshop',
    name: '캐릭터 공방',
    subtitle: '카드 · 로어북 · 세계관',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_workshop',
    icon: 'book',
    accent: '#FACC15',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-image',
    name: '통합 갤러리',
    subtitle: 'Nightmare · WebUI 결과물',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_image',
    icon: 'image',
    accent: '#FF4757',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-nightmare',
    name: 'Nightmare',
    subtitle: '로컬 이미지 생성',
    version: '1.6.358',
    author: 'Nightmare',
    kind: 'builtin_nightmare',
    icon: 'sparkles',
    accent: '#F238EC',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-ltm',
    name: '장기기억',
    subtitle: 'LTM 기억 그래프',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_ltm',
    icon: 'constellation',
    accent: '#7268FF',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-rpgmaker',
    name: '게임 플레이어',
    subtitle: 'MV · MZ · Tyrano · HTML5',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_rpgmaker',
    icon: 'gamepad',
    accent: '#78E028',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-webui',
    name: 'WebUI 브라우저',
    subtitle: 'ComfyUI · Forge 접속',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_webui',
    icon: 'globe',
    accent: '#0CD4F0',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-locale',
    name: '로케일',
    subtitle: '인코딩 · 문자 깨짐 복구',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_locale',
    icon: 'languages',
    accent: '#FF7024',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-chat',
    name: 'Lite Chat',
    subtitle: '1:1 빠른 채팅',
    version: 'builtin',
    author: 'Kora',
    kind: 'builtin_chat',
    icon: 'message',
    accent: '#F448A4',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
];

const LEGACY_BUILTIN_ORDER = [
  'pack-risu',
  'pack-nightmare',
  'pack-webui',
  'pack-image',
  'pack-workshop',
  'pack-group',
  'pack-ltm',
  'pack-rpgmaker',
  'pack-locale',
  'pack-chat',
];

function mergeCartridgesList(savedList: KoraCartridge[]): KoraCartridge[] {
  const savedBuiltins = savedList.filter((item) =>
    BUILTIN_CARTRIDGES.some((b) => b.id === item?.id)
  );
  const matchesLegacyOrder =
    savedBuiltins.length > 0 &&
    savedBuiltins.every((item, idx) => item.id === LEGACY_BUILTIN_ORDER[idx]);

  if (matchesLegacyOrder) {
    const mountedById = new Map<string, boolean>();
    for (const item of savedBuiltins) {
      mountedById.set(item.id, Boolean(item.mounted));
    }
    const upgraded: KoraCartridge[] = BUILTIN_CARTRIDGES.map((b) => ({
      ...b,
      mounted: mountedById.has(b.id) ? Boolean(mountedById.get(b.id)) : b.mounted,
    }));
    const seenCustom = new Set<string>(upgraded.map((u) => u.id));
    for (const item of savedList) {
      if (!item?.id || seenCustom.has(item.id)) continue;
      seenCustom.add(item.id);
      upgraded.push({ ...item, builtin: false });
    }
    return upgraded;
  }

  const merged: KoraCartridge[] = [];
  const seen = new Set<string>();
  for (const item of savedList) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const builtinDef = BUILTIN_CARTRIDGES.find((b) => b.id === item.id);
    if (builtinDef) {
      merged.push({
        ...builtinDef,
        mounted: Boolean(item.mounted),
      });
    } else {
      merged.push({
        ...item,
        builtin: false,
      });
    }
  }
  for (const b of BUILTIN_CARTRIDGES) {
    if (!seen.has(b.id)) {
      merged.push({ ...b });
    }
  }
  return merged;
}

export function loadCartridges(): KoraCartridge[] {
  try {
    const raw = localStorage.getItem(CARTRIDGES_STORAGE_KEY);
    if (!raw) return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
    }
    return mergeCartridgesList(parsed as KoraCartridge[]);
  } catch {
    return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
  }
}

export async function loadCartridgesAsync(): Promise<KoraCartridge[] | null> {
  const fromIdb = await idbGetValue<KoraCartridge[]>(PERSIST_KEYS.CARTRIDGES);
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    return mergeCartridgesList(fromIdb);
  }
  return null;
}

export function saveCartridges(list: KoraCartridge[]): void {
  schedulePersistedWrite(PERSIST_KEYS.CARTRIDGES, list, 60);
  try {
    localStorage.setItem(CARTRIDGES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // IndexedDB holds the unlimited primary copy
  }
}

function openPackDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PACK_IDB_NAME, PACK_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PACK_IDB_STORE)) {
        db.createObjectStore(PACK_IDB_STORE, { keyPath: 'packId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('팩 저장소를 열 수 없습니다.'));
  });
}

export async function saveWebAppBundleToIdb(packId: string, entryHtml: string): Promise<void> {
  const db = await openPackDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readwrite');
      tx.objectStore(PACK_IDB_STORE).put({
        packId,
        entryHtml,
        updatedAt: new Date().toISOString(),
      } satisfies StoredWebAppBundle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('팩 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadWebAppBundleFromIdb(packId: string): Promise<StoredWebAppBundle | null> {
  const db = await openPackDb();
  try {
    return await new Promise<StoredWebAppBundle | null>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readonly');
      const req = tx.objectStore(PACK_IDB_STORE).get(packId);
      req.onsuccess = () => resolve((req.result as StoredWebAppBundle) || null);
      req.onerror = () => reject(req.error || new Error('팩 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function deleteWebAppBundleFromIdb(packId: string): Promise<void> {
  const db = await openPackDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readwrite');
      tx.objectStore(PACK_IDB_STORE).delete(packId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('팩 삭제 실패'));
    });
  } finally {
    db.close();
  }
}

function guessMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function resolveRelativePath(baseDir: string, rel: string): string {
  const cleaned = rel.split(/[?#]/)[0].replace(/^\.\//, '');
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

/**
 * Inlines local relative `<script src>`, `<link rel="stylesheet" href>`, and `<img src>`
 * inside a `.zip` mini-app so it runs cleanly offline inside a sandboxed iframe (`srcDoc`).
 */
function inlineZipAssetsIntoHtml(
  html: string,
  entryPath: string,
  files: Record<string, Uint8Array>
): string {
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';
  const lookup = (ref: string): Uint8Array | null => {
    if (!ref || /^(https?:|data:|blob:|mailto:|#)/i.test(ref.trim())) return null;
    const resolved = resolveRelativePath(baseDir, ref.trim());
    return files[resolved] || files[ref.trim().replace(/^\//, '')] || null;
  };

  let out = html;

  // Inline local stylesheets regardless of rel/href attribute order
  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const data = lookup(hrefMatch[1]);
    if (!data) return match;
    return `<style>\n${strFromU8(data)}\n</style>`;
  });

  // Inline local scripts
  out = out.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, pre: string, src: string, post: string) => {
      const data = lookup(src);
      if (!data) return match;
      const attrs = `${pre} ${post}`.replace(/\s+/g, ' ').trim();
      const safeCode = strFromU8(data).replace(/<\/script>/gi, '<\\/script>');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  // Inline local images
  out = out.replace(
    /(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
    (match, prefix: string, src: string, suffix: string) => {
      const data = lookup(src);
      if (!data) return match;
      const mime = guessMime(src);
      return `${prefix}data:${mime};base64,${bytesToBase64(data)}${suffix}`;
    }
  );

  return out;
}

const VALID_ICONS: CartridgeIconKey[] = [
  'layers',
  'sparkles',
  'image',
  'message',
  'users',
  'constellation',
  'globe',
  'book',
  'box',
  'terminal',
  'wand',
  'gamepad',
  'languages',
];

function resolveSafeCustomPackId(rawId: unknown, prefix = 'pack-custom'): string {
  const candidate = typeof rawId === 'string' ? rawId.trim() : '';
  if (!candidate) return `${prefix}-${Date.now()}`;
  if (BUILTIN_CARTRIDGES.some((b) => b.id === candidate)) {
    throw new Error(`기본 내장 모듈 ID("${candidate}")는 덮어쓸 수 없습니다.`);
  }
  return candidate;
}

function sanitizeIcon(icon?: string): CartridgeIconKey {
  if (icon && VALID_ICONS.includes(icon as CartridgeIconKey)) {
    return icon as CartridgeIconKey;
  }
  return 'box';
}

function sanitizeAccent(accent?: string): string {
  if (accent && /^#[0-9a-fA-F]{6}$/.test(accent.trim())) {
    return accent.trim();
  }
  return '#3B9EFF';
}

export interface ImportedPackResult {
  cartridge: KoraCartridge;
  notice: string;
}

/**
 * Imports a local `.zip` or `.kpack.json` / `.json` cartridge file completely offline.
 */
export async function importCartridgeFile(file: File): Promise<ImportedPackResult> {
  const lowerName = file.name.toLowerCase();
  const baseName = file.name.replace(/\.(zip|kpack\.json|json)$/i, '').trim() || '커스텀 팩';

  if (lowerName.endsWith('.json')) {
    const text = await file.text();
    const manifest = JSON.parse(text) as Partial<KoraPackManifest>;
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('올바른 팩 JSON 형식이 아닙니다.');
    }

    const packId = resolveSafeCustomPackId(manifest.id, 'pack-custom');

    if (manifest.kind === 'custom_webapp' || typeof manifest.inlineHtml === 'string') {
      const html = (manifest.inlineHtml || '').trim();
      if (!html) {
        throw new Error('웹앱 팩에 실행할 HTML(inlineHtml)이 없습니다.');
      }
      await saveWebAppBundleToIdb(packId, html);
      const cartridge: KoraCartridge = {
        id: packId,
        name: (manifest.name || baseName).trim(),
        subtitle: (manifest.subtitle || '로컬 미니앱 팩').trim(),
        version: (manifest.version || '1.0').trim(),
        author: manifest.author?.trim() || '로컬',
        kind: 'custom_webapp',
        icon: sanitizeIcon(manifest.icon),
        accent: sanitizeAccent(manifest.accent),
        mounted: true,
        builtin: false,
        entryPath: 'index.html',
        createdAt: new Date().toISOString().slice(0, 10),
      };
      return { cartridge, notice: `"${cartridge.name}" 팩을 장착했습니다.` };
    }

    const normalizedEndpoint = normalizeUrl(manifest.endpointUrl || '');
    if (!isAllowedExternalEndpoint(normalizedEndpoint)) {
      throw new Error('엔드포인트 팩에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
    }

    const cartridge: KoraCartridge = {
      id: packId,
      name: (manifest.name || baseName).trim(),
      subtitle: (manifest.subtitle || normalizedEndpoint.replace(/^https?:\/\//, '')).trim(),
      version: (manifest.version || '1.0').trim(),
      author: manifest.author?.trim() || '로컬',
      kind: 'custom_endpoint',
      icon: sanitizeIcon(manifest.icon || 'globe'),
      accent: sanitizeAccent(manifest.accent || '#10B981'),
      mounted: true,
      builtin: false,
      endpointUrl: normalizedEndpoint,
      openInNativeBrowser: manifest.openInNativeBrowser ?? true,
      desktopMode: manifest.desktopMode ?? true,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    return { cartridge, notice: `"${cartridge.name}" WebUI 팩을 장착했습니다.` };
  }

  if (lowerName.endsWith('.zip')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const MAX_CART_ENTRIES = 1000;
    const MAX_CART_BYTES = 100 * 1024 * 1024;
    const SLICE_BYTES = 1024;
    const entries: Record<string, Uint8Array> = {};
    let entryCount = 0;
    let totalBytes = 0;
    const unzipper = new Unzip((zf) => {
      entryCount += 1;
      if (entryCount > MAX_CART_ENTRIES) {
        throw new Error('카트리지 ZIP 항목 수가 허용 한도(1000개)를 초과했습니다.');
      }
      if (typeof zf.originalSize === 'number' && totalBytes + zf.originalSize > MAX_CART_BYTES) {
        throw new Error('카트리지 ZIP 압축 해제 크기가 허용 한도(100MB)를 초과했습니다.');
      }
      const chunks: Uint8Array[] = [];
      let len = 0;
      zf.ondata = (err, chunk, final) => {
        if (err) throw err;
        if (chunk && chunk.length > 0) {
          totalBytes += chunk.length;
          if (totalBytes > MAX_CART_BYTES) {
            throw new Error('카트리지 ZIP 압축 해제 크기가 허용 한도(100MB)를 초과했습니다.');
          }
          chunks.push(chunk);
          len += chunk.length;
        }
        if (final) {
          const merged = new Uint8Array(len);
          let pos = 0;
          for (const c of chunks) {
            merged.set(c, pos);
            pos += c.length;
          }
          entries[zf.name] = merged;
        }
      };
      zf.start();
    });
    unzipper.register(UnzipPassThrough);
    unzipper.register(UnzipInflate);
    for (let off = 0; off < bytes.length; off += SLICE_BYTES) {
      const end = Math.min(off + SLICE_BYTES, bytes.length);
      unzipper.push(bytes.subarray(off, end), end >= bytes.length);
    }
    if (bytes.length === 0) {
      unzipper.push(bytes, true);
    }
    const fileKeys = Object.keys(entries).filter((k) => !k.endsWith('/') && !k.startsWith('__MACOSX/'));
    if (fileKeys.length === 0) {
      throw new Error('압축 파일 안에 유효한 파일이 없습니다.');
    }

    const manifestKey = fileKeys.find((k) => /(^|\/)kora-pack\.json$/i.test(k));
    let manifest: Partial<KoraPackManifest> = {};
    if (manifestKey) {
      try {
        manifest = JSON.parse(strFromU8(entries[manifestKey])) as Partial<KoraPackManifest>;
      } catch {
        throw new Error('kora-pack.json 구문이 올바르지 않습니다.');
      }
    }

    const packId = resolveSafeCustomPackId(manifest.id, 'pack-zip');

    // If the zip manifest explicitly declares a custom endpoint pack without HTML
    if (manifest.kind === 'custom_endpoint' && manifest.endpointUrl) {
      const normalized = normalizeUrl(manifest.endpointUrl);
      if (!isAllowedExternalEndpoint(normalized)) {
        throw new Error('엔드포인트 팩에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
      }
      const cartridge: KoraCartridge = {
        id: packId,
        name: (manifest.name || baseName).trim(),
        subtitle: (manifest.subtitle || normalized.replace(/^https?:\/\//, '')).trim(),
        version: (manifest.version || '1.0').trim(),
        author: manifest.author?.trim() || '로컬',
        kind: 'custom_endpoint',
        icon: sanitizeIcon(manifest.icon || 'globe'),
        accent: sanitizeAccent(manifest.accent || '#10B981'),
        mounted: true,
        builtin: false,
        endpointUrl: normalized,
        openInNativeBrowser: manifest.openInNativeBrowser ?? true,
        desktopMode: manifest.desktopMode ?? true,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      return { cartridge, notice: `"${cartridge.name}" 팩을 장착했습니다.` };
    }

    const preferredEntry = manifest.entry?.replace(/^\.\//, '');
    const htmlKey =
      (preferredEntry && fileKeys.find((k) => k === preferredEntry || k.endsWith(`/${preferredEntry}`))) ||
      fileKeys.find((k) => /(^|\/)index\.html?$/i.test(k)) ||
      fileKeys.find((k) => /\.html?$/i.test(k));

    if (!htmlKey) {
      throw new Error('ZIP 팩 안에 index.html 또는 HTML 진입 파일이 없습니다.');
    }

    const rawHtml = strFromU8(entries[htmlKey]);
    const inlinedHtml = inlineZipAssetsIntoHtml(rawHtml, htmlKey, entries);
    await saveWebAppBundleToIdb(packId, inlinedHtml);

    const cartridge: KoraCartridge = {
      id: packId,
      name: (manifest.name || baseName).trim(),
      subtitle: (manifest.subtitle || '로컬 ZIP 미니앱').trim(),
      version: (manifest.version || '1.0').trim(),
      author: manifest.author?.trim() || '로컬',
      kind: 'custom_webapp',
      icon: sanitizeIcon(manifest.icon || 'box'),
      accent: sanitizeAccent(manifest.accent || '#3B9EFF'),
      mounted: true,
      builtin: false,
      entryPath: htmlKey,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    return { cartridge, notice: `"${cartridge.name}" ZIP 팩을 장착했습니다.` };
  }

  throw new Error('.zip 또는 .kpack.json / .json 팩 파일만 불러올 수 있습니다.');
}

/**
 * Exports a custom cartridge as a portable `.kpack.json` file for offline sharing.
 */
export async function exportCartridgeToFile(pack: KoraCartridge): Promise<void> {
  const manifest: KoraPackManifest = {
    schema: 'kora-pack-v1',
    id: pack.id,
    name: pack.name,
    subtitle: pack.subtitle,
    version: pack.version,
    author: pack.author,
    kind: pack.kind === 'custom_webapp' ? 'custom_webapp' : 'custom_endpoint',
    icon: pack.icon,
    accent: pack.accent,
    ...(pack.endpointUrl ? { endpointUrl: pack.endpointUrl } : {}),
    ...(typeof pack.openInNativeBrowser === 'boolean'
      ? { openInNativeBrowser: pack.openInNativeBrowser }
      : {}),
    ...(typeof pack.desktopMode === 'boolean' ? { desktopMode: pack.desktopMode } : {}),
  };

  if (pack.kind === 'custom_webapp') {
    const bundle = await loadWebAppBundleFromIdb(pack.id);
    if (bundle?.entryHtml) {
      manifest.inlineHtml = bundle.entryHtml;
    }
  }

  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  const safeName = pack.name.replace(/[^\w가-힣-]+/g, '_').slice(0, 40) || 'kora-pack';
  await downloadBlobCrossPlatform(blob, `${safeName}.kpack.json`, 'KoraStudio');
}

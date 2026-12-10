import { inflateSync, unzipSync } from 'fflate';
import type {
  EngineSettings,
  LocaleProfile,
  LocalModel,
  RpgMakerEngine,
  RpgMakerGameEntry,
  RpgMakerPlayerPrefs,
  RpgMakerScreenTranslationBox,
} from '../types/studio';
import { sendLocalLlmChat, sendVisionLlmPrompt } from './localBackends';
import {
  isMmprojModelFile,
  resolveMmprojPathForModel,
  runWithLocalLlmLifecycle,
} from './onDeviceLifecycle';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb';

const WEB_FS_DB_NAME = 'kora_rpgmaker_web_v1';
const WEB_FS_DB_VERSION = 1;
const WEB_FS_STORE = 'files';
export const MAX_GAME_IMPORT_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
const MAX_ASAR_HEADER_BYTES = 256 * 1024 * 1024; // 256 MB JSON header cap

export function getEngineBadgeLabel(engine: RpgMakerEngine): string {
  switch (engine) {
    case 'MZ':
      return 'RPG Maker MZ';
    case 'MV':
      return 'RPG Maker MV';
    case 'TYRANO':
      return 'TyranoScript';
    case 'UNITY':
      return 'Unity WebGL';
    case 'GODOT':
      return 'Godot Web';
    case 'RENPY':
      return "Ren'Py Web";
    case 'TWINE':
      return 'Twine HTML';
    case 'CONSTRUCT':
      return 'Construct HTML5';
    case 'GAMEMAKER':
      return 'GameMaker HTML5';
    case 'HTML5':
      return 'HTML5 (Electron/NW.js)';
    case 'WIN_UNITY':
      return 'Unity PC (.exe)';
    case 'WIN_UNREAL':
      return 'Unreal PC (.exe)';
    case 'WIN_RGSS':
      return 'RPG Maker XP/VX/Ace';
    case 'WIN_KIRIKIRI':
      return 'Kirikiri / KAG';
    case 'WIN_WOLF':
      return 'Wolf RPG';
    case 'WIN_RENPY':
      return "Ren'Py PC (.exe)";
    case 'WIN_EXE':
      return 'Windows PC (.exe)';
    default:
      return 'RPG Maker MV';
  }
}
const IDB_TX_MAX_FILES = 20;
const IDB_TX_MAX_BYTES = 16 * 1024 * 1024; // 16 MB per IndexedDB transaction to prevent IPC/RAM spikes

interface WebGameFileRecord {
  key: string; // `${gameId}::${lowerRelPath}`
  gameId: string;
  relPath: string;
  lowerPath: string;
  mime: string;
  blob: Blob;
}

export const DEFAULT_RPGMAKER_PREFS: RpgMakerPlayerPrefs = {
  showGamepad: true,
  gamepadOpacity: 0.72,
  fitMode: 'contain',
  speed: 1,
  muted: false,
  aiTranslate: false,
  translateTargetLang: 'auto',
  translationEngine: 'auto',
  translationLocalModelId: '',
  translationMmprojModelId: '',
  fallbackToLocalOnRefusal: true,
};

let webFsDbPromise: Promise<IDBDatabase> | null = null;

function openWebFsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB를 사용할 수 없습니다.'));
  }
  if (webFsDbPromise) return webFsDbPromise;
  webFsDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(WEB_FS_DB_NAME, WEB_FS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WEB_FS_STORE)) {
        const store = db.createObjectStore(WEB_FS_STORE, { keyPath: 'key' });
        store.createIndex('by_game', 'gameId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        webFsDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        webFsDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      webFsDbPromise = null;
      reject(req.error || new Error('RPG Maker 웹 저장소 열기 실패'));
    };
  });
  return webFsDbPromise;
}

export function guessRpgMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.otf')) return 'font/otf';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.cur')) return 'image/x-icon';
  if (
    lower.endsWith('.unityweb') ||
    lower.endsWith('.data') ||
    lower.endsWith('.pck') ||
    lower.endsWith('.mem') ||
    lower.endsWith('.gb') ||
    lower.endsWith('.gbc') ||
    lower.endsWith('.rpa') ||
    lower.endsWith('.rpgmvp') ||
    lower.endsWith('.rpgmvo') ||
    lower.endsWith('.rpgmvm') ||
    lower.endsWith('.png_') ||
    lower.endsWith('.ogg_') ||
    lower.endsWith('.m4a_')
  ) {
    return 'application/octet-stream';
  }
  if (lower.endsWith('.ks') || lower.endsWith('.tjs') || lower.endsWith('.txt') || lower.endsWith('.csv')) {
    return 'text/plain';
  }
  return 'application/octet-stream';
}

export async function loadRpgMakerLibrary(): Promise<RpgMakerGameEntry[]> {
  const saved = await idbGetValue<RpgMakerGameEntry[]>(PERSIST_KEYS.RPGMAKER_LIBRARY);
  return Array.isArray(saved) ? saved : [];
}

export function saveRpgMakerLibrary(games: RpgMakerGameEntry[]): void {
  schedulePersistedWrite(PERSIST_KEYS.RPGMAKER_LIBRARY, games, 60);
}

export async function loadRpgMakerPrefs(): Promise<RpgMakerPlayerPrefs> {
  const saved = await idbGetValue<Partial<RpgMakerPlayerPrefs>>(PERSIST_KEYS.RPGMAKER_PREFS);
  return {
    ...DEFAULT_RPGMAKER_PREFS,
    ...(saved || {}),
  };
}

export function saveRpgMakerPrefs(prefs: RpgMakerPlayerPrefs): void {
  schedulePersistedWrite(PERSIST_KEYS.RPGMAKER_PREFS, prefs, 60);
}

interface RawGameFile {
  relPath: string;
  blob: Blob;
  mime: string;
}

function normalizeSlashPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

interface AsarNode {
  files?: Record<string, AsarNode>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
}

/**
 * Unpacks an Electron `app.asar` archive (used by packaged TyranoBuilder / HTML5 PC .exe builds)
 * using zero-copy Blob.slice() so archives up to 5 GB never hit the 2 GB ArrayBuffer limit.
 */
async function extractAsarEntriesFromBlob(
  asarBlob: Blob,
  basePrefix: string
): Promise<Array<{ path: string; blob: Blob }>> {
  if (asarBlob.size < 16) return [];
  const headBuf = await asarBlob.slice(0, 16).arrayBuffer();
  const dv = new DataView(headBuf);
  const headerSizeField = dv.getUint32(4, true);
  const jsonLen = dv.getUint32(12, true);
  if (jsonLen === 0 || jsonLen > MAX_ASAR_HEADER_BYTES || 16 + jsonLen > asarBlob.size) {
    return [];
  }
  const baseOffset = 8 + headerSizeField;
  if (baseOffset > asarBlob.size) return [];

  let root: AsarNode;
  try {
    const jsonBuf = await asarBlob.slice(16, 16 + jsonLen).arrayBuffer();
    const headerJson = new TextDecoder('utf-8').decode(new Uint8Array(jsonBuf));
    root = JSON.parse(headerJson) as AsarNode;
  } catch {
    return [];
  }

  const out: Array<{ path: string; blob: Blob }> = [];
  const walk = (node: AsarNode, prefix: string) => {
    if (!node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walk(child, rel);
      } else if (!child.unpacked && typeof child.size === 'number' && child.offset !== undefined) {
        const offsetNum = Number(child.offset);
        const start = baseOffset + offsetNum;
        const end = start + child.size;
        if (
          Number.isFinite(offsetNum) &&
          offsetNum >= 0 &&
          child.size >= 0 &&
          start >= baseOffset &&
          end >= start &&
          end <= asarBlob.size
        ) {
          const fullPath = normalizeSlashPath(`${basePrefix}${rel}`);
          out.push({
            path: fullPath,
            blob: asarBlob.slice(start, end, guessRpgMime(fullPath)),
          });
        }
      }
    }
  };
  walk(root, '');
  return out;
}

async function expandElectronAsarIfNeeded(
  entries: Array<{ path: string; blob: Blob }>
): Promise<Array<{ path: string; blob: Blob }>> {
  const asarEntry = entries.find((e) => /(^|\/)app\.asar$/i.test(e.path));
  if (!asarEntry) return entries;
  try {
    const prefix = asarEntry.path.slice(0, asarEntry.path.length - 'app.asar'.length) + 'app_asar/';
    const unpacked = await extractAsarEntriesFromBlob(asarEntry.blob, prefix);
    if (unpacked.length === 0) return entries;

    // Also include sibling app.asar.unpacked/* files if present
    const unpackedDirPrefix = asarEntry.path.toLowerCase() + '.unpacked/';
    const extras: Array<{ path: string; blob: Blob }> = [];
    for (const e of entries) {
      if (e.path.toLowerCase().startsWith(unpackedDirPrefix)) {
        const tail = e.path.slice(unpackedDirPrefix.length);
        extras.push({ path: normalizeSlashPath(`${prefix}${tail}`), blob: e.blob });
      }
    }
    return [...entries, ...unpacked, ...extras];
  } catch {
    return entries;
  }
}

function detectRootAndEngine(
  entries: Array<{ path: string }>
): { rootPrefix: string; engine: RpgMakerEngine; entryFile?: string } | null {
  const lowerSet = new Set(entries.map((e) => e.path.toLowerCase()));
  const indexCandidates = entries
    .map((e) => e.path)
    .filter((p) => /(^|\/)index\.html?$/i.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  // Pass 1: Specific known engines (MZ, MV, TyranoScript/TyranoBuilder, Unity WebGL, Godot, Ren'Py, Construct, GameMaker)
  for (const idxPath of indexCandidates) {
    const prefix = idxPath.replace(/[^/]+$/i, '');
    const lp = prefix.toLowerCase();
    const prefixFiles = Array.from(lowerSet).filter((p) => p.startsWith(lp));
    if (lowerSet.has(`${lp}js/rmmz_core.js`)) {
      return { rootPrefix: prefix, engine: 'MZ' };
    }
    if (lowerSet.has(`${lp}js/rpg_core.js`)) {
      return { rootPrefix: prefix, engine: 'MV' };
    }
    if (lowerSet.has(`${lp}data/system.json`) && lowerSet.has(`${lp}js/main.js`)) {
      const hasLibs = prefixFiles.some((p) => p.startsWith(`${lp}js/libs/`));
      return { rootPrefix: prefix, engine: hasLibs ? 'MV' : 'MZ' };
    }
    if (
      lowerSet.has(`${lp}tyrano/tyrano.js`) ||
      lowerSet.has(`${lp}tyrano/libs.js`) ||
      lowerSet.has(`${lp}data/system/config.tjs`) ||
      prefixFiles.some((p) => p.startsWith(`${lp}tyrano/`))
    ) {
      return { rootPrefix: prefix, engine: 'TYRANO' };
    }
    if (
      prefixFiles.some(
        (p) =>
          p.startsWith(`${lp}build/`) &&
          /\.(?:loader\.js|framework\.js(?:\.gz|\.br)?|wasm(?:\.gz|\.br)?|data(?:\.gz|\.br)?|unityweb)$/i.test(p)
      ) ||
      prefixFiles.some((p) => p.startsWith(`${lp}templatedata/`))
    ) {
      return { rootPrefix: prefix, engine: 'UNITY' };
    }
    if (prefixFiles.some((p) => p.slice(lp.length).indexOf('/') === -1 && p.endsWith('.pck'))) {
      return { rootPrefix: prefix, engine: 'GODOT' };
    }
    if (
      lowerSet.has(`${lp}renpy-pre.js`) ||
      lowerSet.has(`${lp}renpy.wasm`) ||
      lowerSet.has(`${lp}renpy.js`)
    ) {
      return { rootPrefix: prefix, engine: 'RENPY' };
    }
    if (
      lowerSet.has(`${lp}c3runtime.js`) ||
      lowerSet.has(`${lp}c2runtime.js`) ||
      lowerSet.has(`${lp}scripts/c3runtime.js`) ||
      lowerSet.has(`${lp}scripts/c3main.js`)
    ) {
      return { rootPrefix: prefix, engine: 'CONSTRUCT' };
    }
    if (prefixFiles.some((p) => p.startsWith(`${lp}html5game/`))) {
      return { rootPrefix: prefix, engine: 'GAMEMAKER' };
    }
  }

  // Pass 2: Generic NW.js / Electron / GDevelop / GB Studio / Canvas HTML5 game builds
  for (const idxPath of indexCandidates) {
    const prefix = idxPath.replace(/[^/]+$/i, '');
    const lp = prefix.toLowerCase();
    const looksPackaged =
      lowerSet.has(`${lp}package.json`) ||
      /(^|\/)(resources\/app|app_asar|www)\/$/i.test(lp) ||
      Array.from(lowerSet).some(
        (p) =>
          p.startsWith(`${lp}data/`) ||
          p.startsWith(`${lp}js/`) ||
          p.startsWith(`${lp}assets/`) ||
          p.startsWith(`${lp}scripts/`) ||
          p.startsWith(`${lp}rom/`) ||
          p.startsWith(`${lp}engine/`) ||
          p.startsWith(`${lp}media/`) ||
          p.startsWith(`${lp}images/`)
      );
    if (looksPackaged) {
      return { rootPrefix: prefix, engine: 'HTML5' };
    }
  }

  // Pass 3: Standalone HTML file (e.g. Twine .html or single-file HTML5 build)
  const standaloneHtmls = entries
    .map((e) => e.path)
    .filter((p) => {
      const base = (p.split('/').pop() || '').toLowerCase();
      return (
        /\.(html?)$/i.test(base) &&
        !/^(readme|manual|licenses?|changelog|credits)\./i.test(base)
      );
    })
    .sort((a, b) => a.split('/').length - b.split('/').length);
  if (standaloneHtmls.length > 0) {
    const pick = standaloneHtmls[0];
    const slash = pick.lastIndexOf('/');
    const prefix = slash >= 0 ? pick.slice(0, slash + 1) : '';
    const entryFile = slash >= 0 ? pick.slice(slash + 1) : pick;
    return { rootPrefix: prefix, engine: 'HTML5', entryFile };
  }

  return null;
}

async function blobToSmallCoverDataUrl(blob: Blob): Promise<string> {
  try {
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objUrl;
      });
      const maxDim = 420;
      const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.8);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return '';
  }
}

async function requestWebStoragePersistenceOnce(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // non-fatal
  }
}

async function putWebGameFilesBatch(
  db: IDBDatabase,
  gameId: string,
  batch: RawGameFile[]
): Promise<void> {
  if (batch.length === 0) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(WEB_FS_STORE, 'readwrite');
    const store = tx.objectStore(WEB_FS_STORE);
    for (const f of batch) {
      const lowerPath = f.relPath.toLowerCase();
      store.put({
        key: `${gameId}::${lowerPath}`,
        gameId,
        relPath: f.relPath,
        lowerPath,
        mime: f.mime,
        blob: f.blob,
      } satisfies WebGameFileRecord);
    }
    tx.oncomplete = () => resolve();
    tx.onabort = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(
          new Error(
            '브라우저 저장 공간이 부족합니다. 기기 여유 공간을 확보하거나 Android 앱의 [폴더 추가]를 사용해 주세요.'
          )
        );
        return;
      }
      reject(err || new Error('게임 파일 저장이 중단되었습니다.'));
    };
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(
          new Error(
            '브라우저 저장 공간이 부족합니다. 기기 여유 공간을 확보하거나 Android 앱의 [폴더 추가]를 사용해 주세요.'
          )
        );
        return;
      }
      reject(err || new Error('게임 파일 저장 실패'));
    };
  });
}

async function persistWebGameFiles(
  gameId: string,
  files: RawGameFile[]
): Promise<void> {
  await requestWebStoragePersistenceOnce();
  const db = await openWebFsDb();
  let offset = 0;
  while (offset < files.length) {
    const batch: RawGameFile[] = [];
    let batchBytes = 0;
    while (offset < files.length && batch.length < IDB_TX_MAX_FILES) {
      const nextFile = files[offset];
      const nextSize = nextFile.blob.size || 0;
      if (batch.length > 0 && batchBytes + nextSize > IDB_TX_MAX_BYTES) {
        break;
      }
      batch.push(nextFile);
      batchBytes += nextSize;
      offset++;
      if (nextSize >= IDB_TX_MAX_BYTES) {
        break;
      }
    }
    await putWebGameFilesBatch(db, gameId, batch);
  }
}

async function finalizeWebGameImport(
  rawEntries: Array<{ path: string; blob: Blob }>,
  fallbackTitle: string
): Promise<RpgMakerGameEntry> {
  const entries = await expandElectronAsarIfNeeded(rawEntries);
  const detected = detectRootAndEngine(entries);
  if (!detected) {
    throw new Error(
      '지원되는 웹/WASM 게임을 찾지 못했습니다. (RPG Maker MV/MZ, Unity WebGL, Godot, Ren\'Py, Tyrano, Twine, Construct, GameMaker, HTML5 게임 폴더/ZIP을 선택해 주세요)'
    );
  }

  const { rootPrefix, entryFile } = detected;
  let engine = detected.engine;
  const gameFiles: RawGameFile[] = [];
  const lowerMap = new Map<string, Blob>();

  const hasPathPrefix = (path: string, prefix: string): boolean =>
    !prefix || path.toLowerCase().startsWith(prefix.toLowerCase());

  for (const item of entries) {
    if (!hasPathPrefix(item.path, rootPrefix)) continue;
    const relPath = item.path.slice(rootPrefix.length);
    if (!relPath || relPath.endsWith('/')) continue;
    const lowerRel = relPath.toLowerCase();
    const normalizedRel =
      entryFile && lowerRel === entryFile.toLowerCase() && !lowerMap.has('index.html')
        ? 'index.html'
        : relPath;
    const mime = guessRpgMime(normalizedRel);
    const typedBlob =
      item.blob.type === mime ? item.blob : new Blob([item.blob], { type: mime });
    gameFiles.push({ relPath: normalizedRel, blob: typedBlob, mime });
    lowerMap.set(normalizedRel.toLowerCase(), typedBlob);
  }

  // Also keep non-binary sibling files next to www/ (e.g. lng.txt, package.json, config.ini)
  if (/(^|\/)www\/$/i.test(rootPrefix)) {
    const outerPrefix = rootPrefix.slice(0, rootPrefix.length - 'www/'.length);
    for (const item of entries) {
      if (!hasPathPrefix(item.path, outerPrefix) || hasPathPrefix(item.path, rootPrefix)) continue;
      const outerRel = item.path.slice(outerPrefix.length);
      if (!outerRel || outerRel.endsWith('/')) continue;
      if (/\.(exe|dll|pak|bin|dat|so|dylib|node|ico|pdb)$/i.test(outerRel)) continue;
      const lowerOuter = outerRel.toLowerCase();
      if (lowerMap.has(lowerOuter)) continue;
      const mime = guessRpgMime(outerRel);
      const typedBlob =
        item.blob.type === mime ? item.blob : new Blob([item.blob], { type: mime });
      gameFiles.push({ relPath: outerRel, blob: typedBlob, mime });
      lowerMap.set(lowerOuter, typedBlob);
    }
  }

  let title = fallbackTitle.trim();
  let locale = '';
  let title1Name = '';

  if (engine === 'MV' || engine === 'MZ') {
    const systemBlob = lowerMap.get('data/system.json');
    if (systemBlob) {
      try {
        let text = await systemBlob.text();
        if (text.startsWith('\uFEFF')) text = text.slice(1);
        const parsed = JSON.parse(text) as {
          gameTitle?: string;
          locale?: string;
          title1Name?: string;
        };
        if (parsed.gameTitle?.trim()) title = parsed.gameTitle.trim();
        if (parsed.locale?.trim()) locale = parsed.locale.trim();
        if (parsed.title1Name?.trim()) title1Name = parsed.title1Name.trim();
      } catch {
        // keep fallback title
      }
    }
  } else {
    // Refine engine from index.html snippet (Unity/Godot/Ren'Py/Twine)
    const idxBlob = lowerMap.get('index.html');
    if (idxBlob && engine === 'HTML5') {
      try {
        const htmlSnippet = await idxBlob.slice(0, 65536).text();
        if (htmlSnippet.includes('createUnityInstance') || htmlSnippet.includes('UnityLoader')) {
          engine = 'UNITY';
        } else if (htmlSnippet.includes('new Engine(') || htmlSnippet.includes('GODOT_CONFIG')) {
          engine = 'GODOT';
        } else if (/renpy/i.test(htmlSnippet)) {
          engine = 'RENPY';
        } else if (/<tw-storydata/i.test(htmlSnippet)) {
          engine = 'TWINE';
        }
      } catch {
        // ignore
      }
    }
    // Twine <tw-storydata name="..."> title extraction
    if (idxBlob && engine === 'TWINE') {
      try {
        const htmlSnippet = await idxBlob.slice(0, 32768).text();
        const tm = htmlSnippet.match(/<tw-storydata[^>]+name=["']([^"']+)["']/i);
        if (tm && tm[1] && tm[1].trim()) title = tm[1].trim();
      } catch {
        // ignore
      }
    }
    // TyranoScript Config.tjs title extraction
    const configTjs = lowerMap.get('data/system/config.tjs');
    if (configTjs) {
      try {
        const tjs = await configTjs.text();
        const m = tjs.match(/System\.title\s*=\s*["']([^"']+)["']/i);
        if (m && m[1] && m[1].trim()) {
          title = m[1].trim();
        }
      } catch {
        // ignore
      }
    }
    // Fallback: index.html <title> or package.json productName/name
    if (!title || title === fallbackTitle.trim()) {
      if (idxBlob) {
        try {
          const htmlText = await idxBlob.slice(0, 32768).text();
          const tm = htmlText.match(/<title[^>]*>([^<]+)<\/title>/i);
          if (
            tm &&
            tm[1] &&
            tm[1].trim() &&
            !/^(loading|tyranoscript|ren'py web|unity webgl player)$/i.test(tm[1].trim())
          ) {
            title = tm[1].trim();
          }
        } catch {
          // ignore
        }
      }
    }
    const pkgBlob = lowerMap.get('package.json');
    if (pkgBlob && (!title || title === fallbackTitle.trim())) {
      try {
        const pkg = JSON.parse(await pkgBlob.text()) as { productName?: string; name?: string };
        const t = (pkg.productName || pkg.name || '').trim();
        if (t) title = t;
      } catch {
        // ignore
      }
    }
  }

  if (!title) {
    const engineNames: Partial<Record<RpgMakerEngine, string>> = {
      MV: 'RPG Maker MV 게임',
      MZ: 'RPG Maker MZ 게임',
      TYRANO: 'TyranoScript 게임',
      UNITY: 'Unity WebGL 게임',
      GODOT: 'Godot Web 게임',
      RENPY: "Ren'Py Web 게임",
      TWINE: 'Twine 인터랙티브 픽션',
      CONSTRUCT: 'Construct HTML5 게임',
      GAMEMAKER: 'GameMaker HTML5 게임',
      HTML5: 'HTML5 게임',
    };
    title = engineNames[engine] || '웹 게임';
  }

  let coverDataUrl = '';
  if (title1Name) {
    for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
      const b = lowerMap.get(`img/titles1/${title1Name.toLowerCase()}${ext}`);
      if (b) {
        coverDataUrl = await blobToSmallCoverDataUrl(b);
        if (coverDataUrl) break;
      }
    }
  }
  if (!coverDataUrl) {
    const coverPrefixes =
      engine === 'TYRANO'
        ? ['data/bgimage/title', 'data/bgimage/', 'data/image/title', 'data/image/', 'tyrano/images/system/']
        : ['img/titles1/', 'data/bgimage/', 'assets/', 'images/'];
    for (const pref of coverPrefixes) {
      for (const [k, b] of lowerMap.entries()) {
        if (k.startsWith(pref) && /\.(png|webp|jpg|jpeg)$/i.test(k)) {
          coverDataUrl = await blobToSmallCoverDataUrl(b);
          if (coverDataUrl) break;
        }
      }
      if (coverDataUrl) break;
    }
  }
  if (!coverDataUrl) {
    const iconBlob =
      lowerMap.get('icon/icon.png') ||
      lowerMap.get('icons/icon-512.png') ||
      lowerMap.get('icons/icon-256.png') ||
      lowerMap.get('templatedata/unity-logo-dark.png') ||
      lowerMap.get('web-presplash.jpg') ||
      lowerMap.get('web-presplash.png') ||
      lowerMap.get('web-icon.png') ||
      lowerMap.get('icon.png');
    if (iconBlob) {
      coverDataUrl = await blobToSmallCoverDataUrl(iconBlob);
    }
  }

  const gameId = `rmweb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await persistWebGameFiles(gameId, gameFiles);

  return {
    id: gameId,
    title,
    engine,
    locale,
    source: 'web_idb',
    coverDataUrl,
    addedAt: Date.now(),
    exists: true,
  };
}

function decodeZipEntryName(rawNameBytes: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) {
    return new TextDecoder('utf-8').decode(rawNameBytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(rawNameBytes);
  } catch {
    for (const enc of ['shift-jis', 'euc-kr', 'gbk', 'big5']) {
      try {
        return new TextDecoder(enc, { fatal: true }).decode(rawNameBytes);
      } catch {
        // try next legacy codepage
      }
    }
    return new TextDecoder('utf-8').decode(rawNameBytes);
  }
}

function readUint64AsSafeNumber(dv: DataView, offset: number): number {
  const lo = dv.getUint32(offset, true);
  const hi = dv.getUint32(offset + 4, true);
  return hi * 4294967296 + lo;
}

interface StreamingZipCdEntry {
  path: string;
  method: number;
  compSize: number;
  uncompSize: number;
  localHeaderOffset: number;
}

async function parseZipCentralDirectoryFromFile(file: File): Promise<StreamingZipCdEntry[] | null> {
  const fileSize = file.size;
  if (fileSize < 22) return null;

  const tailLen = Math.min(fileSize, 65558);
  const tailStart = fileSize - tailLen;
  const tailBuf = await file.slice(tailStart, fileSize).arrayBuffer();
  const tailView = new DataView(tailBuf);

  let eocdRel = -1;
  let fallbackEocdRel = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      const commentLen = tailView.getUint16(i + 20, true);
      if (i + 22 + commentLen === tailLen) {
        eocdRel = i;
        break;
      }
      if (fallbackEocdRel < 0) {
        const candSize = tailView.getUint32(i + 12, true);
        const candOffset = tailView.getUint32(i + 16, true);
        if (
          candSize === 0xffffffff ||
          candOffset === 0xffffffff ||
          (candSize > 0 && candOffset + candSize <= fileSize)
        ) {
          fallbackEocdRel = i;
        }
      }
    }
  }
  if (eocdRel < 0) eocdRel = fallbackEocdRel;
  if (eocdRel < 0) return null;

  let cdSize = tailView.getUint32(eocdRel + 12, true);
  let cdOffset = tailView.getUint32(eocdRel + 16, true);

  // Check for ZIP64 End of Central Directory Locator right before EOCD (or scan nearby)
  let locatorRel = eocdRel - 20;
  if (locatorRel < 0 || tailView.getUint32(locatorRel, true) !== 0x07064b50) {
    locatorRel = -1;
    for (let i = Math.min(eocdRel - 20, tailLen - 20); i >= 0; i--) {
      if (tailView.getUint32(i, true) === 0x07064b50) {
        locatorRel = i;
        break;
      }
    }
  }
  if (locatorRel >= 0) {
    const zip64EocdOffset = readUint64AsSafeNumber(tailView, locatorRel + 8);
    if (zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= fileSize) {
      const z64Buf = await file.slice(zip64EocdOffset, zip64EocdOffset + 56).arrayBuffer();
      const z64View = new DataView(z64Buf);
      if (z64View.getUint32(0, true) === 0x06064b50) {
        cdSize = readUint64AsSafeNumber(z64View, 40);
        cdOffset = readUint64AsSafeNumber(z64View, 48);
      }
    }
  }

  if (cdOffset < 0 || cdSize <= 0 || cdOffset + cdSize > fileSize || cdSize > 256 * 1024 * 1024) {
    return null;
  }

  const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdBytes = new Uint8Array(cdBuf);
  const cdView = new DataView(cdBuf);

  const entries: StreamingZipCdEntry[] = [];
  let pos = 0;
  // Do NOT cap at 16-bit EOCD totalEntries (which wraps at 65,535 in large multi-GB games!)
  while (pos + 46 <= cdBytes.byteLength) {
    if (cdView.getUint32(pos, true) !== 0x02014b50) break;
    const flags = cdView.getUint16(pos + 8, true);
    const method = cdView.getUint16(pos + 10, true);
    let compSize = cdView.getUint32(pos + 20, true);
    let uncompSize = cdView.getUint32(pos + 24, true);
    const nameLen = cdView.getUint16(pos + 28, true);
    const extraLen = cdView.getUint16(pos + 30, true);
    const commentLen = cdView.getUint16(pos + 32, true);
    let localHeaderOffset = cdView.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const extraStart = nameStart + nameLen;
    const nextPos = extraStart + extraLen + commentLen;
    if (nextPos > cdBytes.byteLength) break;

    if (
      compSize === 0xffffffff ||
      uncompSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      let ex = extraStart;
      const exEnd = extraStart + extraLen;
      while (ex + 4 <= exEnd) {
        const headerId = cdView.getUint16(ex, true);
        const dataLen = cdView.getUint16(ex + 2, true);
        const dataPos = ex + 4;
        if (dataPos + dataLen > exEnd) break;
        if (headerId === 0x0001) {
          let cursor = dataPos;
          if (uncompSize === 0xffffffff && cursor + 8 <= dataPos + dataLen) {
            uncompSize = readUint64AsSafeNumber(cdView, cursor);
            cursor += 8;
          }
          if (compSize === 0xffffffff && cursor + 8 <= dataPos + dataLen) {
            compSize = readUint64AsSafeNumber(cdView, cursor);
            cursor += 8;
          }
          if (localHeaderOffset === 0xffffffff && cursor + 8 <= dataPos + dataLen) {
            localHeaderOffset = readUint64AsSafeNumber(cdView, cursor);
          }
          break;
        }
        ex = dataPos + dataLen;
      }
    }

    const rawName = decodeZipEntryName(
      cdBytes.subarray(nameStart, extraStart),
      (flags & 0x0800) !== 0
    );
    const path = normalizeSlashPath(rawName);
    if (path && !path.endsWith('/') && !path.startsWith('__MACOSX/')) {
      entries.push({ path, method, compSize, uncompSize, localHeaderOffset });
    }
    pos = nextPos;
  }

  return entries.length > 0 ? entries : null;
}

async function decompressRawDeflateSliceToBlob(
  compressedSlice: Blob,
  mime: string
): Promise<Blob> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = compressedSlice
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const rawBlob = await new Response(stream).blob();
    return rawBlob.type === mime ? rawBlob : rawBlob.slice(0, rawBlob.size, mime);
  }
  const compBytes = new Uint8Array(await compressedSlice.arrayBuffer());
  const out = inflateSync(compBytes);
  const copy = new Uint8Array(out.byteLength);
  copy.set(out);
  return new Blob([copy], { type: mime });
}

async function extractSingleZipEntryBlob(
  file: File,
  item: StreamingZipCdEntry,
  mime: string
): Promise<Blob | null> {
  if (item.localHeaderOffset + 30 > file.size) return null;
  const lfhBuf = await file
    .slice(item.localHeaderOffset, item.localHeaderOffset + 30)
    .arrayBuffer();
  const lfhView = new DataView(lfhBuf);
  if (lfhView.getUint32(0, true) !== 0x04034b50) return null;
  const lfhNameLen = lfhView.getUint16(26, true);
  const lfhExtraLen = lfhView.getUint16(28, true);
  const dataStart = item.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
  const dataEnd = dataStart + item.compSize;
  if (dataEnd > file.size) return null;

  if (item.uncompSize === 0 && item.compSize === 0) {
    return new Blob([], { type: mime });
  }
  if (item.method === 0) {
    return file.slice(dataStart, dataStart + item.uncompSize, mime);
  }
  if (item.method === 8) {
    return await decompressRawDeflateSliceToBlob(file.slice(dataStart, dataEnd), mime);
  }
  throw new Error(`지원하지 않는 ZIP 압축 방식(method ${item.method}): ${item.path}`);
}

export async function importWebRpgMakerFolder(
  fileList: FileList
): Promise<RpgMakerGameEntry> {
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error('선택된 파일이 없습니다.');
  }
  let totalBytes = 0;
  for (const file of files) {
    totalBytes += file.size || 0;
  }
  if (totalBytes > MAX_GAME_IMPORT_BYTES) {
    const sizeGb = (totalBytes / (1024 * 1024 * 1024)).toFixed(2);
    throw new Error(
      `게임 폴더 용량(${sizeGb} GB)이 최대 허용 용량(5 GB)을 초과했습니다.`
    );
  }
  const entries = files.map((file) => {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return {
      path: normalizeSlashPath(rawRel),
      blob: file,
    };
  });
  const firstSegment = entries[0]?.path.split('/')[0] || 'RPG Maker 게임';
  return await finalizeWebGameImport(entries, firstSegment);
}

export async function importWebRpgMakerZip(file: File): Promise<RpgMakerGameEntry> {
  if (file.size > MAX_GAME_IMPORT_BYTES) {
    const sizeGb = (file.size / (1024 * 1024 * 1024)).toFixed(2);
    throw new Error(
      `게임 ZIP 용량(${sizeGb} GB)이 최대 허용 용량(5 GB)을 초과했습니다.`
    );
  }

  // Detect non-ZIP archives (.7z / .rar) early for clear guidance
  if (file.size >= 8) {
    const sigBytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (
      sigBytes[0] === 0x37 &&
      sigBytes[1] === 0x7a &&
      sigBytes[2] === 0xbc &&
      sigBytes[3] === 0xaf &&
      sigBytes[4] === 0x27 &&
      sigBytes[5] === 0x1c
    ) {
      throw new Error(
        '7z 압축 파일은 직접 해제를 지원하지 않습니다. 압축을 풀어 [폴더 추가]로 등록하거나 .zip으로 다시 압축해 주세요.'
      );
    }
    if (
      sigBytes[0] === 0x52 &&
      sigBytes[1] === 0x61 &&
      sigBytes[2] === 0x72 &&
      sigBytes[3] === 0x21
    ) {
      throw new Error(
        'RAR 압축 파일은 직접 해제를 지원하지 않습니다. 압축을 풀어 [폴더 추가]로 등록하거나 .zip으로 다시 압축해 주세요.'
      );
    }
  }

  const fallbackTitle = file.name.replace(/\.zip$/i, '') || 'RPG Maker 게임';
  const cdEntries = await parseZipCentralDirectoryFromFile(file);

  if (cdEntries && cdEntries.length > 0) {
    const hasPackedAsar = cdEntries.some((e) => /(^|\/)app\.asar$/i.test(e.path));
    const detectedDirect = detectRootAndEngine(cdEntries);
    const shouldPreferAsar = hasPackedAsar && Boolean(detectedDirect?.entryFile);

    // Fast low-RAM streaming path: stream-decompress one entry at a time straight into IndexedDB batches
    // so 2.9 GB ~ 5 GB DEFLATE ZIPs never accumulate gigabytes of in-memory Blobs!
    if (detectedDirect && !shouldPreferAsar) {
      const { rootPrefix, entryFile } = detectedDirect;
      let engine = detectedDirect.engine;
      const isWwwRoot = /(^|\/)www\/$/i.test(rootPrefix);
      const outerPrefix = isWwwRoot
        ? rootPrefix.slice(0, rootPrefix.length - 'www/'.length)
        : '';

      const gameId = `rmweb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await requestWebStoragePersistenceOnce();
      const db = await openWebFsDb();

      const metaBlobs = new Map<string, Blob>();
      const writtenLower = new Set<string>();
      let batch: RawGameFile[] = [];
      let batchBytes = 0;

      const isMetaCandidate = (lowerRel: string): boolean =>
        lowerRel === 'index.html' ||
        lowerRel === 'data/system.json' ||
        lowerRel === 'data/system/config.tjs' ||
        lowerRel === 'package.json' ||
        lowerRel === 'icon/icon.png' ||
        lowerRel === 'icons/icon-512.png' ||
        lowerRel === 'icons/icon-256.png' ||
        lowerRel === 'templatedata/unity-logo-dark.png' ||
        lowerRel === 'web-presplash.jpg' ||
        lowerRel === 'web-presplash.png' ||
        lowerRel === 'web-icon.png' ||
        lowerRel === 'icon.png' ||
        (/^(img\/titles1\/|data\/bgimage\/|data\/image\/title|tyrano\/images\/system\/)/.test(lowerRel) &&
          /\.(png|webp|jpg|jpeg)$/i.test(lowerRel));

      try {
        const hasPrefixInsensitive = (path: string, prefix: string): boolean =>
          !prefix || path.toLowerCase().startsWith(prefix.toLowerCase());
        for (const item of cdEntries) {
          let normalizedRel = '';
          if (hasPrefixInsensitive(item.path, rootPrefix)) {
            const relPath = item.path.slice(rootPrefix.length);
            if (!relPath || relPath.endsWith('/')) continue;
            const lowerRel = relPath.toLowerCase();
            normalizedRel =
              entryFile && lowerRel === entryFile.toLowerCase() && !writtenLower.has('index.html')
                ? 'index.html'
                : relPath;
          } else if (isWwwRoot && hasPrefixInsensitive(item.path, outerPrefix)) {
            const outerRel = item.path.slice(outerPrefix.length);
            if (!outerRel || outerRel.endsWith('/')) continue;
            if (/\.(exe|dll|pak|bin|dat|so|dylib|node|ico|pdb)$/i.test(outerRel)) continue;
            if (writtenLower.has(outerRel.toLowerCase())) continue;
            normalizedRel = outerRel;
          } else {
            continue;
          }

          const lowerNorm = normalizedRel.toLowerCase();
          if (writtenLower.has(lowerNorm)) continue;
          const mime = guessRpgMime(normalizedRel);
          const blob = await extractSingleZipEntryBlob(file, item, mime);
          if (!blob) continue;

          writtenLower.add(lowerNorm);
          if (isMetaCandidate(lowerNorm) && metaBlobs.size < 40 && blob.size <= 16 * 1024 * 1024) {
            metaBlobs.set(lowerNorm, blob);
          }

          const nextSize = blob.size || 0;
          if (batch.length > 0 && (batch.length >= IDB_TX_MAX_FILES || batchBytes + nextSize > IDB_TX_MAX_BYTES)) {
            await putWebGameFilesBatch(db, gameId, batch);
            batch = [];
            batchBytes = 0;
          }
          batch.push({ relPath: normalizedRel, blob, mime });
          batchBytes += nextSize;
          if (nextSize >= IDB_TX_MAX_BYTES || batch.length >= IDB_TX_MAX_FILES) {
            await putWebGameFilesBatch(db, gameId, batch);
            batch = [];
            batchBytes = 0;
          }
        }
        if (batch.length > 0) {
          await putWebGameFilesBatch(db, gameId, batch);
          batch = [];
          batchBytes = 0;
        }
      } catch (err) {
        await deleteWebRpgMakerGame(gameId);
        throw err;
      }

      let title = fallbackTitle.trim();
      let locale = '';
      let title1Name = '';

      if (engine === 'MV' || engine === 'MZ') {
        const systemBlob = metaBlobs.get('data/system.json');
        if (systemBlob) {
          try {
            let text = await systemBlob.text();
            if (text.startsWith('\uFEFF')) text = text.slice(1);
            const parsed = JSON.parse(text) as {
              gameTitle?: string;
              locale?: string;
              title1Name?: string;
            };
            if (parsed.gameTitle?.trim()) title = parsed.gameTitle.trim();
            if (parsed.locale?.trim()) locale = parsed.locale.trim();
            if (parsed.title1Name?.trim()) title1Name = parsed.title1Name.trim();
          } catch {
            // keep fallback
          }
        }
      } else {
        const idxBlob = metaBlobs.get('index.html');
        if (idxBlob && engine === 'HTML5') {
          try {
            const htmlSnippet = await idxBlob.slice(0, 65536).text();
            if (htmlSnippet.includes('createUnityInstance') || htmlSnippet.includes('UnityLoader')) {
              engine = 'UNITY';
            } else if (htmlSnippet.includes('new Engine(') || htmlSnippet.includes('GODOT_CONFIG')) {
              engine = 'GODOT';
            } else if (/renpy/i.test(htmlSnippet)) {
              engine = 'RENPY';
            } else if (/<tw-storydata/i.test(htmlSnippet)) {
              engine = 'TWINE';
            }
          } catch {
            // ignore
          }
        }
        if (idxBlob && engine === 'TWINE') {
          try {
            const htmlSnippet = await idxBlob.slice(0, 32768).text();
            const tm = htmlSnippet.match(/<tw-storydata[^>]+name=["']([^"']+)["']/i);
            if (tm && tm[1] && tm[1].trim()) title = tm[1].trim();
          } catch {
            // ignore
          }
        }
        const configTjs = metaBlobs.get('data/system/config.tjs');
        if (configTjs) {
          try {
            const tjs = await configTjs.text();
            const m = tjs.match(/System\.title\s*=\s*["']([^"']+)["']/i);
            if (m && m[1] && m[1].trim()) title = m[1].trim();
          } catch {
            // ignore
          }
        }
        if (idxBlob && (!title || title === fallbackTitle.trim())) {
          try {
            const htmlText = await idxBlob.slice(0, 32768).text();
            const tm = htmlText.match(/<title[^>]*>([^<]+)<\/title>/i);
            if (
              tm &&
              tm[1] &&
              tm[1].trim() &&
              !/^(loading|tyranoscript|ren'py web|unity webgl player)$/i.test(tm[1].trim())
            ) {
              title = tm[1].trim();
            }
          } catch {
            // ignore
          }
        }
        const pkgBlob = metaBlobs.get('package.json');
        if (pkgBlob && (!title || title === fallbackTitle.trim())) {
          try {
            const pkg = JSON.parse(await pkgBlob.text()) as { productName?: string; name?: string };
            const t = (pkg.productName || pkg.name || '').trim();
            if (t) title = t;
          } catch {
            // ignore
          }
        }
      }

      if (!title) title = '웹 게임';

      let coverDataUrl = '';
      if (title1Name) {
        for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
          const b = metaBlobs.get(`img/titles1/${title1Name.toLowerCase()}${ext}`);
          if (b) {
            coverDataUrl = await blobToSmallCoverDataUrl(b);
            if (coverDataUrl) break;
          }
        }
      }
      if (!coverDataUrl) {
        for (const [k, b] of metaBlobs.entries()) {
          if (/\.(png|webp|jpg|jpeg)$/i.test(k)) {
            coverDataUrl = await blobToSmallCoverDataUrl(b);
            if (coverDataUrl) break;
          }
        }
      }

      return {
        id: gameId,
        title,
        engine,
        locale,
        source: 'web_idb',
        coverDataUrl,
        addedAt: Date.now(),
        exists: true,
      };
    }

    // Electron `app.asar` inside ZIP: extract ONLY `app.asar` + `app.asar.unpacked/` entries (zero wasted extraction)
    const asarItem = cdEntries.find((e) => /(^|\/)app\.asar$/i.test(e.path));
    if (asarItem) {
      const asarBlob = await extractSingleZipEntryBlob(file, asarItem, 'application/octet-stream');
      if (asarBlob) {
        const unpackedPrefix = `${asarItem.path}.unpacked/`.toLowerCase();
        const asarOnlyEntries: Array<{ path: string; blob: Blob }> = [
          { path: asarItem.path, blob: asarBlob },
        ];
        for (const item of cdEntries) {
          if (item.path.toLowerCase().startsWith(unpackedPrefix)) {
            const b = await extractSingleZipEntryBlob(file, item, guessRpgMime(item.path));
            if (b) asarOnlyEntries.push({ path: item.path, blob: b });
          }
        }
        return await finalizeWebGameImport(asarOnlyEntries, fallbackTitle);
      }
    }

    throw new Error(
      '지원되는 웹/WASM 게임을 찾지 못했습니다. (RPG Maker MV/MZ, Unity WebGL, Godot, Ren\'Py, Tyrano, Twine, Construct, GameMaker, HTML5 게임 폴더/ZIP을 선택해 주세요)'
    );
  }

  // Fallback for small non-standard ZIPs without a parseable Central Directory
  if (file.size > 512 * 1024 * 1024) {
    throw new Error(
      '대용량 ZIP의 중앙 디렉터리(ZIP64)를 읽을 수 없습니다. 표준 ZIP으로 다시 압축하거나 압축을 풀어 [폴더 추가]를 사용해 주세요.'
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const unzipped = unzipSync(bytes);
  const entries: Array<{ path: string; blob: Blob }> = [];
  for (const [rawName, u8] of Object.entries(unzipped)) {
    const path = normalizeSlashPath(rawName);
    if (!path || path.endsWith('/')) continue;
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    entries.push({
      path,
      blob: new Blob([copy], { type: guessRpgMime(path) }),
    });
  }
  return await finalizeWebGameImport(entries, fallbackTitle);
}

export async function deleteWebRpgMakerGame(gameId: string): Promise<void> {
  try {
    const db = await openWebFsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WEB_FS_STORE, 'readwrite');
      const store = tx.objectStore(WEB_FS_STORE);
      const index = store.index('by_game');
      const req = index.openCursor(IDBKeyRange.only(gameId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cleanup error
  }
}

export interface WebVirtualRunnerSession {
  srcUrl: string;
  readAsset: (relPath: string) => Promise<{ buffer: ArrayBuffer; mimeType: string } | null>;
  revoke: () => void;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

function normalizeVirtualAssetKey(raw: string): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  try {
    s = decodeURIComponent(s);
  } catch {
    // ignore malformed URI
  }
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s);
    } catch {
      // ignore
    }
  }
  if (typeof s.normalize === 'function') {
    try {
      s = s.normalize('NFC');
    } catch {
      // ignore
    }
  }
  return s
    .split('?')[0]
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

/**
 * Builds a self-contained Blob-URL virtual runner for browser/desktop preview
 * so RPG Maker MV/MZ games imported via folder/ZIP run without a native Android interceptor.
 */
export async function createWebVirtualRunner(
  gameId: string,
  localeProfile?: LocaleProfile | null,
  engine?: RpgMakerEngine
): Promise<WebVirtualRunnerSession> {
  const db = await openWebFsDb();
  const blobUrls: string[] = [];
  const assetMap: Record<string, string> = {};
  const assetBlobs: Record<string, Blob> = {};
  const rpcAssetSet: Record<string, 1> = {};
  const inlineSmallLimit = 512 * 1024;
  const inlineTextLimit = 4 * 1024 * 1024;

  const cssRecords: WebGameFileRecord[] = [];
  const inlineCandidates: WebGameFileRecord[] = [];

  // Stream records via cursor instead of index.getAll() so 2 GB - 5 GB games never exceed Chromium's IDB IPC limit
  const { indexRecord, recordCount } = await new Promise<{
    indexRecord: WebGameFileRecord | null;
    recordCount: number;
  }>((resolve, reject) => {
    let foundIndex: WebGameFileRecord | null = null;
    let count = 0;
    const tx = db.transaction(WEB_FS_STORE, 'readonly');
    const index = tx.objectStore(WEB_FS_STORE).index('by_game');
    const req = index.openCursor(IDBKeyRange.only(gameId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const rec = cursor.value as WebGameFileRecord;
      count++;
      if (rec.lowerPath === 'index.html') {
        foundIndex = rec;
      } else if (rec.lowerPath.endsWith('.css')) {
        cssRecords.push(rec);
        assetBlobs[rec.lowerPath] = rec.blob;
      } else {
        assetBlobs[rec.lowerPath] = rec.blob;
        const nfcKey = rec.lowerPath.normalize('NFC');
        if (nfcKey !== rec.lowerPath) {
          assetBlobs[nfcKey] = rec.blob;
        }
        const isTextAsset = /\.(?:js|mjs|json|txt|xml|svg)$/i.test(rec.lowerPath);
        const maxInline = isTextAsset ? inlineTextLimit : inlineSmallLimit;
        if (rec.blob.size <= maxInline) {
          inlineCandidates.push(rec);
        } else {
          rpcAssetSet[rec.lowerPath] = 1;
          if (nfcKey !== rec.lowerPath) {
            rpcAssetSet[nfcKey] = 1;
          }
        }
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve({ indexRecord: foundIndex, recordCount: count });
    tx.onerror = () => reject(tx.error || new Error('게임 파일 로드 실패'));
    tx.onabort = () => reject(tx.error || new Error('게임 파일 로드 중단'));
  });

  if (recordCount === 0) {
    throw new Error('저장된 게임 파일을 찾을 수 없습니다. 게임을 다시 가져와 주세요.');
  }

  for (const rec of inlineCandidates) {
    try {
      const dataUrl = await blobToDataUrl(rec.blob);
      assetMap[rec.lowerPath] = dataUrl;
      const nfcKey = rec.lowerPath.normalize('NFC');
      if (nfcKey !== rec.lowerPath) {
        assetMap[nfcKey] = dataUrl;
      }
    } catch {
      rpcAssetSet[rec.lowerPath] = 1;
    }
  }

  // Rewrite url(...) references inside CSS files (e.g. fonts/gamefont.css) to Data URLs
  const resolveCssRelPath = (baseDir: string, relRef: string): string => {
    const stack = baseDir.split('/').filter(Boolean);
    for (const seg of relRef.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return stack.join('/').toLowerCase();
  };
  for (const cssRec of cssRecords) {
    let cssText = await cssRec.blob.text();
    const cssDir = cssRec.lowerPath.includes('/')
      ? cssRec.lowerPath.slice(0, cssRec.lowerPath.lastIndexOf('/') + 1)
      : '';
    cssText = cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, quote, ref) => {
      const cleaned = String(ref || '').trim();
      if (!cleaned || /^(data:|blob:|https?:|\/)/i.test(cleaned)) return full;
      const cleanNoQuery = cleaned.split('?')[0].split('#')[0];
      const joined = resolveCssRelPath(cssDir, cleanNoQuery);
      const fallbackRoot = resolveCssRelPath('', cleanNoQuery);
      const target = assetMap[joined] || assetMap[fallbackRoot];
      return target ? `url(${quote}${target}${quote})` : full;
    });
    const cssDataUrl = await blobToDataUrl(new Blob([cssText], { type: 'text/css' }));
    assetMap[cssRec.lowerPath] = cssDataUrl;
  }

  if (!indexRecord) {
    throw new Error('index.html 파일을 찾을 수 없습니다.');
  }

  let html = await indexRecord.blob.text();

  // Rewrite direct <script src="..."> and <link href="..."> attributes in index.html
  html = html.replace(
    /(<(?:script|link|img)[^>]+?(?:src|href)=["'])([^"']+)(["'])/gi,
    (full: string, prefix: string, ref: string, suffix: string) => {
      const cleanRef = String(ref || '').trim().split('?')[0].split('#')[0];
      if (!cleanRef || /^(data:|blob:|https?:|\/)/i.test(cleanRef)) return full;
      const norm = normalizeSlashPath(cleanRef.replace(/^\.\//, '')).toLowerCase();
      const mapped = assetMap[norm];
      return mapped ? `${prefix}${mapped}${suffix}` : full;
    }
  );

  // Fetch /kora-rpgmaker-bridge.js text so it runs even inside a blob: document
  let bridgeCode = '';
  try {
    const res = await fetch('/kora-rpgmaker-bridge.js');
    if (res.ok) bridgeCode = await res.text();
  } catch {
    // fallback silently
  }

  const initialSaves: Record<string, string> = {};
  const saveStoragePrefix = `kora_web_rpg_save_${gameId}:`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(saveStoragePrefix)) {
          const val = window.localStorage.getItem(k);
          if (typeof val === 'string') {
            initialSaves[k.slice(saveStoragePrefix.length)] = val;
          }
        }
      }
    }
  } catch {
    // ignore storage read errors
  }

  const parentOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const virtualResolverScript = `<script>
(function(){
  window.__KORA_PARENT_ORIGIN__ = ${JSON.stringify(parentOrigin)};
  window.__KORA_RPG_GAME_ID__ = ${JSON.stringify(gameId)};
  window.__KORA_GAME_ENGINE__ = ${JSON.stringify(engine || 'MV')};
  window.__KORA_LOCALE_PROFILE__ = ${JSON.stringify(localeProfile || null)};
  var ASSET_MAP = ${JSON.stringify(assetMap)};
  var RPC_ASSETS = ${JSON.stringify(rpcAssetSet)};
  var INITIAL_SAVES = ${JSON.stringify(initialSaves)};

  // In-memory localStorage shim for opaque 'null' sandbox iframe (persisted via parent postMessage)
  (function installOpaqueStorageShim() {
    var needsShim = false;
    try {
      var testLs = window.localStorage;
      void (testLs && testLs.length);
    } catch (_) {
      needsShim = true;
    }
    if (!needsShim) return;
    var mem = Object.create(null);
    var initKeys = Object.keys(INITIAL_SAVES || {});
    for (var i = 0; i < initKeys.length; i++) {
      mem[initKeys[i]] = String(INITIAL_SAVES[initKeys[i]]);
    }
    function syncParentStorage(op, key, value) {
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            { __koraRpgBridge: true, type: 'kora-rpg-web-storage', op: op, key: key, value: value },
            window.__KORA_PARENT_ORIGIN__ || '*'
          );
        }
      } catch (_) {}
    }
    var memStorage = {
      get length() { return Object.keys(mem).length; },
      key: function (idx) {
        var ks = Object.keys(mem);
        return (idx >= 0 && idx < ks.length) ? ks[idx] : null;
      },
      getItem: function (k) {
        var sk = String(k);
        return Object.prototype.hasOwnProperty.call(mem, sk) ? mem[sk] : null;
      },
      setItem: function (k, v) {
        var sk = String(k);
        var sv = String(v);
        mem[sk] = sv;
        syncParentStorage('set', sk, sv);
      },
      removeItem: function (k) {
        var sk = String(k);
        delete mem[sk];
        syncParentStorage('remove', sk);
      },
      clear: function () {
        mem = Object.create(null);
        syncParentStorage('clear');
      }
    };
    try {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get: function () { return memStorage; }
      });
    } catch (_) {}
    try {
      if (typeof Storage !== 'undefined' && Storage.prototype) {
        var rawMemMethods = {
          getItem: memStorage.getItem,
          setItem: memStorage.setItem,
          removeItem: memStorage.removeItem,
          key: memStorage.key,
          clear: memStorage.clear
        };
        var wrapProto = function (name) {
          var orig = Storage.prototype[name];
          Storage.prototype[name] = function () {
            if (this === memStorage) return rawMemMethods[name].apply(memStorage, arguments);
            return orig.apply(this, arguments);
          };
        };
        wrapProto('getItem');
        wrapProto('setItem');
        wrapProto('removeItem');
        wrapProto('key');
        wrapProto('clear');
        var lenDesc = Object.getOwnPropertyDescriptor(Storage.prototype, 'length');
        if (lenDesc && lenDesc.get) {
          Object.defineProperty(Storage.prototype, 'length', {
            configurable: true,
            get: function () {
              if (this === memStorage) return Object.keys(mem).length;
              return lenDesc.get.call(this);
            }
          });
        }
      }
    } catch (_) {}
  })();

  var rpcCache = Object.create(null);
  var rpcInflight = Object.create(null);
  var rpcPending = Object.create(null);
  var rpcSeq = 1;
  window.addEventListener('message', function (ev) {
    if (!ev || ev.source !== window.parent) return;
    var d = ev.data;
    if (!d || typeof d !== 'object' || d.type !== 'kora-rpg-web-asset-res') return;
    var cb = rpcPending[d.reqId];
    if (!cb) return;
    delete rpcPending[d.reqId];
    cb(d);
  });

  function requestAssetViaRpc(normKey) {
    if (rpcCache[normKey]) return Promise.resolve(rpcCache[normKey]);
    if (rpcInflight[normKey]) return rpcInflight[normKey];
    var p = new Promise(function (resolve) {
      var reqId = 'wa-' + (rpcSeq++);
      var timer = setTimeout(function () {
        delete rpcPending[reqId];
        resolve(null);
      }, 15000);
      rpcPending[reqId] = function (d) {
        clearTimeout(timer);
        if (d && d.ok && d.buffer) {
          try {
            var u = URL.createObjectURL(new Blob([d.buffer], { type: d.mimeType || 'application/octet-stream' }));
            blobUrls_iframe.push(u);
            rpcCache[normKey] = u;
            resolve(u);
            return;
          } catch (_) {}
        }
        resolve(null);
      };
      try {
        window.parent.postMessage(
          { __koraRpgBridge: true, type: 'kora-rpg-web-asset-req', reqId: reqId, path: normKey },
          window.__KORA_PARENT_ORIGIN__ || '*'
        );
      } catch (_) {
        clearTimeout(timer);
        delete rpcPending[reqId];
        resolve(null);
      }
    }).finally(function () {
      delete rpcInflight[normKey];
    });
    rpcInflight[normKey] = p;
    return p;
  }
  var blobUrls_iframe = [];
  window.addEventListener('pagehide', function () {
    for (var i = 0; i < blobUrls_iframe.length; i++) {
      try { URL.revokeObjectURL(blobUrls_iframe[i]); } catch (_) {}
    }
    blobUrls_iframe.length = 0;
  });

  function normalizeKey(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s || /^(blob:|data:|https?:|javascript:|#)/i.test(s)) return '';
    try { s = decodeURIComponent(s); } catch(_) {}
    if (s.indexOf('%') !== -1) {
      try { s = decodeURIComponent(s); } catch(_) {}
    }
    if (typeof s.normalize === 'function') {
      try { s = s.normalize('NFC'); } catch(_) {}
    }
    return s.split('?')[0].split('#')[0].replace(/\\\\/g, '/').replace(/^\\.\\//, '').replace(/^\\/+/, '').toLowerCase();
  }
  function resolveAsset(raw) {
    if (typeof raw !== 'string') return raw;
    var k = normalizeKey(raw);
    if (!k) return raw;
    return ASSET_MAP[k] || rpcCache[k] || raw;
  }
  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    var asyncFlag = args.length < 3 ? true : Boolean(args[2]);
    if (typeof url === 'string') {
      var k = normalizeKey(url);
      if (k && ASSET_MAP[k]) {
        args[1] = ASSET_MAP[k];
        this.__koraRpcMeta = null;
      } else if (k && rpcCache[k]) {
        args[1] = rpcCache[k];
        this.__koraRpcMeta = null;
      } else if (k && RPC_ASSETS[k] && asyncFlag) {
        this.__koraRpcMeta = { key: k, args: args };
        return;
      } else {
        args[1] = resolveAsset(url);
        this.__koraRpcMeta = null;
      }
    }
    return origOpen.apply(this, args);
  };
  XMLHttpRequest.prototype.send = function(body) {
    var xhr = this;
    var meta = xhr.__koraRpcMeta;
    if (meta) {
      xhr.__koraRpcMeta = null;
      requestAssetViaRpc(meta.key).then(function (resolvedUrl) {
        var openArgs = meta.args.slice();
        if (resolvedUrl) openArgs[1] = resolvedUrl;
        origOpen.apply(xhr, openArgs);
        origSend.call(xhr, body);
      });
      return;
    }
    return origSend.apply(this, arguments);
  };
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      if (typeof input === 'string') {
        var k = normalizeKey(input);
        if (k && RPC_ASSETS[k] && !ASSET_MAP[k] && !rpcCache[k]) {
          return requestAssetViaRpc(k).then(function (u) {
            return origFetch(u || input, init);
          });
        }
        return origFetch(resolveAsset(input), init);
      }
      return origFetch(input, init);
    };
  }
  function patchSrcProp(proto, prop) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, prop, {
      get: desc.get,
      set: function(v) {
        var el = this;
        var k = typeof v === 'string' ? normalizeKey(v) : '';
        if (k && RPC_ASSETS[k] && !ASSET_MAP[k] && !rpcCache[k]) {
          requestAssetViaRpc(k).then(function (u) {
            if (u) desc.set.call(el, u);
          });
          return;
        }
        desc.set.call(this, resolveAsset(v));
      },
      configurable: true
    });
  }
  patchSrcProp(HTMLImageElement.prototype, 'src');
  patchSrcProp(HTMLScriptElement.prototype, 'src');
  patchSrcProp(HTMLLinkElement.prototype, 'href');
  patchSrcProp(HTMLAudioElement.prototype, 'src');
  patchSrcProp(HTMLVideoElement.prototype, 'src');
  patchSrcProp(HTMLSourceElement.prototype, 'src');
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    var ln = String(name || '').toLowerCase();
    if ((ln === 'src' || ln === 'href') && typeof value === 'string') {
      var el = this;
      var k = normalizeKey(value);
      if (k && RPC_ASSETS[k] && !ASSET_MAP[k] && !rpcCache[k]) {
        requestAssetViaRpc(k).then(function (u) {
          if (u) origSetAttr.call(el, name, u);
        });
        return;
      }
      return origSetAttr.call(this, name, resolveAsset(value));
    }
    return origSetAttr.call(this, name, value);
  };
  if (typeof window.FontFace === 'function') {
    var OrigFontFace = window.FontFace;
    var fontUrlRe = /url\\(\\s*(['"]?)([^)'"]+)\\1\\s*\\)/gi;
    var KoraFontFace = function (family, source, descriptors) {
      if (typeof source === 'string') {
        var rpcKey = '';
        var rewritten = source.replace(fontUrlRe, function (full, q, ref) {
          var k = normalizeKey(ref);
          if (!k) return full;
          if (ASSET_MAP[k]) return 'url(' + q + ASSET_MAP[k] + q + ')';
          if (rpcCache[k]) return 'url(' + q + rpcCache[k] + q + ')';
          if (RPC_ASSETS[k] && !rpcKey) rpcKey = k;
          return full;
        });
        if (rpcKey) {
          var holder;
          try {
            holder = new OrigFontFace(family, 'local("__kora_pending__")', descriptors);
          } catch (_) {
            holder = new OrigFontFace(family, 'local("sans-serif")');
          }
          holder.load = function () {
            return requestAssetViaRpc(rpcKey).then(function (blobUrl) {
              if (!blobUrl) return holder;
              var resolvedSrc = source.replace(fontUrlRe, function (full, q, ref) {
                var k = normalizeKey(ref);
                if (k === rpcKey) return 'url(' + q + blobUrl + q + ')';
                var mapped = resolveAsset(ref);
                return mapped !== ref ? 'url(' + q + mapped + q + ')' : full;
              });
              try {
                var realFont = new OrigFontFace(family, resolvedSrc, descriptors);
                return realFont.load().then(function () {
                  try {
                    if (document.fonts && typeof document.fonts.add === 'function') {
                      document.fonts.add(realFont);
                      Promise.resolve().then(function () {
                        try {
                          document.fonts.delete(holder);
                          document.fonts.add(realFont);
                        } catch (_) {}
                      });
                    }
                  } catch (_) {}
                  return holder;
                }).catch(function () { return holder; });
              } catch (_) {
                return holder;
              }
            }).catch(function () { return holder; });
          };
          return holder;
        }
        source = rewritten;
      }
      var ff;
      try {
        ff = new OrigFontFace(family, source, descriptors);
      } catch (_) {
        ff = new OrigFontFace(family, 'local("sans-serif")');
      }
      var origLoad = ff.load;
      if (typeof origLoad === 'function') {
        ff.load = function () {
          return origLoad.call(ff).catch(function () { return ff; });
        };
      }
      return ff;
    };
    KoraFontFace.prototype = OrigFontFace.prototype;
    window.FontFace = KoraFontFace;
  }
})();
</script>
<script>${bridgeCode.replace(/<\/script>/gi, '<\\/script>')}</script>`;

  const headMatch = html.match(/<head(?:\s[^>]*)?>/i);
  if (headMatch && typeof headMatch.index === 'number') {
    const closeTag = headMatch.index + headMatch[0].length;
    html = html.slice(0, closeTag) + virtualResolverScript + html.slice(closeTag);
  } else {
    html = virtualResolverScript + html;
  }

  const indexBlobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  blobUrls.push(indexBlobUrl);

  return {
    srcUrl: indexBlobUrl,
    readAsset: async (relPath: string) => {
      const k = normalizeVirtualAssetKey(relPath);
      const blob = assetBlobs[k];
      if (!blob) return null;
      const buffer = await blob.arrayBuffer();
      return { buffer, mimeType: blob.type || guessRpgMime(k) };
    },
    revoke: () => {
      for (const k of Object.keys(assetBlobs)) {
        delete assetBlobs[k];
      }
      for (const u of blobUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
    },
  };
}

// ==================== Real-Time AI Dialogue Translator ====================

let memoryTrCache: Record<string, { translated: string; choices: string[] }> | null = null;

async function ensureTranslationCacheLoaded(): Promise<
  Record<string, { translated: string; choices: string[] }>
> {
  if (memoryTrCache) return memoryTrCache;
  const loaded = await idbGetValue<
    Record<string, { translated: string; choices: string[] }>
  >(PERSIST_KEYS.RPGMAKER_TR_CACHE);
  memoryTrCache = loaded && typeof loaded === 'object' ? { ...loaded } : {};
  return memoryTrCache;
}

function looksLikeApiRefusal(text: string): boolean {
  const s = (text || '').trim().toLowerCase();
  if (!s) return true;
  return (
    /i (?:cannot|can't|am unable to|won't) (?:assist|help|translate|fulfill|process|comply)/i.test(s) ||
    /(?:sorry|apologize).{0,40}(?:cannot|can't|unable|policy|inappropriate|explicit|violent)/i.test(s) ||
    /(?:도울 수 없|도와드릴 수 없|번역할 수 없|제공할 수 없|응답할 수 없|정책상|부적절한 내용|폭력적이거나 성적인)/.test(s)
  );
}

function resolveLocalTranslationSettings(
  baseSettings: EngineSettings,
  models: LocalModel[],
  preferredLocalModelId?: string
): EngineSettings | null {
  const localLlms = models.filter(
    (m) =>
      m.category === 'llm' &&
      Boolean(m.filePath) &&
      !isMmprojModelFile(m.fileName) &&
      (m.format === 'GGUF' ||
        m.format === 'LITERT' ||
        /\.(gguf|litertlm|task)$/i.test(m.fileName))
  );
  const chosen =
    localLlms.find((m) => m.id === preferredLocalModelId) ||
    localLlms.find((m) => m.id === baseSettings.activeLocalModelId) ||
    localLlms[0];
  if (!chosen) return null;
  const isLiteRt =
    chosen.format === 'LITERT' || /\.(litertlm|task)$/i.test(chosen.fileName);
  return {
    ...baseSettings,
    activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
    activeLocalModelId: chosen.id,
    llmModelName: chosen.fileName,
  };
}

function resolveLocalVisionSettings(
  baseSettings: EngineSettings,
  models: LocalModel[],
  preferredLocalModelId?: string
): { settings: EngineSettings; model: LocalModel } | null {
  const ggufLlms = models.filter(
    (m) =>
      m.category === 'llm' &&
      Boolean(m.filePath) &&
      !isMmprojModelFile(m.fileName) &&
      (m.format === 'GGUF' || /\.gguf$/i.test(m.fileName))
  );
  if (ggufLlms.length === 0) return null;
  const visionNameRe = /(?:vl|vision|llava|gemma-?4|gemma-?3|minicpm|internvl|pixtral|smolvlm|qwen-?4|qwen2\.5-vl|qwen3-vl|qwen2-vl)/i;
  const chosen =
    ggufLlms.find((m) => m.id === preferredLocalModelId) ||
    ggufLlms.find((m) => m.id === baseSettings.activeLocalModelId) ||
    ggufLlms.find((m) => visionNameRe.test(m.fileName)) ||
    ggufLlms[0];
  if (!chosen) return null;
  return {
    model: chosen,
    settings: {
      ...baseSettings,
      activeLlmRuntime: 'llama_native',
      activeLocalModelId: chosen.id,
      llmModelName: chosen.fileName,
    },
  };
}

export async function translateRpgMakerDialogue(params: {
  cacheKey: string;
  text: string;
  choices: string[];
  targetLang: string;
  settings: EngineSettings;
  models: LocalModel[];
  translationEngine?: 'auto' | 'local' | 'api';
  translationLocalModelId?: string;
  fallbackToLocalOnRefusal?: boolean;
  signal?: AbortSignal;
}): Promise<{ translated: string; choices: string[]; cached: boolean; usedEngine?: string }> {
  const cache = await ensureTranslationCacheLoaded();
  const fullKey = `${params.targetLang}::${params.cacheKey}`;
  if (cache[fullKey]) {
    return { ...cache[fullKey], cached: true };
  }

  const engineMode = params.translationEngine || 'auto';
  let effectiveSettings: EngineSettings = { ...params.settings };
  let usedEngineLabel =
    effectiveSettings.activeLlmRuntime === 'api' ? 'API' : '로컬 모델';

  if (engineMode === 'local') {
    const localSettings = resolveLocalTranslationSettings(
      params.settings,
      params.models,
      params.translationLocalModelId
    );
    if (!localSettings) {
      throw new Error(
        '로컬 번역 모델(.gguf / .litertlm)이 등록되어 있지 않습니다. [설정 → 모델 · API]에서 HuggingFace 번역 모델을 추가하거나 번역 엔진을 API로 전환해 주세요.'
      );
    }
    effectiveSettings = localSettings;
    usedEngineLabel = '로컬 모델';
  } else if (engineMode === 'api') {
    effectiveSettings = { ...params.settings, activeLlmRuntime: 'api' };
    usedEngineLabel = 'API';
  }

  const hasChoices = params.choices.length > 0;
  const userPrompt = hasChoices
    ? `대사:\n${params.text || '(없음)'}\n\n선택지:\n${params.choices
        .map((c, idx) => `${idx + 1}. ${c}`)
        .join('\n')}`
    : params.text;

  const systemInstruction = hasChoices
    ? `당신은 픽션 RPG 게임 로컬라이제이션 번역기입니다. 입력된 게임 대사와 선택지를 자연스러운 ${params.targetLang}로 충실하게 번역하세요. 반드시 아래 JSON 형식으로만 답하고 다른 설명은 절대 쓰지 마세요: {"text":"번역된 대사","choices":["선택지1","선택지2"]}`
    : `당신은 픽션 RPG 게임 로컬라이제이션 번역기입니다. 입력된 게임 대사를 자연스럽고 간결한 ${params.targetLang}로 충실하게 번역하세요. 번역문만 출력하고 설명이나 따옴표는 붙이지 마세요.`;

  const runTranslateWith = async (targetSettings: EngineSettings) => {
    const fastSettings: EngineSettings = {
      ...targetSettings,
      temperature: Math.min(targetSettings.temperature, 0.35),
      maxTokens:
        targetSettings.maxTokens > 0 ? Math.min(targetSettings.maxTokens, 512) : 512,
      enableThinking: false,
      keepThinking: false,
    };
    return await runWithLocalLlmLifecycle(
      fastSettings,
      params.models,
      () =>
        sendLocalLlmChat(
          fastSettings,
          systemInstruction,
          [{ role: 'user', content: userPrompt }],
          params.signal
        )
    );
  };

  let rawText = '';
  try {
    const res = await runTranslateWith(effectiveSettings);
    rawText = (res.text || '').trim();
  } catch (err) {
    if (params.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    if (
      effectiveSettings.activeLlmRuntime === 'api' &&
      params.fallbackToLocalOnRefusal !== false
    ) {
      const localFallback = resolveLocalTranslationSettings(
        params.settings,
        params.models,
        params.translationLocalModelId
      );
      if (localFallback) {
        const res = await runTranslateWith(localFallback);
        rawText = (res.text || '').trim();
        usedEngineLabel = '로컬 자동 전환';
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  // If API refused (violence / adult fiction filter), seamlessly retry with local HuggingFace GGUF/LiteRT model
  if (
    effectiveSettings.activeLlmRuntime === 'api' &&
    params.fallbackToLocalOnRefusal !== false &&
    looksLikeApiRefusal(rawText)
  ) {
    const localFallback = resolveLocalTranslationSettings(
      params.settings,
      params.models,
      params.translationLocalModelId
    );
    if (localFallback) {
      const res = await runTranslateWith(localFallback);
      const localText = (res.text || '').trim();
      if (localText) {
        rawText = localText;
        usedEngineLabel = '로컬 자동 전환';
      }
    }
  }

  let translated = rawText;
  let translatedChoices: string[] = [];

  if (hasChoices) {
    try {
      const jsonMatch = translated.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          text?: string;
          choices?: string[];
        };
        if (typeof parsed.text === 'string') translated = parsed.text.trim();
        if (Array.isArray(parsed.choices)) {
          translatedChoices = parsed.choices.map((c) => String(c || '').trim());
        }
      }
    } catch {
      // fallback to raw translated text
    }
  }

  const entry = {
    translated: translated || params.text,
    choices: translatedChoices,
  };
  cache[fullKey] = entry;
  schedulePersistedWrite(PERSIST_KEYS.RPGMAKER_TR_CACHE, cache, 400);

  return { ...entry, cached: false, usedEngine: usedEngineLabel };
}

/**
 * Vision-based OCR + bounding-box translation for RPG Maker game screens & pictures.
 * Returns normalized 0..100 bounding boxes so Kora can render translated text directly over the game image.
 */
export async function translateRpgMakerScreenImage(params: {
  imageDataUrl: string;
  targetLang: string;
  settings: EngineSettings;
  models?: LocalModel[];
  translationEngine?: 'auto' | 'local' | 'api';
  translationLocalModelId?: string;
  translationMmprojModelId?: string;
  fallbackToLocalOnRefusal?: boolean;
  onStatus?: (msg: string) => void;
  signal?: AbortSignal;
}): Promise<RpgMakerScreenTranslationBox[]> {
  const models = params.models || [];
  const engineMode = params.translationEngine || 'auto';
  const systemInstruction = `You are a precision game-screen OCR & translation engine.
Inspect the provided RPG game screenshot, locate every visible non-${params.targetLang} text region (dialogues, UI buttons, CG captions, status labels, signs, menus), and translate each region naturally into ${params.targetLang}.
Return ONLY a valid JSON object with NO markdown fences and NO extra commentary:
{"boxes":[{"x":10,"y":72,"w":80,"h":20,"original":"原文","translated":"번역문"}]}
Rules:
- x, y, w, h are percentages (0 to 100) relative to the full image width and height (x=left, y=top).
- Merge adjacent lines inside the same text box/balloon into a single box rather than splitting line by line.
- Keep translations concise so they fit cleanly over the original box.
- If there is no foreign text to translate, return {"boxes":[]}.`;
  const userPrompt = `이 RPG 게임 화면 속 텍스트를 찾아 위치(0~100%)와 함께 자연스러운 ${params.targetLang}로 번역해 JSON으로 반환해 주세요.`;

  let effectiveSettings: EngineSettings = { ...params.settings };
  if (engineMode === 'local') {
    const resolved = resolveLocalVisionSettings(
      params.settings,
      models,
      params.translationLocalModelId
    );
    if (!resolved) {
      throw new Error(
        '로컬 이미지 번역에 사용할 GGUF 비전 모델이 없습니다. [설정 → 모델 · API]에서 비전 GGUF 모델(예: Qwen2.5-VL / Gemma-3)과 mmproj(.gguf) 파일을 추가해 주세요.'
      );
    }
    effectiveSettings = resolved.settings;
  } else if (engineMode === 'api') {
    effectiveSettings = { ...params.settings, activeLlmRuntime: 'api' };
  } else if (params.settings.activeLlmRuntime === 'litert_native') {
    // Auto mode when LiteRT is active: prefer local Vision GGUF + mmproj if installed, else API
    const localVis = resolveLocalVisionSettings(
      params.settings,
      models,
      params.translationLocalModelId
    );
    const localMmproj = localVis
      ? resolveMmprojPathForModel(localVis.settings, models, localVis.model, {
          requireVision: true,
          explicitMmprojModelId: params.translationMmprojModelId,
        })
      : undefined;
    if (localVis && localMmproj) {
      effectiveSettings = localVis.settings;
    } else if (params.settings.llmBaseUrl?.trim()) {
      effectiveSettings = { ...params.settings, activeLlmRuntime: 'api' };
    }
  } else if (
    params.settings.activeLlmRuntime === 'llama_native' &&
    params.translationLocalModelId
  ) {
    const localVis = resolveLocalVisionSettings(
      params.settings,
      models,
      params.translationLocalModelId
    );
    if (localVis) {
      effectiveSettings = localVis.settings;
    }
  }

  const runVisionWith = async (targetSettings: EngineSettings) => {
    const isLocalVision = targetSettings.activeLlmRuntime === 'llama_native';
    return await runWithLocalLlmLifecycle(
      targetSettings,
      models,
      () =>
        sendVisionLlmPrompt(
          targetSettings,
          systemInstruction,
          userPrompt,
          params.imageDataUrl,
          params.signal
        ),
      {
        requireVision: isLocalVision,
        explicitMmprojModelId: params.translationMmprojModelId,
        onStatus: params.onStatus,
      }
    );
  };

  let raw = '';
  try {
    const res = await runVisionWith(effectiveSettings);
    raw = (res.text || '').trim();
  } catch (err) {
    if (params.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    if (
      effectiveSettings.activeLlmRuntime === 'api' &&
      params.fallbackToLocalOnRefusal !== false
    ) {
      const localVis = resolveLocalVisionSettings(
        params.settings,
        models,
        params.translationLocalModelId
      );
      const localMmproj = localVis
        ? resolveMmprojPathForModel(localVis.settings, models, localVis.model, {
            requireVision: true,
            explicitMmprojModelId: params.translationMmprojModelId,
          })
        : undefined;
      if (localVis && localMmproj) {
        const res = await runVisionWith(localVis.settings);
        raw = (res.text || '').trim();
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (
    effectiveSettings.activeLlmRuntime === 'api' &&
    params.fallbackToLocalOnRefusal !== false &&
    looksLikeApiRefusal(raw)
  ) {
    const localVis = resolveLocalVisionSettings(
      params.settings,
      models,
      params.translationLocalModelId
    );
    const localMmproj = localVis
      ? resolveMmprojPathForModel(localVis.settings, models, localVis.model, {
          requireVision: true,
          explicitMmprojModelId: params.translationMmprojModelId,
        })
      : undefined;
    if (localVis && localMmproj) {
      const res = await runVisionWith(localVis.settings);
      const localRaw = (res.text || '').trim();
      if (localRaw) raw = localRaw;
    }
  }

  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error(
      '모델이 좌표 JSON을 반환하지 않았습니다. 비전(Vision)을 지원하는 모델(로컬 비전 GGUF + mmproj 또는 Gemini / GPT-4o / Claude)인지 확인해 주세요.'
    );
  }
  const parsed = JSON.parse(match[0]) as {
    boxes?: Array<{
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      original?: string;
      translated?: string;
    }>;
  };
  const boxes = Array.isArray(parsed.boxes) ? parsed.boxes : [];
  return boxes
    .filter((b) => b && typeof b.translated === 'string' && b.translated.trim().length > 0)
    .map((b) => {
      const x = Math.max(0, Math.min(95, Number(b.x) || 0));
      const y = Math.max(0, Math.min(95, Number(b.y) || 0));
      const w = Math.max(5, Math.min(100 - x, Number(b.w) || 24));
      const h = Math.max(4, Math.min(100 - y, Number(b.h) || 10));
      return {
        x,
        y,
        w,
        h,
        original: typeof b.original === 'string' ? b.original.trim() : undefined,
        translated: String(b.translated).trim(),
      };
    });
}

// ==================== Cheat Tool Batch Label Translator ====================

const HAS_FOREIGN_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9fA-Za-z]/;
const HAS_JAPANESE_KANA_RE = /[\u3040-\u30ff\uff66-\uff9f]/;
const HAS_HANGUL_RE = /[\uac00-\ud7a3]/;
const KOREAN_ONLY_RE = /^[\uac00-\ud7a3\u1100-\u11ff\u3130-\u318f0-9\s\p{P}\p{S}]+$/u;

export function needsCheatLabelTranslation(raw: string, targetLang: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  if (targetLang === '한국어' && KOREAN_ONLY_RE.test(s)) return false;
  return HAS_FOREIGN_SCRIPT_RE.test(s);
}

function isUsableLabelTranslation(orig: string, translated: string, targetLang: string): boolean {
  const o = (orig || '').trim();
  const t = (translated || '').trim();
  if (!t) return false;
  // Reject unchanged Japanese/Chinese/foreign output so it won't poison cache
  if (t === o && HAS_FOREIGN_SCRIPT_RE.test(o)) return false;
  // When translating to Korean, reject outputs that still contain Japanese kana with zero Hangul
  if (targetLang === '한국어' && HAS_JAPANESE_KANA_RE.test(t) && !HAS_HANGUL_RE.test(t)) {
    return false;
  }
  return true;
}

export async function loadCachedRpgMakerLabels(
  targetLang: string
): Promise<Record<string, string>> {
  const cache = await ensureTranslationCacheLoaded();
  const prefix = `label::${targetLang}::`;
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(cache)) {
    if (k.startsWith(prefix) && v && typeof v.translated === 'string') {
      const orig = k.slice(prefix.length);
      if (isUsableLabelTranslation(orig, v.translated, targetLang)) {
        result[orig] = v.translated;
      }
    }
  }
  return result;
}

export async function clearCachedRpgMakerLabels(
  targetLang?: string
): Promise<number> {
  const cache = await ensureTranslationCacheLoaded();
  const prefix = targetLang ? `label::${targetLang}::` : 'label::';
  let removed = 0;
  for (const key of Object.keys(cache)) {
    if (key.startsWith(prefix)) {
      delete cache[key];
      removed++;
    }
  }
  if (removed > 0) {
    schedulePersistedWrite(PERSIST_KEYS.RPGMAKER_TR_CACHE, cache, 50);
  }
  return removed;
}

function parseBatchTranslations(raw: string, expectedCount: number): string[] {
  const trimmed = (raw || '').trim();
  if (!trimmed) return [];

  // 1) Try JSON array (strip markdown code fences if present)
  try {
    const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const arrMatch = unfenced.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      const parsed = JSON.parse(arrMatch[0]);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((x) => String(x ?? '').trim());
      }
    }
  } catch {
    // fall through to line parser
  }

  // 2) Try numbered lines: "1. 번역문" or "[1] 번역문"
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: string[] = new Array(expectedCount).fill('');
  let matchedNumbered = 0;
  for (const line of lines) {
    const m = line.match(/^(?:\[)?(\d+)(?:\])?[.):\-\s]+(.+)$/);
    if (m) {
      const idx = Number(m[1]) - 1;
      if (idx >= 0 && idx < expectedCount) {
        out[idx] = m[2].trim().replace(/^["']|["']$/g, '');
        matchedNumbered++;
      }
    }
  }
  if (matchedNumbered > 0) return out;

  // 3) Plain line-for-line fallback when counts match
  if (lines.length === expectedCount) {
    return lines.map((l) => l.replace(/^["']|["']$/g, '').trim());
  }
  return [];
}

export async function translateRpgMakerBatchLabels(params: {
  texts: string[];
  targetLang: string;
  settings: EngineSettings;
  models: LocalModel[];
  translationEngine?: 'auto' | 'local' | 'api';
  translationLocalModelId?: string;
  fallbackToLocalOnRefusal?: boolean;
  forceRetranslate?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, newlyTranslated: Record<string, string>) => void;
}): Promise<{
  translations: Record<string, string>;
  translatedCount: number;
  failedCount: number;
  usedEngine: string;
}> {
  const cache = await ensureTranslationCacheLoaded();
  const prefix = `label::${params.targetLang}::`;

  const uniquePending: string[] = [];
  const seen = new Set<string>();
  const resolved: Record<string, string> = {};

  for (const raw of params.texts) {
    const s = (raw || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    const cached = cache[prefix + s];
    if (
      !params.forceRetranslate &&
      cached &&
      isUsableLabelTranslation(s, cached.translated, params.targetLang)
    ) {
      resolved[s] = cached.translated;
      continue;
    }
    if (needsCheatLabelTranslation(s, params.targetLang)) {
      uniquePending.push(s);
    }
  }

  if (uniquePending.length === 0) {
    return {
      translations: resolved,
      translatedCount: 0,
      failedCount: 0,
      usedEngine: '캐시',
    };
  }

  const engineMode = params.translationEngine || 'auto';
  let effectiveSettings: EngineSettings = { ...params.settings };
  let usedEngineLabel =
    effectiveSettings.activeLlmRuntime === 'api' ? 'API' : '로컬 모델';

  if (engineMode === 'local') {
    const localSettings = resolveLocalTranslationSettings(
      params.settings,
      params.models,
      params.translationLocalModelId
    );
    if (!localSettings) {
      throw new Error(
        '로컬 번역 모델(.gguf / .litertlm)이 등록되어 있지 않습니다. [설정 → 모델 · API]에서 모델을 추가하거나 상단 설정에서 번역 엔진을 API로 전환해 주세요.'
      );
    }
    effectiveSettings = localSettings;
    usedEngineLabel = '로컬 모델';
  } else if (engineMode === 'api') {
    effectiveSettings = { ...params.settings, activeLlmRuntime: 'api' };
    usedEngineLabel = 'API';
  }

  const runChunkWith = async (targetSettings: EngineSettings, chunk: string[]) => {
    const fastSettings: EngineSettings = {
      ...targetSettings,
      temperature: Math.min(targetSettings.temperature, 0.25),
      maxTokens:
        targetSettings.maxTokens > 0 ? Math.min(targetSettings.maxTokens, 1536) : 1536,
      enableThinking: false,
      keepThinking: false,
    };
    const systemInstruction = `당신은 픽션 RPG 게임 데이터베이스(아이템명·설명·스위치·변수·맵 이름) 전문 로컬라이제이션 번역기입니다.
입력된 번호 목록의 각 항목을 자연스럽고 간결한 ${params.targetLang}로 충실하게 번역하세요.
기호(■, ★, ◇ 등)는 유지해도 되며, 반드시 입력 순서와 동일한 길이(${chunk.length}개)의 JSON 문자열 배열(["번역1","번역2",...])만 출력하고 다른 설명은 절대 쓰지 마세요.`;
    const userPrompt = chunk.map((t, i) => `${i + 1}. ${t}`).join('\n');
    return await runWithLocalLlmLifecycle(
      fastSettings,
      params.models,
      () =>
        sendLocalLlmChat(
          fastSettings,
          systemInstruction,
          [{ role: 'user', content: userPrompt }],
          params.signal
        )
    );
  };

  const CHUNK_SIZE = 20;
  let doneCount = 0;
  let newlyTranslatedTotal = 0;
  let failedTotal = 0;

  for (let offset = 0; offset < uniquePending.length; offset += CHUNK_SIZE) {
    if (params.signal?.aborted) break;
    const chunk = uniquePending.slice(offset, offset + CHUNK_SIZE);

    let rawText = '';
    try {
      const res = await runChunkWith(effectiveSettings, chunk);
      rawText = (res.text || '').trim();
    } catch (err) {
      if (params.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      if (
        effectiveSettings.activeLlmRuntime === 'api' &&
        params.fallbackToLocalOnRefusal !== false
      ) {
        const localFallback = resolveLocalTranslationSettings(
          params.settings,
          params.models,
          params.translationLocalModelId
        );
        if (localFallback) {
          const res = await runChunkWith(localFallback, chunk);
          rawText = (res.text || '').trim();
          usedEngineLabel = '로컬 자동 전환';
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (
      effectiveSettings.activeLlmRuntime === 'api' &&
      params.fallbackToLocalOnRefusal !== false &&
      looksLikeApiRefusal(rawText)
    ) {
      const localFallback = resolveLocalTranslationSettings(
        params.settings,
        params.models,
        params.translationLocalModelId
      );
      if (localFallback) {
        const res = await runChunkWith(localFallback, chunk);
        const localText = (res.text || '').trim();
        if (localText) {
          rawText = localText;
          usedEngineLabel = '로컬 자동 전환';
        }
      }
    }

    const parsed = parseBatchTranslations(rawText, chunk.length);
    const chunkMap: Record<string, string> = {};
    for (let i = 0; i < chunk.length; i++) {
      const orig = chunk[i];
      const tr = (parsed[i] || '').trim();
      if (isUsableLabelTranslation(orig, tr, params.targetLang)) {
        resolved[orig] = tr;
        chunkMap[orig] = tr;
        cache[prefix + orig] = { translated: tr, choices: [] };
        newlyTranslatedTotal++;
      } else {
        failedTotal++;
      }
    }
    if (Object.keys(chunkMap).length > 0) {
      schedulePersistedWrite(PERSIST_KEYS.RPGMAKER_TR_CACHE, cache, 300);
    }
    doneCount = Math.min(uniquePending.length, offset + chunk.length);
    params.onProgress?.(doneCount, uniquePending.length, chunkMap);
  }

  return {
    translations: resolved,
    translatedCount: newlyTranslatedTotal,
    failedCount: failedTotal,
    usedEngine: usedEngineLabel,
  };
}



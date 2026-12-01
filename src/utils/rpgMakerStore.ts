import { unzipSync } from 'fflate';
import type {
  EngineSettings,
  LocalModel,
  RpgMakerEngine,
  RpgMakerGameEntry,
  RpgMakerPlayerPrefs,
} from '../types/studio';
import { sendLocalLlmChat } from './localBackends';
import { ensureLocalLlmLoaded } from './onDeviceLifecycle';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb';

const WEB_FS_DB_NAME = 'kora_rpgmaker_web_v1';
const WEB_FS_DB_VERSION = 1;
const WEB_FS_STORE = 'files';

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
  translateTargetLang: '한국어',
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
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp4')) return 'video/mp4';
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

function detectRootAndEngine(
  entries: Array<{ path: string; blob: Blob }>
): { rootPrefix: string; engine: RpgMakerEngine } | null {
  const lowerSet = new Set(entries.map((e) => e.path.toLowerCase()));
  const indexCandidates = entries
    .map((e) => e.path)
    .filter((p) => /(^|\/)index\.html$/i.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  for (const idxPath of indexCandidates) {
    const prefix = idxPath.slice(0, idxPath.length - 'index.html'.length);
    const lp = prefix.toLowerCase();
    if (lowerSet.has(`${lp}js/rmmz_core.js`)) {
      return { rootPrefix: prefix, engine: 'MZ' };
    }
    if (lowerSet.has(`${lp}js/rpg_core.js`)) {
      return { rootPrefix: prefix, engine: 'MV' };
    }
    if (lowerSet.has(`${lp}data/system.json`) && lowerSet.has(`${lp}js/main.js`)) {
      const hasLibs = Array.from(lowerSet).some((p) => p.startsWith(`${lp}js/libs/`));
      return { rootPrefix: prefix, engine: hasLibs ? 'MV' : 'MZ' };
    }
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

async function persistWebGameFiles(
  gameId: string,
  files: RawGameFile[]
): Promise<void> {
  const db = await openWebFsDb();
  const BATCH_SIZE = 120;
  for (let offset = 0; offset < files.length; offset += BATCH_SIZE) {
    const slice = files.slice(offset, offset + BATCH_SIZE);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_FS_STORE, 'readwrite');
      const store = tx.objectStore(WEB_FS_STORE);
      for (const f of slice) {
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
      tx.onerror = () => reject(tx.error || new Error('게임 파일 저장 실패'));
    });
  }
}

async function finalizeWebGameImport(
  entries: Array<{ path: string; blob: Blob }>,
  fallbackTitle: string
): Promise<RpgMakerGameEntry> {
  const detected = detectRootAndEngine(entries);
  if (!detected) {
    throw new Error(
      'RPG Maker MV / MZ 게임을 찾지 못했습니다. (index.html 및 js/rpg_core.js 또는 js/rmmz_core.js가 포함된 폴더/ZIP을 선택해 주세요)'
    );
  }

  const { rootPrefix, engine } = detected;
  const gameFiles: RawGameFile[] = [];
  const lowerMap = new Map<string, Blob>();

  for (const item of entries) {
    if (!item.path.startsWith(rootPrefix)) continue;
    const relPath = item.path.slice(rootPrefix.length);
    if (!relPath || relPath.endsWith('/')) continue;
    const mime = guessRpgMime(relPath);
    const typedBlob =
      item.blob.type === mime ? item.blob : new Blob([item.blob], { type: mime });
    gameFiles.push({ relPath, blob: typedBlob, mime });
    lowerMap.set(relPath.toLowerCase(), typedBlob);
  }

  let title = fallbackTitle.trim();
  let locale = '';
  let title1Name = '';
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
  if (!title) title = 'RPG Maker 게임';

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
    for (const [k, b] of lowerMap.entries()) {
      if (k.startsWith('img/titles1/') && /\.(png|webp|jpg|jpeg)$/i.test(k)) {
        coverDataUrl = await blobToSmallCoverDataUrl(b);
        if (coverDataUrl) break;
      }
    }
  }
  if (!coverDataUrl) {
    const iconBlob = lowerMap.get('icon/icon.png');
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

export async function importWebRpgMakerFolder(
  fileList: FileList
): Promise<RpgMakerGameEntry> {
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error('선택된 파일이 없습니다.');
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
  const fallbackTitle = file.name.replace(/\.zip$/i, '') || 'RPG Maker 게임';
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
  revoke: () => void;
}

/**
 * Builds a self-contained Blob-URL virtual runner for browser/desktop preview
 * so RPG Maker MV/MZ games imported via folder/ZIP run without a native Android interceptor.
 */
export async function createWebVirtualRunner(
  gameId: string
): Promise<WebVirtualRunnerSession> {
  const db = await openWebFsDb();
  const records = await new Promise<WebGameFileRecord[]>((resolve, reject) => {
    const tx = db.transaction(WEB_FS_STORE, 'readonly');
    const index = tx.objectStore(WEB_FS_STORE).index('by_game');
    const req = index.getAll(IDBKeyRange.only(gameId));
    req.onsuccess = () => resolve((req.result as WebGameFileRecord[]) || []);
    req.onerror = () => reject(req.error || new Error('게임 파일 로드 실패'));
  });

  if (records.length === 0) {
    throw new Error('저장된 게임 파일을 찾을 수 없습니다. 게임을 다시 가져와 주세요.');
  }

  const blobUrls: string[] = [];
  const assetMap: Record<string, string> = {};

  let indexRecord: WebGameFileRecord | null = null;
  const cssRecords: WebGameFileRecord[] = [];

  for (const rec of records) {
    if (rec.lowerPath === 'index.html') {
      indexRecord = rec;
      continue;
    }
    if (rec.lowerPath.endsWith('.css')) {
      cssRecords.push(rec);
      continue;
    }
    const url = URL.createObjectURL(rec.blob);
    blobUrls.push(url);
    assetMap[rec.lowerPath] = url;
  }

  // Rewrite url(...) references inside CSS files (e.g. fonts/gamefont.css) to Blob URLs
  for (const cssRec of cssRecords) {
    let cssText = await cssRec.blob.text();
    const cssDir = cssRec.lowerPath.includes('/')
      ? cssRec.lowerPath.slice(0, cssRec.lowerPath.lastIndexOf('/') + 1)
      : '';
    cssText = cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, quote, ref) => {
      const cleaned = String(ref || '').trim();
      if (!cleaned || /^(data:|blob:|https?:|\/)/i.test(cleaned)) return full;
      const joined = normalizeSlashPath(
        cleaned.startsWith('../')
          ? cleaned.replace(/^(\.\.\/)+/, '')
          : cssDir + cleaned.replace(/^\.\//, '')
      ).toLowerCase();
      const target = assetMap[joined] || assetMap[normalizeSlashPath(cleaned).toLowerCase()];
      return target ? `url(${quote}${target}${quote})` : full;
    });
    const url = URL.createObjectURL(new Blob([cssText], { type: 'text/css' }));
    blobUrls.push(url);
    assetMap[cssRec.lowerPath] = url;
  }

  if (!indexRecord) {
    blobUrls.forEach((u) => URL.revokeObjectURL(u));
    throw new Error('index.html 파일을 찾을 수 없습니다.');
  }

  let html = await indexRecord.blob.text();

  // Rewrite direct <script src="..."> and <link href="..."> attributes in index.html
  html = html.replace(
    /(<(?:script|link|img)[^>]+?(?:src|href)=["'])([^"']+)(["'])/gi,
    (full, prefix, ref, suffix) => {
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

  const virtualResolverScript = `<script>
(function(){
  window.__KORA_RPG_GAME_ID__ = ${JSON.stringify(gameId)};
  var ASSET_MAP = ${JSON.stringify(assetMap)};
  function resolveAsset(raw) {
    if (typeof raw !== 'string') return raw;
    var s = raw.trim();
    if (!s || /^(blob:|data:|https?:|javascript:|#)/i.test(s)) return raw;
    try { s = decodeURIComponent(s); } catch(_) {}
    s = s.split('?')[0].split('#')[0].replace(/\\\\/g, '/').replace(/^\\.\\//, '').replace(/^\\/+/, '').toLowerCase();
    return ASSET_MAP[s] || raw;
  }
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === 'string') args[1] = resolveAsset(url);
    return origOpen.apply(this, args);
  };
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      if (typeof input === 'string') return origFetch(resolveAsset(input), init);
      return origFetch(input, init);
    };
  }
  function patchSrcProp(proto, prop) {
    if (!proto) return;
    var desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, prop, {
      get: desc.get,
      set: function(v) { desc.set.call(this, resolveAsset(v)); },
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
      return origSetAttr.call(this, name, resolveAsset(value));
    }
    return origSetAttr.call(this, name, value);
  };
})();
</script>
<script>${bridgeCode}</script>`;

  const headIdx = html.search(/<head[^>]*>/i);
  if (headIdx >= 0) {
    const closeTag = html.indexOf('>', headIdx) + 1;
    html = html.slice(0, closeTag) + virtualResolverScript + html.slice(closeTag);
  } else {
    html = virtualResolverScript + html;
  }

  const indexBlobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  blobUrls.push(indexBlobUrl);

  return {
    srcUrl: indexBlobUrl,
    revoke: () => {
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

export async function translateRpgMakerDialogue(params: {
  cacheKey: string;
  text: string;
  choices: string[];
  targetLang: string;
  settings: EngineSettings;
  models: LocalModel[];
  signal?: AbortSignal;
}): Promise<{ translated: string; choices: string[]; cached: boolean }> {
  const cache = await ensureTranslationCacheLoaded();
  const fullKey = `${params.targetLang}::${params.cacheKey}`;
  if (cache[fullKey]) {
    return { ...cache[fullKey], cached: true };
  }

  await ensureLocalLlmLoaded(params.settings, params.models);

  const hasChoices = params.choices.length > 0;
  const userPrompt = hasChoices
    ? `대사:\n${params.text || '(없음)'}\n\n선택지:\n${params.choices
        .map((c, idx) => `${idx + 1}. ${c}`)
        .join('\n')}`
    : params.text;

  const systemInstruction = hasChoices
    ? `당신은 RPG 게임 전문 실시간 번역기입니다. 입력된 게임 대사와 선택지를 자연스러운 ${params.targetLang}로 번역하세요. 반드시 아래 JSON 형식으로만 답하고 다른 설명은 절대 쓰지 마세요: {"text":"번역된 대사","choices":["선택지1","선택지2"]}`
    : `당신은 RPG 게임 전문 실시간 번역기입니다. 입력된 게임 대사를 자연스럽고 간결한 ${params.targetLang}로 번역하세요. 번역문만 출력하고 설명이나 따옴표는 붙이지 마세요.`;

  const fastSettings: EngineSettings = {
    ...params.settings,
    temperature: Math.min(params.settings.temperature, 0.35),
    maxTokens: params.settings.maxTokens > 0 ? Math.min(params.settings.maxTokens, 512) : 512,
    enableThinking: false,
    keepThinking: false,
  };

  const res = await sendLocalLlmChat(
    fastSettings,
    systemInstruction,
    [{ role: 'user', content: userPrompt }],
    params.signal
  );

  let translated = (res.text || '').trim();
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

  return { ...entry, cached: false };
}

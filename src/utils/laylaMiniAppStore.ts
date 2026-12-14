import { strFromU8 } from 'fflate';
import { isSafeHttpUrl, normalizeUrl } from './localBackends';
import { downloadBlobCrossPlatform } from './nativeFileDownload';

const LAYLA_IDB_NAME = 'kora_layla_miniapps_v1';
const LAYLA_IDB_VERSION = 2;
const STORE_BUNDLES = 'bundles';
const STORE_PRIVATE_FILES = 'private_files';
const STORE_DATABASES = 'databases';
const STORE_BUNDLE_ASSETS = 'bundle_assets';

const MAX_INLINE_ASSET_BYTES = 512 * 1024;
const MAX_TOTAL_INLINE_BYTES = 8 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;
const HEAVY_EXTERNAL_EXT_RE = /\.(?:csv|wasm|onnx|gguf|mnn|so|bin|lvdb|safetensors|pt|pth|ckpt|zip|tar|gz)$/i;

export interface LaylaAppMetadata {
  title: string;
  tagline?: string;
  description?: string;
  iconUri?: string;
  backgroundImgUri?: string;
  entry?: string;
  main?: string;
  html?: string;
  index?: string;
}

export interface LaylaBundledFile {
  mime: string;
  bytes: Uint8Array;
}

export interface LaylaExternalAssetEntry {
  path: string;
  mime: string;
  bytes: Uint8Array;
}

export interface LaylaMiniAppBundle {
  packId: string;
  slug: string;
  metadata: LaylaAppMetadata;
  entryType: 'html' | 'url' | 'task';
  entryPath: string;
  entryHtml: string;
  entryUrl?: string;
  taskScriptPath?: string;
  iconDataUrl?: string;
  hasTaskJs?: boolean;
  bundledPaths?: string[];
  staticBasePath?: string;
  manifestVersion?: string;
  files: Record<string, LaylaBundledFile>;
  updatedAt: string;
}

export type ParsedLaylaZipPackage = Omit<LaylaMiniAppBundle, 'packId' | 'updatedAt'> & {
  externalAssets: LaylaExternalAssetEntry[];
};

export interface LaylaPrivateFileRecord {
  key: string;
  packId: string;
  path: string;
  mime: string;
  bytes?: Uint8Array;
  blob?: Blob;
  size?: number;
  updatedAt: string;
}

export interface LaylaBundleAssetRecord {
  key: string;
  packId: string;
  path: string;
  mime: string;
  size: number;
  blob: Blob;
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

function stripNestedLaylaRootPrefix(
  rawFiles: Record<string, Uint8Array>
): Record<string, Uint8Array> {
  const keys = Object.keys(rawFiles);
  if (keys.length === 0) return rawFiles;

  // Already has root-level manifest/entry
  if (
    keys.some((k) =>
      /^(?:app\.json|index\.html?|index\.url|task\.js)$/i.test(k)
    )
  ) {
    return rawFiles;
  }

  // Find shallowest app.json, index.html, index.url, or task.js in nested folders
  const anchorCandidates = keys
    .filter((k) => /(^|\/)(?:app\.json|index\.html?|index\.url|task\.js)$/i.test(k))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  if (anchorCandidates.length > 0) {
    const anchor = anchorCandidates[0];
    const slashIdx = anchor.lastIndexOf('/');
    if (slashIdx > 0) {
      const prefix = anchor.slice(0, slashIdx + 1);
      if (keys.every((k) => k.startsWith(prefix))) {
        const stripped: Record<string, Uint8Array> = {};
        for (const [k, v] of Object.entries(rawFiles)) {
          const rest = k.slice(prefix.length);
          if (rest) stripped[rest] = v;
        }
        return stripped;
      }
    }
  }

  // Fallback: single common top-level directory
  const firstSlash = keys[0].indexOf('/');
  if (firstSlash > 0) {
    const prefix = keys[0].slice(0, firstSlash + 1);
    if (keys.every((k) => k.startsWith(prefix))) {
      const stripped: Record<string, Uint8Array> = {};
      for (const [k, v] of Object.entries(rawFiles)) {
        const rest = k.slice(prefix.length);
        if (rest) stripped[rest] = v;
      }
      return stripped;
    }
  }

  return rawFiles;
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildBackgroundTaskConsoleHtml(params: {
  title: string;
  tagline?: string;
  description?: string;
  scriptPath: string;
  scriptSource: string;
  filePaths: string[];
}): string {
  const safeScript = params.scriptSource.replace(/<\/script/gi, '<\\/script');
  const fileListPreview = params.filePaths.slice(0, 60);
  const moreCount = Math.max(0, params.filePaths.length - fileListPreview.length);

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(params.title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0b0d12; color: #e5e7eb; padding: 16px; }
  .card { background: #141824; border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; padding: 16px; max-width: 760px; margin: 0 auto 12px; }
  h1 { margin: 0 0 6px; font-size: 18px; color: #fff; }
  p { margin: 0 0 10px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button { background: #3b82f6; color: #fff; border: 0; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
  button.sec { background: rgba(255,255,255,0.08); color: #e5e7eb; }
  .badge { font-size: 11px; padding: 3px 8px; border-radius: 999px; background: rgba(59,130,246,0.16); color: #93c5fd; font-family: monospace; }
  pre { background: #07090d; border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 12px; font-size: 12px; line-height: 1.45; overflow: auto; max-height: 320px; white-space: pre-wrap; word-break: break-word; }
  .files { font-size: 11px; font-family: monospace; color: #9ca3af; max-height: 140px; overflow: auto; }
</style>
</head>
<body>
  <div class="card">
    <div class="row" style="justify-content: space-between; margin-bottom: 8px;">
      <h1>${escapeHtmlText(params.title)}</h1>
      <span class="badge">${escapeHtmlText(params.scriptPath || 'background-task')}</span>
    </div>
    ${params.tagline ? `<p>${escapeHtmlText(params.tagline)}</p>` : ''}
    ${params.description ? `<p>${escapeHtmlText(params.description)}</p>` : ''}
    <div class="row">
      <button id="runBtn" type="button">스크립트 실행</button>
      <button id="clearBtn" type="button" class="sec">로그 지우기</button>
      <span id="statusText" class="badge">대기 중</span>
    </div>
  </div>
  <div class="card">
    <p style="font-weight:600;color:#cbd5e1;">실행 콘솔</p>
    <pre id="consoleOut"></pre>
  </div>
  <div class="card">
    <p style="font-weight:600;color:#cbd5e1;">포함된 파일 (${params.filePaths.length}개)</p>
    <div class="files">${fileListPreview.map((p) => escapeHtmlText(p)).join('<br/>')}${moreCount > 0 ? `<br/>... 외 ${moreCount}개` : ''}</div>
  </div>
  <script>
    (function () {
      var outEl = document.getElementById('consoleOut');
      var statusEl = document.getElementById('statusText');
      function appendLog(level, args) {
        var line = '[' + new Date().toLocaleTimeString() + '] [' + level + '] ' + Array.prototype.map.call(args, function (a) {
          if (typeof a === 'string') return a;
          try { return JSON.stringify(a, null, 2); } catch (_) { return String(a); }
        }).join(' ');
        outEl.textContent += line + '\\n';
      }
      var origLog = console.log, origWarn = console.warn, origErr = console.error;
      console.log = function () { appendLog('LOG', arguments); origLog.apply(console, arguments); };
      console.warn = function () { appendLog('WARN', arguments); origWarn.apply(console, arguments); };
      console.error = function () { appendLog('ERR', arguments); origErr.apply(console, arguments); };

      async function runTask() {
        statusEl.textContent = '실행 중...';
        try {
          var layla = window.layla;
          var __fn = new Function('layla', 'return (async function () {\\n' + ${JSON.stringify(safeScript)} + '\\n})();');
          var result = await __fn(layla);
          if (result !== undefined) appendLog('RESULT', [result]);
          statusEl.textContent = '완료';
        } catch (err) {
          appendLog('ERROR', [err && err.stack ? err.stack : String(err)]);
          statusEl.textContent = '오류';
        }
      }
      document.getElementById('runBtn').addEventListener('click', runTask);
      document.getElementById('clearBtn').addEventListener('click', function () { outEl.textContent = ''; });
      if (${JSON.stringify(Boolean(safeScript.trim()))}) {
        setTimeout(runTask, 60);
      } else {
        appendLog('INFO', ['실행 가능한 JS 엔트리 코드가 없어 파일 목록 모드로 열렸습니다.']);
        statusEl.textContent = '준비됨';
      }
    })();
  </script>
</body>
</html>`;
}

function findEntryKey(
  fileKeys: string[],
  candidatePath?: string
): string | undefined {
  if (!candidatePath) return undefined;
  const cleaned = candidatePath.trim().replace(/^\.\//, '').replace(/^\//, '');
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  return (
    fileKeys.find((k) => k === cleaned) ||
    fileKeys.find((k) => k.toLowerCase() === lower) ||
    fileKeys.find((k) => k.toLowerCase().endsWith(`/${lower}`))
  );
}

/**
 * Detects whether an unzipped archive is a Layla Mini-App (`.zip` with `app.json`, `index.url`,
 * Layla SDK HTML, or HTML-less `task.js`/JS entry) and splits lightweight inline assets from heavy
 * external assets to avoid WebView OOM. Returns `null` for standard KORA packs (`kora-pack.json`).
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

  const normalizedFiles = stripNestedLaylaRootPrefix(cleanRaw);
  const fileKeys = Object.keys(normalizedFiles);
  if (fileKeys.length === 0) return null;

  const appJsonKey =
    fileKeys.find((k) => k.toLowerCase() === 'app.json') ||
    fileKeys.find((k) => /(^|\/)app\.json$/i.test(k));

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
          entry: typeof parsed.entry === 'string' ? parsed.entry.trim() : undefined,
          main: typeof parsed.main === 'string' ? parsed.main.trim() : undefined,
          html: typeof parsed.html === 'string' ? parsed.html.trim() : undefined,
          index: typeof parsed.index === 'string' ? parsed.index.trim() : undefined,
        };
      }
    } catch {
      throw new Error('Layla app.json 구문이 올바르지 않습니다.');
    }
  }

  const metaEntryCandidates = [
    metadata.html,
    metadata.entry,
    metadata.main,
    metadata.index,
  ];
  const metaHtmlKey = metaEntryCandidates
    .filter((c): c is string => Boolean(c && /\.html?$/i.test(c)))
    .map((c) => findEntryKey(fileKeys, c))
    .find(Boolean);
  const metaUrlKey = metaEntryCandidates
    .filter((c): c is string => Boolean(c && /\.url$/i.test(c)))
    .map((c) => findEntryKey(fileKeys, c))
    .find(Boolean);
  const metaJsKey = metaEntryCandidates
    .filter((c): c is string => Boolean(c && /\.[cm]?js$/i.test(c)))
    .map((c) => findEntryKey(fileKeys, c))
    .find(Boolean);

  const indexUrlKey =
    metaUrlKey ||
    fileKeys.find((k) => k.toLowerCase() === 'index.url') ||
    fileKeys.find((k) => /(^|\/)index\.url$/i.test(k));

  const indexHtmlKey =
    metaHtmlKey ||
    fileKeys.find((k) => k.toLowerCase() === 'index.html') ||
    fileKeys.find((k) => k.toLowerCase() === 'index.htm') ||
    fileKeys.find((k) => /(^|\/)index\.html?$/i.test(k));

  const taskJsKey =
    metaJsKey ||
    fileKeys.find((k) => k.toLowerCase() === 'task.js') ||
    fileKeys.find((k) => k.toLowerCase() === 'index.js') ||
    fileKeys.find((k) => k.toLowerCase() === 'main.js') ||
    fileKeys.find((k) => /(^|\/)task\.js$/i.test(k));

  let looksLikeLaylaHtml = false;
  let rawEntryHtml = '';
  if (indexHtmlKey) {
    rawEntryHtml = strFromU8(normalizedFiles[indexHtmlKey]);
    looksLikeLaylaHtml =
      /ReactNativeWebView|@layla-network\/sdk|window\.layla\b/i.test(rawEntryHtml);
  }

  const hasLaylaDataMarker = fileKeys.some((k) =>
    /(?:^|\/)(?:dictionary\.json|build-manifest\.json|liblython\.so)$/i.test(k) ||
    /\.(?:mnn|lvdb)$/i.test(k)
  );

  if (
    !appJsonKey &&
    !indexUrlKey &&
    !looksLikeLaylaHtml &&
    !taskJsKey &&
    !hasLaylaDataMarker
  ) {
    return null;
  }

  const inlineFiles: Record<string, LaylaBundledFile> = {};
  const externalAssets: LaylaExternalAssetEntry[] = [];
  let inlineTotalBytes = 0;

  for (const [k, bytes] of Object.entries(normalizedFiles)) {
    const mime = guessLaylaAssetMime(k);
    const isHeavyExt = HEAVY_EXTERNAL_EXT_RE.test(k);
    const fitsInline =
      !isHeavyExt &&
      bytes.byteLength <= MAX_INLINE_ASSET_BYTES &&
      inlineTotalBytes + bytes.byteLength <= MAX_TOTAL_INLINE_BYTES;
    if (fitsInline) {
      inlineFiles[k] = { mime, bytes };
      inlineTotalBytes += bytes.byteLength;
    } else {
      externalAssets.push({ path: k, mime, bytes });
    }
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
    const matchedKey = findEntryKey(fileKeys, candidate);
    if (matchedKey) {
      const iconBytes = normalizedFiles[matchedKey];
      if (iconBytes.byteLength > 0 && iconBytes.byteLength <= MAX_ICON_BYTES) {
        const mime = guessLaylaAssetMime(matchedKey);
        iconDataUrl = `data:${mime};base64,${bytesToBase64(iconBytes)}`;
        break;
      }
    }
  }

  const hasTaskJs = fileKeys.some((k) => /(^|\/)task\.js$/i.test(k));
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
      bundledPaths: fileKeys,
      files: inlineFiles,
      externalAssets,
    };
  }

  if (indexHtmlKey) {
    return {
      slug,
      metadata,
      entryType: 'html',
      entryPath: indexHtmlKey,
      entryHtml: rawEntryHtml,
      iconDataUrl,
      hasTaskJs,
      bundledPaths: fileKeys,
      files: inlineFiles,
      externalAssets,
    };
  }

  // Background-only / HTML-less Layla mini-app (`app.json` + `task.js` / JS entry / data pack)
  const fallbackJsKey = taskJsKey || fileKeys.find((k) => /\.[cm]?js$/i.test(k)) || '';
  const taskScriptSource = fallbackJsKey ? strFromU8(normalizedFiles[fallbackJsKey]) : '';
  const generatedHtml = buildBackgroundTaskConsoleHtml({
    title: metadata.title,
    tagline: metadata.tagline,
    description: metadata.description,
    scriptPath: fallbackJsKey || appJsonKey || 'layla-task',
    scriptSource: taskScriptSource,
    filePaths: fileKeys,
  });

  return {
    slug,
    metadata,
    entryType: 'task',
    entryPath: fallbackJsKey || appJsonKey || 'task.js',
    entryHtml: generatedHtml,
    taskScriptPath: fallbackJsKey || undefined,
    iconDataUrl,
    hasTaskJs: hasTaskJs || Boolean(fallbackJsKey),
    bundledPaths: fileKeys,
    files: inlineFiles,
    externalAssets,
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
  if (HEAVY_EXTERNAL_EXT_RE.test(trimmed.split(/[?#]/)[0])) {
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
 * Builds a self-contained HTML `srcDoc` for a Layla mini-app, inlining only lightweight web
 * assets (<= 512 KiB each, 8 MiB total; heavy CSV/WASM/binary assets stay in IndexedDB and are
 * served on-demand via the bootstrap `fetch` proxy).
 */
export function buildLaylaSandboxedSrcDoc(
  bundle: LaylaMiniAppBundle,
  bootstrapScript: string,
  options?: { staticBaseUrl?: string }
): string {
  const safeBootstrap = bootstrapScript.replace(/<\/script/gi, '<\\/script');
  const bootstrapTag = `<script data-kora-layla-bootstrap="1">\n${safeBootstrap}\n</script>`;
  let out = bundle.entryHtml || '<!doctype html><html><head></head><body></body></html>';

  if (options?.staticBaseUrl) {
    const baseHref = options.staticBaseUrl.endsWith('/')
      ? options.staticBaseUrl
      : `${options.staticBaseUrl}/`;
    const baseAndBootstrap = `<base href="${escapeHtmlText(baseHref)}">\n${bootstrapTag}`;
    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b([^>]*)>/i, `<head$1>\n${baseAndBootstrap}`);
    } else if (/<html\b[^>]*>/i.test(out)) {
      out = out.replace(/<html\b([^>]*)>/i, `<html$1>\n<head>${baseAndBootstrap}</head>`);
    } else {
      out = `<head>${baseAndBootstrap}</head>\n${out}`;
    }
    return out;
  }

  const baseDir = bundle.entryPath.includes('/')
    ? bundle.entryPath.slice(0, bundle.entryPath.lastIndexOf('/'))
    : '';
  let totalInlined = 0;

  const canInlineMore = (bytes: Uint8Array): boolean => {
    if (bytes.byteLength > MAX_INLINE_ASSET_BYTES) return false;
    if (totalInlined + bytes.byteLength > MAX_TOTAL_INLINE_BYTES) return false;
    totalInlined += bytes.byteLength;
    return true;
  };

  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const file = lookupBundledFile(bundle.files, baseDir, hrefMatch[1]);
    if (!file || !canInlineMore(file.bytes)) return match;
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
      if (!file || !canInlineMore(file.bytes)) return match;
      const attrs = `${pre} ${post}`.replace(/\s+/g, ' ').trim();
      const safeCode = strFromU8(file.bytes).replace(/<\/script/gi, '<\\/script');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  out = out.replace(
    /(<(?:img|audio|video|source)\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
    (match, prefix: string, src: string, suffix: string) => {
      const file = lookupBundledFile(bundle.files, baseDir, src);
      if (!file || !canInlineMore(file.bytes)) return match;
      return `${prefix}data:${file.mime};base64,${bytesToBase64(file.bytes)}${suffix}`;
    }
  );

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
      if (!db.objectStoreNames.contains(STORE_BUNDLE_ASSETS)) {
        const assetStore = db.createObjectStore(STORE_BUNDLE_ASSETS, { keyPath: 'key' });
        assetStore.createIndex('by_pack', 'packId', { unique: false });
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

export async function saveLaylaBundleAssetsToIdb(
  packId: string,
  assets: LaylaExternalAssetEntry[]
): Promise<void> {
  const db = await openLaylaDb();
  try {
    // Clear previous external assets for this packId first
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLE_ASSETS, 'readwrite');
      const store = tx.objectStore(STORE_BUNDLE_ASSETS);
      const idx = store.index('by_pack');
      const req = idx.openCursor(IDBKeyRange.only(packId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('기존 번들 에셋 정리 실패'));
    });

    const CHUNK = 200;
    const now = new Date().toISOString();
    for (let i = 0; i < assets.length; i += CHUNK) {
      const slice = assets.slice(i, i + CHUNK);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BUNDLE_ASSETS, 'readwrite');
        const store = tx.objectStore(STORE_BUNDLE_ASSETS);
        for (const item of slice) {
          const copy = new Uint8Array(item.bytes.byteLength);
          copy.set(item.bytes);
          store.put({
            key: `${packId}:${item.path}`,
            packId,
            path: item.path,
            mime: item.mime,
            size: item.bytes.byteLength,
            blob: new Blob([copy], { type: item.mime }),
            updatedAt: now,
          } satisfies LaylaBundleAssetRecord);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('대용량 에셋 저장 실패'));
      });
    }
  } finally {
    db.close();
  }
}

export async function loadLaylaBundleAssetFromIdb(
  packId: string,
  relativePath: string
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const cleanPath = normalizeMiniAppRelativePath(relativePath, false);
  const db = await openLaylaDb();
  try {
    const exact = await new Promise<LaylaBundleAssetRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_BUNDLE_ASSETS).get(`${packId}:${cleanPath}`);
      req.onsuccess = () => resolve((req.result as LaylaBundleAssetRecord) || null);
      req.onerror = () => reject(req.error || new Error('번들 에셋 읽기 실패'));
    });
    if (exact?.blob) {
      const buf = await exact.blob.arrayBuffer();
      return { mime: exact.mime, bytes: new Uint8Array(buf) };
    }
    // Case-insensitive fallback scan for this packId
    const lowerTarget = cleanPath.toLowerCase();
    const matched = await new Promise<LaylaBundleAssetRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BUNDLE_ASSETS, 'readonly');
      const idx = tx.objectStore(STORE_BUNDLE_ASSETS).index('by_pack');
      const req = idx.openCursor(IDBKeyRange.only(packId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(null);
          return;
        }
        const rec = cursor.value as LaylaBundleAssetRecord;
        if (rec.path.toLowerCase() === lowerTarget) {
          resolve(rec);
          return;
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error || new Error('번들 에셋 검색 실패'));
    });
    if (!matched?.blob) return null;
    const buf = await matched.blob.arrayBuffer();
    return { mime: matched.mime, bytes: new Uint8Array(buf) };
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
        [STORE_BUNDLES, STORE_PRIVATE_FILES, STORE_DATABASES, STORE_BUNDLE_ASSETS],
        'readwrite'
      );
      tx.objectStore(STORE_BUNDLES).delete(packId);
      tx.objectStore(STORE_DATABASES).delete(packId);
      const deletePackCursor = (storeName: string) => {
        const store = tx.objectStore(storeName);
        const idx = store.index('by_pack');
        const cursorReq = idx.openCursor(IDBKeyRange.only(packId));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
      };
      deletePackCursor(STORE_PRIVATE_FILES);
      deletePackCursor(STORE_BUNDLE_ASSETS);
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
  const incomingCopy = new Uint8Array(incomingBytes.byteLength);
  incomingCopy.set(incomingBytes);
  const key = `${packId}:${cleanPath}`;
  const mime = guessLaylaAssetMime(cleanPath);

  const db = await openLaylaDb();
  let finalBlob: Blob;
  try {
    if (options?.append) {
      const existing = await new Promise<LaylaPrivateFileRecord | null>((resolve, reject) => {
        const tx = db.transaction(STORE_PRIVATE_FILES, 'readonly');
        const req = tx.objectStore(STORE_PRIVATE_FILES).get(key);
        req.onsuccess = () => resolve((req.result as LaylaPrivateFileRecord) || null);
        req.onerror = () => reject(req.error || new Error('기존 파일 읽기 실패'));
      });
      if (existing?.blob) {
        finalBlob = new Blob([existing.blob, incomingCopy], { type: mime });
      } else if (existing?.bytes) {
        const legacyCopy = new Uint8Array(existing.bytes.byteLength);
        legacyCopy.set(existing.bytes);
        finalBlob = new Blob([legacyCopy, incomingCopy], { type: mime });
      } else {
        finalBlob = new Blob([incomingCopy], { type: mime });
      }
    } else {
      finalBlob = new Blob([incomingCopy], { type: mime });
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRIVATE_FILES, 'readwrite');
      tx.objectStore(STORE_PRIVATE_FILES).put({
        key,
        packId,
        path: cleanPath,
        mime,
        blob: finalBlob,
        size: finalBlob.size,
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
    await downloadBlobCrossPlatform(finalBlob, basename, 'KoraMiniApp');
  }

  return {
    filename: cleanPath,
    success: true,
    size: finalBlob.size,
  };
}

export async function readMiniAppPrivateFileBlob(
  packId: string,
  filename: string
): Promise<{ mime: string; blob: Blob; size: number } | null> {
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
    if (!record) return null;
    const mime = record.mime || 'application/octet-stream';
    if (record.blob) {
      return { mime, blob: record.blob, size: record.blob.size };
    }
    if (record.bytes) {
      const copy = new Uint8Array(record.bytes.byteLength);
      copy.set(record.bytes);
      const blob = new Blob([copy], { type: mime });
      return { mime, blob, size: blob.size };
    }
    return null;
  } finally {
    db.close();
  }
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
    let bytes: Uint8Array;
    if (record.blob) {
      bytes = new Uint8Array(await record.blob.arrayBuffer());
    } else if (record.bytes) {
      bytes = record.bytes;
    } else {
      return {
        filename: cleanPath,
        content_base64: null,
        message: 'File not found',
      };
    }
    return {
      filename: cleanPath,
      content_base64: `data:${record.mime || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`,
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

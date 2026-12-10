#!/usr/bin/env node
/**
 * Deterministic build-time patcher that prepares upstream kwaroran/RisuAI
 * to run cleanly as a self-contained mini-app under `/risu/` inside Kora Studio Android APK.
 *
 * Usage: node scripts/patch-risuai-for-kora.mjs <risuai-checkout-dir> <kora-bridge-js-path>
 */
import fs from 'node:fs';
import path from 'node:path';

const risuDir = process.argv[2];
const bridgeSrcPath = process.argv[3];

if (!risuDir || !bridgeSrcPath) {
  console.error('Usage: node scripts/patch-risuai-for-kora.mjs <risuDir> <bridgeJsPath>');
  process.exit(1);
}

// 1. Copy kora-risu-bridge.js into RisuAI's public/ directory
const publicDir = path.join(risuDir, 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.copyFileSync(bridgeSrcPath, path.join(publicDir, 'kora-risu-bridge.js'));
console.log('[patch-risuai] Copied kora-risu-bridge.js to public/');

// 2. Neutralize public/sw.js so RisuAI never registers a conflicting Service Worker
const swPath = path.join(publicDir, 'sw.js');
fs.writeFileSync(
  swPath,
  `self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', () => self.clients.claim());\n`,
  'utf8'
);
console.log('[patch-risuai] Neutralized public/sw.js');

// 3. Patch index.html to inject kora-risu-bridge.js first and remove root manifest
const indexHtmlPath = path.join(risuDir, 'index.html');
let indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
indexHtml = indexHtml.replace(/<link[^>]*rel=["']manifest["'][^>]*>\s*/gi, '');
if (!indexHtml.includes('kora-risu-bridge.js')) {
  indexHtml = indexHtml.replace(
    /<head([^>]*)>/i,
    '<head$1>\n    <script src="/risu/kora-risu-bridge.js"></script>'
  );
}
fs.writeFileSync(indexHtmlPath, indexHtml, 'utf8');
console.log('[patch-risuai] Patched index.html with /risu/kora-risu-bridge.js');

// 4. Patch vite.config.ts to set base: '/risu/' and disable sourcemaps for lean APK size
const viteCfgPath = path.join(risuDir, 'vite.config.ts');
let viteCfg = fs.readFileSync(viteCfgPath, 'utf8');
if (!viteCfg.includes("base: '/risu/'")) {
  viteCfg = viteCfg.replace(
    /return\s*\{/,
    "return {\n    base: '/risu/',"
  );
}
viteCfg = viteCfg.replace(/sourcemap:\s*[^,\n}]+/g, 'sourcemap: false');
fs.writeFileSync(viteCfgPath, viteCfg, 'utf8');
console.log('[patch-risuai] Patched vite.config.ts (base: /risu/, sourcemap: false)');

// 5. Patch src/ts/bootstrap.ts so Service Worker image mode (/sw/img/...) is NEVER enabled
//    and global error/unhandledrejection handlers guard against null/undefined values.
const bootstrapPath = path.join(risuDir, 'src', 'ts', 'bootstrap.ts');
if (fs.existsSync(bootstrapPath)) {
  let bootstrapCode = fs.readFileSync(bootstrapPath, 'utf8');
  let bootstrapPatched = false;
  const swInitRegex = /if\s*\(\s*navigator\.serviceWorker\s*\)\s*\{\s*setUsingSw\(true\)\s*await\s+registerSw\(\)\s*\}\s*else\s*\{\s*setUsingSw\(false\)\s*\}/;
  if (swInitRegex.test(bootstrapCode)) {
    bootstrapCode = bootstrapCode.replace(swInitRegex, 'setUsingSw(false)');
    bootstrapPatched = true;
    console.log('[patch-risuai] Patched src/ts/bootstrap.ts (disabled /sw/img/ mode -> direct IndexedDB Blob URLs)');
  }
  const errorHandlerRegex = /const\s+errorHandler\s*=\s*\(event:\s*ErrorEvent\)\s*=>\s*\{\s*console\.error\(event\.error\);\s*if\s*\(\s*!\s*\(\s*event\.error\.target\s+instanceof\s+Worker\s*\)\s*\)\s*\{\s*alertError\(event\.error\);\s*\}\s*\};\s*const\s+rejectHandler\s*=\s*\(event:\s*PromiseRejectionEvent\)\s*=>\s*\{\s*console\.error\(event\.reason\);\s*alertError\(event\.reason\);\s*\};/;
  if (errorHandlerRegex.test(bootstrapCode)) {
    bootstrapCode = bootstrapCode.replace(
      errorHandlerRegex,
      `const errorHandler = (event: ErrorEvent) => {
        console.error(event.error);
        if (!event.error) {
            return;
        }
        if (!(event.error?.target instanceof Worker)) {
            alertError(event.error);
        }
    };
    const rejectHandler = (event: PromiseRejectionEvent) => {
        console.error(event.reason);
        if (event.reason === undefined || event.reason === null) {
            return;
        }
        alertError(event.reason);
    };`
    );
    bootstrapPatched = true;
    console.log('[patch-risuai] Patched src/ts/bootstrap.ts (null-safe errorHandler & rejectHandler)');
  }
  const accountCheckRegex = /if\s*\(\s*getDatabase\(\)\.account\s*\)\s*\{\s*LoadingStatusState\.text\s*=\s*"Checking Account Data\.\.\."\s*try\s*\{\s*await\s+loadRisuAccountData\(\)\s*\}\s*catch\s*\(error\)\s*\{\s*\}\s*\}/;
  if (accountCheckRegex.test(bootstrapCode)) {
    bootstrapCode = bootstrapCode.replace(
      accountCheckRegex,
      `if (getDatabase().account) {
                LoadingStatusState.text = "Checking Account Data..."
                try {
                    await Promise.race([
                        loadRisuAccountData(),
                        sleep(6000)
                    ])
                } catch (error) { }
            }`
    );
    bootstrapPatched = true;
    console.log('[patch-risuai] Patched src/ts/bootstrap.ts (6s timeout guard on Checking Account Data...)');
  }
  const persistRegex = /await\s+navigator\.storage\.persist\(\)/;
  if (persistRegex.test(bootstrapCode)) {
    bootstrapCode = bootstrapCode.replace(
      persistRegex,
      'await Promise.race([navigator.storage.persist(), sleep(2000)])'
    );
    bootstrapPatched = true;
    console.log('[patch-risuai] Patched src/ts/bootstrap.ts (2s timeout guard on navigator.storage.persist)');
  }
  if (bootstrapPatched) {
    fs.writeFileSync(bootstrapPath, bootstrapCode, 'utf8');
  }
}

// 5a-2. Patch src/ts/sionyw.ts so Risu Account / Sync fetches never hang forever and fall back to userScriptFetch
const sionywPath = path.join(risuDir, 'src', 'ts', 'sionyw.ts');
if (fs.existsSync(sionywPath)) {
  let sionywCode = fs.readFileSync(sionywPath, 'utf8');
  const risuAuthFetchRegex = /async\s+function\s+fetchProtectedResourceRisuAuthVersion\s*\(url:\s*string,\s*options:\s*RequestInit\s*=\s*\{\},\s*risuAuth:\s*string,\s*arg:ProtectedResourceArg\s*=\s*\{\}\)\s*\{\s*const\s+res\s*=\s*await\s+fetch\(url,\s*\{\s*\.\.\.options,\s*headers:\s*\{\s*'x-risu-auth':\s*risuAuth,\s*\.\.\.options\.headers\s*\}\s*\}\)\s*return\s+res\s*\}/;
  if (risuAuthFetchRegex.test(sionywCode)) {
    sionywCode = sionywCode.replace(
      risuAuthFetchRegex,
      `async function fetchProtectedResourceRisuAuthVersion(url: string, options: RequestInit = {}, risuAuth: string, arg:ProtectedResourceArg = {}) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 15000)
    const reqInit: RequestInit = {
        ...options,
        signal: options.signal ?? controller.signal,
        headers: {
            'x-risu-auth': risuAuth,
            ...options.headers
        }
    }
    try {
        return await fetch(url, reqInit)
    } catch (err) {
        if (typeof (window as any).userScriptFetch === 'function') {
            return await (window as any).userScriptFetch(url, reqInit)
        }
        throw err
    } finally {
        clearTimeout(timeoutId)
    }
}`
    );
    fs.writeFileSync(sionywPath, sionywCode, 'utf8');
    console.log('[patch-risuai] Patched src/ts/sionyw.ts (15s timeout & native fallback on Risu Account fetch)');
  }
}

// 5a-3. Patch src/ts/storage/accountStorage.ts so missing/NaN x-body-size header never crashes AccountStorage.getItem
const accountStoragePath = path.join(risuDir, 'src', 'ts', 'storage', 'accountStorage.ts');
if (fs.existsSync(accountStoragePath)) {
  let accStorageCode = fs.readFileSync(accountStoragePath, 'utf8');
  const bodySizeRegex = /const\s+size\s*=\s*parseInt\(da\.headers\.get\('x-body-size'\)\)\s*const\s+appendable\s*=\s*new\s+Uint8Array\(size\)\s*const\s+reader\s*=\s*da\.body\.getReader\(\)\s*let\s+i\s*=\s*0\s*while\(true\)\{\s*const\s*\{done,\s*value\}\s*=\s*await\s+reader\.read\(\)\s*if\(done\)\{\s*break\s*\}\s*appendable\.set\(value,\s*i\)\s*i\s*\+=\s*value\.length\s*callback\(i\/size\)\s*\}\s*return\s+Buffer\.from\(appendable\)/;
  if (bodySizeRegex.test(accStorageCode)) {
    accStorageCode = accStorageCode.replace(
      bodySizeRegex,
      `const size = parseInt(da.headers.get('x-body-size') || '')
        if (!Number.isFinite(size) || size <= 0 || !da.body) {
            const ab = await da.arrayBuffer()
            callback(1)
            return Buffer.from(ab)
        }
        const chunks: Uint8Array[] = []
        const reader = da.body.getReader()
        let totalRead = 0
        while (true) {
            const { done, value } = await reader.read()
            if (done) {
                break
            }
            if (value && value.length > 0) {
                chunks.push(value)
                totalRead += value.length
                callback(Math.min(1, totalRead / size))
            }
        }
        const merged = new Uint8Array(totalRead)
        let offset = 0
        for (const chunk of chunks) {
            merged.set(chunk, offset)
            offset += chunk.length
        }
        return Buffer.from(merged)`
    );
    fs.writeFileSync(accountStoragePath, accStorageCode, 'utf8');
    console.log('[patch-risuai] Patched src/ts/storage/accountStorage.ts (safe streaming when x-body-size missing/mismatched)');
  }
}

// 5b. Patch src/ts/alert.ts so alertError(undefined/null) never crashes on msg.trim()
const alertPath = path.join(risuDir, 'src', 'ts', 'alert.ts');
if (fs.existsSync(alertPath)) {
  let alertCode = fs.readFileSync(alertPath, 'utf8');
  const alertErrorRegex = /export\s+function\s+alertError\s*\(\s*msg:\s*string\s*\|\s*Error\s*\)\s*\{\s*console\.error\(msg\)\s*const\s+db\s*=\s*getDatabase\(\)\s*let\s+stackTrace:\s*string\s*\|\s*undefined\s*=\s*undefined;\s*if\s*\(\s*typeof\s*\(\s*msg\s*\)\s*!==\s*'string'\s*\)\s*\{\s*try\s*\{\s*if\s*\(\s*msg\s+instanceof\s+Error\s*\)\s*\{\s*stackTrace\s*=\s*msg\.stack\s*msg\s*=\s*msg\.message\s*\}\s*else\s*\{\s*msg\s*=\s*JSON\.stringify\(msg\)\s*\}\s*\}\s*catch\s*\{\s*msg\s*=\s*`\$\{msg\}`\s*\}\s*\}\s*msg\s*=\s*msg\.trim\(\)/;
  if (alertErrorRegex.test(alertCode)) {
    alertCode = alertCode.replace(
      alertErrorRegex,
      `export function alertError(msg: string | Error) {
    console.error(msg)
    if (msg === undefined || msg === null) {
        return
    }
    const db = getDatabase()
    let stackTrace: string | undefined = undefined;

    if (typeof(msg) !== 'string') {
        try{
            if (msg instanceof Error) {
                stackTrace = msg.stack
                msg = msg.message || msg.name || 'Error'
            } else {
                const serialized = JSON.stringify(msg)
                msg = typeof serialized === 'string' ? serialized : String(msg ?? '')
            }
        } catch {
            msg = \`\${msg ?? ''}\`
        }
    }

    msg = String(msg ?? '').trim()
    if (!msg) {
        return
    }`
    );
    fs.writeFileSync(alertPath, alertCode, 'utf8');
    console.log('[patch-risuai] Patched src/ts/alert.ts (guarded alertError against undefined/null trim crash)');
  } else {
    console.warn('[patch-risuai] Warning: alertError pattern did not match src/ts/alert.ts');
  }
}

// 5c. Patch src/ts/util.ts (selectFileByDom) for Android WebView SAF stability:
//     - Longer focus cancel delay (2500ms) + native 'cancel' event so Capacitor's ActivityResult never races focus
//     - Preserve picked files if Android SAF renames/strips extensions
const utilPath = path.join(risuDir, 'src', 'ts', 'util.ts');
if (fs.existsSync(utilPath)) {
  let utilCode = fs.readFileSync(utilPath, 'utf8');
  let utilPatched = false;
  if (/const\s+FILE_DIALOG_FOCUS_DELAY\s*=\s*\d+/.test(utilCode)) {
    utilCode = utilCode.replace(/const\s+FILE_DIALOG_FOCUS_DELAY\s*=\s*\d+/, 'const FILE_DIALOG_FOCUS_DELAY = 2500');
    utilPatched = true;
  }
  const selectFileFilterRegex = /const\s+files\s*=\s*acceptAll\s*\?\s*Array\.from\(fileInput\.files\)\s*:\s*\(Array\.from\(fileInput\.files\)\.filter\(file\s*=>\s*\{\s*const\s+lastDotIndex\s*=\s*file\.name\.lastIndexOf\('\.'\)\s*const\s+fileExtension\s*=\s*lastDotIndex\s*>\s*0\s*\?\s*file\.name\.slice\(lastDotIndex\s*\+\s*1\)\.toLowerCase\(\)\s*:\s*''\s*return\s*!allowedExtensions\s*\|\|\s*allowedExtensions\.map\(normalizeFileExtension\)\.includes\(fileExtension\);\s*\}\)\)/;
  if (selectFileFilterRegex.test(utilCode)) {
    utilCode = utilCode.replace(
      selectFileFilterRegex,
      `const rawPicked = Array.from(fileInput.files);
            const filtered = acceptAll ? rawPicked : rawPicked.filter(file => {
                const lastDotIndex = file.name.lastIndexOf('.');
                const fileExtension = lastDotIndex > 0 ? file.name.slice(lastDotIndex + 1).toLowerCase() : '';
                return !allowedExtensions || allowedExtensions.map(normalizeFileExtension).includes(fileExtension);
            });
            const files = filtered.length > 0 ? filtered : rawPicked`
    );
    utilPatched = true;
  }
  const selectFileClickRegex = /document\.body\.appendChild\(fileInput\);\s*window\.addEventListener\('focus',\s*handleFocus,\s*\{\s*once:\s*true\s*\}\)\s*fileInput\.click\(\);/;
  if (selectFileClickRegex.test(utilCode)) {
    utilCode = utilCode.replace(
      selectFileClickRegex,
      `fileInput.addEventListener('cancel', () => finish([]));
        document.body.appendChild(fileInput);
        window.addEventListener('focus', handleFocus, { once: true });
        fileInput.click();`
    );
    utilPatched = true;
  }
  if (utilPatched) {
    fs.writeFileSync(utilPath, utilCode, 'utf8');
    console.log('[patch-risuai] Patched src/ts/util.ts (Android WebView file picker hardening)');
  }
}

// 6. Patch src/ts/globalApi.svelte.ts for:
//    - Direct IndexedDB -> Blob Object URL asset loading (fixes broken CharX/PNG/WebP/GIF/Audio/Video assets!)
//    - window.userScriptFetch routing for ALL cloud & 127.0.0.1 local requests
//    - Native Android Downloads saving for downloadFile() & LocalWriter (replaces broken external StreamSaver MITM!)
//    - Native external URL opening for openURL()
const globalApiPath = path.join(risuDir, 'src', 'ts', 'globalApi.svelte.ts');
let globalApi = fs.readFileSync(globalApiPath, 'utf8');
let patchCount = 0;

// 6a. Force setUsingSw to always remain false inside embedded mini-app
const setUsingSwRegex = /export\s+function\s+setUsingSw\s*\(\s*value:\s*boolean\s*\)\s*\{\s*usingSw\s*=\s*value;?\s*\}/;
if (setUsingSwRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    setUsingSwRegex,
    `export function setUsingSw(_value: boolean) {\n    usingSw = false;\n}`
  );
  patchCount++;
}

// 6a-2. Route downloadFile() through Kora Studio native Android Downloads bridge when available
const downloadFileElseRegex = /else\s*\{\s*const\s+blob\s*=\s*new\s+Blob\(\[data\],\s*\{\s*type:\s*'application\/octet-stream'\s*\}\)\s*const\s+url\s*=\s*URL\.createObjectURL\(blob\)\s*downloadURL\(url,\s*name\)\s*setTimeout\(\(\)\s*=>\s*\{\s*URL\.revokeObjectURL\(url\)\s*\},\s*10000\)\s*\}/;
if (downloadFileElseRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    downloadFileElseRegex,
    `else {
        if (typeof (window as any).__koraDownloadFile === 'function') {
            const savedNatively = await (window as any).__koraDownloadFile(name, data, 'application/octet-stream');
            if (savedNatively) {
                return;
            }
        }
        const blob = new Blob([data], { type: 'application/octet-stream' })
        const url = URL.createObjectURL(blob)
        downloadURL(url, name)
        setTimeout(() => {
            URL.revokeObjectURL(url)
        }, 10000)
    }`
  );
  patchCount++;
}

// 6a-3. Replace broken external StreamSaver.js MITM in LocalWriter.init() with Kora native streaming writer / Blob fallback
const localWriterStreamRegex = /const\s+writableStream\s*=\s*streamSaver\.createWriteStream\(name\s*\+\s*'\.'\s*\+\s*ext\[0\]\)\s*this\.writer\s*=\s*writableStream\.getWriter\(\)\s*return\s+true/;
if (localWriterStreamRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    localWriterStreamRegex,
    `const targetFileName = name + '.' + (ext[0] || 'bin');
        if (typeof (window as any).__koraCreateNativeWriteStream === 'function') {
            const koraStream = await (window as any).__koraCreateNativeWriteStream(targetFileName, 'application/octet-stream');
            if (koraStream) {
                this.writer = koraStream.getWriter();
                return true;
            }
        }
        const chunks: Uint8Array[] = [];
        const fallbackStream = new WritableStream<Uint8Array>({
            write(chunk) {
                if (chunk instanceof Uint8Array) {
                    chunks.push(new Uint8Array(chunk));
                } else if (ArrayBuffer.isView(chunk)) {
                    const v = chunk as ArrayBufferView;
                    chunks.push(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
                } else if (chunk) {
                    chunks.push(new Uint8Array(chunk as any));
                }
            },
            async close() {
                const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
                const merged = new Uint8Array(total);
                let pos = 0;
                for (const c of chunks) {
                    merged.set(c, pos);
                    pos += c.byteLength;
                }
                chunks.length = 0;
                await downloadFile(targetFileName, merged);
            },
            abort() {
                chunks.length = 0;
            }
        });
        this.writer = fallbackStream.getWriter();
        return true`
  );
  patchCount++;
}

// 6a-4. Route openURL() through Kora Studio native Android browser intent when available
const openUrlRegex = /export\s+function\s+openURL\s*\(\s*url:\s*string\s*\)\s*\{\s*if\s*\(\s*isTauri\s*\)\s*\{\s*open\(url\);?\s*\}\s*else\s*\{\s*window\.open\(url,\s*["']_blank["'][^)]*\);?\s*\}\s*\}/;
if (openUrlRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    openUrlRegex,
    `export function openURL(url: string) {
    if (isTauri) {
        open(url)
    }
    else if (typeof (window as any).__koraOpenExternalUrl === 'function') {
        (window as any).__koraOpenExternalUrl(url)
    }
    else {
        window.open(url, "_blank")
    }
}`
  );
  patchCount++;
}

// 6b. Upgrade getFileSrc IndexedDB branch to use fast cached Blob Object URLs with accurate MIME detection
const getFileSrcElseRegex = /else\s*\{\s*let\s+ind\s*=\s*fileCache\.origin\.indexOf\(loc\)\s*if\s*\(\s*ind\s*===\s*-1\s*\)\s*\{\s*ind\s*=\s*fileCache\.origin\.length\s*fileCache\.origin\.push\(loc\)\s*fileCache\.res\.push\('loading'\)\s*const\s+f:\s*Uint8Array\s*=\s*await\s+forageStorage\.getItem\(loc\)\s+as\s+unknown\s+as\s+Uint8Array\s*fileCache\.res\[ind\]\s*=\s*f\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(f\)\.toString\('base64'\)\}`\s*\}\s*else\s*\{\s*const\s+f\s*=\s*fileCache\.res\[ind\]\s*if\s*\(\s*f\s*===\s*'loading'\s*\)\s*\{\s*while\s*\(\s*fileCache\.res\[ind\]\s*===\s*'loading'\s*\)\s*\{\s*await\s+sleep\(10\)\s*\}\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(fileCache\.res\[ind\]\)\.toString\('base64'\)\}`\s*\}\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(f\)\.toString\('base64'\)\}`\s*\}\s*\}/;

const blobCacheReplacement = `else {
            const koraBlobMap: Record<string, string> = ((window as any).__koraAssetBlobUrls ||= {});
            const koraBlobOrder: string[] = ((window as any).__koraAssetBlobOrder ||= []);
            const koraInflight: Map<string, Promise<string>> = ((window as any).__koraAssetInflight ||= new Map());
            if (koraBlobMap[loc]) {
                const existingIdx = koraBlobOrder.indexOf(loc);
                if (existingIdx !== -1) {
                    koraBlobOrder.splice(existingIdx, 1);
                    koraBlobOrder.push(loc);
                }
                return koraBlobMap[loc];
            }
            if (!(window as any).__koraBlobUnloadHooked) {
                (window as any).__koraBlobUnloadHooked = true;
                window.addEventListener('pagehide', () => {
                    const map = (window as any).__koraAssetBlobUrls || {};
                    for (const k of Object.keys(map)) {
                        try { URL.revokeObjectURL(map[k]); } catch {}
                        delete map[k];
                    }
                    koraBlobOrder.length = 0;
                    koraInflight.clear();
                });
            }
            const existingInflight = koraInflight.get(loc);
            if (existingInflight) {
                return await existingInflight;
            }
            const loadPromise = (async (): Promise<string> => {
                try {
                    const raw: any = await forageStorage.getItem(loc);
                    if (!raw) {
                        return '';
                    }
                    const bytes: Uint8Array = raw instanceof Uint8Array
                        ? raw
                        : (raw instanceof ArrayBuffer
                            ? new Uint8Array(raw)
                            : (ArrayBuffer.isView(raw)
                                ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
                                : (raw instanceof Blob
                                    ? new Uint8Array(await raw.arrayBuffer())
                                    : new Uint8Array(Buffer.from(raw)))));
                    let mime = 'image/png';
                    const lower = loc.toLowerCase();
                    if (bytes.length >= 4) {
                        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) mime = 'image/jpeg';
                        else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) mime = 'image/png';
                        else if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) mime = 'image/gif';
                        else if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) mime = 'image/webp';
                        else if (lower.endsWith('.svg')) mime = 'image/svg+xml';
                        else if (lower.endsWith('.avif')) mime = 'image/avif';
                        else if (lower.endsWith('.mp3')) mime = 'audio/mpeg';
                        else if (lower.endsWith('.wav')) mime = 'audio/wav';
                        else if (lower.endsWith('.ogg')) mime = 'audio/ogg';
                        else if (lower.endsWith('.mp4')) mime = 'video/mp4';
                        else if (lower.endsWith('.webm')) mime = 'video/webm';
                    }
                    const blobUrl = URL.createObjectURL(new Blob([bytes as any], { type: mime }));
                    koraBlobMap[loc] = blobUrl;
                    if (!koraBlobOrder.includes(loc)) {
                        koraBlobOrder.push(loc);
                    }
                    while (koraBlobOrder.length > 200) {
                        const evictedKey = koraBlobOrder.shift();
                        if (evictedKey && koraBlobMap[evictedKey]) {
                            try { URL.revokeObjectURL(koraBlobMap[evictedKey]); } catch {}
                            delete koraBlobMap[evictedKey];
                        }
                    }
                    return blobUrl;
                } catch (err) {
                    console.error('[kora-risu] getFileSrc error:', err);
                    return '';
                }
            })().finally(() => {
                koraInflight.delete(loc);
            });
            koraInflight.set(loc, loadPromise);
            return await loadPromise;
        }`;

if (getFileSrcElseRegex.test(globalApi)) {
  globalApi = globalApi.replace(getFileSrcElseRegex, blobCacheReplacement);
  patchCount++;
}

// 6c. Allow localhost / 127.0.0.1 / LAN requests when window.userScriptFetch is present
const localNetBlockRegex = /if\s*\(\s*useLocalNetworkRoute\s*&&\s*!isTauri\s*&&\s*!isNodeServer\s*\)/g;
if (localNetBlockRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    localNetBlockRegex,
    'if (useLocalNetworkRoute && !isTauri && !isNodeServer && !window.userScriptFetch)'
  );
  patchCount++;
}

const knownHostBlockRegex = /if\s*\(\s*knownHostes\.includes\(urlHost\)\s*&&\s*!isTauri\s*&&\s*!isNodeServer\s*\)/g;
if (knownHostBlockRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    knownHostBlockRegex,
    'if (knownHostes.includes(urlHost) && !isTauri && !isNodeServer && !window.userScriptFetch)'
  );
  patchCount++;
}

// 6d. In globalFetch: prefer window.userScriptFetch BEFORE forcePlainFetch and useLocalNetworkRoute
const globalFetchOrderPattern = /if\s*\(\s*useLocalNetworkRoute\s*\)\s*\{\s*if\s*\(\s*isTauri\s*\)\s*\{\s*return await fetchWithTauri\(url,\s*requestArg\);\s*\}\s*return await fetchWithProxy\(url,\s*requestArg\);\s*\}\s*if\s*\(\s*forcePlainFetch\s*\)\s*\{\s*return await fetchWithPlainFetch\(url,\s*requestArg\);\s*\}/;
if (globalFetchOrderPattern.test(globalApi)) {
  globalApi = globalApi.replace(
    globalFetchOrderPattern,
    `if (window.userScriptFetch) {
                return await fetchWithUSFetch(url, requestArg);
            }
            if (useLocalNetworkRoute) {
                if (isTauri) {
                    return await fetchWithTauri(url, requestArg);
                }
                return await fetchWithProxy(url, requestArg);
            }
            if (forcePlainFetch) {
                return await fetchWithPlainFetch(url, requestArg);
            }`
  );
  patchCount++;
}

// 6e. In fetchNative: never force throughProxy when window.userScriptFetch is provided by Kora Studio
const throughProxyRegex = /let\s+throughProxy\s*=\s*\(!isTauri\)\s*&&\s*\(!isNodeServer\)\s*&&\s*\(!db\.usePlainFetch\)/;
if (throughProxyRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    throughProxyRegex,
    'let throughProxy = (!isTauri) && (!isNodeServer) && (!db.usePlainFetch) && (!window.userScriptFetch)'
  );
  patchCount++;
}

// 6f. Make fetchWithUSFetch resilient when APIs return non-JSON text errors (e.g. 401/502 HTML/plain text)
const usFetchJsonRegex = /const data = arg\.rawResponse \? new Uint8Array\(await response\.arrayBuffer\(\)\) : await response\.json\(\);/;
if (usFetchJsonRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    usFetchJsonRegex,
    `let data;
        if (arg.rawResponse) {
            data = new Uint8Array(await response.arrayBuffer());
        } else {
            const rawText = await response.text();
            try { data = JSON.parse(rawText); } catch { data = rawText; }
        }`
  );
  patchCount++;
}

// 6g. Shorten RisuAI saveDb debounce & expose instant window.__koraFlushRisuDb() for zero data loss
const saveDbDebounceRegex = /(let|const)\s+debounceTime\s*=\s*500\b/;
if (saveDbDebounceRegex.test(globalApi)) {
  globalApi = globalApi.replace(saveDbDebounceRegex, '$1 debounceTime = 180');
  patchCount++;
}

const saveDbLoopRegex = /while\s*\(\s*true\s*\)\s*\{\s*try\s*\{\s*if\s*\(\s*!changed\s*\)\s*\{\s*await\s+sleep\s*\(\s*500\s*\)\s*continue\s*\}/;
if (saveDbLoopRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    saveDbLoopRegex,
    `let koraWakeSave: (() => void) | null = null;
    let koraSavingNow = false;
    let koraFlushWaiters: Array<() => void> = [];
    const koraResolveFlushWaiters = () => {
        const list = koraFlushWaiters;
        koraFlushWaiters = [];
        for (const fn of list) {
            try { fn(); } catch {}
        }
    };
    const koraSleepOrWake = (ms: number) =>
        new Promise<void>((resolve) => {
            const t = setTimeout(() => {
                koraWakeSave = null;
                resolve();
            }, ms);
            koraWakeSave = () => {
                clearTimeout(t);
                koraWakeSave = null;
                resolve();
            };
        });
    (window as any).__koraFlushRisuDb = () => {
        let hadPending = false;
        try {
            hadPending = Boolean(changed);
        } catch {}
        try {
            if (typeof debounceTimer !== 'undefined' && debounceTimer) {
                clearTimeout(debounceTimer);
                debounceTimer = null;
                changed = true;
                hadPending = true;
            }
        } catch {}
        if (!hadPending && !koraSavingNow) {
            koraResolveFlushWaiters();
            return Promise.resolve(false);
        }
        return new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(true), 2500);
            koraFlushWaiters.push(() => {
                clearTimeout(timer);
                resolve(true);
            });
            if (koraWakeSave) koraWakeSave();
        });
    };
    while (true) {
        try {
            if (koraSavingNow) {
                koraSavingNow = false;
                if (!changed) {
                    koraResolveFlushWaiters();
                }
            }
            if (!changed) {
                koraResolveFlushWaiters();
                await koraSleepOrWake(250);
                continue;
            }
            koraSavingNow = true;`
  );
  patchCount++;
}

fs.writeFileSync(globalApiPath, globalApi, 'utf8');
console.log(`[patch-risuai] Patched src/ts/globalApi.svelte.ts (${patchCount} patches applied)`);

if (patchCount < 8) {
  console.warn('[patch-risuai] Warning: fewer than 8 patches matched globalApi.svelte.ts; upstream layout may have changed.');
}

// 6h. Sync RisuAI UI language with Kora Studio's selected app language (`kora_app_language` in shared localStorage)
const databasePath = path.join(risuDir, 'src', 'ts', 'storage', 'database.svelte.ts');
if (fs.existsSync(databasePath)) {
  let dbCode = fs.readFileSync(databasePath, 'utf8');
  let dbPatched = false;
  const changeLangCallRegex = /changeLanguage\s*\(\s*data\.language\s*\)/;
  if (changeLangCallRegex.test(dbCode) && !dbCode.includes('__koraSetRisuLanguage')) {
    const langHelper = `
function koraMapAppLangToRisu(raw: string | null | undefined): string {
    const v = String(raw || '').trim().toLowerCase();
    if (v.startsWith('ko')) return 'ko';
    if (v.startsWith('zh') || v === 'cn') return 'cn';
    if (v.startsWith('en') || v.startsWith('ja') || v.startsWith('fr')) return 'en';
    return '';
}
`;
    dbCode = dbCode.replace(
      changeLangCallRegex,
      `(() => {
        try {
            const koraLang = koraMapAppLangToRisu(window.localStorage?.getItem('kora_app_language'));
            if (koraLang) {
                data.language = koraLang;
            }
        } catch {}
        changeLanguage(data.language);
    })()`
    );
    dbCode = `${langHelper}\n${dbCode}\n
try {
    (window as any).__koraSetRisuLanguage = (rawLang: string) => {
        const mapped = koraMapAppLangToRisu(rawLang);
        if (!mapped) return false;
        try { window.localStorage?.setItem('kora_app_language', rawLang); } catch {}
        try {
            changeLanguage(mapped);
            const cur = typeof getDatabase === 'function' ? getDatabase() : null;
            if (cur && cur.language !== mapped) {
                cur.language = mapped;
                if (typeof setDatabase === 'function') setDatabase(cur);
            }
            return true;
        } catch {
            return false;
        }
    };
} catch {}
`;
    fs.writeFileSync(databasePath, dbCode, 'utf8');
    dbPatched = true;
  }
  console.log(`[patch-risuai] database.svelte.ts Kora language sync: ${dbPatched ? 'applied' : 'skipped'}`);
}

// 7. Rewrite hardcoded root-relative static image paths (/logo*, /icon/*, /welcome/*, etc.) in Svelte/TS files to /risu/*
const srcRoot = path.join(risuDir, 'src');
let rewrittenStaticFiles = 0;
const rootImgPattern =
  /(\bsrc\s*=\s*["']|url\(\s*["']?)\/(logo[^"'()]*|icon\/[^"'()]*|welcome\/[^"'()]*|none\.webp|bg\.webp|sun\.webp|birthday\.png|santa\.png|discord-mark-white\.svg)/g;

function walkAndPatchStaticPaths(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAndPatchStaticPaths(full);
    } else if (/\.(svelte|ts|js)$/.test(entry.name)) {
      const orig = fs.readFileSync(full, 'utf8');
      const next = orig.replace(rootImgPattern, '$1/risu/$2');
      if (next !== orig) {
        fs.writeFileSync(full, next, 'utf8');
        rewrittenStaticFiles++;
      }
    }
  }
}
walkAndPatchStaticPaths(srcRoot);
console.log(`[patch-risuai] Rewrote root static image paths in ${rewrittenStaticFiles} source files`);



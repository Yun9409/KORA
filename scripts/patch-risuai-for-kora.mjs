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
const bootstrapPath = path.join(risuDir, 'src', 'ts', 'bootstrap.ts');
if (fs.existsSync(bootstrapPath)) {
  let bootstrapCode = fs.readFileSync(bootstrapPath, 'utf8');
  const swInitRegex = /if\s*\(\s*navigator\.serviceWorker\s*\)\s*\{\s*setUsingSw\(true\)\s*await\s+registerSw\(\)\s*\}\s*else\s*\{\s*setUsingSw\(false\)\s*\}/;
  if (swInitRegex.test(bootstrapCode)) {
    bootstrapCode = bootstrapCode.replace(swInitRegex, 'setUsingSw(false)');
    fs.writeFileSync(bootstrapPath, bootstrapCode, 'utf8');
    console.log('[patch-risuai] Patched src/ts/bootstrap.ts (disabled /sw/img/ mode -> direct IndexedDB Blob URLs)');
  }
}

// 6. Patch src/ts/globalApi.svelte.ts for:
//    - Direct IndexedDB -> Blob Object URL asset loading (fixes broken CharX/PNG/WebP/GIF/Audio/Video assets!)
//    - window.userScriptFetch routing for ALL cloud & 127.0.0.1 local requests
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

// 6b. Upgrade getFileSrc IndexedDB branch to use fast cached Blob Object URLs with accurate MIME detection
const getFileSrcElseRegex = /else\s*\{\s*let\s+ind\s*=\s*fileCache\.origin\.indexOf\(loc\)\s*if\s*\(\s*ind\s*===\s*-1\s*\)\s*\{\s*ind\s*=\s*fileCache\.origin\.length\s*fileCache\.origin\.push\(loc\)\s*fileCache\.res\.push\('loading'\)\s*const\s+f:\s*Uint8Array\s*=\s*await\s+forageStorage\.getItem\(loc\)\s+as\s+unknown\s+as\s+Uint8Array\s*fileCache\.res\[ind\]\s*=\s*f\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(f\)\.toString\('base64'\)\}`\s*\}\s*else\s*\{\s*const\s+f\s*=\s*fileCache\.res\[ind\]\s*if\s*\(\s*f\s*===\s*'loading'\s*\)\s*\{\s*while\s*\(\s*fileCache\.res\[ind\]\s*===\s*'loading'\s*\)\s*\{\s*await\s+sleep\(10\)\s*\}\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(fileCache\.res\[ind\]\)\.toString\('base64'\)\}`\s*\}\s*return\s+`data:image\/png;base64,\$\{Buffer\.from\(f\)\.toString\('base64'\)\}`\s*\}\s*\}/;

const blobCacheReplacement = `else {
            const koraBlobMap: Record<string, string> = ((window as any).__koraAssetBlobUrls ||= {});
            if (koraBlobMap[loc]) {
                return koraBlobMap[loc];
            }
            let ind = fileCache.origin.indexOf(loc);
            if (ind === -1) {
                ind = fileCache.origin.length;
                fileCache.origin.push(loc);
                fileCache.res.push('loading');
                try {
                    const raw: any = await forageStorage.getItem(loc);
                    if (!raw) {
                        fileCache.res[ind] = 'done';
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
                    fileCache.res[ind] = 'done';
                    return blobUrl;
                } catch (err) {
                    fileCache.res[ind] = 'done';
                    console.error('[kora-risu] getFileSrc error:', err);
                    return '';
                }
            } else {
                if (fileCache.res[ind] === 'loading') {
                    while (fileCache.res[ind] === 'loading') {
                        await sleep(10);
                    }
                }
                return koraBlobMap[loc] || '';
            }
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
        try {
            if (typeof debounceTimer !== 'undefined' && debounceTimer) {
                clearTimeout(debounceTimer);
                debounceTimer = null;
            }
        } catch {}
        changed = true;
        if (koraWakeSave) koraWakeSave();
    };
    while (true) {
        try {
            if (!changed) {
                await koraSleepOrWake(250);
                continue;
            }`
  );
  patchCount++;
}

fs.writeFileSync(globalApiPath, globalApi, 'utf8');
console.log(`[patch-risuai] Patched src/ts/globalApi.svelte.ts (${patchCount} patches applied)`);

if (patchCount < 5) {
  console.warn('[patch-risuai] Warning: fewer than 5 patches matched globalApi.svelte.ts; upstream layout may have changed.');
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


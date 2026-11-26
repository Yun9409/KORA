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

// 5. Patch src/ts/globalApi.svelte.ts so window.userScriptFetch handles ALL cloud & 127.0.0.1 local requests
const globalApiPath = path.join(risuDir, 'src', 'ts', 'globalApi.svelte.ts');
let globalApi = fs.readFileSync(globalApiPath, 'utf8');
let patchCount = 0;

// 5a. Allow localhost / 127.0.0.1 / LAN requests when window.userScriptFetch is present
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

// 5b. In globalFetch: prefer window.userScriptFetch BEFORE forcePlainFetch and useLocalNetworkRoute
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

// 5c. In fetchNative: never force throughProxy when window.userScriptFetch is provided by Kora Studio
const throughProxyRegex = /let\s+throughProxy\s*=\s*\(!isTauri\)\s*&&\s*\(!isNodeServer\)\s*&&\s*\(!db\.usePlainFetch\)/;
if (throughProxyRegex.test(globalApi)) {
  globalApi = globalApi.replace(
    throughProxyRegex,
    'let throughProxy = (!isTauri) && (!isNodeServer) && (!db.usePlainFetch) && (!window.userScriptFetch)'
  );
  patchCount++;
}

// 5d. Make fetchWithUSFetch resilient when APIs return non-JSON text errors (e.g. 401/502 HTML/plain text)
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

fs.writeFileSync(globalApiPath, globalApi, 'utf8');
console.log(`[patch-risuai] Patched src/ts/globalApi.svelte.ts (${patchCount} patches applied)`);

if (patchCount < 3) {
  console.warn('[patch-risuai] Warning: fewer than 3 patches matched globalApi.svelte.ts; upstream layout may have changed.');
}

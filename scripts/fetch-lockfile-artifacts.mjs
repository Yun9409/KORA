#!/usr/bin/env node
/**
 * RONA-AI SHA256 Lockfile Artifact Fetcher & Stager
 *
 * Reads rona-artifacts.lock.json, verifies every downloaded artifact against its
 * pinned SHA256 digest, caches verified downloads under .rona-cache/, and stages:
 *   - native-so-zip      -> android/app/src/main/jniLibs/arm64-v8a/
 *   - android-assets-zip -> android/app/src/main/assets/
 *   - android-aar        -> android/.rona-m2/com/rona/<artifactId>/<version>/
 *   - npm-tgz            -> .rona-packages/<repo>-<version>.tgz
 *   - publicScriptAsset  -> public/<scriptName>
 *   - risu-ota-bundle    -> public/kora-risu-bridge.js (+ dist/risu/ when --stage-dist)
 *
 * Flags:
 *   --stage-dist     Extract locked risu-bundle.zip into dist/risu/ (run after `vite build`)
 *   --skip-native    Skip downloading/staging large native .so/.exe bundles (e.g. web-only build)
 *   --only-packages  Download/stage only npm .tgz packages & public bridge scripts
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LOCK_PATH = path.join(ROOT, 'rona-artifacts.lock.json');
const CACHE_DIR = path.join(ROOT, '.rona-cache');

const args = new Set(process.argv.slice(2));
const STAGE_DIST = args.has('--stage-dist');
const SKIP_NATIVE = args.has('--skip-native');
const ONLY_PACKAGES = args.has('--only-packages');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function unzipArchive(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const pyCode = [
    'import zipfile, sys, os',
    'zpath, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(zpath, "r") as z:',
    '    for m in z.infolist():',
    '        norm = os.path.normpath(os.path.join(out, m.filename))',
    '        if not os.path.abspath(norm).startswith(os.path.abspath(out)):',
    '            raise RuntimeError("Zip path traversal blocked: " + m.filename)',
    '        z.extract(m, out)',
  ].join('\n');
  for (const pyBin of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    try {
      execFileSync(pyBin, ['-c', pyCode, zipPath, destDir], { stdio: 'inherit' });
      return;
    } catch {
      // try next python binary
    }
  }
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', destDir], { stdio: 'inherit' });
}

async function fetchVerifiedAsset(repoKey, asset) {
  const cacheSubdir = path.join(CACHE_DIR, repoKey);
  fs.mkdirSync(cacheSubdir, { recursive: true });
  const cachedPath = path.join(cacheSubdir, asset.name);

  if (fs.existsSync(cachedPath)) {
    const existingHash = sha256File(cachedPath);
    if (existingHash === asset.sha256) {
      console.log(`[cache-hit] ${repoKey}/${asset.name} (sha256=${existingHash.slice(0, 12)})`);
      return cachedPath;
    }
    console.warn(`[cache-stale] ${repoKey}/${asset.name} hash mismatch; re-downloading...`);
    fs.unlinkSync(cachedPath);
  }

  const headers = { 'User-Agent': 'RONA-AI-Lockfile-Fetcher' };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  if (token) headers.Authorization = `Bearer ${token}`;

  console.log(`[download] ${asset.url}`);
  const res = await fetch(asset.url, { redirect: 'follow', headers });
  if (!res.ok) {
    throw new Error(`Failed to download ${asset.url}: HTTP ${res.status}`);
  }
  const tmpPath = `${cachedPath}.tmp`;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(tmpPath, buf);

  const actualHash = sha256File(tmpPath);
  if (actualHash !== asset.sha256) {
    fs.unlinkSync(tmpPath);
    throw new Error(
      `SHA256 mismatch for ${repoKey}/${asset.name}!\n  expected: ${asset.sha256}\n  actual:   ${actualHash}`
    );
  }
  fs.renameSync(tmpPath, cachedPath);
  console.log(`[verified] ${repoKey}/${asset.name} (${buf.length}B, sha256=${actualHash.slice(0, 12)})`);
  return cachedPath;
}

async function main() {
  if (!fs.existsSync(LOCK_PATH)) {
    throw new Error(`Missing lockfile: ${LOCK_PATH}`);
  }
  const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  const entries = lock.artifacts || {};

  if (STAGE_DIST) {
    const risu = entries['rona-mod-risu-bridge'];
    if (!risu) throw new Error('rona-mod-risu-bridge missing in lockfile');
    const zipAsset = risu.assets.find((a) => a.name === 'risu-bundle.zip');
    const verAsset = risu.assets.find((a) => a.name === 'risu-version.json');
    const bridgeAsset = risu.assets.find((a) => a.name === 'kora-risu-bridge.js');
    const zipFile = await fetchVerifiedAsset('rona-mod-risu-bridge', zipAsset);
    const verFile = await fetchVerifiedAsset('rona-mod-risu-bridge', verAsset);
    const bridgeFile = await fetchVerifiedAsset('rona-mod-risu-bridge', bridgeAsset);

    const distRisu = path.join(ROOT, 'dist/risu');
    fs.rmSync(distRisu, { recursive: true, force: true });
    unzipArchive(zipFile, distRisu);
    fs.copyFileSync(verFile, path.join(distRisu, 'kora-risu-meta.json'));
    fs.copyFileSync(bridgeFile, path.join(distRisu, 'kora-risu-bridge.js'));
    fs.copyFileSync(bridgeFile, path.join(ROOT, 'dist/kora-risu-bridge.js'));
    console.log('[staged] dist/risu/ from verified lockfile bundle');
    return;
  }

  for (const [key, entry] of Object.entries(entries)) {
    if (ONLY_PACKAGES && entry.kind !== 'npm-tgz' && entry.kind !== 'risu-ota-bundle') {
      continue;
    }
    if (SKIP_NATIVE && (entry.kind === 'native-so-zip' || entry.kind === 'android-assets-zip')) {
      continue;
    }

    if (entry.kind === 'native-so-zip') {
      const zipAsset = entry.assets.find((a) => a.name.endsWith('.zip'));
      if (!zipAsset) continue;
      const cached = await fetchVerifiedAsset(key, zipAsset);
      const outDir = path.join(ROOT, entry.targetDir);
      unzipArchive(cached, outDir);
      if (process.platform !== 'win32') {
        for (const f of fs.readdirSync(outDir)) {
          if (f === 'libllama_server.so' || f === 'libsd_server.so' || f === 'libsd_cli.so') {
            try { fs.chmodSync(path.join(outDir, f), 0o755); } catch {}
          }
        }
      }
      console.log(`[staged] ${key} -> ${entry.targetDir}`);
    } else if (entry.kind === 'android-assets-zip') {
      const zipAsset = entry.assets.find((a) => a.name.endsWith('.zip'));
      if (!zipAsset) continue;
      const cached = await fetchVerifiedAsset(key, zipAsset);
      const outDir = path.join(ROOT, entry.targetDir);
      unzipArchive(cached, outDir);
      console.log(`[staged] ${key} -> ${entry.targetDir}`);
    } else if (entry.kind === 'android-aar') {
      const groupPath = (entry.groupId || 'com.rona').replace(/\./g, '/');
      const m2Dir = path.join(ROOT, 'android/.rona-m2', groupPath, entry.artifactId, entry.version);
      fs.mkdirSync(m2Dir, { recursive: true });
      for (const a of entry.assets) {
        if (!a.name.endsWith('.aar') && !a.name.endsWith('.pom')) continue;
        const cached = await fetchVerifiedAsset(key, a);
        fs.copyFileSync(cached, path.join(m2Dir, a.name));
      }
      console.log(`[staged] ${entry.groupId}:${entry.artifactId}:${entry.version} -> android/.rona-m2`);
    } else if (entry.kind === 'npm-tgz') {
      const pkgDir = path.join(ROOT, '.rona-packages');
      fs.mkdirSync(pkgDir, { recursive: true });
      const tgzAsset = entry.assets.find((a) => a.name.endsWith('.tgz'));
      if (tgzAsset) {
        const cached = await fetchVerifiedAsset(key, tgzAsset);
        fs.copyFileSync(cached, path.join(pkgDir, tgzAsset.name));
        console.log(`[staged] ${entry.npmName} -> .rona-packages/${tgzAsset.name}`);
      }
      if (entry.publicScriptAsset && entry.targetPublicPath) {
        const scriptAsset = entry.assets.find((a) => a.name === entry.publicScriptAsset);
        if (scriptAsset) {
          const cached = await fetchVerifiedAsset(key, scriptAsset);
          const dst = path.join(ROOT, entry.targetPublicPath);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(cached, dst);
          console.log(`[staged] ${scriptAsset.name} -> ${entry.targetPublicPath}`);
        }
      }
    } else if (entry.kind === 'risu-ota-bundle') {
      const bridgeAsset = entry.assets.find((a) => a.name === 'kora-risu-bridge.js');
      if (bridgeAsset) {
        const cached = await fetchVerifiedAsset(key, bridgeAsset);
        fs.mkdirSync(path.join(ROOT, 'public'), { recursive: true });
        fs.copyFileSync(cached, path.join(ROOT, 'public/kora-risu-bridge.js'));
        console.log(`[staged] kora-risu-bridge.js -> public/kora-risu-bridge.js`);
      }
    }
  }

  console.log('\nAll locked RONA-AI artifacts verified and staged.');
}

main().catch((err) => {
  console.error('[fetch-lockfile-artifacts] ERROR:', err.message || err);
  process.exit(1);
});

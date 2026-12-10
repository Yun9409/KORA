import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const RES_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Headless Chrome/Edge executable not found.');
}

const BROWSER_EXE = findBrowserExecutable();

// Master 108x108 KORA 3-Facet Geometric K-Prism Core
const PILLAR_PATH =
  'M31.5,26 H37.5 A3.5,3.5 0 0 1 41,29.5 V78.5 A3.5,3.5 0 0 1 37.5,82 H31.5 A3.5,3.5 0 0 1 28,78.5 V29.5 A3.5,3.5 0 0 1 31.5,26 Z';
const UPPER_FACET_PATH =
  'M46.4,49.5 L66.5,27.2 A3.5,3.5 0 0 1 69.1,26 H77.2 C79.9,26 81.3,29.2 79.4,31.2 L59.4,51.2 A3.5,3.5 0 0 1 56.9,52.2 H48.2 C45.8,52.2 44.7,51.4 46.4,49.5 Z';
const LOWER_FACET_PATH =
  'M46.4,58.5 L66.5,80.8 A3.5,3.5 0 0 0 69.1,82 H77.2 C79.9,82 81.3,78.8 79.4,76.8 L59.4,56.8 A3.5,3.5 0 0 0 56.9,55.8 H48.2 C45.8,55.8 44.7,56.6 46.4,58.5 Z';

function buildSvg({
  size = 512,
  bgMode = 'squircle', // 'squircle' | 'full' | 'round' | 'none'
  scale = 1,
}) {
  const defs = `
  <defs>
    <linearGradient id="kora-bg-grad" x1="12" y1="8" x2="96" y2="100" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#121622" />
      <stop offset="1" stop-color="#090B10" />
    </linearGradient>
    <linearGradient id="kora-upper-grad" x1="46" y1="52" x2="80" y2="26" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#38BDF8" />
      <stop offset="1" stop-color="#6366F1" />
    </linearGradient>
    <linearGradient id="kora-lower-grad" x1="46" y1="56" x2="80" y2="82" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#6366F1" />
      <stop offset="1" stop-color="#4338CA" />
    </linearGradient>
    <clipPath id="kora-round-clip">
      <circle cx="54" cy="54" r="50" />
    </clipPath>
  </defs>`;

  let bgLayer = '';
  if (bgMode === 'squircle') {
    bgLayer = `
  <rect x="4" y="4" width="100" height="100" rx="24" fill="url(#kora-bg-grad)" />
  <rect x="4.5" y="4.5" width="99" height="99" rx="23.5" stroke="rgba(255,255,255,0.10)" stroke-width="1" />`;
  } else if (bgMode === 'full') {
    bgLayer = `
  <rect x="0" y="0" width="108" height="108" fill="url(#kora-bg-grad)" />`;
  } else if (bgMode === 'round') {
    bgLayer = `
  <circle cx="54" cy="54" r="50" fill="url(#kora-bg-grad)" />
  <circle cx="54" cy="54" r="49.5" stroke="rgba(255,255,255,0.10)" stroke-width="1" />`;
  }

  const transformAttr =
    scale !== 1
      ? ` transform="translate(54 54) scale(${scale}) translate(-54 -54)"`
      : '';

  const prismGroup = `
  <g${transformAttr}>
    <path d="${PILLAR_PATH}" fill="#F8FAFC" />
    <path d="${UPPER_FACET_PATH}" fill="url(#kora-upper-grad)" />
    <path d="${LOWER_FACET_PATH}" fill="url(#kora-lower-grad)" />
  </g>`;

  const inner =
    bgMode === 'round'
      ? `<g clip-path="url(#kora-round-clip)">${bgLayer}${prismGroup}</g>`
      : `${bgLayer}${prismGroup}`;

  return `<svg width="${size}" height="${size}" viewBox="0 0 108 108" fill="none" xmlns="http://www.w3.org/2000/svg">${defs}${inner}
</svg>\n`;
}

function renderSvgToPng(svgContent, width, height, outPath, tmpDir) {
  const htmlPath = path.join(tmpDir, `icon-${width}x${height}-${Date.now()}.html`);
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: transparent !important;
  }
  svg {
    display: block;
    width: ${width}px;
    height: ${height}px;
  }
</style>
</head>
<body>${svgContent}</body>
</html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;
  execFileSync(
    BROWSER_EXE,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${width},${height}`,
      '--default-background-color=00000000',
      `--screenshot=${outPath}`,
      fileUrl,
    ],
    { stdio: 'pipe' }
  );
}

function inspectPng(filePath, expectedWidth, expectedHeight, expectTransparency) {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') {
    throw new Error(`Invalid PNG signature in ${filePath}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(
      `PNG size mismatch for ${filePath}: expected ${expectedWidth}x${expectedHeight}, got ${width}x${height}`
    );
  }
  if (expectTransparency) {
    if (colorType !== 6) {
      throw new Error(`Expected RGBA colorType=6 for ${filePath}, got ${colorType}`);
    }
    // Decompress IDAT chunks and verify corner pixel (row 0, col 0) alpha is 0
    let offset = 8;
    const idatParts = [];
    while (offset < buf.length) {
      const len = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
      if (type === 'IDAT') {
        idatParts.push(buf.subarray(offset + 8, offset + 8 + len));
      }
      offset += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idatParts));
    const filterType = raw[0];
    if (filterType !== 0) {
      // Even with Sub/Up/Paeth, row 0 pixel 0 alpha can be checked: for Sub (1) left is 0, for Up (2) above is 0
      if (filterType === 1 || filterType === 2) {
        const cornerAlpha = raw[4];
        if (cornerAlpha !== 0) {
          throw new Error(`Expected transparent corner in ${filePath}, got alpha=${cornerAlpha}`);
        }
      }
    } else {
      const cornerAlpha = raw[4];
      if (cornerAlpha !== 0) {
        throw new Error(`Expected transparent corner in ${filePath}, got alpha=${cornerAlpha}`);
      }
    }
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kora-icons-'));
try {
  // 1. Master Web SVGs & Manifest
  const logoSvg = buildSvg({ size: 512, bgMode: 'squircle', scale: 1 });
  fs.writeFileSync(path.join(PUBLIC_DIR, 'kora-logo.svg'), logoSvg, 'utf8');
  fs.writeFileSync(path.join(PUBLIC_DIR, 'favicon.svg'), logoSvg, 'utf8');

  const manifest = {
    name: 'KORA',
    short_name: 'KORA',
    description: '모듈형 로컬 AI 스튜디오 & 창작 허브',
    start_url: '/',
    display: 'standalone',
    background_color: '#090B10',
    theme_color: '#090B10',
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
    ],
  };
  fs.writeFileSync(
    path.join(PUBLIC_DIR, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  // 2. Web / PWA PNGs
  const webTargets = [
    { file: path.join(PUBLIC_DIR, 'favicon-32.png'), size: 32, bgMode: 'squircle', scale: 1, transparent: true },
    { file: path.join(PUBLIC_DIR, 'apple-touch-icon.png'), size: 180, bgMode: 'full', scale: 0.92, transparent: false },
    { file: path.join(PUBLIC_DIR, 'icon-192.png'), size: 192, bgMode: 'full', scale: 0.92, transparent: false },
    { file: path.join(PUBLIC_DIR, 'icon-512.png'), size: 512, bgMode: 'full', scale: 0.92, transparent: false },
  ];

  for (const t of webTargets) {
    const svg = buildSvg({ size: t.size, bgMode: t.bgMode, scale: t.scale });
    renderSvgToPng(svg, t.size, t.size, t.file, tmpDir);
    inspectPng(t.file, t.size, t.size, t.transparent);
  }

  // 3. Android Mipmap PNGs
  const androidDensities = [
    { name: 'mdpi', launcher: 48, fg: 108 },
    { name: 'hdpi', launcher: 72, fg: 162 },
    { name: 'xhdpi', launcher: 96, fg: 216 },
    { name: 'xxhdpi', launcher: 144, fg: 324 },
    { name: 'xxxhdpi', launcher: 192, fg: 432 },
  ];

  for (const d of androidDensities) {
    const dir = path.join(RES_DIR, `mipmap-${d.name}`);

    const launcherOut = path.join(dir, 'ic_launcher.png');
    renderSvgToPng(
      buildSvg({ size: d.launcher, bgMode: 'squircle', scale: 1 }),
      d.launcher,
      d.launcher,
      launcherOut,
      tmpDir
    );
    inspectPng(launcherOut, d.launcher, d.launcher, true);

    const roundOut = path.join(dir, 'ic_launcher_round.png');
    renderSvgToPng(
      buildSvg({ size: d.launcher, bgMode: 'round', scale: 0.96 }),
      d.launcher,
      d.launcher,
      roundOut,
      tmpDir
    );
    inspectPng(roundOut, d.launcher, d.launcher, true);

    const fgOut = path.join(dir, 'ic_launcher_foreground.png');
    renderSvgToPng(
      buildSvg({ size: d.fg, bgMode: 'none', scale: 0.84 }),
      d.fg,
      d.fg,
      fgOut,
      tmpDir
    );
    inspectPng(fgOut, d.fg, d.fg, true);
  }

  console.log('Successfully generated and verified all KORA Web/PWA/Android icons.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

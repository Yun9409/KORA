// build.mjs — reassembles src/ into index.html (plain concatenation, order
// from src/js/_order.json). No bundler: each JS module is already valid
// standalone top-level script (verified by `npm run check`), so joining
// them in order is exactly equivalent to the original single file.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHELL = path.join(__dirname, 'src', 'shell');
const JS = path.join(__dirname, 'src', 'js');
const OUT = path.join(__dirname, 'index.html');

function read(p) { return readFileSync(p, 'utf-8'); }

function assemble() {
  const order = JSON.parse(read(path.join(JS, '_order.json')));
  const parts = [
    read(path.join(SHELL, 'head.html')),
    '<style>\n',
    read(path.join(SHELL, 'styles.css')),
    '</style>\n',
    read(path.join(SHELL, 'head_close.html')),
    read(path.join(SHELL, 'body.html')),
    read(path.join(SHELL, 'script_open.html')),
    order.map(f => read(path.join(JS, f))).join('\n'),
    read(path.join(SHELL, 'tail.html')),
  ];
  return parts.join('');
}

function sha(s) { return createHash('sha256').update(s).digest('hex').slice(0, 16); }

const mode = process.argv[2] || 'build';
const html = assemble();

if (mode === 'build') {
  writeFileSync(OUT, html);
  console.log(`built index.html — ${html.length.toLocaleString()} bytes, sha ${sha(html)}`);
  console.log(`  ${JSON.parse(read(path.join(JS, '_order.json'))).length} js modules + shell`);
} else if (mode === 'verify') {
  if (!existsSync(OUT)) {
    console.error('index.html does not exist yet — run `npm run build` first.');
    process.exit(1);
  }
  const current = read(OUT);
  if (current === html) {
    console.log(`verify OK — index.html matches src/ exactly (${html.length.toLocaleString()} bytes, sha ${sha(html)})`);
  } else {
    console.error(`verify FAILED — index.html does not match a fresh build from src/.`);
    console.error(`  built from src/: ${html.length} bytes, sha ${sha(html)}`);
    console.error(`  on disk:         ${current.length} bytes, sha ${sha(current)}`);
    console.error('  Someone likely hand-edited index.html directly — edit src/ instead and rebuild.');
    process.exit(1);
  }
} else {
  console.error('usage: node build.mjs [build|verify]');
  process.exit(1);
}

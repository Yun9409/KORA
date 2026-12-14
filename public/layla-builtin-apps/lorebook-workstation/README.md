# Lorebook Workstation

Trigger-based lore book editor for Layla. Split into editable source files
instead of one hand-edited 130KB `index.html`, under the same packaging
pattern as Latex/Mini App Creator — a mini-app zip can carry more than the
four required files, Layla just ignores the extras.

## This zip is importable into Layla as-is

`app.json`, `index.html`, `icon.png`, `bg.jpg` sit at the root, already
built. Layla reads those four and ignores everything else, so the source
tree rides along in the same zip.

## Build

```bash
npm run build     # reassemble src/ -> index.html
npm run verify    # rebuild in memory, confirm index.html matches src/ exactly
npm run check     # confirm every module still parses and no hazards crept in
```

No dependencies — `build.mjs` is plain Node.

**Edit `src/`, never the root `index.html`.** The root file is generated;
anything typed into it is lost on the next build. `npm run verify` catches drift.

## Structure

Unlike Sidekick/Latex, this app is NOT wrapped in one shared-scope IIFE —
every section is already independent top-level script (`const X = ...`,
top-level `function`s), so each module is valid standalone JS on its own.
That's what makes a plain concatenation safe: `npm run check` proves every
module passes `node --check` by itself, and given that, joining them in
order is exactly equivalent to the original single file. Verified
byte-identical to the v1.9.1 upload by sha256, including a destructive
test — deleted `index.html`, rebuilt purely from `src/`, still identical.

| module | what's in it |
| --- | --- |
| `src/shell/head.html` | `<!DOCTYPE>` through `<title>`, before `<style>` |
| `src/shell/styles.css` | all CSS (tags added back by build.mjs) |
| `src/shell/head_close.html` | `</head><body>` |
| `src/shell/body.html` | the body markup (header/panels/nav/sheet/toast) |
| `src/shell/script_open.html` | just the `<script>` tag |
| `src/shell/tail.html` | `</script></body></html>` |
| `src/js/00-crash-banner.js` | on-screen error banner (window `error`/`unhandledrejection`), registered first so it catches init-time errors too |
| `src/js/01-layla-bridge.js` | `Bridge` — the raw postMessage queue (self-contained, offline-aware) |
| `src/js/02-state-helpers.js` | `Store`, book normalization, trigger-matching helpers |
| `src/js/03-tabs-header.js` | tab switching, header chip, activity light |
| `src/js/04-book-tab.js` | 📖 Book tab — plain-English analyzer |
| `src/js/05-test-tab.js` | 🧪 Test tab — Trigger Lab + live chat |
| `src/js/06-builder-tab.js` | 🛠️ Builder tab — entry cards + AI generator |
| `src/js/07-library-tab.js` | 💾 Library tab — save/load/export/AI import |
| `src/js/08-learn-tab.js` | 🎓 Learn tab — field guide + Ask AI |
| `src/js/09-build-assistant.js` | 💬 Chat tab — build assistant, ACTION-line grammar |
| `src/js/10-boot.js` | the closing `(async function boot(){...})()` |

`src/js/_order.json` is the concatenation order — same array `build.mjs`
and `check-modules.mjs` both read, so there's exactly one place that
defines module order.

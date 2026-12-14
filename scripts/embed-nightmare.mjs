#!/usr/bin/env node
/**
 * Embeds AbrahamPaulJ/nightmare-mobile (automatically tracking latest release or
 * alpha/pre-release APK, with fallback v1.6.364) as a native Android Library module
 * (`:nightmare`) inside Kora Studio's Android project, with 100% Korean localization,
 * built-in Korean Danbooru CSV tag dictionary, CP949/UTF-8 Korean CSV import support,
 * and KoraBridge in-process integration.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const NIGHTMARE_REPO = 'https://github.com/AbrahamPaulJ/nightmare-mobile.git';
const NIGHTMARE_FALLBACK_TAG = 'v1.6.364';
const NIGHTMARE_FALLBACK_VERSION_CODE = 671;

async function resolveNightmareRelease() {
  const envTag = (process.env.NIGHTMARE_TAG || '').trim();
  const envApkUrl = (process.env.NIGHTMARE_APK_URL || '').trim();
  if (envTag && envTag.toLowerCase() !== 'latest') {
    const ver = envTag.replace(/^v/i, '');
    return {
      tag: envTag,
      version: ver,
      prerelease: String(process.env.NIGHTMARE_PRERELEASE || '').toLowerCase() === 'true',
      apkUrl:
        envApkUrl ||
        `https://github.com/AbrahamPaulJ/nightmare-mobile/releases/download/${envTag}/nightmare-${ver}.apk`,
    };
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'KoraStudio-Builder',
  };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    // Query full releases list so alpha / pre-release builds with an APK asset are tracked automatically
    const res = await fetch(
      'https://api.github.com/repos/AbrahamPaulJ/nightmare-mobile/releases?per_page=30',
      { headers },
    );
    if (res.ok) {
      const list = await res.json();
      const candidates = (Array.isArray(list) ? list : [])
        .filter((r) => r && !r.draft && Array.isArray(r.assets))
        .map((r) => {
          const apkAsset = r.assets.find(
            (a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url,
          );
          return apkAsset
            ? { r, apkAsset, ts: Date.parse(r.published_at || r.created_at || '') || 0 }
            : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.ts - a.ts);

      if (candidates.length > 0) {
        const picked = candidates[0];
        const tag = String(picked.r.tag_name || '').trim();
        if (tag) {
          const ver = tag.replace(/^v/i, '');
          return {
            tag,
            version: ver,
            prerelease: Boolean(picked.r.prerelease),
            apkUrl: picked.apkAsset.browser_download_url,
          };
        }
      }
    }
  } catch (err) {
    console.warn(`Warning: Could not query Nightmare releases (${err?.message || err}); trying /releases/latest`);
  }

  try {
    const res = await fetch(
      'https://api.github.com/repos/AbrahamPaulJ/nightmare-mobile/releases/latest',
      { headers },
    );
    if (res.ok) {
      const data = await res.json();
      const tag = String(data.tag_name || '').trim();
      if (tag) {
        const ver = tag.replace(/^v/i, '');
        const apkAsset = Array.isArray(data.assets)
          ? data.assets.find(
              (a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'),
            )
          : null;
        return {
          tag,
          version: ver,
          prerelease: Boolean(data.prerelease),
          apkUrl:
            apkAsset?.browser_download_url ||
            `https://github.com/AbrahamPaulJ/nightmare-mobile/releases/download/${tag}/nightmare-${ver}.apk`,
        };
      }
    }
  } catch (err) {
    console.warn(`Warning: Could not query latest Nightmare release (${err?.message || err}); falling back to ${NIGHTMARE_FALLBACK_TAG}`);
  }

  const ver = NIGHTMARE_FALLBACK_TAG.replace(/^v/i, '');
  return {
    tag: NIGHTMARE_FALLBACK_TAG,
    version: ver,
    prerelease: false,
    apkUrl: `https://github.com/AbrahamPaulJ/nightmare-mobile/releases/download/${NIGHTMARE_FALLBACK_TAG}/nightmare-${ver}.apk`,
  };
}

const resolvedRelease = await resolveNightmareRelease();
const NIGHTMARE_TAG = resolvedRelease.tag;
const NIGHTMARE_VERSION = resolvedRelease.version;
const NIGHTMARE_PRERELEASE = Boolean(resolvedRelease.prerelease);
const NIGHTMARE_APK_URL = resolvedRelease.apkUrl;

const TMP_DIR = process.env.NIGHTMARE_TMP || '/tmp/kora-nightmare-stage';
const SAFE_TAG_DIR = NIGHTMARE_TAG.replace(/[^a-zA-Z0-9._-]/g, '_');
const SRC_DIR = path.join(TMP_DIR, `src-${SAFE_TAG_DIR}`);
const APK_FILE = path.join(TMP_DIR, `nightmare-${NIGHTMARE_VERSION}.apk`);
const APK_UNZIP = path.join(TMP_DIR, 'apk');
const TARGET_MOD = path.join(ROOT, 'android', 'nightmare');
const TARGET_MAIN = path.join(TARGET_MOD, 'src', 'main');

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    ensureDir(dst);
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    ensureDir(path.dirname(dst));
    fs.copyFileSync(src, dst);
  }
}

function rmDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function stripAppName(xml) {
  return xml.replace(/^\s*<string\s+name="app_name"[^>]*>.*?<\/string>\s*\r?\n?/gm, '');
}

/**
 * Overlay Korean translations onto upstream values/strings.xml so any brand-new string keys
 * introduced by future Nightmare Mobile releases are automatically preserved (zero R.string breakages).
 */
function mergeKoreanStringsXml(upstreamEnXml, koreanXml) {
  if (!upstreamEnXml) return koreanXml;
  const koMap = new Map();
  const strRegex = /<string\s+([^>]*?\bname="([^"]+)"[^>]*)>([\s\S]*?)<\/string>/g;
  let m;
  while ((m = strRegex.exec(koreanXml)) !== null) {
    koMap.set(m[2], m[0]);
  }
  const seenUpstream = new Set();
  let merged = upstreamEnXml.replace(strRegex, (full, _attrs, name) => {
    seenUpstream.add(name);
    if (name === 'app_name') return '';
    return koMap.get(name) || full;
  });
  const extraKoEntries = [];
  for (const [name, tagXml] of koMap.entries()) {
    if (name === 'app_name') continue;
    if (!seenUpstream.has(name)) {
      extraKoEntries.push(`    ${tagXml}`);
    }
  }
  if (extraKoEntries.length > 0) {
    merged = merged.replace(
      /<\/resources>\s*$/,
      `${extraKoEntries.join('\n')}\n</resources>\n`,
    );
  }
  return merged;
}

console.log(`=== Embedding Nightmare Mobile ${NIGHTMARE_TAG}${NIGHTMARE_PRERELEASE ? ' (alpha/prerelease)' : ''} as :nightmare Android Library ===`);

ensureDir(TMP_DIR);

// 1. Clone resolved Nightmare Mobile release tag (reuse if already cloned in local testing)
if (!fs.existsSync(path.join(SRC_DIR, 'app', 'src', 'main', 'java'))) {
  rmDir(SRC_DIR);
  run('git', ['clone', '--depth', '1', '--branch', NIGHTMARE_TAG, NIGHTMARE_REPO, SRC_DIR]);
}

// Parse upstream versionCode dynamically so BuildConfig.VERSION_CODE stays in sync across releases
let NIGHTMARE_VERSION_CODE = NIGHTMARE_FALLBACK_VERSION_CODE;
const upstreamGradlePath = path.join(SRC_DIR, 'app', 'build.gradle.kts');
if (fs.existsSync(upstreamGradlePath)) {
  const gText = fs.readFileSync(upstreamGradlePath, 'utf8');
  const vcMatch = gText.match(/\bversionCode\s*=\s*(\d+)/);
  if (vcMatch) {
    NIGHTMARE_VERSION_CODE = Number(vcMatch[1]) || NIGHTMARE_FALLBACK_VERSION_CODE;
  }
}
console.log(`Resolved Nightmare versionCode=${NIGHTMARE_VERSION_CODE}, versionName=${NIGHTMARE_VERSION}`);

// 2. Download matching official release APK to extract prebuilt ARM64 native binaries
if (!fs.existsSync(APK_FILE) || fs.statSync(APK_FILE).size < 10_000_000) {
  run('curl', ['-fSL', '--retry', '3', '-o', APK_FILE, NIGHTMARE_APK_URL]);
}

rmDir(APK_UNZIP);
ensureDir(APK_UNZIP);
run('unzip', [
  '-qo',
  APK_FILE,
  'lib/arm64-v8a/*.so',
  'assets/ditlibs/*',
  'assets/npu/*',
  '-d',
  APK_UNZIP,
]);

// 3. Stage clean :nightmare Android library module
rmDir(TARGET_MOD);
ensureDir(TARGET_MAIN);

copyRecursive(path.join(SRC_DIR, 'app', 'src', 'main', 'java'), path.join(TARGET_MAIN, 'java'));
copyRecursive(path.join(SRC_DIR, 'app', 'src', 'main', 'res'), path.join(TARGET_MAIN, 'res'));
copyRecursive(path.join(SRC_DIR, 'app', 'src', 'main', 'assets'), path.join(TARGET_MAIN, 'assets'));

// Copy prebuilt ARM64 native binaries + Qualcomm QNN Hexagon HTP/NPU libs & canary assets
const jniSrc = path.join(APK_UNZIP, 'lib', 'arm64-v8a');
const jniDst = path.join(TARGET_MAIN, 'jniLibs', 'arm64-v8a');
ensureDir(jniDst);
const requiredNightmareSos = ['libstable_diffusion_core.so', 'libnmjs.so', 'libnmqnn.so'];
for (const so of requiredNightmareSos) {
  const from = path.join(jniSrc, so);
  if (!fs.existsSync(from)) {
    throw new Error(`Missing required native binary in Nightmare release APK: ${so}`);
  }
  fs.copyFileSync(from, path.join(jniDst, so));
}
if (fs.existsSync(jniSrc)) {
  for (const entry of fs.readdirSync(jniSrc)) {
    if (!entry.endsWith('.so') || requiredNightmareSos.includes(entry)) continue;
    // Copy any extra QNN / Hexagon NPU / Nightmare runtime libraries without colliding with Gradle/llama libs
    if (/^lib(Qnn|qnn|nm|Hexagon|hexagon|htp|cdsp|snpe)/i.test(entry)) {
      fs.copyFileSync(path.join(jniSrc, entry), path.join(jniDst, entry));
    }
  }
}

copyRecursive(path.join(APK_UNZIP, 'assets', 'ditlibs'), path.join(TARGET_MAIN, 'assets', 'ditlibs'));
copyRecursive(path.join(APK_UNZIP, 'assets', 'npu'), path.join(TARGET_MAIN, 'assets', 'npu'));

// Stamp ditlibs timestamps so Gradle asset merge never reuses stale 1981 zip timestamps
const ditDir = path.join(TARGET_MAIN, 'assets', 'ditlibs');
if (fs.existsSync(ditDir)) {
  const now = new Date();
  for (const f of fs.readdirSync(ditDir)) {
    fs.utimesSync(path.join(ditDir, f), now, now);
  }
}

// 4. Remove colliding mipmap launcher icons & rename file_paths.xml -> nightmare_file_paths.xml
const resDir = path.join(TARGET_MAIN, 'res');
for (const entry of fs.readdirSync(resDir)) {
  if (entry.startsWith('mipmap')) {
    rmDir(path.join(resDir, entry));
  }
}

const origFilePaths = path.join(resDir, 'xml', 'file_paths.xml');
const nmFilePaths = path.join(resDir, 'xml', 'nightmare_file_paths.xml');
if (fs.existsSync(origFilePaths)) {
  fs.renameSync(origFilePaths, nmFilePaths);
}

// 5. Install 100% Korean strings as BOTH default (values/) and values-ko/, moving English to values-en/
const origStringsPath = path.join(resDir, 'values', 'strings.xml');
const enStringsDir = path.join(resDir, 'values-en');
const koStringsDir = path.join(resDir, 'values-ko');
ensureDir(enStringsDir);
ensureDir(koStringsDir);

let enXml = '';
if (fs.existsSync(origStringsPath)) {
  enXml = stripAppName(fs.readFileSync(origStringsPath, 'utf8'));
  const enLivePreviewStrings = `    <string name="live_preview_title">Live preview</string>
    <string name="live_preview_note">Shows intermediate denoising frames while generating. Some models skip previews in low-RAM mode.</string>
    <string name="live_preview_toggle">Show live preview</string>
    <string name="live_preview_toggle_hint">Turn off to skip intermediate decodes for slightly faster renders.</string>
    <string name="live_preview_stride">Preview interval</string>
    <string name="live_preview_stride_hint">Update preview every N steps. Lower values are smoother; higher values are faster.</string>
    <string name="live_preview_stride_unit">" steps"</string>
    <string name="live_preview_dit">DiT live preview (experimental)</string>
    <string name="live_preview_dit_hint">Also request previews on DiT models (MOSS, FLUX, Z-Image). Off by default because extra VAE memory can abort final decode.</string>
</resources>
`;
  const enXmlWithPreview = enXml.includes('name="live_preview_title"')
    ? enXml
    : enXml.replace(/<\/resources>\s*$/, enLivePreviewStrings);
  fs.writeFileSync(path.join(enStringsDir, 'strings.xml'), enXmlWithPreview, 'utf8');
}

const koStringsSrc = path.join(ROOT, 'scripts', 'nightmare-ko', 'strings.xml');
if (!fs.existsSync(koStringsSrc)) {
  throw new Error(`Missing Korean localization file: ${koStringsSrc}`);
}
const koXml = fs.readFileSync(koStringsSrc, 'utf8');
const mergedKoXml = mergeKoreanStringsXml(enXml, koXml);
fs.writeFileSync(path.join(resDir, 'values', 'strings.xml'), mergedKoXml, 'utf8');
fs.writeFileSync(path.join(koStringsDir, 'strings.xml'), mergedKoXml, 'utf8');

// Strip app_name from all other values-*/strings.xml so Kora Studio's app_name is never overridden
for (const entry of fs.readdirSync(resDir)) {
  if (entry.startsWith('values-')) {
    const p = path.join(resDir, entry, 'strings.xml');
    if (fs.existsSync(p)) {
      fs.writeFileSync(p, stripAppName(fs.readFileSync(p, 'utf8')), 'utf8');
    }
  }
}

// Update locales_config.xml with Korean first
fs.writeFileSync(
  path.join(resDir, 'xml', 'locales_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<locale-config xmlns:android="http://schemas.android.com/apk/res/android">
    <locale android:name="ko" />
    <locale android:name="en" />
    <locale android:name="ja" />
    <locale android:name="zh" />
    <locale android:name="ru" />
</locale-config>
`,
  'utf8',
);

// Patch SettingsScreen.kt APP_LANGUAGES to include Korean ("ko" to "한국어")
const settingsScreenPath = path.join(TARGET_MAIN, 'java', 'com', 'abrah', 'nightmare', 'ui', 'SettingsScreen.kt');
if (fs.existsSync(settingsScreenPath)) {
  let ss = fs.readFileSync(settingsScreenPath, 'utf8');
  ss = ss.replace(
    'listOf("" to null, "en" to "English", "ru" to "Русский", "zh" to "中文", "ja" to "日本語")',
    'listOf("" to null, "ko" to "한국어", "en" to "English", "ja" to "日本語", "zh" to "中文", "ru" to "Русский")',
  );
  fs.writeFileSync(settingsScreenPath, ss, 'utf8');
}

// 6. Patch ShareCredit.kt so it uses Kora Studio's application icon instead of removed R.mipmap.ic_launcher
const shareCreditPath = path.join(TARGET_MAIN, 'java', 'com', 'abrah', 'nightmare', 'ShareCredit.kt');
if (fs.existsSync(shareCreditPath)) {
  let sc = fs.readFileSync(shareCreditPath, 'utf8');
  sc = sc.replace(
    'ContextCompat.getDrawable(context, R.mipmap.ic_launcher)?.let { icon ->',
    'runCatching { context.packageManager.getApplicationIcon(context.packageName) }.getOrNull()?.let { icon ->',
  );
  fs.writeFileSync(shareCreditPath, sc, 'utf8');
}

// 7. Replace PromptTranslate.kt with zero-Foxlet stub (keeps public API 100% compatible)
const promptTranslatePath = path.join(TARGET_MAIN, 'java', 'com', 'abrah', 'nightmare', 'PromptTranslate.kt');
fs.writeFileSync(
  promptTranslatePath,
  `package com.abrah.nightmare

import android.content.Context
import java.io.File

/**
 * Embedded Kora Studio compatibility layer for PromptTranslate (Foxlet-free).
 * Korean tag autocomplete is handled natively via built-in Korean Danbooru CSV in TagDictionary.
 */
object PromptTranslate {
    enum class Source(val code: String, val dirName: String, val files: List<Pair<String, Long>>) {
        RU("ru", "ruen", emptyList()),
        ZH("zh", "zhen", emptyList());

        val bytes: Long get() = 0L
        val installId: String get() = "translate:$code"
    }

    const val BASE = "https://huggingface.co/AbrahamPJ/nightmare-translate/resolve/main/"

    fun detect(text: String): Source? = null

    fun dir(context: Context, source: Source): File =
        File(ModelCatalog.root(context), "translate/\${source.dirName}")

    fun installed(context: Context, source: Source): Boolean = false

    fun bytesOnDisk(context: Context, source: Source): Long = 0L

    fun install(
        context: Context,
        source: Source,
        onProgress: (ModelInstaller.Progress) -> Unit,
        isCancelled: () -> Boolean,
    ) {
        throw IllegalStateException("한국어 프롬프트는 내장 한국어 CSV 태그 자동완성을 사용하세요.")
    }

    fun delete(context: Context, source: Source) {
        dir(context, source).deleteRecursively()
    }

    suspend fun translate(context: Context, prompt: String, source: Source): String = prompt

    sealed interface Piece {
        fun render(): String
        data class Sep(val text: String) : Piece { override fun render() = text }
        data class Text(val lead: String, val core: String, val tail: String) : Piece {
            override fun render() = lead + core + tail
        }
    }

    fun splitPrompt(prompt: String): List<Piece> = listOf(Piece.Text("", prompt, ""))
}
`,
  'utf8',
);

// 8. Install built-in Korean Danbooru CSV + upgrade TagDictionary.kt for auto-seeded Korean CSV & CP949/UTF-8 import
const koCsvSrc = path.join(ROOT, 'scripts', 'nightmare-ko', 'danbooru_ko.csv');
const koCsvDst = path.join(TARGET_MAIN, 'assets', 'tags', 'danbooru_ko.csv');
ensureDir(path.dirname(koCsvDst));
fs.copyFileSync(koCsvSrc, koCsvDst);

const tagDictPath = path.join(TARGET_MAIN, 'java', 'com', 'abrah', 'nightmare', 'TagDictionary.kt');
fs.writeFileSync(
  tagDictPath,
  `package com.abrah.nightmare

import android.content.Context
import android.net.Uri
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets

/**
 * Tag autocomplete dictionary with built-in Korean Danbooru CSV auto-seeding,
 * UTF-8 + CP949/EUC-KR Korean CSV import, and space-insensitive Korean search.
 */
object TagDictionary {
    const val DOWNLOAD_URL = "https://huggingface.co/AbrahamPJ/nightmare-tags/resolve/main/danbooru.csv"
    const val DOWNLOAD_BYTES = 3_518_020L
    const val DOWNLOAD_NAME = "danbooru.csv"
    private const val BUILTIN_KO_ASSET = "tags/danbooru_ko.csv"
    private const val BUILTIN_KO_NAME = "기본 한국어 Danbooru CSV"
    private const val PREFS = "tag_dictionary"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_MAIN_NAME = "main_name"
    private const val KEY_TR_NAME = "translation_name"
    private const val KEY_SEEDED_KO = "seeded_ko_v1"

    data class State(
        val enabled: Boolean,
        val mainName: String?,
        val mainCount: Int,
        val translationName: String?,
        val translationCount: Int,
    )

    data class Suggestion(
        val tag: String,
        val count: Int,
        val category: Int,
        val translation: String?,
        val alias: String?,
    )

    internal class Entry(
        val tag: String,
        val norm: String,
        val aliases: List<String>,
        val normAliases: List<String>,
        val category: Int,
        val count: Int,
        var translation: String? = null,
    )

    @Volatile private var entries: List<Entry>? = null
    @Volatile private var counts: Pair<Int, Int>? = null

    fun dir(ctx: Context): File = File(ctx.filesDir, "tags").apply { mkdirs() }
    private fun mainFile(ctx: Context) = File(dir(ctx), "main.csv")
    private fun translationFile(ctx: Context) = File(dir(ctx), "translation.csv")

    private fun ensureBuiltinKoreanSeeded(ctx: Context) {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (p.getBoolean(KEY_SEEDED_KO, false)) return
        synchronized(this) {
            if (p.getBoolean(KEY_SEEDED_KO, false)) return
            runCatching {
                val koText = ctx.assets.open(BUILTIN_KO_ASSET).bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
                val trFile = translationFile(ctx)
                if (!trFile.exists() || trFile.length() == 0L) {
                    trFile.writeText(koText, StandardCharsets.UTF_8)
                    p.edit().putString(KEY_TR_NAME, BUILTIN_KO_NAME).apply()
                }
                val mf = mainFile(ctx)
                if (!mf.exists() || mf.length() == 0L) {
                    val starterLines = koText.lineSequence()
                        .map { it.trim() }
                        .filter { it.isNotEmpty() && !it.startsWith("#") }
                        .mapIndexedNotNull { idx, line ->
                            val cells = csvCells(line)
                            val tag = cells.getOrNull(0)?.trim().orEmpty()
                            if (tag.isEmpty()) null else "$tag,0,\${100000 - idx},"
                        }
                        .joinToString("\\n")
                    if (starterLines.isNotEmpty()) {
                        mf.writeText(starterLines, StandardCharsets.UTF_8)
                        p.edit().putString(KEY_MAIN_NAME, BUILTIN_KO_NAME).apply()
                    }
                }
                p.edit().putBoolean(KEY_SEEDED_KO, true).apply()
                invalidate()
            }
        }
    }

    fun state(ctx: Context): State {
        ensureBuiltinKoreanSeeded(ctx)
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val main = mainFile(ctx).takeIf { it.length() > 0 }
        val tr = translationFile(ctx).takeIf { it.length() > 0 }
        val (mc, tc) = counts ?: (lineCount(main) to lineCount(tr)).also { counts = it }
        return State(
            enabled = p.getBoolean(KEY_ENABLED, true),
            mainName = main?.let { p.getString(KEY_MAIN_NAME, DOWNLOAD_NAME) },
            mainCount = if (main != null) mc else 0,
            translationName = tr?.let { p.getString(KEY_TR_NAME, BUILTIN_KO_NAME) },
            translationCount = if (tr != null) tc else 0,
        )
    }

    fun setEnabled(ctx: Context, on: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, on).apply()
    }

    fun active(ctx: Context): Boolean {
        ensureBuiltinKoreanSeeded(ctx)
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, true) &&
            mainFile(ctx).length() > 0
    }

    private fun decodeCsvBytes(bytes: ByteArray): String {
        val cleaned = if (bytes.size >= 3 &&
            bytes[0] == 0xEF.toByte() &&
            bytes[1] == 0xBB.toByte() &&
            bytes[2] == 0xBF.toByte()
        ) {
            bytes.copyOfRange(3, bytes.size)
        } else {
            bytes
        }
        try {
            val dec = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
            return dec.decode(ByteBuffer.wrap(cleaned)).toString()
        } catch (_: CharacterCodingException) {
            for (csName in listOf("MS949", "x-windows-949", "EUC-KR")) {
                val decoded = runCatching { String(cleaned, Charset.forName(csName)) }.getOrNull()
                if (decoded != null) return decoded
            }
            return String(cleaned, StandardCharsets.UTF_8)
        }
    }

    fun import(ctx: Context, uri: Uri, name: String, translation: Boolean): Int {
        ensureBuiltinKoreanSeeded(ctx)
        val rawBytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            ?: throw IllegalStateException("$name 파일을 읽을 수 없습니다")
        val text = decodeCsvBytes(rawBytes)
        val lines = text.lineSequence()
        val n = if (translation) parseTranslation(lines).size else parseMain(lines).size
        if (n == 0) {
            throw IllegalStateException("$name 파일에서 읽을 수 있는 \${if (translation) "한국어 번역" else "태그"} 항목을 찾지 못했습니다")
        }
        val target = if (translation) translationFile(ctx) else mainFile(ctx)
        target.writeText(text, StandardCharsets.UTF_8)
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(if (translation) KEY_TR_NAME else KEY_MAIN_NAME, name)
            .putBoolean(KEY_SEEDED_KO, true)
            .apply()
        invalidate()
        return n
    }

    fun download(ctx: Context, onProgress: (ModelInstaller.Progress) -> Unit, isCancelled: () -> Boolean) {
        ensureBuiltinKoreanSeeded(ctx)
        val part = File(dir(ctx), "$DOWNLOAD_NAME.part")
        UpscalerCatalog.download(DOWNLOAD_URL, part, DOWNLOAD_BYTES, onProgress, isCancelled)
        if (part.length() != DOWNLOAD_BYTES) {
            part.delete()
            throw IllegalStateException("태그 사전 다운로드 크기 불일치: \${part.length()} / $DOWNLOAD_BYTES bytes")
        }
        mainFile(ctx).delete()
        if (!part.renameTo(mainFile(ctx))) {
            part.copyTo(mainFile(ctx), overwrite = true)
            part.delete()
        }
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_MAIN_NAME, DOWNLOAD_NAME)
            .putBoolean(KEY_SEEDED_KO, true)
            .apply()
        invalidate()
    }

    fun clear(ctx: Context, translation: Boolean) {
        (if (translation) translationFile(ctx) else mainFile(ctx)).delete()
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_SEEDED_KO, true)
            .apply()
        invalidate()
    }

    private fun invalidate() {
        entries = null
        counts = null
    }

    fun ensureLoaded(ctx: Context) {
        ensureBuiltinKoreanSeeded(ctx)
        if (entries != null) return
        val main = mainFile(ctx).takeIf { it.length() > 0 } ?: return
        val list = main.bufferedReader(StandardCharsets.UTF_8).useLines { parseMain(it) }
        val trMap = LinkedHashMap<String, String>()
        // Always include built-in Korean translations as base fallback, overridden by user's translation.csv
        runCatching {
            ctx.assets.open(BUILTIN_KO_ASSET).bufferedReader(StandardCharsets.UTF_8).useLines { lines ->
                trMap.putAll(parseTranslation(lines))
            }
        }
        translationFile(ctx).takeIf { it.length() > 0 }?.bufferedReader(StandardCharsets.UTF_8)?.useLines { lines ->
            trMap.putAll(parseTranslation(lines))
        }
        if (trMap.isNotEmpty()) {
            attachTranslations(list, trMap)
        }
        entries = list
    }

    internal fun attachTranslations(list: List<Entry>, tr: Map<String, String>) {
        val byNorm = tr.mapKeys { (k, _) -> normalise(k) }
        for (e in list) e.translation = tr[e.tag] ?: byNorm[e.norm]
    }

    fun suggest(query: String, limit: Int = 12): List<Suggestion> = suggestFrom(entries.orEmpty(), query, limit)

    internal fun parseMain(lines: Sequence<String>): List<Entry> {
        val seen = HashSet<String>()
        return lines.mapNotNull { raw ->
            val cells = csvCells(raw.trim())
            val tag = cells.getOrNull(0)?.trim()?.removePrefix("\\uFEFF").orEmpty()
            if (tag.isEmpty() || tag.equals("tag", ignoreCase = true) || !seen.add(tag)) return@mapNotNull null
            val aliases = cells.getOrNull(3)?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty()
            Entry(
                tag = tag,
                norm = normalise(tag),
                aliases = aliases,
                normAliases = aliases.map(::normalise),
                category = cells.getOrNull(1)?.trim()?.toIntOrNull() ?: 0,
                count = cells.getOrNull(2)?.trim()?.toIntOrNull() ?: 0,
            )
        }.toList()
    }

    internal fun parseTranslation(lines: Sequence<String>): Map<String, String> {
        val map = LinkedHashMap<String, String>()
        for (raw in lines) {
            val cells = csvCells(raw.trim())
            if (cells.size < 2) continue
            val c0 = cells[0].trim().removePrefix("\\uFEFF")
            val tr = cells.drop(1).map { it.trim() }.lastOrNull { it.isNotEmpty() && it.toIntOrNull() == null }
            if (c0.isEmpty() || tr == null) continue
            if (c0.equals("tag", ignoreCase = true) && (tr.equals("translation", ignoreCase = true) || tr.equals("korean", ignoreCase = true) || tr == "한국어" || tr == "번역")) continue
            // Support both "english_tag,한국어" and "한국어,english_tag" CSV layouts automatically
            val c0HasNonAscii = c0.any { it.code > 0x7F }
            val trHasNonAscii = tr.any { it.code > 0x7F }
            if (c0HasNonAscii && !trHasNonAscii) {
                map[tr] = c0
            } else {
                map[c0] = tr
            }
        }
        return map
    }

    internal fun suggestFrom(list: List<Entry>, query: String, limit: Int): List<Suggestion> {
        val q = query.trim()
        if (q.isEmpty() || list.isEmpty()) return emptyList()
        if (q.any { it.code > 0x7F }) {
            val compactQ = q.replace(" ", "")
            return list.asSequence()
                .filter { e ->
                    val tr = e.translation ?: return@filter false
                    tr.contains(q, ignoreCase = true) || tr.replace(" ", "").contains(compactQ, ignoreCase = true)
                }
                .sortedByDescending { it.count }
                .take(limit)
                .map { Suggestion(it.tag, it.count, it.category, it.translation, null) }
                .toList()
        }
        val n = normalise(q)
        if (n.length < 2) return emptyList()
        val prefix = ArrayList<Suggestion>()
        val inner = ArrayList<Suggestion>()
        for (e in list) {
            when {
                e.norm.startsWith(n) -> prefix += Suggestion(e.tag, e.count, e.category, e.translation, null)
                else -> {
                    val alias = e.normAliases.indexOfFirst { it.startsWith(n) }
                    if (alias >= 0) prefix += Suggestion(e.tag, e.count, e.category, e.translation, e.aliases[alias])
                    else if (e.norm.contains(n)) inner += Suggestion(e.tag, e.count, e.category, e.translation, null)
                }
            }
        }
        return (prefix.sortedByDescending { it.count } + inner.sortedByDescending { it.count }).take(limit)
    }

    internal fun normalise(s: String): String = s.trim().lowercase().replace(' ', '_')

    fun promptText(tag: String): String =
        tag.replace('_', ' ').replace("(", "\\\\(").replace(")", "\\\\)")

    fun wordAt(text: String, caret: Int): IntRange? {
        if (caret <= 0 || caret > text.length) return null
        var start = caret
        while (start > 0 && text[start - 1] !in SEPARATORS) start--
        while (start < caret && text[start].isWhitespace()) start++
        return if (start < caret) start until caret else null
    }

    private const val SEPARATORS = ",\\n()[]{}<>|，、；（）【】"

    fun complete(text: String, range: IntRange, tag: String): Pair<String, Int> {
        val insert = promptText(tag)
        val after = text.substring(range.last + 1)
        val sep = if (after.trimStart().startsWith(",")) "" else ", "
        val out = text.substring(0, range.first) + insert + sep + after.trimStart()
        return out to (range.first + insert.length + sep.length)
    }

    private fun lineCount(f: File?): Int = f?.bufferedReader(StandardCharsets.UTF_8)?.useLines { s -> s.count { it.isNotBlank() } } ?: 0

    private fun csvCells(line: String): List<String> {
        if (line.isEmpty()) return emptyList()
        val out = ArrayList<String>(4)
        val cur = StringBuilder()
        var quoted = false
        var i = 0
        while (i < line.length) {
            val c = line[i]
            when {
                c == '"' && quoted && i + 1 < line.length && line[i + 1] == '"' -> { cur.append('"'); i++ }
                c == '"' -> quoted = !quoted
                c == ',' && !quoted -> { out += cur.toString(); cur.setLength(0) }
                else -> cur.append(c)
            }
            i++
        }
        out += cur.toString()
        return out
    }
}
`,
  'utf8',
);

// 9. Add NightmareFileProvider.kt (avoids Manifest collision with Capacitor's androidx.core.content.FileProvider)
const nmPkgDir = path.join(TARGET_MAIN, 'java', 'com', 'abrah', 'nightmare');
fs.writeFileSync(
  path.join(nmPkgDir, 'NightmareFileProvider.kt'),
  `package com.abrah.nightmare

import androidx.core.content.FileProvider

/** Dedicated FileProvider subclass so :nightmare never collides with Capacitor's FileProvider. */
class NightmareFileProvider : FileProvider()
`,
  'utf8',
);

// 10. Add KoraBridge.kt for zero-friction in-process integration with Kora Studio
fs.writeFileSync(
  path.join(nmPkgDir, 'KoraBridge.kt'),
  `package com.abrah.nightmare

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.os.Process
import com.abrah.nightmare.api.ApiService
import com.abrah.nightmare.api.ApiSettings
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * In-process bridge called from KoraOnDevicePlugin via reflection so Kora Studio can
 * launch Nightmare's native Compose UI directly, auto-start Nightmare's embedded
 * local API server, AND cleanly unload all Nightmare native engines/services before
 * loading any local LLM (mutual exclusion for on-device RAM).
 */
object KoraBridge {

    private fun syncSavedLocale(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences("kora_locale_sync", Context.MODE_PRIVATE)
        val tag = prefs.getString("nightmare_locale", "")?.trim().orEmpty()
        if (tag.isEmpty()) return
        runCatching {
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                val lm = context.getSystemService(android.app.LocaleManager::class.java)
                if (lm != null && lm.applicationLocales.toLanguageTags() != tag) {
                    lm.applicationLocales = android.os.LocaleList.forLanguageTags(tag)
                }
            }
        }
        runCatching {
            val delegateCls = Class.forName("androidx.appcompat.app.AppCompatDelegate")
            val listCompatCls = Class.forName("androidx.core.os.LocaleListCompat")
            val forTags = listCompatCls.getMethod("forLanguageTags", String::class.java)
            val localeList = forTags.invoke(null, tag)
            val getLocales = delegateCls.getMethod("getApplicationLocales")
            val curObj = getLocales.invoke(null)
            val toTags = listCompatCls.getMethod("toLanguageTags")
            val curTag = toTags.invoke(curObj) as? String ?: ""
            if (curTag != tag) {
                val setLocales = delegateCls.getMethod("setApplicationLocales", listCompatCls)
                setLocales.invoke(null, localeList)
            }
        }
    }

    @JvmStatic
    fun ensureNightmareVaultDir(context: Context): java.io.File {
        val appCtx = context.applicationContext ?: context
        val base = appCtx.getExternalFilesDir(null) ?: appCtx.filesDir
        val vaultRoot = java.io.File(base, "kora_vault").apply {
            if (!exists()) mkdirs()
            runCatching {
                val nm = java.io.File(this, ".nomedia")
                if (!nm.exists()) nm.createNewFile()
            }
        }
        return java.io.File(vaultRoot, "nightmare_out").apply {
            if (!exists()) mkdirs()
            runCatching {
                val nm = java.io.File(this, ".nomedia")
                if (!nm.exists()) nm.createNewFile()
            }
        }
    }

    @JvmStatic
    fun getOutputDir(context: Context): String = ensureNightmareVaultDir(context).absolutePath

    @JvmStatic
    fun deleteImage(context: Context, fileName: String): Boolean {
        val clean = java.io.File(fileName.trim()).name
        if (clean.isEmpty() || clean == "." || clean == "..") return false
        val appCtx = context.applicationContext ?: context
        var deleted = false
        val dirs = listOf(
            ensureNightmareVaultDir(appCtx),
            java.io.File(appCtx.filesDir, "results"),
        )
        for (dir in dirs) {
            if (!dir.isDirectory) continue
            val target = java.io.File(dir, clean)
            if (target.isFile && runCatching { target.delete() }.getOrDefault(false)) {
                deleted = true
            }
        }
        return deleted
    }

    @JvmStatic
    fun openStudio(context: Context) {
        syncSavedLocale(context)
        runCatching { ensureNightmareVaultDir(context) }
        runCatching { LivePreviewBridge.load(context.applicationContext) }
        val intent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    @JvmStatic
    fun ensureApiRunning(context: Context): String {
        val appCtx = context.applicationContext
        runCatching { ensureNightmareVaultDir(appCtx) }
        runCatching { LivePreviewBridge.load(appCtx) }
        runCatching { SelectedModel.load(appCtx) }
        runCatching { ModelCatalog.refreshInstalled(appCtx) }
        runCatching { TagDictionary.state(appCtx) }

        ApiSettings.setEnabled(appCtx, true)
        ApiSettings.setCors(appCtx, true)
        val token = ApiSettings.token(appCtx)
        val baseUrl = "http://127.0.0.1:\${ApiSettings.PORT}"

        runCatching { ApiService.syncWith(appCtx) }

        var reachable = false
        val deadline = System.currentTimeMillis() + 7000L
        while (System.currentTimeMillis() < deadline) {
            if (pingInfo(baseUrl)) {
                reachable = true
                break
            }
            try {
                Thread.sleep(150L)
            } catch (_: InterruptedException) {
                break
            }
        }

        return buildStatusJson(appCtx, reachable, baseUrl, token)
    }

    @JvmStatic
    fun getStatus(context: Context): String {
        val appCtx = context.applicationContext
        runCatching { SelectedModel.load(appCtx) }
        runCatching { ModelCatalog.refreshInstalled(appCtx) }
        val baseUrl = "http://127.0.0.1:\${ApiSettings.PORT}"
        val token = ApiSettings.token(appCtx)
        val reachable = pingInfo(baseUrl)
        return buildStatusJson(appCtx, reachable, baseUrl, token)
    }

    @JvmStatic
    fun isRunning(context: Context): Boolean {
        val baseUrl = "http://127.0.0.1:\${ApiSettings.PORT}"
        if (pingInfo(baseUrl)) return true
        val appCtx = context.applicationContext
        return runCatching {
            val am = appCtx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            @Suppress("DEPRECATION")
            val services = am?.getRunningServices(64).orEmpty()
            services.any { svc ->
                val cls = svc.service.className
                cls.startsWith("com.abrah.nightmare.") &&
                    (cls.contains("BackendKeepAliveService") || cls.contains("ApiService"))
            }
        }.getOrDefault(false)
    }

    @JvmStatic
    fun unloadAll(context: Context): Boolean {
        val appCtx = context.applicationContext
        runCatching { LivePreviewBridge.endRun() }
        var didUnload = false
        val baseUrl = "http://127.0.0.1:\${ApiSettings.PORT}"
        val token = runCatching { ApiSettings.token(appCtx) }.getOrDefault("")

        // 1. If local Nightmare API is up, try graceful HTTP unload endpoints first
        if (pingInfo(baseUrl)) {
            didUnload = true
            for (endpoint in listOf("/unload", "/api/unload", "/sdapi/v1/unload-checkpoint")) {
                runCatching {
                    val conn = (URL("$baseUrl$endpoint").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 500
                        readTimeout = 800
                        doOutput = true
                        if (token.isNotBlank()) {
                            setRequestProperty("Authorization", "Bearer $token")
                        }
                    }
                    try {
                        conn.outputStream.use { it.write("{}".toByteArray()) }
                        conn.responseCode
                    } finally {
                        conn.disconnect()
                    }
                }
            }
        }

        // 2. Disable API keepalive and stop Nightmare's ApiService + BackendKeepAliveService
        runCatching {
            ApiSettings.setEnabled(appCtx, false)
        }
        runCatching {
            if (appCtx.stopService(Intent(appCtx, ApiService::class.java))) {
                didUnload = true
            }
        }
        val serviceClassNames = listOf(
            "com.abrah.nightmare.BackendKeepAliveService",
            "com.abrah.nightmare.backend.BackendKeepAliveService",
            "com.abrah.nightmare.service.BackendKeepAliveService",
            "com.abrah.nightmare.VlmService",
        )
        for (clsName in serviceClassNames) {
            runCatching {
                val cls = Class.forName(clsName)
                if (appCtx.stopService(Intent(appCtx, cls))) {
                    didUnload = true
                }
            }
        }

        // 3. Reflectively invoke any unload/release/close/shutdown hooks on Nightmare native backend holders
        val holderClassNames = listOf(
            "com.abrah.nightmare.Backend",
            "com.abrah.nightmare.BackendManager",
            "com.abrah.nightmare.DiffusionBackend",
            "com.abrah.nightmare.DiffusionEngine",
            "com.abrah.nightmare.StableDiffusion",
            "com.abrah.nightmare.QnnBackend",
            "com.abrah.nightmare.NativeBridge",
            "com.abrah.nightmare.SdEngine",
            "com.abrah.nightmare.EngineManager",
            "com.abrah.nightmare.GenerationManager",
            "com.abrah.nightmare.backend.Backend",
            "com.abrah.nightmare.backend.BackendManager",
            "com.abrah.nightmare.backend.QnnBackend",
            "com.abrah.nightmare.engine.EngineManager",
            "com.abrah.nightmare.api.ApiService",
        )
        val releaseMethodNames = listOf(
            "unloadAll",
            "unloadModel",
            "unload",
            "releaseAll",
            "release",
            "shutdown",
            "destroy",
            "close",
            "free",
            "stopAll",
        )
        for (clsName in holderClassNames) {
            runCatching {
                val cls = Class.forName(clsName)
                val targetInstance = runCatching {
                    cls.getDeclaredField("INSTANCE").apply { isAccessible = true }.get(null)
                }.getOrNull()
                for (mName in releaseMethodNames) {
                    val m = runCatching { cls.getMethod(mName) }.getOrNull() ?: continue
                    runCatching {
                        m.invoke(targetInstance)
                        didUnload = true
                    }
                }
            }
        }

        // 4. Terminate Nightmare's isolated :vlm child process if it is running
        runCatching {
            val am = appCtx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val myPkg = appCtx.packageName
            val myPid = Process.myPid()
            am?.runningAppProcesses?.forEach { proc ->
                if (proc.pid != myPid && proc.processName != null &&
                    proc.processName.startsWith(myPkg) && proc.processName.endsWith(":vlm")
                ) {
                    Process.killProcess(proc.pid)
                    didUnload = true
                }
            }
        }

        System.runFinalization()
        System.gc()
        return didUnload
    }

    private fun pingInfo(baseUrl: String): Boolean {
        return runCatching {
            val conn = (URL("$baseUrl/info").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 600
                readTimeout = 600
            }
            try {
                conn.responseCode in 200..299
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(false)
    }

    private fun buildStatusJson(ctx: Context, running: Boolean, baseUrl: String, token: String): String {
        val modelsRootFile = runCatching { ModelCatalog.root(ctx) }.getOrNull()
        val modelsRootPath = modelsRootFile?.absolutePath ?: ""
        val vaeDirPath = modelsRootFile?.let { java.io.File(it, "vae").absolutePath } ?: ""
        val lorasDirPath = modelsRootFile?.let { java.io.File(it, "loras").absolutePath } ?: ""

        val installedArr = JSONArray()
        val installedList = runCatching { ModelCatalog.installed(ctx) }.getOrDefault(emptyList())
        for (spec in installedList) {
            val modelPath = modelsRootFile?.let { root ->
                runCatching { java.io.File(root, spec.id).absolutePath }.getOrDefault("")
            } ?: ""
            installedArr.put(
                JSONObject()
                    .put("id", spec.id)
                    .put("label", spec.label)
                    .put("family", spec.family.name)
                    .put("path", modelPath),
            )
        }

        val sharedFilesArr = JSONArray()
        if (modelsRootFile != null && modelsRootFile.isDirectory) {
            runCatching {
                val allowedExts = setOf(".safetensors", ".gguf", ".ckpt", ".pt", ".bin", ".mnn")
                fun scanDir(dir: java.io.File, depth: Int) {
                    if (depth > 3 || sharedFilesArr.length() >= 250) return
                    val children = dir.listFiles() ?: return
                    for (child in children) {
                        if (sharedFilesArr.length() >= 250) break
                        if (child.isDirectory) {
                            scanDir(child, depth + 1)
                        } else if (child.isFile) {
                            val lowerName = child.name.lowercase()
                            if (allowedExts.any { lowerName.endsWith(it) }) {
                                val lowerPath = child.absolutePath.lowercase()
                                val kind = when {
                                    lowerPath.contains("vae") || lowerPath.contains("tae") -> "vae"
                                    lowerPath.contains("lora") -> "lora"
                                    lowerPath.contains("clip") || lowerPath.contains("t5") || lowerPath.contains("llm") || lowerPath.contains("tokenizer") -> "encoder"
                                    else -> "model"
                                }
                                sharedFilesArr.put(
                                    JSONObject()
                                        .put("name", child.name)
                                        .put("path", child.absolutePath)
                                        .put("kind", kind)
                                        .put("sizeBytes", child.length()),
                                )
                            }
                        }
                    }
                }
                scanDir(modelsRootFile, 0)
            }
        }

        val tagState = runCatching { TagDictionary.state(ctx) }.getOrNull()
        val obj = JSONObject()
            .put("embedded", true)
            .put("version", BuildConfig.VERSION_NAME)
            .put("running", running)
            .put("baseUrl", baseUrl)
            .put("token", token)
            .put("activeModelId", runCatching { SelectedModel.id }.getOrDefault(""))
            .put("installedCount", installedList.size)
            .put("installedModels", installedArr)
            .put("koreanTagCount", tagState?.translationCount ?: 0)
            .put("modelsRoot", modelsRootPath)
            .put("vaeDir", vaeDirPath)
            .put("lorasDir", lorasDirPath)
            .put("sharedModelFiles", sharedFilesArr)
        return obj.toString()
    }
}
`,
  'utf8',
);

// 10b. Add LivePreviewBridge.kt & wire live diffusion previews across Settings, Backend, RunFrame, RunLog, and A1111 API
fs.writeFileSync(
  path.join(nmPkgDir, 'LivePreviewBridge.kt'),
  `package com.abrah.nightmare

import android.content.Context
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import org.json.JSONObject

/**
 * Shared live diffusion preview state & user settings bridge for embedded Nightmare.
 * Feeds intermediate denoising frames to Nightmare's Compose UI (RunFrame & RunLogPanel)
 * AND to the local A1111 /sdapi/v1/progress endpoint used by Kora Studio.
 */
object LivePreviewBridge {
    private const val PREFS_FILE = "nightmare.prefs"
    const val KEY_ENABLED = "live_preview"
    const val KEY_DIT_ENABLED = "live_preview_dit"
    const val KEY_STRIDE = "live_preview_stride"
    const val DEFAULT_STRIDE = 2
    const val MIN_STRIDE = 1
    const val MAX_STRIDE = 8

    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile private var enabledPref: Boolean = true
    @Volatile private var ditEnabledPref: Boolean = false
    @Volatile private var stridePref: Int = DEFAULT_STRIDE

    @Volatile var active: Boolean = false
        private set
    @Volatile var step: Int = 0
        private set
    @Volatile var totalSteps: Int = 0
        private set
    @Volatile var latestBase64: String? = null
        private set

    val currentBitmapState = mutableStateOf<ImageBitmap?>(null)

    fun isEnabled(): Boolean = enabledPref
    fun isDitEnabled(): Boolean = ditEnabledPref
    fun currentStride(): Int = stridePref

    fun load(context: Context) {
        val p = context.applicationContext.getSharedPreferences(PREFS_FILE, Context.MODE_PRIVATE)
        enabledPref = p.getBoolean(KEY_ENABLED, true)
        ditEnabledPref = p.getBoolean(KEY_DIT_ENABLED, false)
        stridePref = p.getInt(KEY_STRIDE, DEFAULT_STRIDE).coerceIn(MIN_STRIDE, MAX_STRIDE)
    }

    fun setEnabled(context: Context, on: Boolean) {
        enabledPref = on
        context.applicationContext.getSharedPreferences(PREFS_FILE, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ENABLED, on)
            .apply()
        if (!on) {
            latestBase64 = null
            postBitmap(null)
        }
    }

    fun setDitEnabled(context: Context, on: Boolean) {
        ditEnabledPref = on
        context.applicationContext.getSharedPreferences(PREFS_FILE, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_DIT_ENABLED, on)
            .apply()
    }

    fun setStride(context: Context, value: Int) {
        val clamped = value.coerceIn(MIN_STRIDE, MAX_STRIDE)
        stridePref = clamped
        context.applicationContext.getSharedPreferences(PREFS_FILE, Context.MODE_PRIVATE)
            .edit()
            .putInt(KEY_STRIDE, clamped)
            .apply()
    }

    fun effectiveStride(requested: Int): Int {
        if (requested > 0) return requested
        return if (enabledPref) stridePref.coerceIn(MIN_STRIDE, MAX_STRIDE) else 0
    }

    fun effectiveDitStride(): Int {
        return if (enabledPref && ditEnabledPref) stridePref.coerceIn(MIN_STRIDE, MAX_STRIDE) else 0
    }

    fun beginRun() {
        active = true
        step = 0
        totalSteps = 0
        latestBase64 = null
        postBitmap(null)
    }

    fun endRun() {
        active = false
        step = 0
        totalSteps = 0
        latestBase64 = null
        postBitmap(null)
    }

    fun onProgress(step: Int, total: Int, previewBytes: ByteArray?, previewB64: String? = null) {
        active = true
        this.step = step
        if (total > 0) this.totalSteps = total
        if (previewBytes != null && previewBytes.isNotEmpty()) {
            latestBase64 = previewB64?.takeIf { it.isNotEmpty() }
                ?: runCatching { Base64.encodeToString(previewBytes, Base64.NO_WRAP) }.getOrNull()
            val bmp = runCatching {
                BitmapFactory.decodeByteArray(previewBytes, 0, previewBytes.size)?.asImageBitmap()
            }.getOrNull()
            if (bmp != null) {
                postBitmap(bmp)
            }
        }
    }

    fun progressJson(fallbackProgress: Double): String {
        val isActive = active || fallbackProgress > 0.0
        val s = step
        val t = totalSteps
        val frac = when {
            isActive && t > 0 -> (s.toDouble() / t.toDouble()).coerceIn(0.0, 1.0)
            fallbackProgress > 0.0 -> fallbackProgress.coerceIn(0.0, 1.0)
            else -> 0.0
        }
        val state = JSONObject()
        if (isActive) {
            state.put("sampling_step", s)
            state.put("sampling_steps", t)
            state.put("job_count", 1)
            state.put("job_no", 0)
            state.put("job", "sampling")
        }
        val img = if (isActive) latestBase64 else null
        return JSONObject()
            .put("progress", frac)
            .put("eta_relative", 0)
            .put("state", state)
            .put("current_image", img ?: JSONObject.NULL)
            .toString()
    }

    private fun postBitmap(bmp: ImageBitmap?) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            currentBitmapState.value = bmp
        } else {
            mainHandler.post { currentBitmapState.value = bmp }
        }
    }
}
`,
  'utf8',
);

function patchNightmareFile(relPath, label, replacer) {
  const fullPath = path.join(nmPkgDir, relPath);
  if (!fs.existsSync(fullPath)) {
    console.warn(`[live-preview] Skipped missing file: ${relPath}`);
    return false;
  }
  const before = fs.readFileSync(fullPath, 'utf8');
  const after = replacer(before);
  if (after === before) {
    console.warn(`[live-preview] Pattern did not match in ${relPath} (${label})`);
    return false;
  }
  fs.writeFileSync(fullPath, after, 'utf8');
  console.log(`[live-preview] Patched ${relPath} (${label})`);
  return true;
}

// 10b-1. Load LivePreviewBridge whenever Prefs.load(context) runs
patchNightmareFile('Prefs.kt', 'load LivePreviewBridge', (src) =>
  src.replace(
    /(\bshareName\s*=\s*p\.getString\(KEY_SHARE_NAME[^\n]*\n)/,
    '$1        LivePreviewBridge.load(context)\n',
  ),
);

// 10b-2. Clear/reset live preview frame on run start and release bitmap immediately on run end
patchNightmareFile('BackendIdle.kt', 'begin/end hooks', (src) =>
  src
    .replace(
      /(fun begin\(\)\s*\{\s*\n\s*synchronized\(this\)\s*\{\s*users\+\+\s*\})/,
      '$1\n        LivePreviewBridge.beginRun()',
    )
    .replace(
      /(users\s*=\s*maxOf\(0,\s*users\s*-\s*1\))/,
      '$1\n            if (users == 0) LivePreviewBridge.endRun()',
    ),
);

// 10b-3. Request live previews & broadcast SSE progress frames in Backend.kt (Ops.sample + Ops.generate)
patchNightmareFile('Backend.kt', 'Ops.sample & Ops.generate live preview', (src) => {
  let out = src;
  out = out.replace(
    /if\s*\(\s*previewStride\s*>\s*0\s*\)\s*\{\s*\n(\s*)put\("show_diffusion_process",\s*true\)\s*\n\s*put\("show_diffusion_stride",\s*previewStride\)\s*\n\s*put\("preview_format",\s*previewFormat\)\s*\n\s*\}/,
    `val effPreviewStride = LivePreviewBridge.effectiveStride(previewStride)
$1if (effPreviewStride > 0) {
$1    put("show_diffusion_process", true)
$1    put("show_diffusion_stride", effPreviewStride)
$1    put("preview_format", previewFormat)
$1}`,
  );
  out = out.replace(
    /(if\s*\(\s*bytes\s*!=\s*null\s*\)\s*nPreviews\+\+\s*\n)(\s*onProgress\()/,
    '$1                    LivePreviewBridge.onProgress(j.optInt("step"), j.optInt("total_steps"), bytes, b64)\n$2',
  );
  out = out.replace(
    /(if\s*\(\s*referencePngs\.isNotEmpty\(\)\s*\)\s*\{[\s\S]*?\n\s*\}\s*\n)(\s*\}\s*\n\s*\.toString\(\))/,
    `$1                val effPreviewStride = LivePreviewBridge.effectiveDitStride()
                if (effPreviewStride > 0) {
                    put("show_diffusion_process", true)
                    put("show_diffusion_stride", effPreviewStride)
                    put("preview_format", "jpeg")
                }
$2`,
  );
  out = out.replace(
    /"progress"\s*->\s*onProgress\(\s*\n\s*Progress\(j\.optInt\("step"\),\s*j\.optInt\("total_steps"\),\s*ev\.atMs,\s*null,\s*null\)\s*\n\s*\)/,
    `"progress" -> {
                    val step = j.optInt("step")
                    val total = j.optInt("total_steps")
                    val b64 = j.optString("image")
                    val bytes = if (b64.isNullOrEmpty()) null else try {
                        android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                    } catch (_: Exception) {
                        null
                    }
                    LivePreviewBridge.onProgress(step, total, bytes, b64)
                    onProgress(
                        Progress(step, total, ev.atMs, bytes, j.optString("format").ifEmpty { null })
                    )
                }`,
  );
  return out;
});

// 10b-4. Add "실시간 미리보기" Settings card (toggle + stride slider + experimental DiT opt-in) at top of Page.PERFORMANCE
patchNightmareFile('ui/SettingsScreen.kt', 'Live preview settings card', (src) =>
  src.replace(
    /(Page\.PERFORMANCE\s*->\s*Column\([^\n]*\)\s*\{\s*\n)/,
    `$1                StudioCard {
                    val lpCtx = LocalContext.current
                    var lpEnabled by remember { mutableStateOf(com.abrah.nightmare.LivePreviewBridge.isEnabled()) }
                    var lpDitEnabled by remember { mutableStateOf(com.abrah.nightmare.LivePreviewBridge.isDitEnabled()) }
                    var lpStride by remember { androidx.compose.runtime.mutableIntStateOf(com.abrah.nightmare.LivePreviewBridge.currentStride()) }
                    SectionHeading(stringResource(R.string.live_preview_title), stringResource(R.string.live_preview_note))
                    com.abrah.nightmare.canvas.BoolKnobRow(
                        stringResource(R.string.live_preview_toggle),
                        stringResource(R.string.live_preview_toggle_hint),
                        lpEnabled,
                        { on ->
                            lpEnabled = on
                            com.abrah.nightmare.LivePreviewBridge.setEnabled(lpCtx, on)
                        },
                    )
                    if (lpEnabled) {
                        com.abrah.nightmare.canvas.SliderRow(
                            widget = com.abrah.nightmare.Widget(
                                name = com.abrah.nightmare.LivePreviewBridge.KEY_STRIDE,
                                type = "int",
                                default = com.abrah.nightmare.LivePreviewBridge.DEFAULT_STRIDE.toString(),
                                min = com.abrah.nightmare.LivePreviewBridge.MIN_STRIDE.toDouble(),
                                max = com.abrah.nightmare.LivePreviewBridge.MAX_STRIDE.toDouble(),
                                step = 1,
                                hintRes = R.string.live_preview_stride_hint,
                            ),
                            current = lpStride.toString(),
                            onSet = { v -> lpStride = (v.toIntOrNull() ?: lpStride).coerceIn(com.abrah.nightmare.LivePreviewBridge.MIN_STRIDE, com.abrah.nightmare.LivePreviewBridge.MAX_STRIDE) },
                            onCommit = { com.abrah.nightmare.LivePreviewBridge.setStride(lpCtx, lpStride) },
                            label = stringResource(R.string.live_preview_stride),
                            unit = stringResource(R.string.live_preview_stride_unit),
                        )
                        com.abrah.nightmare.canvas.BoolKnobRow(
                            stringResource(R.string.live_preview_dit),
                            stringResource(R.string.live_preview_dit_hint),
                            lpDitEnabled,
                            { on ->
                                lpDitEnabled = on
                                com.abrah.nightmare.LivePreviewBridge.setDitEnabled(lpCtx, on)
                            },
                        )
                    }
                }
`,
  ),
);

// 10b-5. Render live preview bitmap inside RunFrame (Default view output page & Agent/Chat view)
patchNightmareFile('canvas/RunFrame.kt', 'Render live preview in RunFrame', (src) =>
  src.replace(
    /Column\(Modifier\.fillMaxSize\(\)\.background\(Color\.Black\.copy\(alpha\s*=\s*0\.35f\)\)\.padding\(12\.dp\)\)\s*\{/,
    `val livePreview = com.abrah.nightmare.LivePreviewBridge.currentBitmapState.value
            if (log.running && livePreview != null) {
                androidx.compose.foundation.Image(
                    bitmap = livePreview,
                    contentDescription = null,
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            val overlayMod = if (log.running && livePreview != null) {
                Modifier.fillMaxSize().background(
                    Brush.verticalGradient(
                        listOf(
                            Color.Black.copy(alpha = 0.45f),
                            Color.Black.copy(alpha = 0.05f),
                            Color.Black.copy(alpha = 0.55f),
                        ),
                    ),
                )
            } else {
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.35f))
            }
            Column(overlayMod.padding(12.dp)) {`,
  ),
);

// 10b-6. Render live preview bitmap directly inside the Output node on the GraphCanvas (Advanced Node view)
patchNightmareFile('canvas/GraphCanvas.kt', 'Render live preview inside output node', (src) =>
  src
    .replace(
      /val boxes = layout\(workflow,\s*types,\s*previews,\s*beforePreviews,\s*controlHints\)/,
      `val liveBmp = com.abrah.nightmare.LivePreviewBridge.currentBitmapState.value
            val livePreviewKey = "__kora_live_preview__"
            val effectivePreviews = if (liveBmp != null) {
                val liveAspect = (liveBmp.width.toFloat() / liveBmp.height.coerceAtLeast(1)).coerceIn(0.3f, 3f)
                val outputIds = workflow.graph.nodes.filter { it.type == "core.output" }.map { it.id }
                val targets = if (outputIds.isNotEmpty()) outputIds else status.entries
                    .filter { it.value.progress != null }
                    .map { it.key }
                if (targets.isNotEmpty()) previews + targets.associateWith { livePreviewKey to liveAspect } else previews
            } else previews
            val effectiveImageFor: (String) -> ImageBitmap? = if (liveBmp != null) {
                { id -> if (id == livePreviewKey) liveBmp else imageFor(id) }
            } else imageFor
            val effectiveClipFrameFor: (String) -> ImageBitmap? = if (liveBmp != null) {
                { id -> if (effectivePreviews[id]?.first == livePreviewKey) null else clipFrameFor(id) }
            } else clipFrameFor
            val boxes = layout(workflow, types, effectivePreviews, beforePreviews, controlHints)`,
    )
    .replace(
      /status\[box\.id\],\s*imageFor,\s*clipFrameFor,\s*types,\s*context,\s*controlClipFor\)/,
      'status[box.id], effectiveImageFor, effectiveClipFrameFor, types, context, controlClipFor)',
    ),
);

// 10b-7. Expose live preview JPEG & step state via GET /sdapi/v1/progress
patchNightmareFile('api/A1111.kt', 'Expose live preview in /sdapi/v1/progress', (src) =>
  src.replace(
    /method\s*==\s*"GET"\s*&&\s*call\s*==\s*"progress"\s*->\s*res\.json\(200,\s*JSONObject\(\)\.put\("progress",\s*progress\)[\s\S]*?\.toString\(\)\)/,
    'method == "GET" && call == "progress" -> res.json(200, com.abrah.nightmare.LivePreviewBridge.progressJson(progress))',
  ),
);

// 10c-1. Route Nightmare ImageSaver output into private kora_vault/nightmare_out (no MediaStore auto-save)
patchNightmareFile('ImageSaver.kt', 'Route Nightmare image saves to private kora_vault/nightmare_out', (src) =>
  src.replace(
    /private fun insert\([\s\S]*?return uri\.toString\(\)\s*\n\s*\}/,
    `private fun insert(
        ctx: Context,
        name: String,
        info: PngInfo.Info?,
        write: (java.io.OutputStream) -> Unit,
    ): String {
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        val safe = name.ifBlank { "nightmare" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val outDir = KoraBridge.ensureNightmareVaultDir(ctx)
        var outFile = java.io.File(outDir, "\$safe-\$stamp.png")
        var idx = 1
        while (outFile.exists() && idx < 1000) {
            outFile = java.io.File(outDir, "\$safe-\$stamp-\$idx.png")
            idx++
        }
        try {
            outFile.outputStream().use { raw -> PngInfo.wrap(raw, info).use(write) }
        } catch (e: Throwable) {
            runCatching { outFile.delete() }
            throw e
        }
        return android.net.Uri.fromFile(outFile).toString()
    }`,
  ),
);

// 10c-2. Route Nightmare VideoWriter.publish output into private kora_vault/nightmare_out (no MediaStore auto-save)
patchNightmareFile('npu/VideoWriter.kt', 'Route Nightmare video saves to private kora_vault/nightmare_out', (src) =>
  src.replace(
    /fun publish\([\s\S]*?return uri\s*\n\s*\}/,
    `fun publish(
        ctx: Context,
        tmp: File,
        displayName: String,
        log: (String) -> Unit = {},
    ): Uri {
        val safeName = displayName.ifBlank { "nightmare_\${System.currentTimeMillis()}.mp4" }
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
        val outDir = com.abrah.nightmare.KoraBridge.ensureNightmareVaultDir(ctx)
        var outFile = File(outDir, safeName)
        if (outFile.exists()) {
            outFile = File(outDir, "\${System.currentTimeMillis()}_\$safeName")
        }
        tmp.inputStream().use { input ->
            outFile.outputStream().use { output -> input.copyTo(output) }
        }
        log("      saved \${tmp.length() / 1024} KB -> kora_vault/nightmare_out/\${outFile.name}")
        return Uri.fromFile(outFile)
    }`,
  ),
);

// 10c-3. Preserve verbatim brackets & spaces in CustomModels.nameFromFile when importing models
patchNightmareFile('CustomModels.kt', 'Preserve spaces and brackets in imported model names', (src) =>
  src.replace(
    '.map { if (it == \'/\' || it == \'\\\\\' || it == \':\' || it.isWhitespace()) \'_\' else it }',
    '.map { if (it == \'/\' || it == \'\\\\\' || it == \':\' || it == \'\\r\' || it == \'\\n\' || it == \'\\t\') \'_\' else it }',
  ),
);

// 11. Write clean library AndroidManifest.xml (no LAUNCHER icon, no <application> attr collisions)
fs.writeFileSync(
  path.join(TARGET_MAIN, 'AndroidManifest.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />

    <application>
        <uses-native-library android:name="libcdsprpc.so" android:required="false" />
        <uses-native-library android:name="libadsprpc.so" android:required="false" />

        <provider
            android:name=".NightmareFileProvider"
            android:authorities="\${applicationId}.share"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/nightmare_file_paths" />
        </provider>

        <activity
            android:name=".MainActivity"
            android:exported="false"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize"
            android:label="@string/nm_app_name"
            android:theme="@style/Theme.Nightmare" />

        <service
            android:name=".BackendKeepAliveService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="keeps a loaded model resident while the app is backgrounded" />
        </service>

        <service
            android:name=".vlm.VlmService"
            android:exported="false"
            android:process=":vlm" />

        <service
            android:name=".api.ApiService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="serves embedded Nightmare image flows inside Kora Studio" />
        </service>
    </application>
</manifest>
`,
  'utf8',
);

// 12. Write android/nightmare/build.gradle.kts as an Android Library module
const baseNightmareCoords = new Set([
  'androidx.compose:compose-bom',
  'org.jetbrains.kotlinx:kotlinx-coroutines-android',
  'androidx.compose.ui:ui',
  'androidx.compose.ui:ui-graphics',
  'androidx.compose.ui:ui-tooling-preview',
  'androidx.compose.material3:material3',
  'com.microsoft.onnxruntime:onnxruntime-android',
  'androidx.core:core-ktx',
  'androidx.lifecycle:lifecycle-runtime-ktx',
  'androidx.lifecycle:lifecycle-viewmodel-compose',
  'androidx.activity:activity-compose',
]);
const extraUpstreamDeps = [];
if (fs.existsSync(upstreamGradlePath)) {
  const upGradleText = fs.readFileSync(upstreamGradlePath, 'utf8');
  const implRegex = /^\s*implementation\(\s*["']([^"':]+:[^"':]+(?::[^"']+)?)["']\s*\)/gm;
  let depMatch;
  while ((depMatch = implRegex.exec(upGradleText)) !== null) {
    const spec = depMatch[1].trim();
    const parts = spec.split(':');
    if (parts.length < 2) continue;
    const coord = `${parts[0]}:${parts[1]}`;
    if (coord.includes('foxlet') || baseNightmareCoords.has(coord)) continue;
    if (!extraUpstreamDeps.some((line) => line.includes(`"${coord}`))) {
      extraUpstreamDeps.push(`    implementation("${spec}")`);
    }
  }
}
const extraDepsBlock = extraUpstreamDeps.length > 0 ? `\n${extraUpstreamDeps.join('\n')}` : '';

fs.writeFileSync(
  path.join(TARGET_MOD, 'build.gradle.kts'),
  `plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.abrah.nightmare"
    compileSdk = 37

    defaultConfig {
        minSdk = 31
        buildConfigField("String", "VERSION_NAME", "\\"${NIGHTMARE_VERSION}\\"")
        buildConfigField("int", "VERSION_CODE", "${NIGHTMARE_VERSION_CODE}")
        ndk {
            abiFilters += "arm64-v8a"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    lint {
        abortOnError = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.29.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")${extraDepsBlock}
}
`,
  'utf8',
);

console.log('=== Embedded :nightmare module staged cleanly ===');
console.log('Native libs:', fs.readdirSync(jniDst));
console.log('DiT skels:', fs.existsSync(ditDir) ? fs.readdirSync(ditDir) : []);
console.log('Korean CSV:', fs.statSync(koCsvDst).size, 'bytes');

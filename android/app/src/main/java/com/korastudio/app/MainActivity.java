package com.korastudio.app;

import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private volatile long rpgRegistryLastMod = -1L;
    private final Map<String, String> rpgRootPathById = new ConcurrentHashMap<>();
    private final Map<String, String> rpgEngineById = new ConcurrentHashMap<>();
    private final Map<String, File> rpgResolvedFileCache = new ConcurrentHashMap<>();
    private volatile long localeConfigLastMod = -1L;
    private volatile JSONObject cachedLocaleConfig = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KoraOnDevicePlugin.class);
        super.onCreate(savedInstanceState);

        // Edge-to-Edge inset handling paired with android:windowSoftInputMode="adjustResize":
        // Prevents Android's default adjustPan from double-shifting the WebView upward while
        // keeping status bar, cutout, navigation bar, and soft keyboard cleanly padded once.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0B0C0F"));

        final View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(Color.parseColor("#0B0C0F"));
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (v, windowInsets) -> {
                Insets sysBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
                // Modern Android Chromium WebView + adjustResize already resizes the WebView
                // viewport by Type.ime(). Applying ime.bottom here as well subtracts the
                // keyboard height twice and crushes the viewport to the top of the screen.
                v.setPadding(
                    sysBars.left,
                    sysBars.top,
                    sysBars.right,
                    imeVisible ? 0 : sysBars.bottom
                );
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        // Same-origin OTA asset interceptor for RisuAI (/risu/*) & Kora Web Core (/*) + storage hardening:
        Bridge bridge = getBridge();
        if (bridge != null) {
            WebView bridgeWebView = bridge.getWebView();
            if (bridgeWebView != null) {
                WebSettings ws = bridgeWebView.getSettings();
                if (ws != null) {
                    ws.setDomStorageEnabled(true);
                    ws.setDatabaseEnabled(true);
                    ws.setAllowFileAccess(true);
                    ws.setMediaPlaybackRequiresUserGesture(false);
                }
                bridgeWebView.post(() -> {
                    if (bridgeWebView.getParent() instanceof View) {
                        View webParent = (View) bridgeWebView.getParent();
                        ViewCompat.setOnApplyWindowInsetsListener(webParent, (v, insets) -> {
                            v.setPadding(0, 0, 0, 0);
                            return insets;
                        });
                    }
                });
            }
            bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    WebResourceResponse rpgMaker = tryServeRpgMakerFile(request);
                    if (rpgMaker != null) {
                        return rpgMaker;
                    }
                    WebResourceResponse risuOta = tryServeRisuOtaFile(request);
                    if (risuOta != null) {
                        return risuOta;
                    }
                    WebResourceResponse webOta = tryServeKoraWebOtaFile(request);
                    if (webOta != null) {
                        return webOta;
                    }
                    return super.shouldInterceptRequest(view, request);
                }
            });
        }

        // Intercept Android hardware / gesture back navigation:
        // Close open modals/drawers first, then navigate back through mini-app history to Home,
        // and only move task to background when already at Home root (preserving loaded local LLM in RAM).
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                Bridge currentBridge = getBridge();
                WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ try { return window.__koraHandleBack ? window.__koraHandleBack() : 'exit'; } catch(e) { return 'exit'; } })()",
                    result -> {
                        if (result == null || !result.contains("handled")) {
                            if (webView.canGoBack()) {
                                webView.goBack();
                            } else {
                                moveTaskToBack(true);
                            }
                        }
                    }
                );
            }
        });
    }

    private void flushWebViewAppDataNow() {
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
            // Ignore
        }
        try {
            Bridge currentBridge = getBridge();
            WebView webView = currentBridge != null ? currentBridge.getWebView() : null;
            if (webView != null) {
                webView.evaluateJavascript(
                    "(function(){ try { if (window.__koraFlushAllState) window.__koraFlushAllState(); } catch(e) {} })()",
                    null
                );
            }
        } catch (Throwable ignored) {
            // Ignore
        }
    }

    @Override
    public void onPause() {
        flushWebViewAppDataNow();
        super.onPause();
    }

    @Override
    public void onStop() {
        flushWebViewAppDataNow();
        super.onStop();
    }

    private WebResourceResponse tryServeKoraWebOtaFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        String host = uri.getHost();
        if (!"localhost".equalsIgnoreCase(host)) return null;

        String path = uri.getPath();
        if (path == null) return null;
        // RisuAI (/risu/*) and RPG Maker MV/MZ games (/rpgmaker/*) have dedicated interceptors
        if (path.equals("/risu") || path.startsWith("/risu/") || path.equals("/rpgmaker") || path.startsWith("/rpgmaker/")) {
            return null;
        }
        // Capacitor internal bridge endpoints must pass through untouched
        if (path.startsWith("/_capacitor_")) {
            return null;
        }

        File otaRoot = new File(getFilesDir(), "kora_web_ota");
        File otaIndex = new File(otaRoot, "index.html");
        if (!otaRoot.isDirectory() || !otaIndex.isFile()) {
            return null;
        }

        String relPath = (path.isEmpty() || path.equals("/"))
            ? "index.html"
            : path.startsWith("/") ? path.substring(1) : path;
        if (relPath.endsWith("/")) {
            relPath = relPath + "index.html";
        }

        try {
            File canonicalRoot = otaRoot.getCanonicalFile();
            File target = new File(canonicalRoot, relPath).getCanonicalFile();
            String rootPrefix = canonicalRoot.getPath() + File.separator;
            if (!target.getPath().startsWith(rootPrefix) && !target.equals(canonicalRoot)) {
                return null;
            }
            if (!target.isFile()) {
                return null;
            }

            String mime = guessMimeType(target.getName());
            String encoding = isTextMime(mime) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            headers.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private WebResourceResponse tryServeRisuOtaFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        String host = uri.getHost();
        if (!"localhost".equalsIgnoreCase(host)) return null;

        String path = uri.getPath();
        if (path == null || (!path.equals("/risu") && !path.startsWith("/risu/"))) {
            return null;
        }

        File otaRoot = new File(getFilesDir(), "risu_ota");
        File otaIndex = new File(otaRoot, "index.html");
        if (!otaRoot.isDirectory() || !otaIndex.isFile()) {
            return null;
        }

        String relPath = path.equals("/risu") || path.equals("/risu/")
            ? "index.html"
            : path.substring("/risu/".length());
        if (relPath.endsWith("/")) {
            relPath = relPath + "index.html";
        }

        try {
            File canonicalRoot = otaRoot.getCanonicalFile();
            File target = new File(canonicalRoot, relPath).getCanonicalFile();
            String rootPrefix = canonicalRoot.getPath() + File.separator;
            if (!target.getPath().startsWith(rootPrefix) && !target.equals(canonicalRoot)) {
                return null;
            }
            if (!target.isFile()) {
                return null;
            }

            String mime = guessMimeType(target.getName());
            String encoding = isTextMime(mime) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            headers.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private synchronized void refreshRpgMakerRegistryIfNeeded() {
        File regFile = new File(getFilesDir(), "rpgmaker_registry.json");
        long lastMod = regFile.isFile() ? regFile.lastModified() : 0L;
        if (lastMod == rpgRegistryLastMod) {
            return;
        }
        rpgRegistryLastMod = lastMod;
        rpgRootPathById.clear();
        rpgEngineById.clear();
        rpgResolvedFileCache.clear();
        if (!regFile.isFile()) return;
        try (InputStream in = new FileInputStream(regFile)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            JSONArray arr = new JSONArray(out.toString("UTF-8"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "").trim();
                String rootPath = item.optString("rootPath", "").trim();
                String eng = item.optString("engine", "MV").trim();
                if (!id.isEmpty() && !rootPath.isEmpty()) {
                    rpgRootPathById.put(id, rootPath);
                    rpgEngineById.put(id, eng.isEmpty() ? "MV" : eng);
                }
            }
        } catch (Exception ignored) {
            // Keep partial map safely
        }
    }

    private File resolveRpgMakerGameRoot(String gameId) {
        if (gameId == null || gameId.isEmpty() || gameId.contains("..") || gameId.contains("/")) {
            return null;
        }
        refreshRpgMakerRegistryIfNeeded();
        String registered = rpgRootPathById.get(gameId);
        if (registered != null && !registered.isEmpty()) {
            File f = new File(registered);
            if (f.isDirectory()) return f;
        }
        File managed = new File(new File(getFilesDir(), "rpgmaker_games"), gameId);
        if (managed.isDirectory()) {
            File wwwDir = new File(managed, "www");
            if (new File(wwwDir, "index.html").isFile() && !new File(managed, "index.html").isFile()) {
                return wwwDir;
            }
            return managed;
        }
        return null;
    }

    private File resolveFileCaseInsensitive(File canonicalRoot, String relPath) {
        String cacheKey = canonicalRoot.getPath() + "::" + relPath.toLowerCase(Locale.ROOT);
        File cached = rpgResolvedFileCache.get(cacheKey);
        if (cached != null && cached.isFile()) {
            return cached;
        }
        File direct = new File(canonicalRoot, relPath);
        if (direct.isFile()) {
            if (rpgResolvedFileCache.size() > 4000) rpgResolvedFileCache.clear();
            rpgResolvedFileCache.put(cacheKey, direct);
            return direct;
        }
        String[] segments = relPath.split("/");
        File cur = canonicalRoot;
        for (String seg : segments) {
            if (seg == null || seg.isEmpty() || ".".equals(seg)) continue;
            if ("..".equals(seg)) return null;
            File exact = new File(cur, seg);
            if (exact.exists()) {
                cur = exact;
                continue;
            }
            File[] children = cur.listFiles();
            if (children == null) return null;
            File matched = null;
            for (File child : children) {
                if (child.getName().equalsIgnoreCase(seg)) {
                    matched = child;
                    break;
                }
            }
            if (matched == null) return null;
            cur = matched;
        }
        if (cur.isFile()) {
            if (rpgResolvedFileCache.size() > 4000) rpgResolvedFileCache.clear();
            rpgResolvedFileCache.put(cacheKey, cur);
            return cur;
        }
        return null;
    }

    private synchronized JSONObject getEffectiveLocaleProfile(String gameId) {
        File cfgFile = new File(getFilesDir(), "locale_config.json");
        long lastMod = cfgFile.isFile() ? cfgFile.lastModified() : 0L;
        if (lastMod != localeConfigLastMod) {
            localeConfigLastMod = lastMod;
            cachedLocaleConfig = null;
            if (cfgFile.isFile()) {
                try (InputStream in = new FileInputStream(cfgFile)) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    cachedLocaleConfig = new JSONObject(out.toString("UTF-8"));
                } catch (Exception ignored) {
                    cachedLocaleConfig = null;
                }
            }
        }
        JSONObject cfg = cachedLocaleConfig;
        if (cfg == null || !cfg.optBoolean("enabled", true)) return null;
        JSONObject overrides = cfg.optJSONObject("gameOverrides");
        String targetId = (overrides != null && gameId != null)
            ? overrides.optString(gameId, "")
            : "";
        if ("off".equals(targetId)) return null;
        if (targetId.isEmpty()) {
            targetId = cfg.optString("defaultProfileId", "");
        }
        if (targetId.isEmpty() || "off".equals(targetId)) return null;
        JSONArray profiles = cfg.optJSONArray("profiles");
        if (profiles == null) return null;
        for (int i = 0; i < profiles.length(); i++) {
            JSONObject p = profiles.optJSONObject(i);
            if (p != null && targetId.equals(p.optString("id", ""))) {
                return p;
            }
        }
        return null;
    }

    private static boolean isValidUtf8(byte[] bytes) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            decoder.decode(ByteBuffer.wrap(bytes));
            return true;
        } catch (CharacterCodingException e) {
            return false;
        }
    }

    private static byte[] transcodeToUtf8IfNeeded(byte[] rawBytes, String charsetName) {
        if (rawBytes == null || rawBytes.length == 0) return rawBytes;
        if (charsetName == null || charsetName.isEmpty() || "UTF-8".equalsIgnoreCase(charsetName)) {
            return rawBytes;
        }
        if (isValidUtf8(rawBytes)) {
            return rawBytes;
        }
        try {
            Charset cs = Charset.forName(charsetName);
            String decoded = new String(rawBytes, cs);
            return decoded.getBytes(StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return rawBytes;
        }
    }

    private WebResourceResponse tryServeRpgMakerFile(WebResourceRequest request) {
        if (request == null) return null;
        Uri uri = request.getUrl();
        if (uri == null) return null;
        String host = uri.getHost();
        if (!"localhost".equalsIgnoreCase(host)) return null;

        String path = uri.getPath();
        if (path == null || !path.startsWith("/rpgmaker/")) {
            return null;
        }

        String remainder = path.substring("/rpgmaker/".length());
        int slashIdx = remainder.indexOf('/');
        String gameId;
        String relPath;
        if (slashIdx < 0) {
            gameId = remainder;
            relPath = "index.html";
        } else {
            gameId = remainder.substring(0, slashIdx);
            relPath = remainder.substring(slashIdx + 1);
            if (relPath.isEmpty() || relPath.endsWith("/")) {
                relPath = relPath + "index.html";
            }
        }

        File gameRoot = resolveRpgMakerGameRoot(gameId);
        if (gameRoot == null || !gameRoot.isDirectory()) {
            return null;
        }

        try {
            File canonicalRoot = gameRoot.getCanonicalFile();
            File resolved = resolveFileCaseInsensitive(canonicalRoot, relPath);
            if (resolved == null) {
                return null;
            }
            File target = resolved.getCanonicalFile();
            String rootPrefix = canonicalRoot.getPath() + File.separator;
            if (!target.getPath().startsWith(rootPrefix) && !target.equals(canonicalRoot)) {
                return null;
            }
            if (!target.isFile()) {
                return null;
            }

            String mime = guessMimeType(target.getName());
            String encoding = isTextMime(mime) ? "UTF-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            headers.put("Access-Control-Allow-Origin", "*");

            JSONObject localeProfile = getEffectiveLocaleProfile(gameId);
            String targetCharset = localeProfile != null && localeProfile.optBoolean("transcodeFiles", false)
                ? localeProfile.optString("charset", "UTF-8")
                : "UTF-8";

            // Auto-inject Kora RPG Maker MV/MZ Runtime Bridge + Locale Emulator profile at top of <head>
            if ("text/html".equals(mime) && target.getName().equalsIgnoreCase("index.html")) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = new FileInputStream(target)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                }
                byte[] htmlBytes = transcodeToUtf8IfNeeded(baos.toByteArray(), targetCharset);
                String html = new String(htmlBytes, StandardCharsets.UTF_8);
                String safeGameIdJson = JSONObject.quote(gameId);
                String safeEngineJson = JSONObject.quote(rpgEngineById.getOrDefault(gameId, "MV"));
                String localeJson = localeProfile != null ? localeProfile.toString() : "null";
                String bridgeTag =
                    "<script>window.__KORA_RPG_GAME_ID__=" + safeGameIdJson + ";" +
                    "window.__KORA_GAME_ENGINE__=" + safeEngineJson + ";" +
                    "window.__KORA_LOCALE_PROFILE__=" + localeJson + ";</script>" +
                    "<script src=\"/kora-rpgmaker-bridge.js\"></script>";
                if (!html.contains("kora-rpgmaker-bridge.js")) {
                    String lowerHtml = html.toLowerCase(Locale.ROOT);
                    int headOpen = lowerHtml.indexOf("<head");
                    if (headOpen >= 0) {
                        int headTagEnd = html.indexOf('>', headOpen);
                        if (headTagEnd >= 0) {
                            html = html.substring(0, headTagEnd + 1) + bridgeTag + html.substring(headTagEnd + 1);
                        } else {
                            html = bridgeTag + html;
                        }
                    } else {
                        html = bridgeTag + html;
                    }
                }
                byte[] outBytes = html.getBytes(StandardCharsets.UTF_8);
                return new WebResourceResponse(
                    "text/html",
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    new ByteArrayInputStream(outBytes)
                );
            }

            // Transparent non-UTF-8 (Shift-JIS / GBK / Big5 / EUC-KR) to UTF-8 transcoding for JSON/JS/TXT
            if (isTextMime(mime) && !"UTF-8".equalsIgnoreCase(targetCharset) && target.length() <= 16L * 1024L * 1024L) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = new FileInputStream(target)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                }
                byte[] transcoded = transcodeToUtf8IfNeeded(baos.toByteArray(), targetCharset);
                return new WebResourceResponse(
                    mime,
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    new ByteArrayInputStream(transcoded)
                );
            }

            return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                headers,
                new FileInputStream(target)
            );
        } catch (IOException ignored) {
            return null;
        }
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
            || mime.equals("application/javascript")
            || mime.equals("application/json")
            || mime.equals("image/svg+xml");
    }

    private static String guessMimeType(String fileName) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".otf")) return "font/otf";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".aac")) return "audio/aac";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".bmp")) return "image/bmp";
        if (lower.endsWith(".cur")) return "image/x-icon";
        if (lower.endsWith(".txt") || lower.endsWith(".lua") || lower.endsWith(".ks") || lower.endsWith(".tjs") || lower.endsWith(".csv") || lower.endsWith(".ini")) return "text/plain";
        return "application/octet-stream";
    }
}

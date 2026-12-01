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
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends BridgeActivity {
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
        // RisuAI lives under /risu/ and has its own independent OTA store
        if (path.equals("/risu") || path.startsWith("/risu/")) {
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
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".txt") || lower.endsWith(".lua")) return "text/plain";
        return "application/octet-stream";
    }
}

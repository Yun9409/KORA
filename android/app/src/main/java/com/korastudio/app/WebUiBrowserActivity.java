package com.korastudio.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Environment;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * AI-API Specialized In-App WebView Browser for ComfyUI, Forge Neo, A1111, and Custom WebUI endpoints.
 * Focuses on lossless original output file downloading (no canvas screen-capture):
 * - Intercepts ComfyUI /view?...type=output, Forge /file=..., blob: <a download>, and DownloadListener outputs
 * - Auto-downloads original lossless image files straight into Kora Studio Unified Gallery + Download/KoraStudio
 * - 1-tap "결과물 다운로드" button & long-press image download preserving full original resolution & PNG metadata
 * - Quick endpoint switcher bar (ComfyUI / Forge Neo / Custom) + Korean CSV tag prompt injector
 */
public class WebUiBrowserActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "kora_webui_url";
    public static final String EXTRA_TITLE = "kora_webui_title";
    public static final String EXTRA_DESKTOP_MODE = "kora_webui_desktop";
    public static final String EXTRA_AUTO_CAPTURE = "kora_webui_auto_capture";
    public static final String EXTRA_COMFY_URL = "kora_webui_comfy_url";
    public static final String EXTRA_FORGE_URL = "kora_webui_forge_url";
    public static final String EXTRA_CUSTOM_URL = "kora_webui_custom_url";
    public static final String EXTRA_KOREAN_CSV = "kora_webui_korean_csv";

    public static final String GALLERY_QUEUE_DIR = "kora_browser_gallery";

    private static final String DESKTOP_UA =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Set<String> downloadedHashes = new HashSet<>();

    private WebView webView;
    private EditText urlInput;
    private ProgressBar progressBar;
    private TextView desktopBtn;
    private TextView autoDownloadBtn;
    private TextView savedCountBadge;
    private LinearLayout errorBanner;
    private TextView errorBannerText;
    private final List<String> pageErrorLog = new ArrayList<>();

    private boolean desktopMode = true;
    private boolean autoDownloadEnabled = true;
    private int savedCount = 0;
    private String defaultUserAgent = "";
    private String comfyUrl = "http://127.0.0.1:8188";
    private String forgeUrl = "http://127.0.0.1:7860";
    private String customUrl = "";
    private final List<TagPair> koreanTags = new ArrayList<>();

    private static final Pattern HEAD_TAG_PATTERN = Pattern.compile("<head[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_TAG_PATTERN = Pattern.compile("<html[^>]*>", Pattern.CASE_INSENSITIVE);

    private ValueCallback<Uri[]> filePathCallback;

    private static class TagPair {
        final String en;
        final String ko;
        final String koCompact;
        final String enLower;

        TagPair(String en, String ko) {
            this.en = en;
            this.ko = ko;
            this.koCompact = ko.toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
            this.enLower = en.toLowerCase(Locale.ROOT);
        }
    }

    private final ActivityResultLauncher<Intent> filePickerLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (filePathCallback == null) return;
            Uri[] uris = null;
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                Intent data = result.getData();
                if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    int count = data.getClipData().getItemCount();
                    uris = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        uris[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    uris = new Uri[] { data.getData() };
                }
            }
            filePathCallback.onReceiveValue(uris);
            filePathCallback = null;
        });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0B0C0F"));

        Intent intent = getIntent();
        String initialUrl = normalizeUrl(intent.getStringExtra(EXTRA_URL));
        desktopMode = intent.getBooleanExtra(EXTRA_DESKTOP_MODE, true);
        autoDownloadEnabled = intent.getBooleanExtra(EXTRA_AUTO_CAPTURE, true);

        String extraComfy = intent.getStringExtra(EXTRA_COMFY_URL);
        if (extraComfy != null && !extraComfy.trim().isEmpty()) comfyUrl = normalizeUrl(extraComfy);
        String extraForge = intent.getStringExtra(EXTRA_FORGE_URL);
        if (extraForge != null && !extraForge.trim().isEmpty()) forgeUrl = normalizeUrl(extraForge);
        String extraCustom = intent.getStringExtra(EXTRA_CUSTOM_URL);
        if (extraCustom != null && !extraCustom.trim().isEmpty()) customUrl = normalizeUrl(extraCustom);

        parseKoreanTagsCsv(intent.getStringExtra(EXTRA_KOREAN_CSV));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0B0C0F"));
        root.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
            v.setPadding(
                sysBars.left,
                sysBars.top,
                sysBars.right,
                imeVisible ? 0 : sysBars.bottom
            );
            return windowInsets;
        });

        // Row 1: Navigation + Address Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#12141A"));
        topBar.setPadding(dp(8), dp(6), dp(8), dp(4));

        TextView closeBtn = makeToolButton("코라로", "#FFFFFF", "#2563EB");
        closeBtn.setOnClickListener(v -> finish());
        topBar.addView(closeBtn);

        TextView backBtn = makeToolButton("‹", "#CBD5E1", "#1A1E28");
        backBtn.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) webView.goBack();
        });
        topBar.addView(backBtn);

        TextView reloadBtn = makeToolButton("새로고침", "#CBD5E1", "#1A1E28");
        reloadBtn.setOnClickListener(v -> {
            hideErrorBanner();
            if (webView != null) webView.reload();
        });
        reloadBtn.setOnLongClickListener(v -> {
            hideErrorBanner();
            if (webView != null) {
                webView.clearCache(true);
                Toast.makeText(this, "캐시를 비우고 다시 불러옵니다.", Toast.LENGTH_SHORT).show();
                webView.reload();
            }
            return true;
        });
        topBar.addView(reloadBtn);

        urlInput = new EditText(this);
        LinearLayout.LayoutParams urlParams = new LinearLayout.LayoutParams(0, dp(36), 1f);
        urlParams.setMargins(dp(4), 0, dp(4), 0);
        urlInput.setLayoutParams(urlParams);
        urlInput.setSingleLine(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        urlInput.setTextColor(Color.parseColor("#F1F5F9"));
        urlInput.setHintTextColor(Color.parseColor("#64748B"));
        urlInput.setHint("http://192.168.0.10:8188");
        urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        urlInput.setPadding(dp(10), 0, dp(10), 0);
        GradientDrawable inputBg = new GradientDrawable();
        inputBg.setColor(Color.parseColor("#1A1E28"));
        inputBg.setCornerRadius(dp(10));
        inputBg.setStroke(dp(1), Color.parseColor("#2A303E"));
        urlInput.setBackground(inputBg);
        urlInput.setText(initialUrl);
        urlInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO ||
                (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN)) {
                loadNormalizedUrl(urlInput.getText().toString());
                return true;
            }
            return false;
        });
        topBar.addView(urlInput);

        desktopBtn = makeToolButton(desktopMode ? "PC" : "모바일", "#3B9EFF", "#1A2638");
        desktopBtn.setOnClickListener(v -> {
            desktopMode = !desktopMode;
            applyViewportMode();
            if (webView != null) webView.reload();
        });
        topBar.addView(desktopBtn);

        root.addView(topBar);

        // Row 2: AI-API Specialized Quick Strip (Endpoints + Auto-Download + 1-Tap Original Download + Korean CSV Tag Inject)
        HorizontalScrollView stripScroll = new HorizontalScrollView(this);
        stripScroll.setHorizontalScrollBarEnabled(false);
        stripScroll.setBackgroundColor(Color.parseColor("#12141A"));
        stripScroll.setPadding(dp(8), dp(2), dp(8), dp(6));

        LinearLayout aiBar = new LinearLayout(this);
        aiBar.setOrientation(LinearLayout.HORIZONTAL);
        aiBar.setGravity(Gravity.CENTER_VERTICAL);

        TextView comfyChip = makeChipButton("ComfyUI", "#CBD5E1", "#1B202C");
        comfyChip.setOnClickListener(v -> loadNormalizedUrl(comfyUrl));
        aiBar.addView(comfyChip);

        TextView forgeChip = makeChipButton("Forge Neo", "#CBD5E1", "#1B202C");
        forgeChip.setOnClickListener(v -> loadNormalizedUrl(forgeUrl));
        aiBar.addView(forgeChip);

        if (!customUrl.isEmpty()) {
            TextView customChip = makeChipButton("커스텀", "#CBD5E1", "#1B202C");
            customChip.setOnClickListener(v -> loadNormalizedUrl(customUrl));
            aiBar.addView(customChip);
        }

        autoDownloadBtn = makeChipButton(
            autoDownloadEnabled ? "결과물 자동저장 ON" : "결과물 자동저장 OFF",
            autoDownloadEnabled ? "#34D399" : "#94A3B8",
            autoDownloadEnabled ? "#0F2922" : "#1B202C"
        );
        autoDownloadBtn.setOnClickListener(v -> {
            autoDownloadEnabled = !autoDownloadEnabled;
            updateAutoDownloadButtonUi();
            syncAutoDownloadFlagToJs();
            Toast.makeText(
                this,
                autoDownloadEnabled
                    ? "생성 완료된 원본 결과물을 코라 통합 갤러리로 자동 다운로드합니다."
                    : "자동 다운로드 꺼짐 (웹UI 다운로드 버튼이나 [원본 저장] 클릭 시 저장)",
                Toast.LENGTH_SHORT
            ).show();
        });
        aiBar.addView(autoDownloadBtn);

        TextView saveNowBtn = makeChipButton("원본 저장", "#FFFFFF", "#0284C7");
        saveNowBtn.setOnClickListener(v -> triggerManualDownloadLatestOutput());
        aiBar.addView(saveNowBtn);

        TextView tagInjectBtn = makeChipButton("한국어 태그", "#C4B5FD", "#241B3A");
        tagInjectBtn.setOnClickListener(v -> showKoreanTagPickerDialog());
        aiBar.addView(tagInjectBtn);

        savedCountBadge = makeChipButton("갤러리 +0", "#34D399", "#0F2922");
        savedCountBadge.setVisibility(View.GONE);
        savedCountBadge.setOnClickListener(v -> {
            Toast.makeText(
                this,
                "원본 결과물 " + savedCount + "장이 코라 통합 갤러리와 Download/KoraStudio에 저장되었습니다.",
                Toast.LENGTH_SHORT
            ).show();
        });
        aiBar.addView(savedCountBadge);

        stripScroll.addView(aiBar);
        root.addView(stripScroll);

        // Progress bar
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(3)
        ));
        progressBar.setVisibility(View.GONE);
        root.addView(progressBar);

        // Hidden-by-default diagnostic error banner (only shown on actual page/JS boot failure)
        errorBanner = new LinearLayout(this);
        errorBanner.setOrientation(LinearLayout.HORIZONTAL);
        errorBanner.setGravity(Gravity.CENTER_VERTICAL);
        errorBanner.setBackgroundColor(Color.parseColor("#2A1215"));
        errorBanner.setPadding(dp(10), dp(6), dp(8), dp(6));
        errorBanner.setVisibility(View.GONE);

        errorBannerText = new TextView(this);
        errorBannerText.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        errorBannerText.setTextColor(Color.parseColor("#FCA5A5"));
        errorBannerText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        errorBannerText.setMaxLines(2);
        errorBanner.addView(errorBannerText);

        TextView clearReloadBtn = makeChipButton("캐시 초기화", "#FDE68A", "#3B2810");
        clearReloadBtn.setOnClickListener(v -> {
            hideErrorBanner();
            if (webView != null) {
                webView.clearCache(true);
                webView.reload();
            }
        });
        errorBanner.addView(clearReloadBtn);

        TextView externalBtn = makeChipButton("외부 브라우저", "#93C5FD", "#172554");
        externalBtn.setOnClickListener(v -> {
            String cur = webView != null && webView.getUrl() != null ? webView.getUrl() : urlInput.getText().toString();
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(normalizeUrl(cur))));
            } catch (Exception ignored) {
            }
        });
        errorBanner.addView(externalBtn);

        TextView dismissErrBtn = makeChipButton("✕", "#FCA5A5", "#3F1A1F");
        dismissErrBtn.setOnClickListener(v -> hideErrorBanner());
        errorBanner.addView(dismissErrBtn);

        root.addView(errorBanner);

        // Full-height AI WebView
        WebView.setWebContentsDebuggingEnabled(true);
        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));
        webView.setBackgroundColor(Color.parseColor("#0B0C0F"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        defaultUserAgent = settings.getUserAgentString();
        applyViewportMode();

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        // Expose KoraGallery JS bridge for lossless output file downloading
        webView.addJavascriptInterface(new KoraOutputDownloaderBridge(), "KoraGallery");

        // Long-press any image in ComfyUI / Forge / WebUI -> download original file to Kora Unified Gallery
        webView.setOnLongClickListener(v -> {
            WebView.HitTestResult hit = webView.getHitTestResult();
            if (hit == null) return false;
            int type = hit.getType();
            String extra = hit.getExtra();
            if ((type == WebView.HitTestResult.IMAGE_TYPE ||
                 type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) &&
                extra != null && !extra.trim().isEmpty()) {
                new AlertDialog.Builder(this)
                    .setTitle("원본 결과물 다운로드")
                    .setMessage("이 원본 이미지를 다운로드해 코라 통합 갤러리와 기기 앨범에 저장할까요?")
                    .setPositiveButton("원본 다운로드 · 갤러리 저장", (d, w) -> downloadOriginalImageUrl(extra, "", true))
                    .setNegativeButton("취소", null)
                    .show();
                return true;
            }
            return false;
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri == null) return false;
                String scheme = uri.getScheme();
                return !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme));
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null || !request.isForMainFrame()) return null;
                if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
                Uri uri = request.getUrl();
                if (uri == null) return null;
                String scheme = uri.getScheme();
                if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) return null;
                String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
                if (path.endsWith(".js") || path.endsWith(".css") || path.endsWith(".png") ||
                    path.endsWith(".jpg") || path.endsWith(".jpeg") || path.endsWith(".webp") ||
                    path.endsWith(".svg") || path.endsWith(".json") || path.endsWith(".ico") ||
                    path.contains("/view") || path.contains("/api/") || path.contains("/ws")) {
                    return null;
                }
                return fetchAndPatchMainHtml(uri.toString(), request.getRequestHeaders());
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                pageErrorLog.clear();
                hideErrorBanner();
                if (url != null && urlInput != null) {
                    urlInput.setText(url);
                }
                view.evaluateJavascript(BUILD_SECURE_CONTEXT_POLYFILL_JS, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && urlInput != null) {
                    urlInput.setText(url);
                }
                injectAiOutputDownloaderHook();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    CharSequence desc = error != null ? error.getDescription() : "페이지 로드 실패";
                    showErrorBanner("연결 오류: " + desc);
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                String url = error != null ? error.getUrl() : "";
                if (isPrivateOrLanHost(url)) {
                    handler.proceed();
                } else {
                    handler.cancel();
                    showErrorBanner("SSL 인증서 오류가 발생했습니다.");
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) return;
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                } else {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (consoleMessage != null && consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    String msg = consoleMessage.message();
                    if (msg != null && !msg.trim().isEmpty()) {
                        recordPageError(msg);
                    }
                }
                return super.onConsoleMessage(consoleMessage);
            }

            @Override
            public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (WebUiBrowserActivity.this.filePathCallback != null) {
                    WebUiBrowserActivity.this.filePathCallback.onReceiveValue(null);
                }
                WebUiBrowserActivity.this.filePathCallback = filePathCallback;
                try {
                    Intent chooser = fileChooserParams.createIntent();
                    filePickerLauncher.launch(chooser);
                    return true;
                } catch (Exception e) {
                    WebUiBrowserActivity.this.filePathCallback = null;
                    Toast.makeText(WebUiBrowserActivity.this, "파일 선택기를 열 수 없습니다.", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        // Intercept EVERY Download click inside ComfyUI / Forge / Gradio -> lossless save into Kora Unified Gallery + Download/KoraStudio
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null || url.isEmpty()) return;
            String suggestedName = URLUtil.guessFileName(url, contentDisposition, mimetype);
            if (url.startsWith("blob:")) {
                // Handled losslessly via WebView JS fetch(blobUrl) -> KoraGallery.onOutputBytesDownloaded
                String escapedUrl = JSONObject.quote(url);
                String escapedName = JSONObject.quote(suggestedName != null ? suggestedName : "");
                webView.evaluateJavascript(
                    "if(window.__koraDownloadBlobUrl)window.__koraDownloadBlobUrl(" + escapedUrl + "," + escapedName + ");",
                    null
                );
                return;
            }
            if (isImageDownload(url, mimetype, suggestedName)) {
                downloadOriginalImageUrl(url, suggestedName, true);
                return;
            }
            if (url.startsWith("http://") || url.startsWith("https://")) {
                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(mimetype);
                    String cookies = CookieManager.getInstance().getCookie(url);
                    if (cookies != null) req.addRequestHeader("cookie", cookies);
                    req.addRequestHeader("User-Agent", userAgent);
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, suggestedName);
                    DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(this, "파일 다운로드 시작: " + suggestedName, Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception e) {
                    Toast.makeText(this, "다운로드 실패: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            }
        });

        root.addView(webView);
        setContentView(root);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    finish();
                }
            }
        });

        loadNormalizedUrl(initialUrl);
    }

    private boolean isImageDownload(String url, String mime, String fileName) {
        if (url.startsWith("data:image/")) return true;
        if (mime != null && mime.toLowerCase(Locale.ROOT).startsWith("image/")) return true;
        if (url.contains("/view?") || url.contains("/file=") || url.contains("/gradio_api/file=")) return true;
        if (fileName != null) {
            String lower = fileName.toLowerCase(Locale.ROOT);
            return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp");
        }
        return false;
    }

    /**
     * Polyfill injected synchronously into <head> before ES modules execute.
     * Fixes ComfyUI / Vite / Vue3 / Forge Neo hanging on splash logo when served over plain HTTP LAN or Tailscale IPs
     * (e.g. http://100.x.x.x:8188) where window.isSecureContext is false and crypto.randomUUID / crypto.subtle /
     * navigator.clipboard are undefined in Android WebView.
     */
    private static final String BUILD_SECURE_CONTEXT_POLYFILL_JS =
        "(function(){" +
        "if(window.__koraPolyfillInstalled)return;" +
        "window.__koraPolyfillInstalled=true;" +
        "function makeUuid(){" +
        "  try{" +
        "    if(window.crypto&&window.crypto.getRandomValues){" +
        "      var b=new Uint8Array(16);window.crypto.getRandomValues(b);" +
        "      b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;" +
        "      var h='';for(var i=0;i<16;i++)h+=(b[i]<16?'0':'')+b[i].toString(16);" +
        "      return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);" +
        "    }" +
        "  }catch(e){}" +
        "  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){var r=Math.random()*16|0,v=c==='x'?r:(r&3|8);return v.toString(16);});" +
        "}" +
        "try{" +
        "  if(!window.crypto){window.crypto={};}" +
        "  if(typeof window.crypto.randomUUID!=='function'){" +
        "    try{Object.defineProperty(window.crypto,'randomUUID',{value:makeUuid,configurable:true,writable:true});}" +
        "    catch(e){window.crypto.randomUUID=makeUuid;}" +
        "  }" +
        "  if(typeof Crypto!=='undefined'&&Crypto.prototype&&typeof Crypto.prototype.randomUUID!=='function'){" +
        "    try{Object.defineProperty(Crypto.prototype,'randomUUID',{value:makeUuid,configurable:true,writable:true});}catch(e){}" +
        "  }" +
        "}catch(e){}" +
        "function sha256Bytes(data){" +
        "  var K=[1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];" +
        "  var H=[1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225];" +
        "  var u8=data instanceof Uint8Array?data:(ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data));" +
        "  var bitLen=u8.length*8;" +
        "  var padLen=((u8.length+9+63)&~63);" +
        "  var m=new Uint8Array(padLen);m.set(u8);m[u8.length]=128;" +
        "  var dv=new DataView(m.buffer);dv.setUint32(padLen-8,Math.floor(bitLen/4294967296),false);dv.setUint32(padLen-4,bitLen>>>0,false);" +
        "  var W=new Uint32Array(64);" +
        "  for(var off=0;off<padLen;off+=64){" +
        "    for(var i=0;i<16;i++)W[i]=dv.getUint32(off+i*4,false);" +
        "    for(var i=16;i<64;i++){var s0=((W[i-15]>>>7)|(W[i-15]<<25))^((W[i-15]>>>18)|(W[i-15]<<14))^(W[i-15]>>>3);var s1=((W[i-2]>>>17)|(W[i-2]<<15))^((W[i-2]>>>19)|(W[i-2]<<13))^(W[i-2]>>>10);W[i]=(W[i-16]+s0+W[i-7]+s1)>>>0;}" +
        "    var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];" +
        "    for(var i=0;i<64;i++){var S1=((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));var ch=(e&f)^((~e)&g);var t1=(h+S1+ch+K[i]+W[i])>>>0;var S0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));var maj=(a&b)^(a&c)^(b&c);var t2=(S0+maj)>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}" +
        "    H[0]=(H[0]+a)>>>0;H[1]=(H[1]+b)>>>0;H[2]=(H[2]+c)>>>0;H[3]=(H[3]+d)>>>0;H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0;" +
        "  }" +
        "  var out=new Uint8Array(32);var odv=new DataView(out.buffer);for(var i=0;i<8;i++)odv.setUint32(i*4,H[i],false);return out.buffer;" +
        "}" +
        "try{" +
        "  if(window.crypto&&!window.crypto.subtle){" +
        "    var subtleFallback={digest:function(alg,data){return Promise.resolve(sha256Bytes(data));}};" +
        "    try{Object.defineProperty(window.crypto,'subtle',{value:subtleFallback,configurable:true});}catch(e){window.crypto.subtle=subtleFallback;}" +
        "  }" +
        "}catch(e){}" +
        "try{" +
        "  if(typeof navigator!=='undefined'&&!navigator.clipboard){" +
        "    var clipFallback={" +
        "      writeText:function(t){try{if(window.KoraGallery&&window.KoraGallery.copyText)window.KoraGallery.copyText(String(t||''));}catch(e){}return Promise.resolve();}," +
        "      readText:function(){try{if(window.KoraGallery&&window.KoraGallery.readClipboardText)return Promise.resolve(String(window.KoraGallery.readClipboardText()||''));}catch(e){}return Promise.resolve('');}" +
        "    };" +
        "    try{Object.defineProperty(navigator,'clipboard',{value:clipFallback,configurable:true});}catch(e){navigator.clipboard=clipFallback;}" +
        "  }" +
        "}catch(e){}" +
        "window.addEventListener('error',function(ev){" +
        "  try{if(window.KoraGallery&&window.KoraGallery.onPageError){var m=(ev&&ev.message)||'Script error';if(ev&&ev.filename)m+=' ('+ev.filename.split('/').pop()+':'+(ev.lineno||0)+')';window.KoraGallery.onPageError(m);}}catch(e){}" +
        "});" +
        "window.addEventListener('unhandledrejection',function(ev){" +
        "  try{if(window.KoraGallery&&window.KoraGallery.onPageError){var r=ev&&ev.reason;var m=(r&&r.message)?r.message:String(r||'Unhandled promise rejection');window.KoraGallery.onPageError(m);}}catch(e){}" +
        "});" +
        "})();";

    private WebResourceResponse fetchAndPatchMainHtml(String urlStr, Map<String, String> reqHeaders) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod("GET");
            if (reqHeaders != null) {
                for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                    String k = entry.getKey();
                    String v = entry.getValue();
                    if (k == null || v == null) continue;
                    if ("Accept-Encoding".equalsIgnoreCase(k) || "Host".equalsIgnoreCase(k)) continue;
                    conn.setRequestProperty(k, v);
                }
            }
            conn.setRequestProperty("Accept-Encoding", "identity");
            String cookies = CookieManager.getInstance().getCookie(urlStr);
            if (cookies != null && !cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }

            int code = conn.getResponseCode();
            if (code != 200) {
                conn.disconnect();
                return null;
            }
            String contentType = conn.getContentType();
            if (contentType == null || !contentType.toLowerCase(Locale.ROOT).contains("text/html")) {
                conn.disconnect();
                return null;
            }

            Map<String, List<String>> hdrFields = conn.getHeaderFields();
            if (hdrFields != null) {
                for (Map.Entry<String, List<String>> e : hdrFields.entrySet()) {
                    if (e.getKey() != null && "Set-Cookie".equalsIgnoreCase(e.getKey()) && e.getValue() != null) {
                        for (String c : e.getValue()) {
                            CookieManager.getInstance().setCookie(urlStr, c);
                        }
                    }
                }
            }

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            try (InputStream is = conn.getInputStream()) {
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = is.read(buf)) != -1) {
                    total += n;
                    if (total > 2 * 1024 * 1024) {
                        conn.disconnect();
                        return null;
                    }
                    baos.write(buf, 0, n);
                }
            }
            conn.disconnect();

            String html = new String(baos.toByteArray(), StandardCharsets.UTF_8);
            String scriptTag = "<script data-kora-polyfill=\"1\">" + BUILD_SECURE_CONTEXT_POLYFILL_JS + "</script>";
            String patched;
            Matcher headMatcher = HEAD_TAG_PATTERN.matcher(html);
            if (headMatcher.find()) {
                int idx = headMatcher.end();
                patched = html.substring(0, idx) + scriptTag + html.substring(idx);
            } else {
                Matcher htmlMatcher = HTML_TAG_PATTERN.matcher(html);
                if (htmlMatcher.find()) {
                    int idx = htmlMatcher.end();
                    patched = html.substring(0, idx) + "<head>" + scriptTag + "</head>" + html.substring(idx);
                } else {
                    patched = scriptTag + html;
                }
            }

            Map<String, String> responseHeaders = new HashMap<>();
            responseHeaders.put("Cache-Control", "no-store, no-cache, must-revalidate");
            responseHeaders.put("Access-Control-Allow-Origin", "*");

            byte[] outBytes = patched.getBytes(StandardCharsets.UTF_8);
            return new WebResourceResponse(
                "text/html",
                "UTF-8",
                200,
                "OK",
                responseHeaders,
                new ByteArrayInputStream(outBytes)
            );
        } catch (Exception ignored) {
            if (conn != null) conn.disconnect();
            return null;
        }
    }

    private boolean isPrivateOrLanHost(String urlStr) {
        try {
            String host = Uri.parse(urlStr).getHost();
            if (host == null) return false;
            String h = host.toLowerCase(Locale.ROOT);
            return h.equals("localhost") ||
                h.equals("127.0.0.1") ||
                h.startsWith("192.168.") ||
                h.startsWith("10.") ||
                h.startsWith("100.") ||
                h.startsWith("172.") ||
                h.endsWith(".local") ||
                h.endsWith(".ts.net");
        } catch (Exception e) {
            return false;
        }
    }

    private void recordPageError(String msg) {
        if (msg == null || msg.trim().isEmpty()) return;
        String trimmed = msg.trim();
        synchronized (pageErrorLog) {
            if (pageErrorLog.size() < 20) pageErrorLog.add(trimmed);
        }
        // Only surface banner for real boot/JS/network failures, not noisy benign logs
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.contains("typeerror") || lower.contains("syntaxerror") || lower.contains("referenceerror") ||
            lower.contains("failed to fetch") || lower.contains("websocket") || lower.contains("err_")) {
            showErrorBanner("페이지 오류: " + trimmed);
        }
    }

    private void showErrorBanner(String message) {
        runOnUiThread(() -> {
            if (errorBanner != null && errorBannerText != null) {
                errorBannerText.setText(message);
                errorBanner.setVisibility(View.VISIBLE);
            }
        });
    }

    private void hideErrorBanner() {
        runOnUiThread(() -> {
            if (errorBanner != null) {
                errorBanner.setVisibility(View.GONE);
            }
        });
    }

    private class KoraOutputDownloaderBridge {
        @JavascriptInterface
        public void onOutputUrlDetected(String fileUrl, String suggestedFileName, String prompt, String pageUrl, boolean manual) {
            if (fileUrl == null || fileUrl.trim().isEmpty()) return;
            downloadOriginalImageUrl(fileUrl.trim(), suggestedFileName, prompt, pageUrl, manual);
        }

        @JavascriptInterface
        public void onOutputDataDownloaded(String dataUrl, String suggestedFileName, String prompt, String pageUrl, boolean manual) {
            if (dataUrl == null || !dataUrl.startsWith("data:image/")) return;
            ioExecutor.execute(() -> persistOriginalOutputDataUrl(dataUrl, suggestedFileName, prompt, pageUrl, manual));
        }

        @JavascriptInterface
        public void onStatusMessage(String message) {
            if (message == null || message.trim().isEmpty()) return;
            runOnUiThread(() -> Toast.makeText(WebUiBrowserActivity.this, message, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void onPageError(String message) {
            recordPageError(message);
        }

        @JavascriptInterface
        public void copyText(String text) {
            runOnUiThread(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("kora", text != null ? text : ""));
                    }
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String readClipboardText() {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(WebUiBrowserActivity.this);
                    return cs != null ? cs.toString() : "";
                }
            } catch (Exception ignored) {
            }
            return "";
        }
    }

    private void syncAutoDownloadFlagToJs() {
        if (webView == null) return;
        webView.evaluateJavascript("window.__koraAutoDownload = " + (autoDownloadEnabled ? "true" : "false") + ";", null);
    }

    /**
     * Injects a lossless output-file downloader hook for ComfyUI, Forge Neo, A1111, and Gradio:
     * 1. Intercepts <a download> clicks (especially blob: & /view? & /file= links) so every WebUI Save button
     *    downloads the exact lossless file directly into Kora Unified Gallery + Download/KoraStudio.
     * 2. When Auto-Download is ON, detects newly generated original output file URLs
     *    (ComfyUI /view?...type=output, Forge /file=..., Gradio /gradio_api/file=...) and downloads the exact original bytes.
     * 3. Never uses lossy screen-capture or canvas re-encoding.
     */
    private void injectAiOutputDownloaderHook() {
        if (webView == null) return;
        String js =
            "(function(){" +
            "window.__koraAutoDownload=" + (autoDownloadEnabled ? "true" : "false") + ";" +
            "if(window.__koraOutputHookInstalled)return;" +
            "window.__koraOutputHookInstalled=true;" +
            "var seenUrls=new Set();" +
            "function getPromptText(){" +
            "  var sels=['#txt2img_prompt textarea','#img2img_prompt textarea','textarea[placeholder*=\"prompt\" i]','textarea[placeholder*=\"프롬프트\"]','.comfy-multiline-input','textarea'];" +
            "  for(var i=0;i<sels.length;i++){var el=document.querySelector(sels[i]);if(el&&el.value&&el.value.trim().length>2)return el.value.trim().slice(0,500);}" +
            "  return '';" +
            "}" +
            "function isOriginalOutputUrl(u){" +
            "  if(!u)return false;" +
            "  var l=u.toLowerCase();" +
            "  if(l.indexOf('/view?')>=0&&l.indexOf('type=input')<0)return true;" +
            "  if(l.indexOf('/file=')>=0||l.indexOf('/gradio_api/file=')>=0||l.indexOf('/outputs/')>=0)return true;" +
            "  return false;" +
            "}" +
            "function extractFileName(u){" +
            "  try{" +
            "    var parsed=new URL(u,location.href);" +
            "    var fn=parsed.searchParams.get('filename');" +
            "    if(fn)return fn;" +
            "    var p=parsed.pathname||'';" +
            "    var seg=p.split('/').pop()||'';" +
            "    if(seg.indexOf('.')>0)return decodeURIComponent(seg);" +
            "  }catch(e){}" +
            "  return '';" +
            "}" +
            "window.__koraDownloadBlobUrl=function(blobUrl,fileName){" +
            "  fetch(blobUrl).then(function(r){return r.blob();}).then(function(b){" +
            "    if(!b||b.size<1024)return;" +
            "    var fr=new FileReader();" +
            "    fr.onloadend=function(){if(typeof fr.result==='string'&&fr.result.indexOf('data:image/')===0){window.KoraGallery.onOutputDataDownloaded(fr.result,fileName||'',getPromptText(),location.href,true);}};" +
            "    fr.readAsDataURL(b);" +
            "  }).catch(function(){window.KoraGallery.onStatusMessage('Blob 결과물 다운로드에 실패했습니다.');});" +
            "};" +
            "function downloadOutputSrc(src,fileName,manual){" +
            "  if(!src)return;" +
            "  if(!manual&&seenUrls.has(src))return;" +
            "  seenUrls.add(src);" +
            "  var fn=fileName||extractFileName(src);" +
            "  if(src.indexOf('data:image/')===0){window.KoraGallery.onOutputDataDownloaded(src,fn,getPromptText(),location.href,!!manual);return;}" +
            "  if(src.indexOf('blob:')===0){window.__koraDownloadBlobUrl(src,fn);return;}" +
            "  try{var abs=new URL(src,location.href).href;window.KoraGallery.onOutputUrlDetected(abs,fn,getPromptText(),location.href,!!manual);}catch(e){}" +
            "}" +
            "document.addEventListener('click',function(ev){" +
            "  var a=ev.target&&ev.target.closest?ev.target.closest('a[download],a[href*=\"/view?\"],a[href*=\"/file=\"]'):null;" +
            "  if(!a)return;" +
            "  var href=a.getAttribute('href')||'';" +
            "  var dl=a.getAttribute('download')||'';" +
            "  if(href.indexOf('blob:')===0||href.indexOf('data:image/')===0||isOriginalOutputUrl(href)){" +
            "    ev.preventDefault();" +
            "    downloadOutputSrc(href,dl,true);" +
            "  }" +
            "},true);" +
            "var origAnchorClick=HTMLAnchorElement.prototype.click;" +
            "HTMLAnchorElement.prototype.click=function(){" +
            "  var href=this.getAttribute('href')||'';" +
            "  var dl=this.getAttribute('download');" +
            "  if(dl!==null&&(href.indexOf('blob:')===0||href.indexOf('data:image/')===0||isOriginalOutputUrl(href))){" +
            "    downloadOutputSrc(href,dl||'',true);" +
            "    return;" +
            "  }" +
            "  return origAnchorClick.apply(this,arguments);" +
            "};" +
            "var bootTime=Date.now();" +
            "function inspectImg(img){" +
            "  if(!window.__koraAutoDownload||!img)return;" +
            "  var s=img.currentSrc||img.src||'';" +
            "  if(!isOriginalOutputUrl(s))return;" +
            "  var run=function(){" +
            "    if(!window.__koraAutoDownload)return;" +
            "    if(img.naturalWidth>=256&&img.naturalHeight>=256){downloadOutputSrc(img.currentSrc||img.src,'',false);}" +
            "  };" +
            "  if(img.complete)run();else img.addEventListener('load',run,{once:true});" +
            "}" +
            "var mo=new MutationObserver(function(muts){" +
            "  if(!window.__koraAutoDownload||Date.now()-bootTime<1500)return;" +
            "  for(var i=0;i<muts.length;i++){" +
            "    var m=muts[i];" +
            "    if(m.type==='attributes'&&m.target&&m.target.tagName==='IMG'){inspectImg(m.target);}" +
            "    if(m.addedNodes){for(var j=0;j<m.addedNodes.length;j++){var n=m.addedNodes[j];if(!n||n.nodeType!==1)continue;if(n.tagName==='IMG')inspectImg(n);else if(n.querySelectorAll){var imgs=n.querySelectorAll('img');for(var k=0;k<imgs.length;k++)inspectImg(imgs[k]);}}}" +
            "  }" +
            "});" +
            "mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});" +
            "window.__koraDownloadLatestOutput=function(){" +
            "  var imgs=Array.from(document.querySelectorAll('img')).filter(function(im){return im.complete&&im.naturalWidth>=256&&im.naturalHeight>=256;});" +
            "  for(var i=imgs.length-1;i>=0;i--){" +
            "    var s=imgs[i].currentSrc||imgs[i].src||'';" +
            "    if(isOriginalOutputUrl(s)||s.indexOf('blob:')===0||s.indexOf('data:image/')===0){downloadOutputSrc(s,'',true);return;}" +
            "  }" +
            "  if(imgs.length>0){downloadOutputSrc(imgs[imgs.length-1].currentSrc||imgs[imgs.length-1].src,'',true);return;}" +
            "  window.KoraGallery.onStatusMessage('다운로드할 생성 결과물 파일을 찾지 못했습니다.');" +
            "};" +
            "window.__koraInsertTag=function(tag){" +
            "  var el=document.activeElement;" +
            "  if(!el||(el.tagName!=='TEXTAREA'&&el.tagName!=='INPUT')){" +
            "    el=document.querySelector('#txt2img_prompt textarea, #img2img_prompt textarea, textarea[placeholder*=\"prompt\" i], .comfy-multiline-input, textarea');" +
            "  }" +
            "  if(!el)return false;" +
            "  el.focus();" +
            "  var v=el.value||'';" +
            "  var sep=(v.trim().length===0)?'':(v.trim().endsWith(',')?' ':', ');" +
            "  var next=v+sep+tag;" +
            "  var proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;" +
            "  var setter=Object.getOwnPropertyDescriptor(proto,'value').set;" +
            "  if(setter)setter.call(el,next);else el.value=next;" +
            "  el.dispatchEvent(new Event('input',{bubbles:true}));" +
            "  el.dispatchEvent(new Event('change',{bubbles:true}));" +
            "  return true;" +
            "};" +
            "})();";
        webView.evaluateJavascript(js, null);
    }

    private void triggerManualDownloadLatestOutput() {
        if (webView == null) return;
        injectAiOutputDownloaderHook();
        webView.evaluateJavascript("if(window.__koraDownloadLatestOutput)window.__koraDownloadLatestOutput();", null);
    }

    private void downloadOriginalImageUrl(String fileUrl, String suggestedFileName, boolean manual) {
        String currentPage = webView != null && webView.getUrl() != null ? webView.getUrl() : "";
        downloadOriginalImageUrl(fileUrl, suggestedFileName, "", currentPage, manual);
    }

    private void downloadOriginalImageUrl(
        String fileUrl,
        String suggestedFileName,
        String prompt,
        String pageUrl,
        boolean manual
    ) {
        if (fileUrl == null || fileUrl.trim().isEmpty()) return;
        if (fileUrl.startsWith("data:image/")) {
            ioExecutor.execute(() -> persistOriginalOutputDataUrl(fileUrl, suggestedFileName, prompt, pageUrl, manual));
            return;
        }
        String cookies = CookieManager.getInstance().getCookie(fileUrl);
        ioExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(fileUrl).openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(25000);
                if (cookies != null) conn.setRequestProperty("Cookie", cookies);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    if (manual) {
                        runOnUiThread(() -> Toast.makeText(this, "원본 다운로드 실패 (HTTP " + code + ")", Toast.LENGTH_SHORT).show());
                    }
                    return;
                }
                String ct = conn.getContentType();
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                }
                byte[] bytes = baos.toByteArray();
                String mime = detectImageMime(bytes, ct);
                persistOriginalOutputBytes(bytes, mime, suggestedFileName, prompt, pageUrl, manual);
            } catch (Exception e) {
                if (manual) {
                    runOnUiThread(() -> Toast.makeText(this, "원본 다운로드 오류: " + e.getMessage(), Toast.LENGTH_SHORT).show());
                }
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void persistOriginalOutputDataUrl(
        String dataUrl,
        String suggestedFileName,
        String prompt,
        String pageUrl,
        boolean manual
    ) {
        try {
            int commaIdx = dataUrl.indexOf(',');
            if (commaIdx <= 0) return;
            String header = dataUrl.substring(5, commaIdx);
            byte[] bytes = Base64.decode(dataUrl.substring(commaIdx + 1), Base64.DEFAULT);
            String mime = detectImageMime(bytes, header);
            persistOriginalOutputBytes(bytes, mime, suggestedFileName, prompt, pageUrl, manual);
        } catch (Exception e) {
            if (manual) {
                runOnUiThread(() -> Toast.makeText(this, "결과물 저장 실패: " + e.getMessage(), Toast.LENGTH_SHORT).show());
            }
        }
    }

    private void persistOriginalOutputBytes(
        byte[] bytes,
        String mime,
        String suggestedFileName,
        String prompt,
        String pageUrl,
        boolean manual
    ) {
        try {
            if (bytes == null || bytes.length < 2048) return;

            String hash = sha256Hex(bytes);
            synchronized (downloadedHashes) {
                if (!manual && downloadedHashes.contains(hash)) {
                    return;
                }
                downloadedHashes.add(hash);
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
            int finalW = opts.outWidth > 0 ? opts.outWidth : 1024;
            int finalH = opts.outHeight > 0 ? opts.outHeight : 1024;
            if (!manual && (finalW < 256 || finalH < 256)) return;

            String ext = "image/jpeg".equals(mime) ? "jpg" : "image/webp".equals(mime) ? "webp" : "png";
            long now = System.currentTimeMillis();
            String itemId = "webui-" + now + "-" + hash.substring(0, 6);

            String cleanOrigName = sanitizeOutputFileName(suggestedFileName, itemId, ext);

            // 1. Save lossless original file into Kora Studio Unified Gallery queue
            File queueDir = new File(getFilesDir(), GALLERY_QUEUE_DIR);
            if (!queueDir.exists()) queueDir.mkdirs();
            File imgFile = new File(queueDir, itemId + "." + ext);
            try (FileOutputStream fos = new FileOutputStream(imgFile)) {
                fos.write(bytes);
                fos.flush();
            }

            String modelLabel = guessSourceLabel(pageUrl);
            String createdAt = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.ROOT).format(new Date(now));
            JSONObject meta = new JSONObject();
            meta.put("id", itemId);
            meta.put("fileName", imgFile.getName());
            meta.put("mime", mime);
            meta.put("prompt", prompt != null && !prompt.trim().isEmpty() ? prompt.trim() : modelLabel + " 원본 다운로드 (" + cleanOrigName + ")");
            meta.put("width", finalW);
            meta.put("height", finalH);
            meta.put("model", modelLabel);
            meta.put("sourceUrl", pageUrl != null ? pageUrl : "");
            meta.put("createdAt", createdAt);

            File metaFile = new File(queueDir, itemId + ".json");
            try (FileOutputStream fos = new FileOutputStream(metaFile)) {
                fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }

            // 2. Also save lossless original file to Download/KoraStudio/ + register with Android MediaScanner
            try {
                File pubDir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "KoraStudio"
                );
                if (!pubDir.exists()) pubDir.mkdirs();
                File pubFile = new File(pubDir, cleanOrigName);
                if (pubFile.exists()) {
                    pubFile = new File(pubDir, itemId + "_" + cleanOrigName);
                }
                try (FileOutputStream fos = new FileOutputStream(pubFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                MediaScannerConnection.scanFile(
                    getApplicationContext(),
                    new String[] { pubFile.getAbsolutePath() },
                    new String[] { mime },
                    null
                );
            } catch (Exception ignored) {
                // Best-effort public download copy; Kora Unified Gallery copy is already saved
            }

            savedCount++;
            final int totalNow = savedCount;
            runOnUiThread(() -> {
                if (savedCountBadge != null) {
                    savedCountBadge.setText("갤러리 +" + totalNow);
                    savedCountBadge.setVisibility(View.VISIBLE);
                }
                Toast.makeText(
                    this,
                    manual
                        ? "원본 다운로드 완료 · 코라 통합 갤러리 저장 (" + totalNow + "장)"
                        : "결과물 자동 다운로드 · 코라 통합 갤러리 +" + totalNow,
                    Toast.LENGTH_SHORT
                ).show();
            });
        } catch (Exception e) {
            if (manual) {
                runOnUiThread(() -> Toast.makeText(this, "저장 실패: " + e.getMessage(), Toast.LENGTH_SHORT).show());
            }
        }
    }

    private String sanitizeOutputFileName(String rawName, String fallbackId, String ext) {
        if (rawName != null && !rawName.trim().isEmpty()) {
            String base = rawName.trim().replaceAll("[^a-zA-Z0-9._가-힣-]", "_");
            if (base.length() >= 3) {
                String lower = base.toLowerCase(Locale.ROOT);
                if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp")) {
                    return base;
                }
                return base + "." + ext;
            }
        }
        return fallbackId + "." + ext;
    }

    private void showKoreanTagPickerDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(16), dp(12), dp(16), dp(8));

        EditText searchInput = new EditText(this);
        searchInput.setHint("한국어로 태그 검색 (예: 긴머리, 파란눈, 교복, 노을)");
        searchInput.setSingleLine(true);
        box.addView(searchInput);

        ListView listView = new ListView(this);
        LinearLayout.LayoutParams lvParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(300)
        );
        listView.setLayoutParams(lvParams);
        box.addView(listView);

        List<TagPair> filtered = new ArrayList<>();
        List<String> labels = new ArrayList<>();
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, labels);
        listView.setAdapter(adapter);

        Runnable refreshList = () -> {
            String q = searchInput.getText().toString().trim().toLowerCase(Locale.ROOT);
            String qCompact = q.replaceAll("\\s+", "");
            filtered.clear();
            labels.clear();
            for (TagPair tp : koreanTags) {
                if (q.isEmpty() || tp.koCompact.contains(qCompact) || tp.enLower.contains(q)) {
                    filtered.add(tp);
                    labels.add(tp.ko.isEmpty() ? tp.en : (tp.ko + "  →  " + tp.en));
                    if (filtered.size() >= 40) break;
                }
            }
            adapter.notifyDataSetChanged();
        };
        refreshList.run();

        searchInput.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { refreshList.run(); }
            @Override public void afterTextChanged(Editable s) {}
        });

        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("한국어 CSV 태그 입력 (" + koreanTags.size() + "개)")
            .setView(box)
            .setNegativeButton("닫기", null)
            .create();

        listView.setOnItemClickListener((parent, view, position, id) -> {
            if (position < 0 || position >= filtered.size()) return;
            TagPair chosen = filtered.get(position);
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("tag", chosen.en));
            }
            if (webView != null) {
                String escaped = JSONObject.quote(chosen.en);
                webView.evaluateJavascript(
                    "window.__koraInsertTag ? window.__koraInsertTag(" + escaped + ") : false",
                    res -> {
                        boolean inserted = res != null && res.contains("true");
                        Toast.makeText(
                            this,
                            inserted
                                ? "프롬프트에 입력됨: " + chosen.en
                                : "클립보드 복사됨: " + chosen.en,
                            Toast.LENGTH_SHORT
                        ).show();
                    }
                );
            }
            dialog.dismiss();
        });

        dialog.show();
    }

    private void parseKoreanTagsCsv(String csv) {
        koreanTags.clear();
        String source = (csv != null && !csv.trim().isEmpty()) ? csv : DEFAULT_FALLBACK_CSV;
        String[] lines = source.split("\\r?\\n");
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) continue;
            int comma = trimmed.indexOf(',');
            if (comma <= 0) continue;
            String col1 = trimmed.substring(0, comma).trim().replace("\"", "");
            String col2 = trimmed.substring(comma + 1).trim().replace("\"", "");
            if (col1.isEmpty()) continue;
            String en = col1.replace('_', ' ');
            koreanTags.add(new TagPair(en, col2));
            if (koreanTags.size() >= 15000) break;
        }
    }

    private static final String DEFAULT_FALLBACK_CSV =
        "masterpiece,걸작 / 마스터피스\n" +
        "best_quality,최고 화질\n" +
        "1girl,소녀 1명\n" +
        "1boy,소년 1명\n" +
        "long_hair,긴 머리\n" +
        "short_hair,짧은 머리\n" +
        "blue_eyes,파란 눈\n" +
        "red_eyes,빨간 눈\n" +
        "smile,미소\n" +
        "blush,홍조\n" +
        "school_uniform,교복\n" +
        "sunset,노을\n" +
        "night_sky,밤하늘\n" +
        "cherry_blossoms,벚꽃\n" +
        "cinematic_lighting,영화 같은 조명\n";

    private String guessSourceLabel(String url) {
        if (url == null) return "웹UI 브라우저";
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(":8188") || lower.contains("comfy")) return "ComfyUI 웹UI";
        if (lower.contains(":7860") || lower.contains("forge") || lower.contains("webui")) return "Forge Neo 웹UI";
        return "웹UI 브라우저";
    }

    private String detectImageMime(byte[] bytes, String hint) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8) {
            return "image/jpeg";
        }
        if (bytes.length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[8] == 'W' && bytes[9] == 'E') {
            return "image/webp";
        }
        if (bytes.length >= 4 && (bytes[0] & 0xFF) == 0x89 && (bytes[1] == 'P') && (bytes[2] == 'N') && (bytes[3] == 'G')) {
            return "image/png";
        }
        if (hint != null && hint.toLowerCase(Locale.ROOT).contains("jpeg")) return "image/jpeg";
        if (hint != null && hint.toLowerCase(Locale.ROOT).contains("webp")) return "image/webp";
        return "image/png";
    }

    private String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(data);
            StringBuilder sb = new StringBuilder(dig.length * 2);
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(data.length);
        }
    }

    private void updateAutoDownloadButtonUi() {
        if (autoDownloadBtn == null) return;
        autoDownloadBtn.setText(autoDownloadEnabled ? "결과물 자동저장 ON" : "결과물 자동저장 OFF");
        autoDownloadBtn.setTextColor(Color.parseColor(autoDownloadEnabled ? "#34D399" : "#94A3B8"));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(autoDownloadEnabled ? "#0F2922" : "#1B202C"));
        bg.setCornerRadius(dp(8));
        autoDownloadBtn.setBackground(bg);
    }

    private void applyViewportMode() {
        if (webView == null) return;
        WebSettings settings = webView.getSettings();
        if (desktopMode) {
            settings.setUserAgentString(DESKTOP_UA);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            if (desktopBtn != null) desktopBtn.setText("PC");
        } else {
            settings.setUserAgentString(defaultUserAgent);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(false);
            if (desktopBtn != null) desktopBtn.setText("모바일");
        }
    }

    private void loadNormalizedUrl(String raw) {
        String normalized = normalizeUrl(raw);
        if (urlInput != null) urlInput.setText(normalized);
        if (webView != null && !normalized.isEmpty()) {
            webView.loadUrl(normalized);
        }
    }

    private String normalizeUrl(String raw) {
        if (raw == null) return "http://127.0.0.1:8188";
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return "http://127.0.0.1:8188";
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            return "http://" + trimmed;
        }
        return trimmed;
    }

    private TextView makeToolButton(String label, String textColorHex, String bgColorHex) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(Color.parseColor(textColorHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(10), dp(7), dp(10), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgColorHex));
        bg.setCornerRadius(dp(9));
        btn.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)
        );
        lp.setMargins(dp(2), 0, dp(2), 0);
        btn.setLayoutParams(lp);
        return btn;
    }

    private TextView makeChipButton(String label, String textColorHex, String bgColorHex) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(Color.parseColor(textColorHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(10), dp(5), dp(10), dp(5));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgColorHex));
        bg.setCornerRadius(dp(8));
        btn.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)
        );
        lp.setMargins(dp(2), 0, dp(4), 0);
        btn.setLayoutParams(lp);
        return btn;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    @Override
    protected void onDestroy() {
        ioExecutor.shutdownNow();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}

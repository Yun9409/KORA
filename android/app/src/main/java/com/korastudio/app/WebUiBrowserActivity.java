package com.korastudio.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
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
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.ScrollView;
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
import androidx.core.view.WindowInsetsControllerCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.json.JSONArray;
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
    public static final String EXTRA_KOREAN_CSV_FILE = "kora_webui_korean_csv_file";

    public static final String GALLERY_QUEUE_DIR = "kora_browser_gallery";
    public static final String PREFS_GALLERY_SYNC = "kora_gallery_sync_state";
    public static final String KEY_DOWNLOADED_HASHES = "downloaded_hashes";
    public static final String KEY_TOMBSTONE_IDS = "tombstone_ids";
    public static final String KEY_TOMBSTONE_HASHES = "tombstone_hashes";
    public static final String KEY_TOMBSTONE_FILE_KEYS = "tombstone_file_keys";
    private static final Object GALLERY_STATE_LOCK = new Object();
    private static final int MAX_PERSISTED_GALLERY_KEYS = 4000;

    private static final String FALLBACK_CHROME_TOKEN = "Chrome/157.0.0.0";

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Set<String> downloadedHashes = new HashSet<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable splashWatchdogRunnable;

    private WebView webView;
    private LinearLayout chromeContainer;
    private FrameLayout pullRevealStrip;
    private EditText urlInput;
    private ProgressBar progressBar;
    private TextView desktopBtn;
    private TextView scalePresetBtn;
    private TextView orientationBtn;
    private TextView autoDownloadBtn;
    private TextView savedCountBadge;
    private LinearLayout errorBanner;
    private TextView errorBannerText;
    private final List<String> pageErrorLog = new ArrayList<>();
    private volatile String lastHtmlPatchStatus = "not-called";
    private String lastAutoFallbackUrl = "";

    private boolean desktopMode = true;
    private int viewportPreset = 0; // 0 = 맞춤, 1 = 넓게, 2 = 크게
    private int orientationMode = 0; // 0 = 자동, 1 = 가로, 2 = 세로
    private boolean chromeHidden = false;
    private float pullStartY = 0f;
    private boolean autoDownloadEnabled = true;
    private int savedCount = 0;
    private String defaultUserAgent = "";
    private String comfyUrl = "http://127.0.0.1:8188";
    private String forgeUrl = "http://127.0.0.1:7860";
    private String customUrl = "";
    private final String bridgeNonce = java.util.UUID.randomUUID().toString();
    private volatile String currentPageUrl = "";
    private final List<TagPair> koreanTags = new ArrayList<>();

    private static final Pattern HEAD_TAG_PATTERN = Pattern.compile("<head[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_TAG_PATTERN = Pattern.compile("<html[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern VIEWPORT_META_PATTERN = Pattern.compile(
        "<meta\\s+[^>]*name\\s*=\\s*[\"']viewport[\"'][^>]*>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CHROME_VER_PATTERN = Pattern.compile("Chrome/[0-9.]+");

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
        String initialUrl = normalizeUrl(intent != null ? intent.getStringExtra(EXTRA_URL) : null);
        String extraTitle = intent != null ? intent.getStringExtra(EXTRA_TITLE) : null;
        if (extraTitle != null && !extraTitle.trim().isEmpty()) {
            setTitle(extraTitle.trim());
        }
        desktopMode = intent == null || intent.getBooleanExtra(EXTRA_DESKTOP_MODE, true);
        autoDownloadEnabled = intent == null || intent.getBooleanExtra(EXTRA_AUTO_CAPTURE, true);

        String extraComfy = intent != null ? intent.getStringExtra(EXTRA_COMFY_URL) : null;
        if (extraComfy != null && !extraComfy.trim().isEmpty()) comfyUrl = normalizeUrl(extraComfy);
        String extraForge = intent != null ? intent.getStringExtra(EXTRA_FORGE_URL) : null;
        if (extraForge != null && !extraForge.trim().isEmpty()) forgeUrl = normalizeUrl(extraForge);
        String extraCustom = intent != null ? intent.getStringExtra(EXTRA_CUSTOM_URL) : null;
        if (extraCustom != null && !extraCustom.trim().isEmpty()) customUrl = normalizeUrl(extraCustom);

        final String csvFilePathExtra = intent != null ? intent.getStringExtra(EXTRA_KOREAN_CSV_FILE) : null;
        final String csvFallbackExtra = intent != null ? intent.getStringExtra(EXTRA_KOREAN_CSV) : null;
        runOnIoExecutor(() -> {
            String csvPayload = null;
            if (csvFilePathExtra != null && !csvFilePathExtra.trim().isEmpty()) {
                try {
                    File csvFile = new File(csvFilePathExtra.trim());
                    if (csvFile.isFile()) {
                        try (FileInputStream fis = new FileInputStream(csvFile);
                             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = fis.read(buf)) != -1) baos.write(buf, 0, n);
                            csvPayload = baos.toString(StandardCharsets.UTF_8.name());
                        }
                    }
                } catch (Throwable ignored) {
                    // Fall back to string extra
                }
            }
            if (csvPayload == null || csvPayload.isEmpty()) {
                csvPayload = csvFallbackExtra;
            }
            parseKoreanTagsCsv(csvPayload);
            Set<String> hashes = loadGallerySyncSet(WebUiBrowserActivity.this, KEY_DOWNLOADED_HASHES);
            synchronized (downloadedHashes) {
                downloadedHashes.addAll(hashes);
            }
        });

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

        // Collapsible top chrome container (Row 1 + Row 2) so ComfyUI / WebUI can run full-screen
        chromeContainer = new LinearLayout(this);
        chromeContainer.setOrientation(LinearLayout.VERTICAL);
        chromeContainer.setBackgroundColor(Color.parseColor("#12141A"));

        // Row 1: Navigation + Address Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#12141A"));
        topBar.setPadding(dp(8), dp(5), dp(8), dp(3));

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
            if (webView != null) {
                webView.reload();
            } else if (isActivityAlive()) {
                recreate();
            }
        });
        reloadBtn.setOnLongClickListener(v -> {
            hideErrorBanner();
            if (webView != null) {
                webView.clearCache(true);
                showSafeToast("캐시를 비우고 다시 불러옵니다.");
                webView.reload();
            } else if (isActivityAlive()) {
                recreate();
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
        urlInput.setHint(
            extraTitle != null && !extraTitle.trim().isEmpty()
                ? extraTitle.trim()
                : "http://192.168.0.10:8188"
        );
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
            applyDesktopViewportJs();
            if (webView != null) webView.reload();
        });
        topBar.addView(desktopBtn);

        TextView hideChromeBtn = makeToolButton("▲", "#CBD5E1", "#1A1E28");
        hideChromeBtn.setOnClickListener(v -> setChromeHidden(true));
        topBar.addView(hideChromeBtn);

        chromeContainer.addView(topBar);

        // Row 2: AI-API Specialized Quick Strip (Endpoints + Ratio + Rotation + Auto-Download + Original Save + Korean Tags)
        HorizontalScrollView stripScroll = new HorizontalScrollView(this);
        stripScroll.setHorizontalScrollBarEnabled(false);
        stripScroll.setBackgroundColor(Color.parseColor("#12141A"));
        stripScroll.setPadding(dp(8), dp(2), dp(8), dp(5));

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
                    ? "생성 완료된 원본 결과물을 통합 갤러리로 자동 다운로드합니다."
                    : "자동 다운로드 꺼짐 (WebUI 다운로드 버튼이나 [원본 저장] 클릭 시 저장)",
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

        TextView pasteBtn = makeChipButton("붙여넣기", "#E2E8F0", "#1E293B");
        pasteBtn.setOnClickListener(v -> pasteClipboardIntoFocusedInput());
        aiBar.addView(pasteBtn);

        scalePresetBtn = makeChipButton("비율: 맞춤", "#7DD3FC", "#10283A");
        scalePresetBtn.setOnClickListener(v -> {
            desktopMode = true;
            viewportPreset = (viewportPreset + 1) % 3;
            updateScalePresetButtonUi();
            applyViewportMode();
            applyDesktopViewportJs();
        });
        aiBar.addView(scalePresetBtn);

        orientationBtn = makeChipButton("회전: 자동", "#E2E8F0", "#1B202C");
        orientationBtn.setOnClickListener(v -> {
            orientationMode = (orientationMode + 1) % 3;
            applyScreenOrientationMode();
        });
        aiBar.addView(orientationBtn);

        savedCountBadge = makeChipButton("갤러리 +0", "#34D399", "#0F2922");
        savedCountBadge.setVisibility(View.GONE);
        savedCountBadge.setOnClickListener(v -> {
            Toast.makeText(
                this,
                "원본 결과물 " + savedCount + "장이 통합 갤러리와 Download/KoraStudio에 저장되었습니다.",
                Toast.LENGTH_SHORT
            ).show();
        });
        aiBar.addView(savedCountBadge);

        stripScroll.addView(aiBar);
        chromeContainer.addView(stripScroll);
        root.addView(chromeContainer);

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

        TextView detailLogBtn = makeChipButton("원인 보기", "#FDE68A", "#3B2810");
        detailLogBtn.setOnClickListener(v -> showDiagnosticDialog());
        errorBanner.addView(detailLogBtn);

        TextView clearReloadBtn = makeChipButton("캐시 초기화", "#FDE68A", "#3B2810");
        clearReloadBtn.setOnClickListener(v -> {
            hideErrorBanner();
            if (webView != null) {
                webView.clearCache(true);
                webView.reload();
            } else if (isActivityAlive()) {
                recreate();
            }
        });
        errorBanner.addView(clearReloadBtn);

        TextView externalBtn = makeChipButton("크롬으로 열기", "#93C5FD", "#172554");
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

        // Full-height AI WebView wrapped with top-edge swipe-down handle when top bar is hidden
        FrameLayout webContainer = new FrameLayout(this);
        webContainer.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));
        webContainer.setBackgroundColor(Color.parseColor("#0B0C0F"));

        boolean isDebuggableApp =
            (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(isDebuggableApp);
        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#0B0C0F"));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webContainer.addView(webView);

        // Subtle top-edge pull-down reveal bar (visible only while top toolbar is hidden)
        pullRevealStrip = new FrameLayout(this);
        FrameLayout.LayoutParams pullParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(26),
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        pullRevealStrip.setLayoutParams(pullParams);
        pullRevealStrip.setVisibility(View.GONE);

        View handlePill = new View(this);
        FrameLayout.LayoutParams pillParams = new FrameLayout.LayoutParams(
            dp(54), dp(5), Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        pillParams.topMargin = dp(6);
        handlePill.setLayoutParams(pillParams);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.parseColor("#99E2E8F0"));
        pillBg.setCornerRadius(dp(4));
        handlePill.setBackground(pillBg);
        pullRevealStrip.addView(handlePill);

        pullRevealStrip.setOnTouchListener((v, ev) -> {
            if (ev.getAction() == MotionEvent.ACTION_DOWN) {
                pullStartY = ev.getRawY();
                return true;
            }
            if (ev.getAction() == MotionEvent.ACTION_MOVE) {
                if (ev.getRawY() - pullStartY > dp(14)) {
                    setChromeHidden(false);
                    return true;
                }
            }
            if (ev.getAction() == MotionEvent.ACTION_UP) {
                setChromeHidden(false);
                return true;
            }
            return false;
        });
        webContainer.addView(pullRevealStrip);
        root.addView(webContainer);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setOffscreenPreRaster(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        defaultUserAgent = settings.getUserAgentString();
        applyViewportMode();

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        // Expose KoraGallery JS bridge for lossless output file downloading
        webView.addJavascriptInterface(new KoraOutputDownloaderBridge(), "KoraGallery");

        // Long-press any image in ComfyUI / Forge / WebUI -> download original file to Kora Unified Gallery
        webView.setOnLongClickListener(v -> {
            if (!isActivityAlive() || webView == null) return false;
            WebView.HitTestResult hit = webView.getHitTestResult();
            if (hit == null) return false;
            int type = hit.getType();
            String extra = hit.getExtra();
            if ((type == WebView.HitTestResult.IMAGE_TYPE ||
                 type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) &&
                extra != null && !extra.trim().isEmpty()) {
                try {
                    new AlertDialog.Builder(this)
                        .setTitle("원본 결과물 다운로드")
                        .setMessage("이 원본 이미지를 다운로드해 통합 갤러리와 기기 앨범에 저장할까요?")
                        .setPositiveButton("원본 다운로드 · 갤러리 저장", (d, w) -> downloadOriginalImageUrl(extra, "", true))
                        .setNegativeButton("취소", null)
                        .show();
                } catch (Throwable ignored) {
                }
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
                if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
                    return true;
                }
                if (isBlockedPublicCleartext(uri.toString())) {
                    showSafeToast("공개 인터넷 HTTP 주소는 보안상 차단됩니다. HTTPS를 사용해 주세요.");
                    return true;
                }
                return false;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null) return null;
                Uri uri = request.getUrl();
                if (uri == null) return null;
                String scheme = uri.getScheme();
                if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) return null;
                String urlStr = uri.toString();
                if (isBlockedPublicCleartext(urlStr)) {
                    Map<String, String> blockedHeaders = new HashMap<>();
                    blockedHeaders.put("Cache-Control", "no-store");
                    return new WebResourceResponse(
                        "text/plain",
                        "UTF-8",
                        403,
                        "Cleartext Blocked",
                        blockedHeaders,
                        new ByteArrayInputStream("Public HTTP blocked".getBytes(StandardCharsets.UTF_8))
                    );
                }
                if (!request.isForMainFrame()) return null;
                if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
                // NEVER intercept public HTTPS sites (Google AI Studio, OpenRouter, OpenAI, Anthropic, NovelAI, Cloudflare):
                // bare HttpURLConnection strips browser TLS/cookies/CSP headers and breaks modern web portals.
                // Only patch HTML for insecure HTTP or private/LAN/custom-port WebUI servers that need polyfills.
                if ("https".equalsIgnoreCase(scheme)
                        && !isPrivateOrLanHost(urlStr)
                        && !hasExplicitNonHttpsPort(urlStr)) {
                    return null;
                }
                String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
                if (path.endsWith(".js") || path.endsWith(".css") || path.endsWith(".png") ||
                    path.endsWith(".jpg") || path.endsWith(".jpeg") || path.endsWith(".webp") ||
                    path.endsWith(".svg") || path.endsWith(".json") || path.endsWith(".ico") ||
                    path.contains("/view") || path.contains("/api/") || path.contains("/ws")) {
                    return null;
                }
                return fetchAndPatchMainHtml(urlStr, request.getRequestHeaders());
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                currentPageUrl = url != null ? url : "";
                cancelSplashWatchdog();
                synchronized (pageErrorLog) {
                    pageErrorLog.clear();
                }
                hideErrorBanner();
                if (url != null && urlInput != null) {
                    urlInput.setText(url);
                }
                if (url != null && (url.toLowerCase(Locale.ROOT).startsWith("http://")
                        || isPrivateOrLanHost(url)
                        || hasExplicitNonHttpsPort(url))) {
                    view.evaluateJavascript(buildSecureContextPolyfillJs(isTrustedWebUiUrl(url)), null);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null) {
                    currentPageUrl = url;
                }
                if (url != null && urlInput != null) {
                    urlInput.setText(url);
                }
                applyDesktopViewportJs();
                if (isTrustedWebUiUrl(url)) {
                    injectAiOutputDownloaderHook();
                }
                scheduleSplashWatchdog();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                String reqUrl = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                String desc = error != null && error.getDescription() != null ? error.getDescription().toString() : "페이지 로드 실패";
                if (request != null && request.isForMainFrame()) {
                    String lowerUrl = reqUrl.toLowerCase(Locale.ROOT);
                    String upperDesc = desc.toUpperCase(Locale.ROOT);
                    boolean isTlsOrConnErr =
                        upperDesc.contains("SSL_PROTOCOL_ERROR") ||
                        upperDesc.contains("ERR_SSL") ||
                        upperDesc.contains("ERR_CONNECTION_CLOSED") ||
                        upperDesc.contains("ERR_CONNECTION_RESET") ||
                        upperDesc.contains("ERR_CONNECTION_REFUSED");
                    // Bidirectional auto-fallback:
                    // 1) https:// -> http:// for LAN/Tailscale/IPv4/custom-port HTTP-only servers
                    if (lowerUrl.startsWith("https://") &&
                        isPrivateOrLanHost(reqUrl) &&
                        isTlsOrConnErr &&
                        !reqUrl.equals(lastAutoFallbackUrl)) {
                        lastAutoFallbackUrl = reqUrl;
                        String httpUrl = "http://" + reqUrl.substring("https://".length());
                        runOnUiThread(() -> {
                            Toast.makeText(
                                WebUiBrowserActivity.this,
                                "HTTP 전용 서버로 감지되어 http:// 주소로 자동 연결합니다.",
                                Toast.LENGTH_SHORT
                            ).show();
                            loadNormalizedUrl(httpUrl);
                        });
                        return;
                    }
                    // 2) http:// -> https:// for public HTTPS-only domains
                    if (lowerUrl.startsWith("http://") &&
                        !isPrivateOrLanHost(reqUrl) &&
                        !hasExplicitNonHttpsPort(reqUrl) &&
                        isTlsOrConnErr &&
                        !reqUrl.equals(lastAutoFallbackUrl)) {
                        lastAutoFallbackUrl = reqUrl;
                        String httpsUrl = "https://" + reqUrl.substring("http://".length());
                        runOnUiThread(() -> {
                            Toast.makeText(
                                WebUiBrowserActivity.this,
                                "HTTPS 서버로 감지되어 https:// 주소로 자동 연결합니다.",
                                Toast.LENGTH_SHORT
                            ).show();
                            loadNormalizedUrl(httpsUrl);
                        });
                        return;
                    }
                    recordPageError("MAIN_ERR " + desc + " (" + reqUrl + ")", true);
                } else if (!reqUrl.isEmpty()) {
                    recordPageError("SUB_ERR " + desc + " (" + shortUrl(reqUrl) + ")", false);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                super.onReceivedHttpError(view, request, errorResponse);
                int status = errorResponse != null ? errorResponse.getStatusCode() : 0;
                String reqUrl = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                String lowerUrl = reqUrl.toLowerCase(Locale.ROOT);
                if (status == 404 && (
                    lowerUrl.endsWith("/favicon.ico") ||
                    lowerUrl.endsWith("/user.css") ||
                    lowerUrl.contains("/userdata/user.css") ||
                    lowerUrl.contains("/view?") ||
                    lowerUrl.contains("/api/view?") ||
                    lowerUrl.contains("/file=") ||
                    lowerUrl.contains("/gradio_api/file=") ||
                    lowerUrl.contains("/outputs/")
                )) {
                    return;
                }
                if (status >= 400) {
                    recordPageError("HTTP " + status + " (" + shortUrl(reqUrl) + ")", request != null && request.isForMainFrame());
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                cancelSplashWatchdog();
                try {
                    if (view != null) {
                        if (view.getParent() instanceof ViewGroup) {
                            ((ViewGroup) view.getParent()).removeView(view);
                        }
                        view.destroy();
                    }
                } catch (Throwable ignored) {
                }
                if (view == webView) {
                    webView = null;
                }
                if (isActivityAlive()) {
                    showErrorBanner("WebUI 렌더러가 중단되었습니다. 상단 새로고침 또는 창을 다시 열어 주세요.");
                }
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                String url = error != null ? error.getUrl() : "";
                if (!isActivityAlive()) {
                    handler.cancel();
                    return;
                }
                final java.util.concurrent.atomic.AtomicBoolean resolved = new java.util.concurrent.atomic.AtomicBoolean(false);
                runOnUiThread(() -> {
                    if (!isActivityAlive()) {
                        if (resolved.compareAndSet(false, true)) handler.cancel();
                        return;
                    }
                    try {
                        new AlertDialog.Builder(WebUiBrowserActivity.this)
                            .setTitle("SSL 보안 인증서 경고")
                            .setMessage("이 페이지의 SSL 인증서를 신뢰할 수 없습니다:\n" + url + "\n\n로컬 서버나 자체 서명 인증서를 직접 확인한 경우에만 계속 진행하세요.")
                            .setPositiveButton("계속 진행", (d, w) -> {
                                if (resolved.compareAndSet(false, true)) handler.proceed();
                            })
                            .setNegativeButton("취소 (안전)", (d, w) -> {
                                if (resolved.compareAndSet(false, true)) {
                                    handler.cancel();
                                    recordPageError("SSL 인증서 거부됨: " + url, true);
                                }
                            })
                            .setOnCancelListener(d -> {
                                if (resolved.compareAndSet(false, true)) {
                                    handler.cancel();
                                    recordPageError("SSL 인증서 취소됨: " + url, true);
                                }
                            })
                            .show();
                    } catch (Throwable t) {
                        if (resolved.compareAndSet(false, true)) {
                            handler.cancel();
                            recordPageError("SSL 인증서 오류: " + url, true);
                        }
                    }
                });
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
                        String src = consoleMessage.sourceId();
                        String loc = (src != null && !src.isEmpty()) ? (" [" + shortUrl(src) + ":" + consoleMessage.lineNumber() + "]") : "";
                        recordPageError("CONSOLE: " + msg.trim() + loc, false);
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

            @Override
            public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                Message resultMsg
            ) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                try {
                    WebView tempWebView = new WebView(WebUiBrowserActivity.this);
                    tempWebView.setWebViewClient(new WebViewClient() {
                        private void handlePopupUrl(WebView v, String rawUrl) {
                            if (rawUrl == null || rawUrl.isEmpty() || "about:blank".equalsIgnoreCase(rawUrl)) {
                                return;
                            }
                            Uri u = Uri.parse(rawUrl);
                            String scheme = u.getScheme();
                            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                                if (isBlockedPublicCleartext(rawUrl)) {
                                    showSafeToast("공개 인터넷 HTTP 주소는 보안상 차단됩니다. HTTPS를 사용해 주세요.");
                                } else {
                                    String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
                                    if (host.equals("accounts.google.com") || host.endsWith(".accounts.google.com")) {
                                        try {
                                            Intent ext = new Intent(Intent.ACTION_VIEW, u);
                                            ext.addCategory(Intent.CATEGORY_BROWSABLE);
                                            startActivity(ext);
                                        } catch (Throwable ignored) {
                                            if (webView != null) webView.loadUrl(rawUrl);
                                        }
                                    } else if (webView != null) {
                                        webView.loadUrl(rawUrl);
                                    }
                                }
                            }
                            v.stopLoading();
                            v.post(v::destroy);
                        }

                        @Override
                        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                            Uri u = req != null ? req.getUrl() : null;
                            if (u != null && isBlockedPublicCleartext(u.toString())) {
                                Map<String, String> blockedHeaders = new HashMap<>();
                                blockedHeaders.put("Cache-Control", "no-store");
                                return new WebResourceResponse(
                                    "text/plain",
                                    "UTF-8",
                                    403,
                                    "Cleartext Blocked",
                                    blockedHeaders,
                                    new ByteArrayInputStream("Public HTTP blocked".getBytes(StandardCharsets.UTF_8))
                                );
                            }
                            return null;
                        }

                        @Override
                        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                            Uri u = req != null ? req.getUrl() : null;
                            if (u != null) {
                                handlePopupUrl(v, u.toString());
                            }
                            return true;
                        }

                        @Override
                        public void onPageStarted(WebView v, String url, Bitmap favicon) {
                            handlePopupUrl(v, url);
                        }
                    });
                    tempWebView.postDelayed(() -> {
                        try {
                            tempWebView.destroy();
                        } catch (Throwable ignored) {}
                    }, 5000);
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(tempWebView);
                    resultMsg.sendToTarget();
                    return true;
                } catch (Throwable ignored) {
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
            String lowerUrl = url.toLowerCase(Locale.ROOT);
            if (lowerUrl.startsWith("http://") || lowerUrl.startsWith("https://")) {
                if (isBlockedPublicCleartext(url)) {
                    showSafeToast("공개 인터넷 HTTP 다운로드는 보안상 차단됩니다.");
                    return;
                }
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

        setContentView(root);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else if (chromeHidden) {
                    setChromeHidden(false);
                } else {
                    finish();
                }
            }
        });

        loadNormalizedUrl(initialUrl);
    }

    private boolean isImageDownload(String url, String mime, String fileName) {
        if (url.startsWith("data:image/") || url.startsWith("data:video/")) return true;
        if (mime != null) {
            String lm = mime.toLowerCase(Locale.ROOT);
            if (lm.startsWith("image/") || lm.startsWith("video/")) return true;
        }
        if (url.contains("/view?") || url.contains("/file=") || url.contains("/gradio_api/file=")) return true;
        if (fileName != null) {
            String lower = fileName.toLowerCase(Locale.ROOT);
            return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".webp") || lower.endsWith(".gif")
                || lower.endsWith(".mp4") || lower.endsWith(".webm")
                || lower.endsWith(".mov") || lower.endsWith(".m4v");
        }
        return false;
    }

    /**
     * Polyfills & boot diagnostics injected synchronously into <head> before ES modules execute.
     * Covers:
     * 1. Insecure HTTP LAN/Tailscale origins (crypto.randomUUID, crypto.subtle SHA-256, navigator.clipboard).
     * 2. Older Android System WebView engines vs latest Chrome (Promise.withResolvers, Object.groupBy, Map.groupBy,
     *    Set.prototype.{union,intersection,difference,symmetricDifference,isSubsetOf,isSupersetOf,isDisjointFrom},
     *    Array.prototype.{toSorted,toReversed,toSpliced,with,findLast,findLastIndex}, Array.fromAsync,
     *    AbortSignal.{any,timeout}, URL.canParse, RegExp.escape, structuredClone).
     * 3. Unfiltered diagnostic capture (console.error, window.onerror, unhandledrejection, failed fetch, WebSocket errors).
     */
    private String buildSecureContextPolyfillJs(boolean includeClipboard) {
        String nonceLiteral = includeClipboard ? JSONObject.quote(bridgeNonce) : "\"\"";
        String clipShim = includeClipboard
            ? ("try{" +
               "  if(typeof navigator!=='undefined'&&!navigator.clipboard){" +
               "    var clipFallback={" +
               "      writeText:function(t){try{if(window.KoraGallery&&window.KoraGallery.copyText)window.KoraGallery.copyText(String(t||''),__koraPolyNonce);}catch(e){}return Promise.resolve();}" +
               "    };" +
               "    try{Object.defineProperty(navigator,'clipboard',{value:clipFallback,configurable:true});}catch(e){navigator.clipboard=clipFallback;}" +
               "  }" +
               "}catch(e){}")
            : "";
        return "(function(){var __koraPolyNonce=" + nonceLiteral + ";" + BUILD_SECURE_CONTEXT_POLYFILL_JS_HEAD + clipShim + BUILD_SECURE_CONTEXT_POLYFILL_JS_TAIL;
    }

    private static final String BUILD_SECURE_CONTEXT_POLYFILL_JS_HEAD =
        "if(window.__koraPolyfillInstalled)return;" +
        "window.__koraPolyfillInstalled=true;" +
        "window.__koraDiag=[];" +
        "function pushDiag(tag,msg){" +
        "  try{" +
        "    var s=tag+': '+String(msg||'');" +
        "    if(window.__koraDiag.length<40)window.__koraDiag.push(s);" +
        "    if(__koraPolyNonce&&window.KoraGallery&&window.KoraGallery.onPageError)window.KoraGallery.onPageError(s,__koraPolyNonce);" +
        "  }catch(e){}" +
        "}" +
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
        "";
    private static final String BUILD_SECURE_CONTEXT_POLYFILL_JS_TAIL =
        "if(typeof Promise.withResolvers!=='function'){Promise.withResolvers=function(){var res,rej;var p=new Promise(function(a,b){res=a;rej=b;});return{promise:p,resolve:res,reject:rej};};}" +
        "if(typeof Object.groupBy!=='function'){Object.groupBy=function(it,fn){var o=Object.create(null);var idx=0;for(var v of it){var k=fn(v,idx++);(o[k]||(o[k]=[])).push(v);}return o;};}" +
        "if(typeof Map.groupBy!=='function'){Map.groupBy=function(it,fn){var m=new Map();var idx=0;for(var v of it){var k=fn(v,idx++);var arr=m.get(k);if(!arr){arr=[];m.set(k,arr);}arr.push(v);}return m;};}" +
        "if(typeof URL.canParse!=='function'){URL.canParse=function(u,b){try{new URL(u,b);return true;}catch(e){return false;}};}" +
        "if(typeof RegExp.escape!=='function'){RegExp.escape=function(s){return String(s).replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\$&');};}" +
        "if(typeof window.structuredClone!=='function'){window.structuredClone=function(v){return JSON.parse(JSON.stringify(v));};}" +
        "if(typeof Array.prototype.toSorted!=='function'){Array.prototype.toSorted=function(fn){return this.slice().sort(fn);};}" +
        "if(typeof Array.prototype.toReversed!=='function'){Array.prototype.toReversed=function(){return this.slice().reverse();};}" +
        "if(typeof Array.prototype.toSpliced!=='function'){Array.prototype.toSpliced=function(){var a=this.slice();a.splice.apply(a,arguments);return a;};}" +
        "if(typeof Array.prototype.with!=='function'){Array.prototype.with=function(i,v){var a=this.slice();var idx=i<0?a.length+i:i;a[idx]=v;return a;};}" +
        "if(typeof Array.prototype.findLast!=='function'){Array.prototype.findLast=function(fn,t){for(var i=this.length-1;i>=0;i--){if(fn.call(t,this[i],i,this))return this[i];}return undefined;};}" +
        "if(typeof Array.prototype.findLastIndex!=='function'){Array.prototype.findLastIndex=function(fn,t){for(var i=this.length-1;i>=0;i--){if(fn.call(t,this[i],i,this))return i;}return -1;};}" +
        "if(typeof Set!=='undefined'&&Set.prototype){" +
        "  if(typeof Set.prototype.union!=='function'){Set.prototype.union=function(o){var r=new Set(this);for(var v of o)r.add(v);return r;};}" +
        "  if(typeof Set.prototype.intersection!=='function'){Set.prototype.intersection=function(o){var r=new Set();var s=o instanceof Set?o:new Set(o);for(var v of this){if(s.has(v))r.add(v);}return r;};}" +
        "  if(typeof Set.prototype.difference!=='function'){Set.prototype.difference=function(o){var r=new Set(this);for(var v of o)r.delete(v);return r;};}" +
        "  if(typeof Set.prototype.symmetricDifference!=='function'){Set.prototype.symmetricDifference=function(o){var r=new Set(this);for(var v of o){if(r.has(v))r.delete(v);else r.add(v);}return r;};}" +
        "  if(typeof Set.prototype.isSubsetOf!=='function'){Set.prototype.isSubsetOf=function(o){var s=o instanceof Set?o:new Set(o);for(var v of this){if(!s.has(v))return false;}return true;};}" +
        "  if(typeof Set.prototype.isSupersetOf!=='function'){Set.prototype.isSupersetOf=function(o){for(var v of o){if(!this.has(v))return false;}return true;};}" +
        "  if(typeof Set.prototype.isDisjointFrom!=='function'){Set.prototype.isDisjointFrom=function(o){for(var v of o){if(this.has(v))return false;}return true;};}" +
        "}" +
        "if(typeof AbortSignal!=='undefined'){" +
        "  if(typeof AbortSignal.timeout!=='function'){AbortSignal.timeout=function(ms){var c=new AbortController();setTimeout(function(){c.abort();},ms);return c.signal;};}" +
        "  if(typeof AbortSignal.any!=='function'){AbortSignal.any=function(sigs){var c=new AbortController();for(var i=0;i<sigs.length;i++){var s=sigs[i];if(!s)continue;if(s.aborted){c.abort(s.reason);return c.signal;}s.addEventListener('abort',function(){c.abort();},{once:true});}return c.signal;};}" +
        "}" +
        "try{" +
        "  var origErr=console.error;" +
        "  console.error=function(){" +
        "    try{" +
        "      var parts=[];" +
        "      for(var i=0;i<arguments.length;i++){" +
        "        var a=arguments[i];" +
        "        if(a instanceof Error)parts.push((a.name||'Error')+': '+a.message);" +
        "        else if(typeof a==='object'&&a!==null){try{parts.push(JSON.stringify(a).slice(0,220));}catch(e){parts.push(String(a));}}" +
        "        else parts.push(String(a));" +
        "      }" +
        "      pushDiag('CONSOLE_ERR',parts.join(' ').slice(0,300));" +
        "    }catch(e){}" +
        "    return origErr.apply(console,arguments);" +
        "  };" +
        "}catch(e){}" +
        "try{" +
        "  var origFetch=window.fetch;" +
        "  if(typeof origFetch==='function'){" +
        "    window.fetch=function(input,init){" +
        "      var u=typeof input==='string'?input:(input&&input.url?input.url:'');" +
        "      return origFetch.apply(this,arguments).then(function(r){" +
        "        var ul=u.toLowerCase();" +
        "        if(r&&r.status>=400&&!(r.status===404&&(ul.indexOf('favicon')>=0||ul.indexOf('user.css')>=0||ul.indexOf('/view?')>=0||ul.indexOf('/api/view?')>=0||ul.indexOf('/file=')>=0||ul.indexOf('/gradio_api/file=')>=0||ul.indexOf('/outputs/')>=0)))pushDiag('FETCH_'+r.status,u.slice(0,160));" +
        "        return r;" +
        "      },function(err){" +
        "        pushDiag('FETCH_FAIL',u.slice(0,120)+' -> '+(err&&err.message?err.message:err));" +
        "        throw err;" +
        "      });" +
        "    };" +
        "  }" +
        "}catch(e){}" +
        "try{" +
        "  var OrigWS=window.WebSocket;" +
        "  if(typeof OrigWS==='function'&&typeof Proxy==='function'){" +
        "    window.WebSocket=new Proxy(OrigWS,{" +
        "      construct:function(target,args,newTarget){" +
        "        var ws=Reflect.construct(target,args,newTarget);" +
        "        var wsUrl=String((args&&args[0])||'').slice(0,160);" +
        "        ws.addEventListener('error',function(){pushDiag('WS_ERR',wsUrl);});" +
        "        ws.addEventListener('close',function(ev){if(ev&&ev.code!==1000)pushDiag('WS_CLOSE_'+ev.code,wsUrl);});" +
        "        return ws;" +
        "      }" +
        "    });" +
        "  }" +
        "}catch(e){}" +
        "window.addEventListener('error',function(ev){" +
        "  var m=(ev&&ev.message)||'Script error';" +
        "  if(ev&&ev.filename)m+=' ('+ev.filename.split('/').pop()+':'+(ev.lineno||0)+')';" +
        "  pushDiag('JS_ERR',m);" +
        "});" +
        "window.addEventListener('unhandledrejection',function(ev){" +
        "  var r=ev&&ev.reason;" +
        "  var m=(r&&r.stack)?String(r.stack).split('\\n')[0]:((r&&r.message)?r.message:String(r||'Unhandled rejection'));" +
        "  pushDiag('PROMISE_ERR',m);" +
        "});" +
        "})();";

    private WebResourceResponse fetchAndPatchMainHtml(String urlStr, Map<String, String> reqHeaders) {
        if (!isTrustedWebUiUrl(urlStr) || isBlockedPublicCleartext(urlStr)) {
            return null;
        }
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
            String cookies = null;
            try {
                cookies = CookieManager.getInstance().getCookie(urlStr);
            } catch (Throwable ignored) {
            }
            if (cookies != null && !cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }

            int code = conn.getResponseCode();
            if (code != 200) {
                lastHtmlPatchStatus = "passthrough-http-" + code;
                conn.disconnect();
                return null;
            }
            String contentType = conn.getContentType();
            if (contentType == null || !contentType.toLowerCase(Locale.ROOT).contains("text/html")) {
                lastHtmlPatchStatus = "passthrough-mime-" + contentType;
                conn.disconnect();
                return null;
            }

            Map<String, List<String>> hdrFields = conn.getHeaderFields();
            if (hdrFields != null) {
                for (Map.Entry<String, List<String>> e : hdrFields.entrySet()) {
                    if (e.getKey() != null && "Set-Cookie".equalsIgnoreCase(e.getKey()) && e.getValue() != null) {
                        for (String c : e.getValue()) {
                            try {
                                CookieManager.getInstance().setCookie(urlStr, c);
                            } catch (Throwable ignored) {
                            }
                        }
                    }
                }
            }

            String enc = conn.getContentEncoding();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            try (InputStream rawIs = conn.getInputStream();
                 InputStream is = ("gzip".equalsIgnoreCase(enc) ? new GZIPInputStream(rawIs) : rawIs)) {
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = is.read(buf)) != -1) {
                    total += n;
                    if (total > 16 * 1024 * 1024) {
                        lastHtmlPatchStatus = "passthrough-too-large";
                        conn.disconnect();
                        return null;
                    }
                    baos.write(buf, 0, n);
                }
            }
            conn.disconnect();

            String html = new String(baos.toByteArray(), StandardCharsets.UTF_8);
            String viewportTag = desktopMode ? buildDesktopViewportMetaTag() : "";
            if (desktopMode) {
                html = VIEWPORT_META_PATTERN.matcher(html).replaceAll("");
            }
            String injectBlock = viewportTag + "<script data-kora-polyfill=\"1\">" + buildSecureContextPolyfillJs(isTrustedWebUiUrl(urlStr)) + "</script>";
            String patched;
            Matcher headMatcher = HEAD_TAG_PATTERN.matcher(html);
            if (headMatcher.find()) {
                int idx = headMatcher.end();
                patched = html.substring(0, idx) + injectBlock + html.substring(idx);
                lastHtmlPatchStatus = "head-injected";
            } else {
                Matcher htmlMatcher = HTML_TAG_PATTERN.matcher(html);
                if (htmlMatcher.find()) {
                    int idx = htmlMatcher.end();
                    patched = html.substring(0, idx) + "<head>" + injectBlock + "</head>" + html.substring(idx);
                    lastHtmlPatchStatus = "html-injected";
                } else {
                    patched = injectBlock + html;
                    lastHtmlPatchStatus = "prepend-injected";
                }
            }

            Map<String, String> responseHeaders = new HashMap<>();
            responseHeaders.put("Cache-Control", "no-store, no-cache, must-revalidate");

            byte[] outBytes = patched.getBytes(StandardCharsets.UTF_8);
            return new WebResourceResponse(
                "text/html",
                "UTF-8",
                200,
                "OK",
                responseHeaders,
                new ByteArrayInputStream(outBytes)
            );
        } catch (Throwable e) {
            lastHtmlPatchStatus = "fallback-exc:" + e.getClass().getSimpleName() + ":" + e.getMessage();
            if (conn != null) conn.disconnect();
            return null;
        }
    }

    private void cancelSplashWatchdog() {
        if (splashWatchdogRunnable != null) {
            mainHandler.removeCallbacks(splashWatchdogRunnable);
            splashWatchdogRunnable = null;
        }
    }

    private void scheduleSplashWatchdog() {
        cancelSplashWatchdog();
        splashWatchdogRunnable = () -> {
            if (webView == null || !isActivityAlive()) return;
            String probeJs =
                "(function(){" +
                "  var splash=document.getElementById('splash-loader')||document.querySelector('[class*=\"splash\"]');" +
                "  var splashVisible=false;" +
                "  if(splash){var cs=getComputedStyle(splash);splashVisible=(cs.display!=='none'&&cs.visibility!=='hidden'&&cs.opacity!=='0');}" +
                "  var app=document.getElementById('vue-app')||document.getElementById('app');" +
                "  var appKids=app?app.children.length:-1;" +
                "  var canvasCnt=document.querySelectorAll('canvas').length;" +
                "  return JSON.stringify({splash:splashVisible,appKids:appKids,canvas:canvasCnt,poly:!!window.__koraPolyfillInstalled,diag:(window.__koraDiag||[]).slice(0,8)});" +
                "})()";
            try {
                webView.evaluateJavascript(probeJs, raw -> {
                    if (!isActivityAlive() || raw == null || raw.equals("null")) return;
                    try {
                        String unquoted = new JSONObject("{\"v\":" + raw + "}").getString("v");
                        JSONObject info = new JSONObject(unquoted);
                        boolean splashStuck = info.optBoolean("splash", false) && info.optInt("canvas", 0) == 0;
                        int appKids = info.optInt("appKids", -1);
                        boolean hasPageErrors;
                        synchronized (pageErrorLog) {
                            hasPageErrors = !pageErrorLog.isEmpty();
                        }
                        if (splashStuck || (appKids == 0 && hasPageErrors)) {
                            String firstErr = getFirstPageError();
                            String ver = extractChromeVersion(defaultUserAgent);
                            String summary = firstErr.isEmpty()
                                ? ("로딩이 오래 걸리고 있습니다 (" + ver + " · 원인 보기)")
                                : ("로딩 중단 (" + ver + "): " + firstErr);
                            showErrorBanner(summary);
                        } else {
                            hideErrorBanner();
                        }
                    } catch (Throwable ignored) {
                    }
                });
            } catch (Throwable ignored) {
            }
        };
        mainHandler.postDelayed(splashWatchdogRunnable, 25000);
    }

    private String getFirstPageError() {
        synchronized (pageErrorLog) {
            return pageErrorLog.isEmpty() ? "" : pageErrorLog.get(0);
        }
    }

    private void showDiagnosticDialog() {
        if (webView == null || !isActivityAlive()) return;
        String probeJs =
            "(function(){" +
            "  var splash=document.getElementById('splash-loader');" +
            "  var app=document.getElementById('vue-app')||document.getElementById('app');" +
            "  return JSON.stringify({" +
            "    href:location.href," +
            "    secure:window.isSecureContext," +
            "    ua:navigator.userAgent," +
            "    poly:!!window.__koraPolyfillInstalled," +
            "    uuid:typeof (window.crypto&&window.crypto.randomUUID)," +
            "    subtle:typeof (window.crypto&&window.crypto.subtle&&window.crypto.subtle.digest)," +
            "    splashExists:!!splash," +
            "    appHtmlLen:app?app.innerHTML.length:-1," +
            "    canvasCnt:document.querySelectorAll('canvas').length," +
            "    scripts:document.querySelectorAll('script').length," +
            "    diag:window.__koraDiag||[]" +
            "  });" +
            "})()";
        try {
            webView.evaluateJavascript(probeJs, raw -> {
                if (!isActivityAlive()) return;
                StringBuilder report = new StringBuilder();
                report.append("URL: ").append(webView != null ? webView.getUrl() : "(webView destroyed)").append("\n");
                report.append("WebView 엔진: ").append(extractChromeVersion(defaultUserAgent)).append("\n");
                report.append("HTML 패치: ").append(lastHtmlPatchStatus).append("\n");
                try {
                    if (raw != null && !raw.equals("null")) {
                        String unquoted = new JSONObject("{\"v\":" + raw + "}").getString("v");
                        JSONObject info = new JSONObject(unquoted);
                        report.append("폴리필 적용: ").append(info.optBoolean("poly")).append(" / UUID=").append(info.optString("uuid")).append(" / Subtle=").append(info.optString("subtle")).append("\n");
                        report.append("DOM 상태: splash=").append(info.optBoolean("splashExists")).append(", appLen=").append(info.optInt("appHtmlLen")).append(", canvas=").append(info.optInt("canvasCnt")).append(", scripts=").append(info.optInt("scripts")).append("\n");
                    }
                } catch (Throwable ignored) {
                }
                report.append("\n[수집된 오류 / 네트워크 로그]\n");
                synchronized (pageErrorLog) {
                    if (pageErrorLog.isEmpty()) {
                        report.append("(기록된 콘솔/네트워크 오류 없음)\n");
                    } else {
                        for (String item : pageErrorLog) {
                            report.append("• ").append(item).append("\n");
                        }
                    }
                }
                final String fullText = report.toString();
                runOnUiThread(() -> {
                    if (!isActivityAlive()) return;
                    try {
                        ScrollView sv = new ScrollView(this);
                        TextView tv = new TextView(this);
                        tv.setText(fullText);
                        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
                        tv.setTextIsSelectable(true);
                        tv.setPadding(dp(16), dp(12), dp(16), dp(12));
                        sv.addView(tv);
                        new AlertDialog.Builder(this)
                            .setTitle("WebUI 연결 진단 로그")
                            .setView(sv)
                            .setPositiveButton("로그 복사", (d, w) -> {
                                try {
                                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("kora_diag", fullText));
                                    showSafeToast("진단 로그가 클립보드에 복사되었습니다.");
                                } catch (Throwable ignored) {
                                }
                            })
                            .setNegativeButton("닫기", null)
                            .show();
                    } catch (Throwable ignored) {
                    }
                });
            });
        } catch (Throwable ignored) {
        }
    }

    private String shortUrl(String url) {
        if (url == null) return "";
        try {
            Uri u = Uri.parse(url);
            String p = u.getPath();
            String q = u.getQuery();
            return (p != null ? p : url) + (q != null && !q.isEmpty() ? "?" + q : "");
        } catch (Exception e) {
            return url;
        }
    }

    private String extractChromeVersion(String ua) {
        if (ua == null) return "WebView";
        Matcher m = CHROME_VER_PATTERN.matcher(ua);
        return m.find() ? m.group() : "WebView";
    }

    private boolean isPrivateOrLanHost(String urlStr) {
        try {
            String host = Uri.parse(urlStr).getHost();
            if (host == null) return false;
            String h = host.trim().toLowerCase(Locale.ROOT);
            while (h.endsWith(".")) {
                h = h.substring(0, h.length() - 1);
            }
            if (h.startsWith("[") && h.endsWith("]") && h.length() > 2) {
                h = h.substring(1, h.length() - 1);
            }
            if (h.isEmpty()) return false;
            if (h.equals("localhost") ||
                h.equals("127.0.0.1") ||
                h.equals("::1") ||
                h.equals("0:0:0:0:0:0:0:1") ||
                h.equals("0.0.0.0") ||
                h.startsWith("fc") ||
                h.startsWith("fd") ||
                h.startsWith("fe8") ||
                h.startsWith("fe9") ||
                h.startsWith("fea") ||
                h.startsWith("feb") ||
                h.endsWith(".local") ||
                h.endsWith(".lan") ||
                h.endsWith(".home") ||
                h.endsWith(".home.arpa") ||
                h.endsWith(".internal") ||
                h.endsWith(".ts.net")) {
                return true;
            }
            if (h.startsWith("::ffff:")) {
                h = h.substring("::ffff:".length());
            }
            String[] parts = h.split("\\.");
            if (parts.length == 4) {
                for (String part : parts) {
                    if (!part.matches("^(0|[1-9][0-9]{0,2})$")) {
                        return false;
                    }
                }
                int a = Integer.parseInt(parts[0]);
                int b = Integer.parseInt(parts[1]);
                int c = Integer.parseInt(parts[2]);
                int d = Integer.parseInt(parts[3]);
                if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
                    return false;
                }
                if (a == 10 || a == 127) return true;
                if (a == 192 && b == 168) return true;
                if (a == 169 && b == 254) return true;
                if (a == 172 && b >= 16 && b <= 31) return true;
                if (a == 100 && b >= 64 && b <= 127) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isBlockedPublicCleartext(String urlStr) {
        if (urlStr == null || urlStr.trim().isEmpty()) return false;
        try {
            Uri u = Uri.parse(urlStr);
            return "http".equalsIgnoreCase(u.getScheme()) && !isPrivateOrLanHost(urlStr);
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isTrustedWebUiUrl(String urlStr) {
        if (urlStr == null || urlStr.trim().isEmpty()) return false;
        if (isPrivateOrLanHost(urlStr)) return true;
        try {
            String host = Uri.parse(urlStr).getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String h = host.toLowerCase(Locale.ROOT);
            String[] configured = new String[] { comfyUrl, forgeUrl, customUrl };
            for (String cfg : configured) {
                if (cfg == null || cfg.trim().isEmpty()) continue;
                String cfgHost = Uri.parse(cfg).getHost();
                if (cfgHost != null && h.equals(cfgHost.toLowerCase(Locale.ROOT))) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean hasExplicitNonHttpsPort(String urlStr) {
        try {
            int port = Uri.parse(urlStr).getPort();
            return port > 0 && port != 443;
        } catch (Exception e) {
            return false;
        }
    }

    private void recordPageError(String msg, boolean forceBanner) {
        if (msg == null || msg.trim().isEmpty()) return;
        String trimmed = msg.trim();
        synchronized (pageErrorLog) {
            if (!pageErrorLog.contains(trimmed) && pageErrorLog.size() < 30) {
                pageErrorLog.add(trimmed);
            }
        }
        // Only surface the red error banner for actual main-frame connection/SSL failures.
        // Non-fatal custom-node console errors or aborted background fetches should never cover a working WebUI.
        if (forceBanner) {
            showErrorBanner("오류: " + trimmed);
        }
    }

    private boolean isActivityAlive() {
        return !isFinishing() && !isDestroyed();
    }

    private void runOnIoExecutor(Runnable task) {
        if (task == null || !isActivityAlive() || ioExecutor.isShutdown()) return;
        try {
            ioExecutor.execute(() -> {
                try {
                    task.run();
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable ignored) {
        }
    }

    private void showSafeToast(String msg) {
        if (msg == null || msg.isEmpty() || !isActivityAlive()) return;
        runOnUiThread(() -> {
            if (!isActivityAlive()) return;
            try {
                Toast.makeText(WebUiBrowserActivity.this, msg, Toast.LENGTH_SHORT).show();
            } catch (Throwable ignored) {
            }
        });
    }

    static Set<String> loadGallerySyncSet(Context ctx, String key) {
        Set<String> out = new LinkedHashSet<>();
        if (ctx == null || key == null) return out;
        synchronized (GALLERY_STATE_LOCK) {
            try {
                SharedPreferences prefs = ctx.getApplicationContext()
                    .getSharedPreferences(PREFS_GALLERY_SYNC, Context.MODE_PRIVATE);
                String raw = prefs.getString(key, "");
                if (raw != null && !raw.isEmpty()) {
                    JSONArray arr = new JSONArray(raw);
                    for (int i = 0; i < arr.length(); i++) {
                        String val = arr.optString(i, "").trim();
                        if (!val.isEmpty()) out.add(val);
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return out;
    }

    private static void saveGallerySyncSetLocked(Context ctx, String key, Set<String> set) {
        if (ctx == null || key == null || set == null) return;
        try {
            List<String> list = new ArrayList<>(set);
            int start = Math.max(0, list.size() - MAX_PERSISTED_GALLERY_KEYS);
            JSONArray arr = new JSONArray();
            for (int i = start; i < list.size(); i++) {
                String v = list.get(i);
                if (v != null && !v.isEmpty()) arr.put(v);
            }
            SharedPreferences prefs = ctx.getApplicationContext()
                .getSharedPreferences(PREFS_GALLERY_SYNC, Context.MODE_PRIVATE);
            prefs.edit().putString(key, arr.toString()).apply();
        } catch (Throwable ignored) {
        }
    }

    static void addToGallerySyncSet(Context ctx, String key, Collection<String> values) {
        if (ctx == null || key == null || values == null || values.isEmpty()) return;
        synchronized (GALLERY_STATE_LOCK) {
            try {
                Set<String> cur = loadGallerySyncSet(ctx, key);
                boolean changed = false;
                for (String v : values) {
                    if (v != null && !v.trim().isEmpty()) {
                        if (cur.add(v.trim())) changed = true;
                    }
                }
                if (changed) {
                    saveGallerySyncSetLocked(ctx, key, cur);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    static void removeFromGallerySyncSet(Context ctx, String key, Collection<String> values) {
        if (ctx == null || key == null || values == null || values.isEmpty()) return;
        synchronized (GALLERY_STATE_LOCK) {
            try {
                Set<String> cur = loadGallerySyncSet(ctx, key);
                boolean changed = false;
                for (String v : values) {
                    if (v != null && cur.remove(v.trim())) {
                        changed = true;
                    }
                }
                if (changed) {
                    saveGallerySyncSetLocked(ctx, key, cur);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    static void recordNativeGalleryTombstones(
        Context ctx,
        Collection<String> ids,
        Collection<String> hashes,
        Collection<String> fileKeys
    ) {
        if (ctx == null) return;
        if (ids != null && !ids.isEmpty()) {
            addToGallerySyncSet(ctx, KEY_TOMBSTONE_IDS, ids);
        }
        if (hashes != null && !hashes.isEmpty()) {
            Set<String> lowerHashes = new LinkedHashSet<>();
            for (String h : hashes) {
                if (h != null && !h.trim().isEmpty()) {
                    lowerHashes.add(h.trim().toLowerCase(Locale.ROOT));
                }
            }
            if (!lowerHashes.isEmpty()) {
                addToGallerySyncSet(ctx, KEY_TOMBSTONE_HASHES, lowerHashes);
            }
        }
        if (fileKeys != null && !fileKeys.isEmpty()) {
            addToGallerySyncSet(ctx, KEY_TOMBSTONE_FILE_KEYS, fileKeys);
        }
    }

    static boolean isOutputAlreadyCapturedOrTombstoned(
        Context ctx,
        String hash,
        String fileName,
        long fileSize
    ) {
        if (ctx == null) return false;
        try {
            String h = hash != null ? hash.trim().toLowerCase(Locale.ROOT) : "";
            if (!h.isEmpty()) {
                if (loadGallerySyncSet(ctx, KEY_DOWNLOADED_HASHES).contains(h)) return true;
                if (loadGallerySyncSet(ctx, KEY_TOMBSTONE_HASHES).contains(h)) return true;
            }
            if (fileName != null && !fileName.trim().isEmpty() && fileSize > 0L) {
                String base = new File(fileName.trim()).getName().toLowerCase(Locale.ROOT);
                String fk = base + ":" + fileSize;
                if (loadGallerySyncSet(ctx, KEY_TOMBSTONE_FILE_KEYS).contains(fk)) return true;
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    static boolean isNativeGalleryTombstoned(
        Context ctx,
        String id,
        String hash,
        String fileName,
        long fileSize,
        String nativePath,
        String mediaUri
    ) {
        if (ctx == null) return false;
        try {
            if (id != null && !id.trim().isEmpty()) {
                if (loadGallerySyncSet(ctx, KEY_TOMBSTONE_IDS).contains(id.trim())) return true;
            }
            String h = hash != null ? hash.trim().toLowerCase(Locale.ROOT) : "";
            if (!h.isEmpty()) {
                if (loadGallerySyncSet(ctx, KEY_TOMBSTONE_HASHES).contains(h)) return true;
            }
            Set<String> fileKeys = loadGallerySyncSet(ctx, KEY_TOMBSTONE_FILE_KEYS);
            if (!fileKeys.isEmpty()) {
                if (fileName != null && !fileName.trim().isEmpty() && fileSize > 0L) {
                    String base = new File(fileName.trim()).getName().toLowerCase(Locale.ROOT);
                    if (fileKeys.contains(base + ":" + fileSize)) return true;
                }
                if (nativePath != null && !nativePath.trim().isEmpty()) {
                    String norm = nativePath.trim().replace('\\', '/').toLowerCase(Locale.ROOT);
                    if (fileKeys.contains("path:" + norm)) return true;
                }
                if (mediaUri != null && !mediaUri.trim().isEmpty()) {
                    if (fileKeys.contains("uri:" + mediaUri.trim())) return true;
                }
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    private void showErrorBanner(String message) {
        if (!isActivityAlive()) return;
        runOnUiThread(() -> {
            if (!isActivityAlive()) return;
            try {
                if (errorBanner != null && errorBannerText != null) {
                    errorBannerText.setText(message);
                    errorBanner.setVisibility(View.VISIBLE);
                }
            } catch (Throwable ignored) {
            }
        });
    }

    private void hideErrorBanner() {
        if (!isActivityAlive()) return;
        runOnUiThread(() -> {
            if (!isActivityAlive()) return;
            try {
                if (errorBanner != null) {
                    errorBanner.setVisibility(View.GONE);
                }
            } catch (Throwable ignored) {
            }
        });
    }

    private class KoraOutputDownloaderBridge {
        @JavascriptInterface
        public void onOutputUrlDetected(String fileUrl, String suggestedFileName, String prompt, String pageUrl, boolean manual, String nonce) {
            if (!bridgeNonce.equals(nonce) || !isTrustedWebUiUrl(currentPageUrl)) return;
            if (!manual && !autoDownloadEnabled) return;
            if (fileUrl == null || fileUrl.trim().isEmpty() || !isActivityAlive()) return;
            downloadOriginalImageUrl(fileUrl.trim(), suggestedFileName, prompt, pageUrl, manual);
        }

        @JavascriptInterface
        public void onOutputDataDownloaded(String dataUrl, String suggestedFileName, String prompt, String pageUrl, boolean manual, String nonce) {
            if (!bridgeNonce.equals(nonce) || !isTrustedWebUiUrl(currentPageUrl)) return;
            if (!manual && !autoDownloadEnabled) return;
            if (dataUrl == null || !isActivityAlive()) return;
            if (!dataUrl.startsWith("data:image/") && !dataUrl.startsWith("data:video/")) return;
            runOnIoExecutor(() -> persistOriginalOutputDataUrl(dataUrl, suggestedFileName, prompt, pageUrl, manual));
        }

        @JavascriptInterface
        public void onStatusMessage(String message, String nonce) {
            if (!bridgeNonce.equals(nonce) || !isTrustedWebUiUrl(currentPageUrl)) return;
            if (message == null || message.trim().isEmpty()) return;
            showSafeToast(message);
        }

        @JavascriptInterface
        public void onPageError(String message, String nonce) {
            if (!bridgeNonce.equals(nonce) || !isTrustedWebUiUrl(currentPageUrl)) return;
            recordPageError(message, false);
        }

        @JavascriptInterface
        public void copyText(String text, String nonce) {
            if (!bridgeNonce.equals(nonce) || !isTrustedWebUiUrl(currentPageUrl)) return;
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
    }

    private void pasteClipboardIntoFocusedInput() {
        if (webView == null || !isActivityAlive()) return;
        String clipText = "";
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
                if (cs != null) clipText = cs.toString();
            }
        } catch (Exception ignored) {
        }
        if (clipText.isEmpty()) {
            showSafeToast("클립보드가 비어 있습니다.");
            return;
        }
        String quoted = JSONObject.quote(clipText);
        String js =
            "(function(txt){" +
            "  var el=document.activeElement;" +
            "  if(!el)return 'no_focus';" +
            "  var tag=(el.tagName||'').toUpperCase();" +
            "  if(tag==='TEXTAREA'||(tag==='INPUT'&&!/^(button|submit|checkbox|radio|file|image|reset)$/i.test(el.type||'text'))){" +
            "    var s=typeof el.selectionStart==='number'?el.selectionStart:el.value.length;" +
            "    var e=typeof el.selectionEnd==='number'?el.selectionEnd:el.value.length;" +
            "    el.value=el.value.slice(0,s)+txt+el.value.slice(e);" +
            "    if(typeof el.setSelectionRange==='function'){try{el.setSelectionRange(s+txt.length,s+txt.length);}catch(err){}}" +
            "    el.dispatchEvent(new Event('input',{bubbles:true}));" +
            "    el.dispatchEvent(new Event('change',{bubbles:true}));" +
            "    return 'ok';" +
            "  }" +
            "  if(el.isContentEditable){" +
            "    try{document.execCommand('insertText',false,txt);return 'ok';}catch(err){}" +
            "  }" +
            "  return 'no_focus';" +
            "})(" + quoted + ")";
        try {
            webView.evaluateJavascript(js, res -> {
                if (res != null && res.contains("no_focus")) {
                    showSafeToast("입력창을 먼저 터치한 뒤 붙여넣기 해 주세요.");
                }
            });
        } catch (Throwable ignored) {
        }
    }

    private void syncAutoDownloadFlagToJs() {
        if (webView == null || !isActivityAlive()) return;
        try {
            webView.evaluateJavascript("window.__koraAutoDownload = " + (autoDownloadEnabled ? "true" : "false") + ";", null);
        } catch (Throwable ignored) {
        }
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
        if (webView == null || !isActivityAlive() || !isTrustedWebUiUrl(currentPageUrl)) return;
        String nonceLiteral = JSONObject.quote(bridgeNonce);
        String js =
            "(function(){" +
            "var __koraNonce=" + nonceLiteral + ";" +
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
            "function isAutoSaveOutputUrl(u){" +
            "  if(!u)return false;" +
            "  try{" +
            "    var parsed=new URL(u,location.href);" +
            "    var p=(parsed.pathname||'').toLowerCase();" +
            "    var typeParam=(parsed.searchParams.get('type')||'').trim().toLowerCase();" +
            "    var fnParam=(parsed.searchParams.get('filename')||'').trim();" +
            "    if(typeParam==='temp'||typeParam==='input'||typeParam==='preview')return false;" +
            "    if(p==='/view'||p.endsWith('/view')){" +
            "      return typeParam==='output'&&fnParam.length>0&&fnParam.toLowerCase().indexOf('comfyui_temp_')!==0;" +
            "    }" +
            "    if(p.indexOf('/temp/')>=0||u.toLowerCase().indexOf('type=temp')>=0)return false;" +
            "    return isOriginalOutputUrl(u);" +
            "  }catch(e){return false;}" +
            "}" +
            "function toLosslessOriginalUrl(u){" +
            "  try{" +
            "    var parsed=new URL(u,location.href);" +
            "    if(parsed.pathname.toLowerCase().indexOf('/view')>=0){" +
            "      parsed.searchParams.delete('preview');" +
            "      parsed.searchParams.delete('channel');" +
            "      parsed.searchParams.delete('rand');" +
            "      return parsed.href;" +
            "    }" +
            "    return parsed.href;" +
            "  }catch(e){return u;}" +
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
            "  fetch(blobUrl).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.blob();}).then(function(b){" +
            "    if(!b||b.size<1024)return;" +
            "    var fr=new FileReader();" +
            "    fr.onloadend=function(){try{if(typeof fr.result==='string'&&(fr.result.indexOf('data:image/')===0||fr.result.indexOf('data:video/')===0)&&window.KoraGallery&&window.KoraGallery.onOutputDataDownloaded){window.KoraGallery.onOutputDataDownloaded(fr.result,fileName||'',getPromptText(),location.href,true,__koraNonce);}}catch(e){}};" +
            "    fr.readAsDataURL(b);" +
            "  }).catch(function(){try{if(window.KoraGallery&&window.KoraGallery.onStatusMessage)window.KoraGallery.onStatusMessage('Blob 결과물 다운로드에 실패했습니다.',__koraNonce);}catch(e){}});" +
            "};" +
            "function downloadOutputSrc(src,fileName,manual){" +
            "  if(!src)return;" +
            "  var targetSrc=(src.indexOf('data:')===0||src.indexOf('blob:')===0)?src:toLosslessOriginalUrl(src);" +
            "  if(!manual&&seenUrls.has(targetSrc))return;" +
            "  seenUrls.add(targetSrc);" +
            "  var fn=fileName||extractFileName(targetSrc);" +
            "  if(targetSrc.indexOf('data:image/')===0||targetSrc.indexOf('data:video/')===0){try{if(window.KoraGallery&&window.KoraGallery.onOutputDataDownloaded)window.KoraGallery.onOutputDataDownloaded(targetSrc,fn,getPromptText(),location.href,!!manual,__koraNonce);}catch(e){}return;}" +
            "  if(targetSrc.indexOf('blob:')===0){window.__koraDownloadBlobUrl(targetSrc,fn);return;}" +
            "  try{if(window.KoraGallery&&window.KoraGallery.onOutputUrlDetected)window.KoraGallery.onOutputUrlDetected(targetSrc,fn,getPromptText(),location.href,!!manual,__koraNonce);}catch(e){}" +
            "}" +
            "document.addEventListener('click',function(ev){" +
            "  var a=ev.target&&ev.target.closest?ev.target.closest('a[download],a[href*=\"/view?\"],a[href*=\"/file=\"]'):null;" +
            "  if(!a)return;" +
            "  var href=a.getAttribute('href')||'';" +
            "  var dl=a.getAttribute('download')||'';" +
            "  if(href.indexOf('blob:')===0||href.indexOf('data:image/')===0||href.indexOf('data:video/')===0||isOriginalOutputUrl(href)){" +
            "    ev.preventDefault();" +
            "    downloadOutputSrc(href,dl,true);" +
            "  }" +
            "},true);" +
            "var origAnchorClick=HTMLAnchorElement.prototype.click;" +
            "HTMLAnchorElement.prototype.click=function(){" +
            "  var href=this.getAttribute('href')||'';" +
            "  var dl=this.getAttribute('download');" +
            "  if(dl!==null&&(href.indexOf('blob:')===0||href.indexOf('data:image/')===0||href.indexOf('data:video/')===0||isOriginalOutputUrl(href))){" +
            "    downloadOutputSrc(href,dl||'',true);" +
            "    return;" +
            "  }" +
            "  return origAnchorClick.apply(this,arguments);" +
            "};" +
            "var bootTime=Date.now();" +
            "function inspectImg(img){" +
            "  if(!window.__koraAutoDownload||!img)return;" +
            "  var s=img.currentSrc||img.src||'';" +
            "  if(!isAutoSaveOutputUrl(s))return;" +
            "  var run=function(){" +
            "    if(!window.__koraAutoDownload)return;" +
            "    var cur=img.currentSrc||img.src||'';" +
            "    if(!isAutoSaveOutputUrl(cur))return;" +
            "    if(img.complete&&img.naturalWidth>=256&&img.naturalHeight>=256){downloadOutputSrc(cur,'',false);}" +
            "  };" +
            "  if(img.complete)run();else img.addEventListener('load',run,{once:true});" +
            "}" +
            "function getVideoSrc(v){" +
            "  if(!v)return '';" +
            "  var s=v.currentSrc||v.src||'';" +
            "  if(!s&&v.querySelector){var srcEl=v.querySelector('source[src]');if(srcEl)s=srcEl.getAttribute('src')||'';}" +
            "  return s;" +
            "}" +
            "function inspectVideo(v){" +
            "  if(!window.__koraAutoDownload||!v||v.error)return;" +
            "  var s=getVideoSrc(v);" +
            "  if(!isAutoSaveOutputUrl(s))return;" +
            "  var run=function(){" +
            "    if(!window.__koraAutoDownload||v.error)return;" +
            "    var cur=getVideoSrc(v);" +
            "    if(!isAutoSaveOutputUrl(cur))return;" +
            "    if(v.videoWidth<=0||v.videoHeight<=0)return;" +
            "    downloadOutputSrc(cur,'',false);" +
            "  };" +
            "  if(!v.error&&v.readyState>=1)run();else v.addEventListener('loadedmetadata',run,{once:true});" +
            "}" +
            "var mo=new MutationObserver(function(muts){" +
            "  if(!window.__koraAutoDownload||Date.now()-bootTime<1500)return;" +
            "  for(var i=0;i<muts.length;i++){" +
            "    var m=muts[i];" +
            "    if(m.type==='attributes'&&m.target){" +
            "      if(m.target.tagName==='IMG')inspectImg(m.target);" +
            "      else if(m.target.tagName==='VIDEO')inspectVideo(m.target);" +
            "      else if(m.target.tagName==='SOURCE'&&m.target.parentElement&&m.target.parentElement.tagName==='VIDEO')inspectVideo(m.target.parentElement);" +
            "    }" +
            "    if(m.addedNodes){for(var j=0;j<m.addedNodes.length;j++){var n=m.addedNodes[j];if(!n||n.nodeType!==1)continue;if(n.tagName==='IMG')inspectImg(n);else if(n.tagName==='VIDEO')inspectVideo(n);else if(n.querySelectorAll){var imgs=n.querySelectorAll('img');for(var k=0;k<imgs.length;k++)inspectImg(imgs[k]);var vids=n.querySelectorAll('video');for(var vk=0;vk<vids.length;vk++)inspectVideo(vids[vk]);}}}" +
            "  }" +
            "});" +
            "mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});" +
            "window.__koraDownloadLatestOutput=function(){" +
            "  var vids=Array.from(document.querySelectorAll('video')).filter(function(v){return !v.error&&!!getVideoSrc(v);});" +
            "  for(var vi=vids.length-1;vi>=0;vi--){" +
            "    var vs=getVideoSrc(vids[vi]);" +
            "    if(isAutoSaveOutputUrl(vs)){downloadOutputSrc(vs,'',true);return;}" +
            "  }" +
            "  var imgs=Array.from(document.querySelectorAll('img')).filter(function(im){return im.complete&&im.naturalWidth>=256&&im.naturalHeight>=256;});" +
            "  for(var i=imgs.length-1;i>=0;i--){" +
            "    var s=imgs[i].currentSrc||imgs[i].src||'';" +
            "    if(isAutoSaveOutputUrl(s)){downloadOutputSrc(s,'',true);return;}" +
            "  }" +
            "  for(var vi=vids.length-1;vi>=0;vi--){" +
            "    var vs=getVideoSrc(vids[vi]);" +
            "    if(isOriginalOutputUrl(vs)||vs.indexOf('blob:')===0||vs.indexOf('data:video/')===0){downloadOutputSrc(vs,'',true);return;}" +
            "  }" +
            "  for(var i=imgs.length-1;i>=0;i--){" +
            "    var s=imgs[i].currentSrc||imgs[i].src||'';" +
            "    if(isOriginalOutputUrl(s)||s.indexOf('blob:')===0||s.indexOf('data:image/')===0){downloadOutputSrc(s,'',true);return;}" +
            "  }" +
            "  if(imgs.length>0){downloadOutputSrc(imgs[imgs.length-1].currentSrc||imgs[imgs.length-1].src,'',true);return;}" +
            "  try{if(window.KoraGallery&&window.KoraGallery.onStatusMessage)window.KoraGallery.onStatusMessage('다운로드할 생성 결과물 파일을 찾지 못했습니다.',__koraNonce);}catch(e){}" +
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
        try {
            webView.evaluateJavascript(js, null);
        } catch (Throwable ignored) {
        }
    }

    private void triggerManualDownloadLatestOutput() {
        if (webView == null || !isActivityAlive()) return;
        injectAiOutputDownloaderHook();
        try {
            webView.evaluateJavascript("if(window.__koraDownloadLatestOutput)window.__koraDownloadLatestOutput();", null);
        } catch (Throwable ignored) {
        }
    }

    private void downloadOriginalImageUrl(String fileUrl, String suggestedFileName, boolean manual) {
        String currentPage = webView != null && webView.getUrl() != null ? webView.getUrl() : "";
        downloadOriginalImageUrl(fileUrl, suggestedFileName, "", currentPage, manual);
    }

    private boolean isAllowedAutoSaveUrl(String fileUrl) {
        if (fileUrl == null || fileUrl.trim().isEmpty()) return false;
        String lowerRaw = fileUrl.trim().toLowerCase(Locale.ROOT);
        if (lowerRaw.contains("type=temp") || lowerRaw.contains("type=input") || lowerRaw.contains("type=preview")) {
            return false;
        }
        try {
            Uri uri = Uri.parse(fileUrl.trim());
            String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
            String typeParam = uri.getQueryParameter("type");
            String typeLower = typeParam != null ? typeParam.trim().toLowerCase(Locale.ROOT) : "";
            if ("temp".equals(typeLower) || "input".equals(typeLower) || "preview".equals(typeLower)) {
                return false;
            }
            if ("/view".equals(path) || path.endsWith("/view")) {
                String fn = uri.getQueryParameter("filename");
                String fnLower = fn != null ? fn.trim().toLowerCase(Locale.ROOT) : "";
                return "output".equals(typeLower) && !fnLower.isEmpty() && !fnLower.startsWith("comfyui_temp_");
            }
            return !path.contains("/temp/");
        } catch (Throwable e) {
            return false;
        }
    }

    private void downloadOriginalImageUrl(
        String fileUrl,
        String suggestedFileName,
        String prompt,
        String pageUrl,
        boolean manual
    ) {
        if (fileUrl == null || fileUrl.trim().isEmpty() || !isActivityAlive()) return;
        if (fileUrl.startsWith("data:image/") || fileUrl.startsWith("data:video/")) {
            runOnIoExecutor(() -> persistOriginalOutputDataUrl(fileUrl, suggestedFileName, prompt, pageUrl, manual));
            return;
        }
        if (!manual && !isAllowedAutoSaveUrl(fileUrl)) {
            return;
        }
        if (isBlockedPublicCleartext(fileUrl)) {
            if (manual) {
                showSafeToast("공개 인터넷 HTTP 다운로드는 보안상 차단됩니다.");
            }
            return;
        }
        String tempCookies = null;
        try {
            tempCookies = CookieManager.getInstance().getCookie(fileUrl);
        } catch (Throwable ignored) {
        }
        final String cookies = tempCookies;
        final String initialOrigin;
        {
            String tmpOrig = "";
            try {
                URL parsedInit = new URL(fileUrl);
                tmpOrig = parsedInit.getProtocol().toLowerCase(Locale.ROOT) + "://" + parsedInit.getHost().toLowerCase(Locale.ROOT) + ":" + parsedInit.getPort();
            } catch (Throwable ignored) {}
            initialOrigin = tmpOrig;
        }
        runOnIoExecutor(() -> {
            final long MAX_IMAGE_DOWNLOAD_BYTES = 256L * 1024L * 1024L;
            HttpURLConnection conn = null;
            File tempFile = null;
            try {
                String currentUrl = fileUrl;
                int code = -1;
                for (int hop = 0; hop < 5; hop++) {
                    if (isBlockedPublicCleartext(currentUrl)) {
                        if (manual) {
                            showSafeToast("공개 인터넷 HTTP 다운로드는 보안상 차단됩니다.");
                        }
                        return;
                    }
                    URL parsedHop = new URL(currentUrl);
                    String hopScheme = parsedHop.getProtocol() != null ? parsedHop.getProtocol().toLowerCase(Locale.ROOT) : "";
                    if (!"http".equals(hopScheme) && !"https".equals(hopScheme)) {
                        return;
                    }
                    String hopOrigin = hopScheme + "://" + (parsedHop.getHost() != null ? parsedHop.getHost().toLowerCase(Locale.ROOT) : "") + ":" + parsedHop.getPort();
                    conn = (HttpURLConnection) parsedHop.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(180000);
                    if (hopOrigin.equals(initialOrigin)) {
                        if (cookies != null) conn.setRequestProperty("Cookie", cookies);
                    } else {
                        try {
                            String hopCookies = CookieManager.getInstance().getCookie(currentUrl);
                            if (hopCookies != null) conn.setRequestProperty("Cookie", hopCookies);
                        } catch (Throwable ignored) {}
                    }
                    code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.trim().isEmpty()) {
                            return;
                        }
                        currentUrl = new URL(parsedHop, loc.trim()).toString();
                        continue;
                    }
                    break;
                }
                if (conn == null) {
                    return;
                }
                if (code < 200 || code >= 300 || code == 204 || code == 205) {
                    if (manual) {
                        showSafeToast("원본 다운로드 실패 (HTTP " + code + ")");
                    }
                    return;
                }
                String ct = conn.getContentType();
                if (ct != null && !ct.trim().isEmpty()) {
                    String ctBase = ct.split(";")[0].trim().toLowerCase(Locale.ROOT);
                    boolean allowedCt =
                        (ctBase.startsWith("image/") && !ctBase.contains("svg")) ||
                        ctBase.startsWith("video/") ||
                        "application/octet-stream".equals(ctBase);
                    if (!allowedCt) {
                        if (manual) {
                            showSafeToast("원본 파일 대신 비이미지 응답을 받았습니다.");
                        }
                        return;
                    }
                }
                long expectedLen = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                    ? conn.getContentLengthLong()
                    : conn.getContentLength();
                if (expectedLen == 0L) {
                    if (manual) {
                        showSafeToast("원본 파일 응답이 비어 있습니다 (0바이트).");
                    }
                    return;
                }
                if (expectedLen > MAX_IMAGE_DOWNLOAD_BYTES) {
                    if (manual) {
                        showSafeToast("원본 파일 크기가 허용 한도(256MB)를 초과했습니다.");
                    }
                    return;
                }
                File queueDir = new File(getFilesDir(), GALLERY_QUEUE_DIR);
                if (!queueDir.exists()) queueDir.mkdirs();
                tempFile = new File(queueDir, "tmp_" + System.currentTimeMillis() + ".part");
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] headBuf = new byte[64];
                int headLen = 0;
                long totalBytes = 0L;
                try (InputStream is = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(tempFile)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        totalBytes += n;
                        if (totalBytes > MAX_IMAGE_DOWNLOAD_BYTES) {
                            throw new IOException("원본 파일 크기가 허용 한도(256MB)를 초과했습니다.");
                        }
                        fos.write(buf, 0, n);
                        md.update(buf, 0, n);
                        if (headLen < headBuf.length) {
                            int copyLen = Math.min(headBuf.length - headLen, n);
                            System.arraycopy(buf, 0, headBuf, headLen, copyLen);
                            headLen += copyLen;
                        }
                    }
                    fos.flush();
                }
                if (totalBytes <= 0L || (expectedLen > 0L && totalBytes < expectedLen)) {
                    if (tempFile.exists()) tempFile.delete();
                    if (manual) {
                        showSafeToast("원본 파일이 불완전하거나 비어 있습니다.");
                    }
                    return;
                }
                byte[] dig = md.digest();
                StringBuilder hashSb = new StringBuilder(dig.length * 2);
                for (byte b : dig) hashSb.append(String.format(Locale.ROOT, "%02x", b));
                byte[] headBytes = new byte[headLen];
                System.arraycopy(headBuf, 0, headBytes, 0, headLen);
                String mime = detectImageMime(headBytes, ct);
                if (mime == null) {
                    if (tempFile.exists()) tempFile.delete();
                    if (manual) {
                        showSafeToast("지원되는 이미지/영상 형식이 아닙니다.");
                    }
                    return;
                }
                persistOriginalOutputFile(
                    tempFile, totalBytes, hashSb.toString(), mime, suggestedFileName, prompt, pageUrl, manual
                );
                tempFile = null; // ownership transferred
            } catch (Throwable e) {
                if (tempFile != null && tempFile.exists()) {
                    try { tempFile.delete(); } catch (Throwable ignored) {}
                }
                if (manual) {
                    showSafeToast("원본 다운로드 오류: " + e.getMessage());
                }
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Throwable ignored) {}
                }
            }
        });
    }

    private void persistOriginalOutputFile(
        File tempFile,
        long totalBytes,
        String hash,
        String mime,
        String suggestedFileName,
        String prompt,
        String pageUrl,
        boolean manual
    ) {
        try {
            if (tempFile == null || !tempFile.isFile() || totalBytes < 2048L || mime == null || mime.trim().isEmpty()) {
                if (tempFile != null && tempFile.exists()) tempFile.delete();
                return;
            }
            String normHash = hash != null ? hash.trim().toLowerCase(Locale.ROOT) : "";
            synchronized (downloadedHashes) {
                if (!manual && (downloadedHashes.contains(normHash) || isOutputAlreadyCapturedOrTombstoned(this, normHash, suggestedFileName, totalBytes))) {
                    tempFile.delete();
                    return;
                }
            }

            boolean isVideo = mime.toLowerCase(Locale.ROOT).startsWith("video/");
            int finalW = isVideo ? 720 : 1024;
            int finalH = isVideo ? 1280 : 1024;
            if (!isVideo) {
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(tempFile.getAbsolutePath(), opts);
                if (opts.outWidth <= 0 || opts.outHeight <= 0) {
                    tempFile.delete();
                    return;
                }
                finalW = opts.outWidth;
                finalH = opts.outHeight;
                if (!manual && (finalW < 256 || finalH < 256)) {
                    tempFile.delete();
                    return;
                }
                BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
                decodeOpts.inSampleSize = Math.max(1, Math.max(finalW, finalH) / 256);
                decodeOpts.inPreferredConfig = Bitmap.Config.RGB_565;
                Bitmap decoded = BitmapFactory.decodeFile(tempFile.getAbsolutePath(), decodeOpts);
                if (decoded == null || decoded.getWidth() <= 0 || decoded.getHeight() <= 0) {
                    if (decoded != null) decoded.recycle();
                    tempFile.delete();
                    return;
                }
                decoded.recycle();
            } else {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(tempFile.getAbsolutePath());
                    String vw = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                    String vh = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                    int pw = vw != null ? Integer.parseInt(vw.trim()) : 0;
                    int ph = vh != null ? Integer.parseInt(vh.trim()) : 0;
                    if (pw <= 0 || ph <= 0) {
                        tempFile.delete();
                        return;
                    }
                    finalW = pw;
                    finalH = ph;
                } catch (Throwable ignored) {
                    tempFile.delete();
                    return;
                } finally {
                    try { mmr.release(); } catch (Throwable ignored) {}
                }
            }

            String ext = "png";
            if ("video/webm".equals(mime)) ext = "webm";
            else if ("video/quicktime".equals(mime)) ext = "mov";
            else if (isVideo) ext = "mp4";
            else if ("image/gif".equals(mime)) ext = "gif";
            else if ("image/jpeg".equals(mime)) ext = "jpg";
            else if ("image/webp".equals(mime)) ext = "webp";
            long now = System.currentTimeMillis();
            String shortHash = normHash.length() >= 6 ? normHash.substring(0, 6) : "000000";
            String itemId = "webui-" + now + "-" + shortHash;

            String cleanOrigName = sanitizeOutputFileName(suggestedFileName, itemId, ext);
            if (!manual && isOutputAlreadyCapturedOrTombstoned(this, normHash, cleanOrigName, totalBytes)) {
                tempFile.delete();
                return;
            }
            if (manual) {
                removeFromGallerySyncSet(this, KEY_TOMBSTONE_HASHES, java.util.Collections.singletonList(normHash));
                removeFromGallerySyncSet(
                    this,
                    KEY_TOMBSTONE_FILE_KEYS,
                    java.util.Collections.singletonList(cleanOrigName.toLowerCase(Locale.ROOT) + ":" + totalBytes)
                );
            }

            // 1. Copy lossless original file to Download/KoraStudio/ + register with Android MediaScanner
            String savedPublicName = "";
            String savedPublicPath = "";
            try {
                File pubDir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "KoraStudio"
                );
                if (!pubDir.exists()) pubDir.mkdirs();
                File pubFile = new File(pubDir, cleanOrigName);
                if (!manual && pubFile.exists() && pubFile.length() == totalBytes) {
                    synchronized (downloadedHashes) {
                        if (!normHash.isEmpty()) downloadedHashes.add(normHash);
                    }
                    if (!normHash.isEmpty()) {
                        addToGallerySyncSet(this, KEY_DOWNLOADED_HASHES, java.util.Collections.singletonList(normHash));
                    }
                    tempFile.delete();
                    return;
                }
                if (pubFile.exists()) {
                    pubFile = new File(pubDir, itemId + "_" + cleanOrigName);
                }
                try (FileInputStream fis = new FileInputStream(tempFile);
                     FileOutputStream fos = new FileOutputStream(pubFile)) {
                    byte[] copyBuf = new byte[65536];
                    int cn;
                    while ((cn = fis.read(copyBuf)) != -1) {
                        fos.write(copyBuf, 0, cn);
                    }
                    fos.flush();
                }
                savedPublicName = pubFile.getName();
                savedPublicPath = pubFile.getAbsolutePath();
                MediaScannerConnection.scanFile(
                    getApplicationContext(),
                    new String[] { savedPublicPath },
                    new String[] { mime },
                    null
                );
            } catch (Throwable directErr) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentResolver resolver = getApplicationContext().getContentResolver();
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, cleanOrigName);
                        cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KoraStudio");
                        Uri dlUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (dlUri != null) {
                            try (FileInputStream fis = new FileInputStream(tempFile);
                                 java.io.OutputStream out = resolver.openOutputStream(dlUri)) {
                                if (out != null) {
                                    byte[] copyBuf = new byte[65536];
                                    int cn;
                                    while ((cn = fis.read(copyBuf)) != -1) out.write(copyBuf, 0, cn);
                                    out.flush();
                                    savedPublicName = cleanOrigName;
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        // Best-effort public download copy; Kora Unified Gallery copy is saved below
                    }
                }
            }

            synchronized (downloadedHashes) {
                if (!normHash.isEmpty()) downloadedHashes.add(normHash);
            }
            if (!normHash.isEmpty()) {
                addToGallerySyncSet(this, KEY_DOWNLOADED_HASHES, java.util.Collections.singletonList(normHash));
            }

            // 2. Move lossless original temp file into Kora Studio Unified Gallery queue
            File queueDir = new File(getFilesDir(), GALLERY_QUEUE_DIR);
            if (!queueDir.exists()) queueDir.mkdirs();
            File imgFile = new File(queueDir, itemId + "." + ext);
            if (!tempFile.renameTo(imgFile)) {
                try (FileInputStream fis = new FileInputStream(tempFile);
                     FileOutputStream fos = new FileOutputStream(imgFile)) {
                    byte[] copyBuf = new byte[65536];
                    int cn;
                    while ((cn = fis.read(copyBuf)) != -1) {
                        fos.write(copyBuf, 0, cn);
                    }
                    fos.flush();
                }
                tempFile.delete();
            }

            String modelLabel = guessSourceLabel(pageUrl);
            SimpleDateFormat isoFmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            isoFmt.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            String createdAt = isoFmt.format(new Date(now));
            JSONObject meta = new JSONObject();
            meta.put("id", itemId);
            meta.put("fileName", imgFile.getName());
            meta.put("origFileName", cleanOrigName);
            meta.put("contentHash", normHash);
            meta.put("fileSize", totalBytes);
            if (!savedPublicName.isEmpty()) {
                meta.put("publicFileName", savedPublicName);
                meta.put("publicFilePath", savedPublicPath);
            }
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

            savedCount++;
            final int totalNow = savedCount;
            runOnUiThread(() -> {
                if (!isActivityAlive()) return;
                try {
                    if (savedCountBadge != null) {
                        savedCountBadge.setText("갤러리 +" + totalNow);
                        savedCountBadge.setVisibility(View.VISIBLE);
                    }
                    Toast.makeText(
                        this,
                        manual
                            ? "원본 다운로드 완료 · 통합 갤러리 저장 (" + totalNow + "장)"
                            : "결과물 자동 다운로드 · 통합 갤러리 +" + totalNow,
                        Toast.LENGTH_SHORT
                    ).show();
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable e) {
            if (tempFile != null && tempFile.exists()) {
                try { tempFile.delete(); } catch (Throwable ignored) {}
            }
            if (manual) {
                showSafeToast("저장 실패: " + e.getMessage());
            }
        }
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
            if (bytes == null || bytes.length == 0) return;
            String mime = detectImageMime(bytes, header);
            if (mime == null) return;
            persistOriginalOutputBytes(bytes, mime, suggestedFileName, prompt, pageUrl, manual);
        } catch (Throwable e) {
            if (manual) {
                showSafeToast("결과물 저장 실패: " + e.getMessage());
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
            if (bytes == null || bytes.length < 2048 || mime == null || mime.trim().isEmpty()) return;
            long totalBytes = bytes.length;

            String hash = sha256Hex(bytes).trim().toLowerCase(Locale.ROOT);
            synchronized (downloadedHashes) {
                if (!manual && (downloadedHashes.contains(hash) || isOutputAlreadyCapturedOrTombstoned(this, hash, suggestedFileName, totalBytes))) {
                    return;
                }
            }

            boolean isVideo = mime.toLowerCase(Locale.ROOT).startsWith("video/");
            int finalW = isVideo ? 720 : 1024;
            int finalH = isVideo ? 1280 : 1024;
            if (!isVideo) {
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                if (opts.outWidth <= 0 || opts.outHeight <= 0) return;
                finalW = opts.outWidth;
                finalH = opts.outHeight;
                if (!manual && (finalW < 256 || finalH < 256)) return;
                BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
                decodeOpts.inSampleSize = Math.max(1, Math.max(finalW, finalH) / 256);
                decodeOpts.inPreferredConfig = Bitmap.Config.RGB_565;
                Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decodeOpts);
                if (decoded == null || decoded.getWidth() <= 0 || decoded.getHeight() <= 0) {
                    if (decoded != null) decoded.recycle();
                    return;
                }
                decoded.recycle();
            }

            String ext = "png";
            if ("video/webm".equals(mime)) ext = "webm";
            else if ("video/quicktime".equals(mime)) ext = "mov";
            else if (isVideo) ext = "mp4";
            else if ("image/gif".equals(mime)) ext = "gif";
            else if ("image/jpeg".equals(mime)) ext = "jpg";
            else if ("image/webp".equals(mime)) ext = "webp";
            long now = System.currentTimeMillis();
            String shortHash = hash.length() >= 6 ? hash.substring(0, 6) : "000000";
            String itemId = "webui-" + now + "-" + shortHash;

            String cleanOrigName = sanitizeOutputFileName(suggestedFileName, itemId, ext);
            if (!manual && isOutputAlreadyCapturedOrTombstoned(this, hash, cleanOrigName, totalBytes)) {
                return;
            }
            if (manual) {
                removeFromGallerySyncSet(this, KEY_TOMBSTONE_HASHES, java.util.Collections.singletonList(hash));
                removeFromGallerySyncSet(
                    this,
                    KEY_TOMBSTONE_FILE_KEYS,
                    java.util.Collections.singletonList(cleanOrigName.toLowerCase(Locale.ROOT) + ":" + totalBytes)
                );
            }

            // 1. Save lossless original file to Download/KoraStudio/ + register with Android MediaScanner
            String savedPublicName = "";
            String savedPublicPath = "";
            try {
                File pubDir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "KoraStudio"
                );
                if (!pubDir.exists()) pubDir.mkdirs();
                File pubFile = new File(pubDir, cleanOrigName);
                if (!manual && pubFile.exists() && pubFile.length() == totalBytes) {
                    synchronized (downloadedHashes) {
                        if (!hash.isEmpty()) downloadedHashes.add(hash);
                    }
                    if (!hash.isEmpty()) {
                        addToGallerySyncSet(this, KEY_DOWNLOADED_HASHES, java.util.Collections.singletonList(hash));
                    }
                    return;
                }
                if (pubFile.exists()) {
                    pubFile = new File(pubDir, itemId + "_" + cleanOrigName);
                }
                try (FileOutputStream fos = new FileOutputStream(pubFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                savedPublicName = pubFile.getName();
                savedPublicPath = pubFile.getAbsolutePath();
                MediaScannerConnection.scanFile(
                    getApplicationContext(),
                    new String[] { savedPublicPath },
                    new String[] { mime },
                    null
                );
            } catch (Throwable directErr) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentResolver resolver = getApplicationContext().getContentResolver();
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, cleanOrigName);
                        cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KoraStudio");
                        Uri dlUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (dlUri != null) {
                            try (java.io.OutputStream out = resolver.openOutputStream(dlUri)) {
                                if (out != null) {
                                    out.write(bytes);
                                    out.flush();
                                    savedPublicName = cleanOrigName;
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        // Best-effort public download copy; Kora Unified Gallery copy is saved below
                    }
                }
            }

            synchronized (downloadedHashes) {
                if (!hash.isEmpty()) downloadedHashes.add(hash);
            }
            if (!hash.isEmpty()) {
                addToGallerySyncSet(this, KEY_DOWNLOADED_HASHES, java.util.Collections.singletonList(hash));
            }

            // 2. Save lossless original file into Kora Studio Unified Gallery queue
            File queueDir = new File(getFilesDir(), GALLERY_QUEUE_DIR);
            if (!queueDir.exists()) queueDir.mkdirs();
            File imgFile = new File(queueDir, itemId + "." + ext);
            try (FileOutputStream fos = new FileOutputStream(imgFile)) {
                fos.write(bytes);
                fos.flush();
            }

            if (isVideo) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(imgFile.getAbsolutePath());
                    String vw = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                    String vh = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                    if (vw != null) {
                        int pw = Integer.parseInt(vw.trim());
                        if (pw > 0) finalW = pw;
                    }
                    if (vh != null) {
                        int ph = Integer.parseInt(vh.trim());
                        if (ph > 0) finalH = ph;
                    }
                } catch (Throwable ignored) {
                } finally {
                    try { mmr.release(); } catch (Throwable ignored) {}
                }
            }

            String modelLabel = guessSourceLabel(pageUrl);
            SimpleDateFormat isoFmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            isoFmt.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            String createdAt = isoFmt.format(new Date(now));
            JSONObject meta = new JSONObject();
            meta.put("id", itemId);
            meta.put("fileName", imgFile.getName());
            meta.put("origFileName", cleanOrigName);
            meta.put("contentHash", hash);
            meta.put("fileSize", totalBytes);
            if (!savedPublicName.isEmpty()) {
                meta.put("publicFileName", savedPublicName);
                meta.put("publicFilePath", savedPublicPath);
            }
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

            savedCount++;
            final int totalNow = savedCount;
            runOnUiThread(() -> {
                if (!isActivityAlive()) return;
                try {
                    if (savedCountBadge != null) {
                        savedCountBadge.setText("갤러리 +" + totalNow);
                        savedCountBadge.setVisibility(View.VISIBLE);
                    }
                    Toast.makeText(
                        this,
                        manual
                            ? "원본 다운로드 완료 · 통합 갤러리 저장 (" + totalNow + "장)"
                            : "결과물 자동 다운로드 · 통합 갤러리 +" + totalNow,
                        Toast.LENGTH_SHORT
                    ).show();
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable e) {
            if (manual) {
                showSafeToast("저장 실패: " + e.getMessage());
            }
        }
    }

    private String sanitizeOutputFileName(String rawName, String fallbackId, String ext) {
        if (rawName != null && !rawName.trim().isEmpty()) {
            String base = rawName.trim().replaceAll("[^a-zA-Z0-9._가-힣-]", "_");
            if (base.length() >= 3) {
                String lower = base.toLowerCase(Locale.ROOT);
                if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".webp") || lower.endsWith(".gif")
                    || lower.endsWith(".mp4") || lower.endsWith(".webm")
                    || lower.endsWith(".mov") || lower.endsWith(".m4v")) {
                    return base;
                }
                return base + "." + ext;
            }
        }
        return fallbackId + "." + ext;
    }

    private void showKoreanTagPickerDialog() {
        if (!isActivityAlive()) return;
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

        List<TagPair> tagSnapshot;
        synchronized (koreanTags) {
            tagSnapshot = new ArrayList<>(koreanTags);
        }

        Runnable refreshList = () -> {
            String q = searchInput.getText().toString().trim().toLowerCase(Locale.ROOT);
            String qCompact = q.replaceAll("\\s+", "");
            filtered.clear();
            labels.clear();
            for (TagPair tp : tagSnapshot) {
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
            .setTitle("한국어 CSV 태그 입력 (" + tagSnapshot.size() + "개)")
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
            if (webView != null && isActivityAlive()) {
                String escaped = JSONObject.quote(chosen.en);
                try {
                    webView.evaluateJavascript(
                        "window.__koraInsertTag ? window.__koraInsertTag(" + escaped + ") : false",
                        res -> {
                            boolean inserted = res != null && res.contains("true");
                            showSafeToast(
                                inserted
                                    ? "프롬프트에 입력됨: " + chosen.en
                                    : "클립보드 복사됨: " + chosen.en
                            );
                        }
                    );
                } catch (Throwable ignored) {
                }
            }
            dialog.dismiss();
        });

        try {
            dialog.show();
        } catch (Throwable ignored) {
        }
    }

    private void parseKoreanTagsCsv(String csv) {
        List<TagPair> parsed = new ArrayList<>();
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
            parsed.add(new TagPair(en, col2));
            if (parsed.size() >= 15000) break;
        }
        synchronized (koreanTags) {
            koreanTags.clear();
            koreanTags.addAll(parsed);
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
        if (url == null) return "WebUI 브라우저";
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(":8188") || lower.contains("comfy")) return "ComfyUI WebUI";
        if (lower.contains(":7860") || lower.contains("forge") || lower.contains("webui")) return "Forge Neo WebUI";
        return "WebUI 브라우저";
    }

    private String detectImageMime(byte[] bytes, String hint) {
        if (bytes == null || bytes.length < 8) return null;
        String hintLower = hint != null ? hint.toLowerCase(Locale.ROOT) : "";
        if (bytes.length >= 12 && bytes[4] == 'f' && bytes[5] == 't' && bytes[6] == 'y' && bytes[7] == 'p') {
            return hintLower.contains("video/quicktime") ? "video/quicktime" : "video/mp4";
        }
        if ((bytes[0] & 0xFF) == 0x1A && (bytes[1] & 0xFF) == 0x45 && (bytes[2] & 0xFF) == 0xDF && (bytes[3] & 0xFF) == 0xA3) {
            return "video/webm";
        }
        if (bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8'
            && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') {
            return "image/gif";
        }
        if ((bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (bytes.length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
            && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return "image/webp";
        }
        if ((bytes[0] & 0xFF) == 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G'
            && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
            return "image/png";
        }
        return null;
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

    private int computeDesktopTargetWidth() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        boolean isLandscape = dm.widthPixels > dm.heightPixels;
        if (viewportPreset == 1) {
            return isLandscape ? 1680 : 1440; // 넓게
        }
        if (viewportPreset == 2) {
            return isLandscape ? 1100 : 960; // 크게
        }
        return isLandscape ? 1360 : 1180; // 맞춤
    }

    private float computeDesktopFitScale(int targetWidth) {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float density = dm.density > 0f ? dm.density : 1f;
        float screenWidthDp = dm.widthPixels / density;
        if (screenWidthDp <= 0f || targetWidth <= 0) return 0.5f;
        float raw = screenWidthDp / (float) targetWidth;
        return Math.max(0.24f, Math.min(1.0f, raw));
    }

    private String buildDesktopViewportMetaTag() {
        int targetWidth = computeDesktopTargetWidth();
        float scale = computeDesktopFitScale(targetWidth);
        return String.format(
            Locale.US,
            "<meta name=\"viewport\" content=\"width=%d, initial-scale=%.3f, minimum-scale=0.2, maximum-scale=5.0, user-scalable=yes\" data-kora-vp=\"1\">",
            targetWidth,
            scale
        );
    }

    private void updateScalePresetButtonUi() {
        if (scalePresetBtn == null) return;
        String label = viewportPreset == 1 ? "비율: 넓게" : (viewportPreset == 2 ? "비율: 크게" : "비율: 맞춤");
        scalePresetBtn.setText(label);
    }

    private void applyScreenOrientationMode() {
        if (orientationMode == 1) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            if (orientationBtn != null) orientationBtn.setText("회전: 가로");
        } else if (orientationMode == 2) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
            if (orientationBtn != null) orientationBtn.setText("회전: 세로");
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            if (orientationBtn != null) orientationBtn.setText("회전: 자동");
        }
        mainHandler.postDelayed(() -> {
            applyViewportMode();
            applyDesktopViewportJs();
        }, 180);
    }

    private void setChromeHidden(boolean hidden) {
        chromeHidden = hidden;
        if (chromeContainer != null) {
            chromeContainer.setVisibility(hidden ? View.GONE : View.VISIBLE);
        }
        if (pullRevealStrip != null) {
            pullRevealStrip.setVisibility(hidden ? View.VISIBLE : View.GONE);
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = hidden
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                getWindow().setAttributes(lp);
            }
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            if (controller != null) {
                if (hidden) {
                    controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
            }
        } catch (Exception ignored) {
        }
        mainHandler.postDelayed(this::applyDesktopViewportJs, 120);
    }

    private void applyDesktopViewportJs() {
        if (webView == null || !isActivityAlive()) return;
        final String content;
        if (desktopMode) {
            int targetWidth = computeDesktopTargetWidth();
            float scale = computeDesktopFitScale(targetWidth);
            content = String.format(
                Locale.US,
                "width=%d, initial-scale=%.3f, minimum-scale=0.2, maximum-scale=5.0, user-scalable=yes",
                targetWidth,
                scale
            );
        } else {
            content = "width=device-width, initial-scale=1.0, minimum-scale=0.5, maximum-scale=5.0, user-scalable=yes";
        }
        String js =
            "(function(){" +
            "try{" +
            "var metas=document.querySelectorAll('meta[name=\"viewport\"]');" +
            "var m=metas&&metas.length?metas[0]:null;" +
            "for(var i=1;i<metas.length;i++){try{metas[i].remove();}catch(_){}}" +
            "if(!m){m=document.createElement('meta');m.name='viewport';(document.head||document.documentElement).prepend(m);}" +
            "m.setAttribute('content','" + content + "');" +
            "window.dispatchEvent(new Event('resize'));" +
            "}catch(_){}" +
            "})();";
        try {
            webView.evaluateJavascript(js, null);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        mainHandler.postDelayed(() -> {
            applyViewportMode();
            applyDesktopViewportJs();
        }, 120);
    }

    private void applyViewportMode() {
        if (webView == null) return;
        WebSettings settings = webView.getSettings();
        String chromeToken = extractChromeVersion(defaultUserAgent);
        if (!chromeToken.startsWith("Chrome/")) chromeToken = FALLBACK_CHROME_TOKEN;
        String desktopUa = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " + chromeToken + " Safari/537.36";
        if (desktopMode) {
            int targetWidth = computeDesktopTargetWidth();
            float scale = computeDesktopFitScale(targetWidth);
            settings.setUserAgentString(desktopUa);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            webView.setInitialScale(Math.max(20, Math.round(scale * 100f)));
            if (desktopBtn != null) desktopBtn.setText("PC");
        } else {
            String cleanMobileUa = defaultUserAgent != null && !defaultUserAgent.isEmpty()
                ? defaultUserAgent.replace("; wv)", ")").replace("Version/4.0 ", "")
                : desktopUa;
            settings.setUserAgentString(cleanMobileUa);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(false);
            webView.setInitialScale(0);
            if (desktopBtn != null) desktopBtn.setText("모바일");
        }
        updateScalePresetButtonUi();
    }

    private void loadNormalizedUrl(String raw) {
        String normalized = normalizeUrl(raw);
        if (isBlockedPublicCleartext(normalized)) {
            showSafeToast("공개 인터넷 HTTP 주소는 보안상 차단됩니다. HTTPS를 사용해 주세요.");
            showErrorBanner("공개 인터넷 주소는 https:// 만 허용됩니다 (사설 LAN/Tailscale IP는 http:// 허용).");
            return;
        }
        if (urlInput != null) urlInput.setText(normalized);
        if (webView != null && !normalized.isEmpty()) {
            webView.loadUrl(normalized);
        }
    }

    private String normalizeUrl(String raw) {
        if (raw == null) return "http://127.0.0.1:8188";
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return "http://127.0.0.1:8188";
        // Fix accidental duplicate scheme prefixes (e.g. "http://https://example.com")
        trimmed = trimmed.replaceFirst("(?i)^https?://(?=https?://)", "");
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            return trimmed;
        }
        if (trimmed.startsWith("//")) {
            trimmed = trimmed.substring(2);
        }
        String probeUrl = "http://" + trimmed;
        if (isPrivateOrLanHost(probeUrl)) {
            return "http://" + trimmed;
        }
        return "https://" + trimmed;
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
        cancelSplashWatchdog();
        mainHandler.removeCallbacksAndMessages(null);
        ioExecutor.shutdownNow();
        if (webView != null) {
            try {
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) {
                    parent.removeView(webView);
                }
                webView.stopLoading();
                webView.setWebChromeClient(null);
                webView.destroy();
            } catch (Throwable ignored) {
                // ignore
            }
            webView = null;
        }
        super.onDestroy();
    }
}

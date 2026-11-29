package com.korastudio.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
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
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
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
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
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

    private boolean desktopMode = true;
    private boolean autoDownloadEnabled = true;
    private int savedCount = 0;
    private String defaultUserAgent = "";
    private String comfyUrl = "http://127.0.0.1:8188";
    private String forgeUrl = "http://127.0.0.1:7860";
    private String customUrl = "";
    private final List<TagPair> koreanTags = new ArrayList<>();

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
            if (webView != null) webView.reload();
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

        // Full-height AI WebView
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
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && urlInput != null) {
                    urlInput.setText(url);
                }
                injectAiOutputDownloaderHook();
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
            "// Intercept <a download> clicks (ComfyUI Save / Forge Download button)" +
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
            "// Hook programmatic anchor.click() used by ComfyUI / Gradio export buttons" +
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
            "// Auto-download newly generated output files from ComfyUI (/view?type=output) & Forge (/file=...)" +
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
            "// 1-tap manual download of the latest original output file URL" +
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

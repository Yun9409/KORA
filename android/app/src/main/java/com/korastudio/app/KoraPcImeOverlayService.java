package com.korastudio.app;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Floating Korean IME & Realtime PC Cheat overlay service displayed over GameNative / PC games.
 * - Tab 1 (한글 입력): Captures native Android IME composition and queues UTF-16LE payloads
 *   to Download/KoraPcGames/ime/msg_*.bin for kora_ime_bridge(64).exe.
 * - Tab 2 (실시간 치트): Cheat-Engine-style live memory scanner, value editor, and freezer
 *   communicating with kora_ime_bridge(64).exe via cheat_cmd.bin / cheat_res.txt.
 */
public class KoraPcImeOverlayService extends Service {
    public static final String ACTION_START = "com.korastudio.app.action.START_PC_IME_OVERLAY";
    public static final String ACTION_STOP = "com.korastudio.app.action.STOP_PC_IME_OVERLAY";
    public static final String EXTRA_IME_DIR = "imeDir";
    public static final String EXTRA_IME_TOKEN = "imeToken";

    private static final String PREFS_NAME = "kora_pc_ime_overlay_prefs";
    private static final String KEY_INPUT_MODE_V2 = "input_mode_v2";
    private static final String KEY_BUBBLE_X_FRAC = "bubble_x_frac";
    private static final String KEY_BUBBLE_Y_FRAC = "bubble_y_frac";

    private static final int MODE_UNICODE_SENDINPUT = 0;
    private static final int MODE_CLIPBOARD_PASTE = 1;
    private static final int MODE_WM_CHAR_POST = 2;

    private static final int FLAG_SEND_ENTER = 0x01;

    private static final int TAB_IME = 0;
    private static final int TAB_CHEAT = 1;

    private static final String[] CHEAT_TYPES = new String[] { "auto", "i32", "f32", "f64", "i64", "i16" };
    private static final String[] CHEAT_TYPE_LABELS = new String[] {
        "타입: 자동", "타입: 정수4B", "타입: 소수4B", "타입: 소수8B", "타입: 정수8B", "타입: 정수2B"
    };

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final ExecutorService CHEAT_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicInteger MSG_SEQ = new AtomicInteger(0);
    private static final AtomicInteger CHEAT_SEQ = new AtomicInteger(1);

    private static final class ProcItem {
        final long pid;
        final String name;
        ProcItem(long pid, String name) {
            this.pid = pid;
            this.name = name;
        }
    }

    private static final class HitItem {
        final String addrHex;
        final String valType;
        final String valStr;
        final boolean frozen;
        HitItem(String addrHex, String valType, String valStr, boolean frozen) {
            this.addrHex = addrHex;
            this.valType = valType;
            this.valStr = valStr;
            this.frozen = frozen;
        }
    }

    private static final class FreezeItem {
        final String addrHex;
        final String valType;
        final String valStr;
        FreezeItem(String addrHex, String valType, String valStr) {
            this.addrHex = addrHex;
            this.valType = valType;
            this.valStr = valStr;
        }
    }

    private WindowManager windowManager;
    private Handler mainHandler;
    private SharedPreferences prefs;

    private FrameLayout rootContainer;
    private TextView bubbleView;
    private LinearLayout expandedPanel;

    // Shared header controls
    private TextView tabImeBtn;
    private TextView tabCheatBtn;
    private TextView bridgeStatusChip;

    // Tab 1: Korean IME views
    private LinearLayout imeTabContainer;
    private EditText inputEditText;
    private TextView modeButton;

    // Tab 2: Realtime Cheat views
    private LinearLayout cheatTabContainer;
    private TextView procSelectBtn;
    private TextView cheatTypeBtn;
    private EditText cheatValInput;
    private TextView cheatNextBtn;
    private TextView cheatBatchBtn;
    private TextView cheatStatusText;
    private LinearLayout cheatEditRow;
    private TextView cheatEditLabel;
    private EditText cheatEditInput;
    private ScrollView cheatListScroll;
    private LinearLayout cheatListContainer;

    private WindowManager.LayoutParams layoutParams;

    private boolean isAttached = false;
    private boolean isExpanded = false;
    private int activeTab = TAB_IME;
    private int inputMode = MODE_WM_CHAR_POST;
    private File imeDir;
    private volatile String ipcSessionToken = "";

    private int bubbleX = 24;
    private int bubbleY = 120;

    // Cheat session state
    private int cheatTypeIndex = 0;
    private long selectedPid = 0;
    private String selectedProcName = "";
    private final List<ProcItem> procList = new ArrayList<>();
    private final List<HitItem> hitList = new ArrayList<>();
    private final List<FreezeItem> freezeList = new ArrayList<>();
    private long totalHitCount = 0;
    private boolean cheatBusy = false;
    private boolean editBatchMode = false;
    private String editTargetAddrHex = "";
    private String editTargetValType = "i32";

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        mainHandler = new Handler(Looper.getMainLooper());
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        // Default to MODE_WM_CHAR_POST (창 직접) which works reliably in Unity & Wine
        inputMode = prefs.getInt(KEY_INPUT_MODE_V2, MODE_WM_CHAR_POST);
        if (inputMode < 0 || inputMode > MODE_WM_CHAR_POST) {
            inputMode = MODE_WM_CHAR_POST;
        }
        imeDir = resolveDefaultImeDir();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if (intent != null) {
            String customDir = intent.getStringExtra(EXTRA_IME_DIR);
            if (customDir != null && !customDir.trim().isEmpty()) {
                imeDir = new File(customDir.trim());
            }
            String customToken = intent.getStringExtra(EXTRA_IME_TOKEN);
            if (customToken != null) {
                ipcSessionToken = customToken.replaceAll("[^a-fA-F0-9]", "");
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        mainHandler.post(this::ensureOverlayAttached);
        return START_NOT_STICKY;
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!isAttached || layoutParams == null || windowManager == null) return;
        mainHandler.post(() -> {
            if (!isAttached) return;
            if (isExpanded) {
                applyExpandedLayoutParams();
                updateCheatScrollHeight();
            } else {
                restoreBubblePositionForCurrentScreen();
                applyCollapsedLayoutParams();
            }
        });
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        removeOverlayQuietly();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private File resolveDefaultImeDir() {
        File dl = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File pcGamesRoot = new File(dl, "KoraPcGames");
        if (!pcGamesRoot.exists()) {
            //noinspection ResultOfMethodCallIgnored
            pcGamesRoot.mkdirs();
        }
        try {
            File rootNoMedia = new File(pcGamesRoot, ".nomedia");
            if (!rootNoMedia.exists()) {
                //noinspection ResultOfMethodCallIgnored
                rootNoMedia.createNewFile();
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
        File dir = new File(pcGamesRoot, "ime");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        try {
            File imeNoMedia = new File(dir, ".nomedia");
            if (!imeNoMedia.exists()) {
                //noinspection ResultOfMethodCallIgnored
                imeNoMedia.createNewFile();
            }
        } catch (Throwable ignored) {
            // Non-fatal
        }
        return dir;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private DisplayMetrics getScreenMetrics() {
        return getResources().getDisplayMetrics();
    }

    private void restoreBubblePositionForCurrentScreen() {
        DisplayMetrics dm = getScreenMetrics();
        int bubbleSize = dp(46);
        int maxX = Math.max(0, dm.widthPixels - bubbleSize);
        int maxY = Math.max(0, dm.heightPixels - bubbleSize);

        float xFrac = prefs.getFloat(KEY_BUBBLE_X_FRAC, 0.94f);
        float yFrac = prefs.getFloat(KEY_BUBBLE_Y_FRAC, 0.14f);
        bubbleX = Math.max(0, Math.min(maxX, Math.round(xFrac * maxX)));
        bubbleY = Math.max(dp(12), Math.min(maxY, Math.round(yFrac * maxY)));
    }

    private void saveBubblePositionFraction() {
        DisplayMetrics dm = getScreenMetrics();
        int bubbleSize = dp(46);
        int maxX = Math.max(1, dm.widthPixels - bubbleSize);
        int maxY = Math.max(1, dm.heightPixels - bubbleSize);
        float xFrac = Math.max(0f, Math.min(1f, (float) bubbleX / (float) maxX));
        float yFrac = Math.max(0f, Math.min(1f, (float) bubbleY / (float) maxY));
        prefs.edit()
            .putFloat(KEY_BUBBLE_X_FRAC, xFrac)
            .putFloat(KEY_BUBBLE_Y_FRAC, yFrac)
            .apply();
    }

    private int getOverlayWindowType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        //noinspection deprecation
        return WindowManager.LayoutParams.TYPE_PHONE;
    }

    private void ensureOverlayAttached() {
        if (isAttached || windowManager == null) return;

        restoreBubblePositionForCurrentScreen();

        rootContainer = new FrameLayout(this);
        rootContainer.setOnTouchListener((v, event) -> {
            if (isExpanded && event.getAction() == MotionEvent.ACTION_OUTSIDE) {
                collapseOverlay();
                return true;
            }
            return false;
        });

        bubbleView = buildBubbleView();
        expandedPanel = buildExpandedPanel();
        expandedPanel.setVisibility(View.GONE);

        rootContainer.addView(bubbleView);
        rootContainer.addView(expandedPanel);

        layoutParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            getOverlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        layoutParams.gravity = Gravity.TOP | Gravity.START;
        layoutParams.x = bubbleX;
        layoutParams.y = bubbleY;

        try {
            windowManager.addView(rootContainer, layoutParams);
            isAttached = true;
            isExpanded = false;
        } catch (Throwable ignored) {
            isAttached = false;
            stopSelf();
        }
    }

    private void updateBubbleAppearance() {
        if (bubbleView == null) return;
        boolean hasFreeze = !freezeList.isEmpty();
        bubbleView.setText(hasFreeze ? "한*" : "한");
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.argb(220, 15, 23, 42));
        bg.setStroke(dp(2), hasFreeze ? Color.argb(235, 16, 185, 129) : Color.argb(220, 59, 158, 255));
        bubbleView.setBackground(bg);
    }

    private TextView buildBubbleView() {
        int size = dp(46);
        TextView tv = new TextView(this);
        tv.setText("한");
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setGravity(Gravity.CENTER);
        tv.setContentDescription("한국어 입력 / 실시간 치트 열기");

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(size, size);
        tv.setLayoutParams(lp);
        bubbleView = tv;
        updateBubbleAppearance();

        final int touchSlop = dp(8);
        tv.setOnTouchListener(new View.OnTouchListener() {
            private float downRawX;
            private float downRawY;
            private int startX;
            private int startY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (layoutParams == null || !isAttached || isExpanded) return false;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        startX = layoutParams.x;
                        startY = layoutParams.y;
                        dragged = false;
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        int dx = Math.round(event.getRawX() - downRawX);
                        int dy = Math.round(event.getRawY() - downRawY);
                        if (!dragged && (Math.abs(dx) > touchSlop || Math.abs(dy) > touchSlop)) {
                            dragged = true;
                        }
                        if (dragged) {
                            DisplayMetrics dm = getScreenMetrics();
                            int maxX = Math.max(0, dm.widthPixels - size);
                            int maxY = Math.max(0, dm.heightPixels - size);
                            bubbleX = Math.max(0, Math.min(maxX, startX + dx));
                            bubbleY = Math.max(0, Math.min(maxY, startY + dy));
                            layoutParams.x = bubbleX;
                            layoutParams.y = bubbleY;
                            try {
                                windowManager.updateViewLayout(rootContainer, layoutParams);
                            } catch (Throwable ignored) {
                                // Ignore transient window errors
                            }
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        if (dragged) {
                            saveBubblePositionFraction();
                        } else {
                            expandOverlay();
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });

        return tv;
    }

    private GradientDrawable makeRoundedBg(int fillColor, int strokeColor, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setShape(GradientDrawable.RECTANGLE);
        gd.setCornerRadius(dp(radiusDp));
        gd.setColor(fillColor);
        if (strokeColor != Color.TRANSPARENT) {
            gd.setStroke(dp(1), strokeColor);
        }
        return gd;
    }

    private TextView makeActionButton(String label, int fillColor, int strokeColor, int textColor, View.OnClickListener onClick) {
        return makeActionButton(label, fillColor, strokeColor, textColor, 12, 9, 6, onClick);
    }

    private TextView makeActionButton(
        String label,
        int fillColor,
        int strokeColor,
        int textColor,
        int textSp,
        int padHDp,
        int padVDp,
        View.OnClickListener onClick
    ) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, textSp);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(padHDp), dp(padVDp), dp(padHDp), dp(padVDp));
        btn.setBackground(makeRoundedBg(fillColor, strokeColor, 8));
        btn.setSingleLine(true);
        if (onClick != null) {
            btn.setOnClickListener(onClick);
        }
        return btn;
    }

    private LinearLayout.LayoutParams wrapMarginEnd(int marginEndDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.setMarginEnd(dp(marginEndDp));
        return lp;
    }

    private LinearLayout buildExpandedPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(9), dp(7), dp(9), dp(8));
        panel.setBackground(makeRoundedBg(
            Color.argb(242, 11, 18, 32),
            Color.argb(175, 59, 158, 255),
            14
        ));

        // ---- Shared Header Row: [한글 입력] [실시간 치트] [연결 상태] ... [접기] [×] ----
        LinearLayout headerRow = new LinearLayout(this);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        tabImeBtn = makeActionButton(
            "한글 입력",
            Color.rgb(59, 158, 255),
            Color.TRANSPARENT,
            Color.WHITE,
            11, 9, 5,
            v -> switchTab(TAB_IME)
        );
        headerRow.addView(tabImeBtn, wrapMarginEnd(5));

        tabCheatBtn = makeActionButton(
            "실시간 치트",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 148, 163, 184),
            Color.rgb(203, 213, 225),
            11, 9, 5,
            v -> switchTab(TAB_CHEAT)
        );
        headerRow.addView(tabCheatBtn, wrapMarginEnd(6));

        bridgeStatusChip = new TextView(this);
        bridgeStatusChip.setText("● 확인중");
        bridgeStatusChip.setTextColor(Color.rgb(148, 163, 184));
        bridgeStatusChip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        bridgeStatusChip.setSingleLine(true);
        bridgeStatusChip.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        statusLp.setMarginEnd(dp(6));
        headerRow.addView(bridgeStatusChip, statusLp);

        TextView collapseBtn = makeActionButton(
            "접기",
            Color.argb(200, 30, 41, 59),
            Color.argb(100, 148, 163, 184),
            Color.rgb(203, 213, 225),
            11, 8, 5,
            v -> collapseOverlay()
        );
        headerRow.addView(collapseBtn, wrapMarginEnd(4));

        TextView closeBtn = makeActionButton(
            "×",
            Color.argb(210, 127, 29, 29),
            Color.argb(150, 248, 113, 113),
            Color.rgb(254, 226, 226),
            11, 8, 5,
            v -> stopSelf()
        );
        headerRow.addView(closeBtn);

        LinearLayout.LayoutParams headerLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        headerLp.bottomMargin = dp(6);
        panel.addView(headerRow, headerLp);

        // ---- Tab 1: Korean IME ----
        imeTabContainer = buildImeTabContainer();
        panel.addView(imeTabContainer, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // ---- Tab 2: Realtime Memory Cheat ----
        cheatTabContainer = buildCheatTabContainer();
        cheatTabContainer.setVisibility(View.GONE);
        panel.addView(cheatTabContainer, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        updateTabStyles();
        return panel;
    }

    private LinearLayout buildImeTabContainer() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);

        // Row 1: Korean EditText + Send + Send+Enter
        LinearLayout topRow = new LinearLayout(this);
        topRow.setOrientation(LinearLayout.HORIZONTAL);
        topRow.setGravity(Gravity.CENTER_VERTICAL);

        inputEditText = new EditText(this);
        inputEditText.setHint("한국어 입력 후 전송...");
        inputEditText.setHintTextColor(Color.argb(145, 203, 213, 225));
        inputEditText.setTextColor(Color.WHITE);
        inputEditText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        inputEditText.setSingleLine(true);
        inputEditText.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        inputEditText.setImeOptions(EditorInfo.IME_ACTION_SEND | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        inputEditText.setPadding(dp(10), dp(7), dp(10), dp(7));
        inputEditText.setBackground(makeRoundedBg(
            Color.argb(230, 26, 36, 56),
            Color.argb(110, 148, 163, 184),
            10
        ));
        inputEditText.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEND
                || actionId == EditorInfo.IME_ACTION_DONE
                || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN)) {
                submitCurrentText(true);
                return true;
            }
            return false;
        });

        LinearLayout.LayoutParams editLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        editLp.setMarginEnd(dp(6));
        topRow.addView(inputEditText, editLp);

        TextView sendBtn = makeActionButton(
            "전송",
            Color.argb(235, 30, 41, 59),
            Color.argb(150, 100, 116, 139),
            Color.WHITE,
            v -> submitCurrentText(false)
        );
        topRow.addView(sendBtn, wrapMarginEnd(5));

        TextView sendEnterBtn = makeActionButton(
            "전송↵",
            Color.rgb(59, 158, 255),
            Color.TRANSPARENT,
            Color.WHITE,
            v -> submitCurrentText(true)
        );
        topRow.addView(sendEnterBtn);

        container.addView(topRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // Row 2: Direct Game Backspace / Enter / Mode switcher
        LinearLayout utilRow = new LinearLayout(this);
        utilRow.setOrientation(LinearLayout.HORIZONTAL);
        utilRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams utilRowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        utilRowLp.topMargin = dp(6);

        TextView bsBtn = makeActionButton(
            "게임 ⌫",
            Color.argb(210, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            11, 9, 5,
            v -> enqueueImePayload(inputMode, 0, 1, 0, "")
        );
        utilRow.addView(bsBtn, wrapMarginEnd(5));

        TextView enterBtn = makeActionButton(
            "게임 ↵",
            Color.argb(210, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            11, 9, 5,
            v -> enqueueImePayload(inputMode, FLAG_SEND_ENTER, 0, 0, "")
        );
        utilRow.addView(enterBtn, wrapMarginEnd(5));

        modeButton = makeActionButton(
            getModeLabel(inputMode),
            Color.argb(180, 14, 116, 144),
            Color.argb(160, 56, 189, 248),
            Color.rgb(224, 242, 254),
            11, 9, 5,
            v -> {
                // Cycle: WM_CHAR (2, default) -> CLIPBOARD_PASTE (1) -> UNICODE_SENDINPUT (0) -> WM_CHAR (2)
                if (inputMode == MODE_WM_CHAR_POST) {
                    inputMode = MODE_CLIPBOARD_PASTE;
                } else if (inputMode == MODE_CLIPBOARD_PASTE) {
                    inputMode = MODE_UNICODE_SENDINPUT;
                } else {
                    inputMode = MODE_WM_CHAR_POST;
                }
                prefs.edit().putInt(KEY_INPUT_MODE_V2, inputMode).apply();
                modeButton.setText(getModeLabel(inputMode));
            }
        );
        utilRow.addView(modeButton);

        container.addView(utilRow, utilRowLp);
        return container;
    }

    private LinearLayout buildCheatTabContainer() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);

        // Row 1: Target process selector + Value type selector + Reset
        LinearLayout metaRow = new LinearLayout(this);
        metaRow.setOrientation(LinearLayout.HORIZONTAL);
        metaRow.setGravity(Gravity.CENTER_VERTICAL);

        procSelectBtn = makeActionButton(
            "대상: 자동 탐지",
            Color.argb(210, 30, 41, 59),
            Color.argb(120, 100, 116, 139),
            Color.rgb(226, 232, 240),
            11, 8, 5,
            v -> cycleOrRefreshProcess()
        );
        procSelectBtn.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams procLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        procLp.setMarginEnd(dp(5));
        metaRow.addView(procSelectBtn, procLp);

        cheatTypeBtn = makeActionButton(
            CHEAT_TYPE_LABELS[cheatTypeIndex],
            Color.argb(180, 14, 116, 144),
            Color.argb(160, 56, 189, 248),
            Color.rgb(224, 242, 254),
            11, 8, 5,
            v -> {
                cheatTypeIndex = (cheatTypeIndex + 1) % CHEAT_TYPES.length;
                cheatTypeBtn.setText(CHEAT_TYPE_LABELS[cheatTypeIndex]);
            }
        );
        metaRow.addView(cheatTypeBtn, wrapMarginEnd(5));

        TextView resetBtn = makeActionButton(
            "초기화",
            Color.argb(200, 51, 65, 85),
            Color.argb(110, 148, 163, 184),
            Color.rgb(226, 232, 240),
            11, 8, 5,
            v -> {
                hideInlineEditRow();
                sendCheatCommand("reset", null, null, null, null);
            }
        );
        metaRow.addView(resetBtn);

        container.addView(metaRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // Row 2: Numeric Value Input + First Scan + Next Scan
        LinearLayout scanRow = new LinearLayout(this);
        scanRow.setOrientation(LinearLayout.HORIZONTAL);
        scanRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams scanRowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        scanRowLp.topMargin = dp(5);

        cheatValInput = new EditText(this);
        cheatValInput.setHint("수치 입력 (돈/HP 등)");
        cheatValInput.setHintTextColor(Color.argb(145, 203, 213, 225));
        cheatValInput.setTextColor(Color.WHITE);
        cheatValInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        cheatValInput.setSingleLine(true);
        cheatValInput.setInputType(
            InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_DECIMAL
                | InputType.TYPE_NUMBER_FLAG_SIGNED
        );
        cheatValInput.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        cheatValInput.setPadding(dp(9), dp(6), dp(9), dp(6));
        cheatValInput.setBackground(makeRoundedBg(
            Color.argb(230, 26, 36, 56),
            Color.argb(110, 148, 163, 184),
            9
        ));
        cheatValInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEARCH
                || actionId == EditorInfo.IME_ACTION_DONE
                || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN)) {
                if (totalHitCount > 0) {
                    runExactNextScan();
                } else {
                    runFirstScan();
                }
                return true;
            }
            return false;
        });
        LinearLayout.LayoutParams valLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        valLp.setMarginEnd(dp(5));
        scanRow.addView(cheatValInput, valLp);

        TextView firstScanBtn = makeActionButton(
            "새 스캔",
            Color.rgb(59, 158, 255),
            Color.TRANSPARENT,
            Color.WHITE,
            11, 9, 6,
            v -> runFirstScan()
        );
        scanRow.addView(firstScanBtn, wrapMarginEnd(4));

        cheatNextBtn = makeActionButton(
            "재검색",
            Color.rgb(16, 185, 129),
            Color.TRANSPARENT,
            Color.WHITE,
            11, 9, 6,
            v -> runExactNextScan()
        );
        cheatNextBtn.setAlpha(0.45f);
        scanRow.addView(cheatNextBtn);

        container.addView(scanRow, scanRowLp);

        // Row 3: Fuzzy Next Scan Chips (▲증가 / ▼감소 / ≠변경 / =유지) + Refresh + Batch Edit
        LinearLayout filterRow = new LinearLayout(this);
        filterRow.setOrientation(LinearLayout.HORIZONTAL);
        filterRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams filterRowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        filterRowLp.topMargin = dp(5);

        filterRow.addView(makeActionButton(
            "▲증가",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            10, 7, 4,
            v -> sendCheatCommand("scan_next", "inc", "", null, null)
        ), wrapMarginEnd(4));

        filterRow.addView(makeActionButton(
            "▼감소",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            10, 7, 4,
            v -> sendCheatCommand("scan_next", "dec", "", null, null)
        ), wrapMarginEnd(4));

        filterRow.addView(makeActionButton(
            "≠변경",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            10, 7, 4,
            v -> sendCheatCommand("scan_next", "chg", "", null, null)
        ), wrapMarginEnd(4));

        filterRow.addView(makeActionButton(
            "=유지",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            10, 7, 4,
            v -> sendCheatCommand("scan_next", "unchg", "", null, null)
        ), wrapMarginEnd(4));

        View spacer = new View(this);
        filterRow.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        filterRow.addView(makeActionButton(
            "새로고침",
            Color.argb(200, 30, 41, 59),
            Color.argb(110, 148, 163, 184),
            Color.rgb(203, 213, 225),
            10, 7, 4,
            v -> sendCheatCommand("refresh", null, null, null, null)
        ), wrapMarginEnd(4));

        cheatBatchBtn = makeActionButton(
            "전체수정",
            Color.argb(220, 124, 58, 237),
            Color.TRANSPARENT,
            Color.WHITE,
            10, 7, 4,
            v -> showInlineEditRow(true, "", "i32", "")
        );
        cheatBatchBtn.setVisibility(View.GONE);
        filterRow.addView(cheatBatchBtn);

        container.addView(filterRow, filterRowLp);

        // Status Line
        cheatStatusText = new TextView(this);
        cheatStatusText.setText("게임의 현재 수치(돈·HP 등)를 입력해 새 스캔을 눌러 주세요.");
        cheatStatusText.setTextColor(Color.rgb(186, 230, 253));
        cheatStatusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        cheatStatusText.setSingleLine(true);
        cheatStatusText.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        stLp.topMargin = dp(5);
        container.addView(cheatStatusText, stLp);

        // Inline Edit Row (appears when user taps 수정 or 전체수정)
        cheatEditRow = new LinearLayout(this);
        cheatEditRow.setOrientation(LinearLayout.HORIZONTAL);
        cheatEditRow.setGravity(Gravity.CENTER_VERTICAL);
        cheatEditRow.setPadding(dp(6), dp(5), dp(6), dp(5));
        cheatEditRow.setBackground(makeRoundedBg(
            Color.argb(235, 30, 41, 59),
            Color.argb(180, 139, 92, 246),
            9
        ));
        cheatEditRow.setVisibility(View.GONE);

        cheatEditLabel = new TextView(this);
        cheatEditLabel.setTextColor(Color.rgb(221, 214, 254));
        cheatEditLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        cheatEditLabel.setTypeface(Typeface.DEFAULT_BOLD);
        cheatEditLabel.setSingleLine(true);
        cheatEditRow.addView(cheatEditLabel, wrapMarginEnd(5));

        cheatEditInput = new EditText(this);
        cheatEditInput.setHint("새 값");
        cheatEditInput.setHintTextColor(Color.argb(140, 203, 213, 225));
        cheatEditInput.setTextColor(Color.WHITE);
        cheatEditInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        cheatEditInput.setSingleLine(true);
        cheatEditInput.setInputType(
            InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_DECIMAL
                | InputType.TYPE_NUMBER_FLAG_SIGNED
        );
        cheatEditInput.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        cheatEditInput.setPadding(dp(7), dp(4), dp(7), dp(4));
        cheatEditInput.setBackground(makeRoundedBg(
            Color.argb(235, 15, 23, 42),
            Color.argb(130, 148, 163, 184),
            7
        ));
        LinearLayout.LayoutParams editInputLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        editInputLp.setMarginEnd(dp(5));
        cheatEditRow.addView(cheatEditInput, editInputLp);

        cheatEditRow.addView(makeActionButton(
            "적용",
            Color.rgb(59, 158, 255),
            Color.TRANSPARENT,
            Color.WHITE,
            11, 8, 5,
            v -> applyInlineEdit(false)
        ), wrapMarginEnd(4));

        cheatEditRow.addView(makeActionButton(
            "고정",
            Color.rgb(16, 185, 129),
            Color.TRANSPARENT,
            Color.WHITE,
            11, 8, 5,
            v -> applyInlineEdit(true)
        ), wrapMarginEnd(4));

        cheatEditRow.addView(makeActionButton(
            "취소",
            Color.argb(200, 51, 65, 85),
            Color.TRANSPARENT,
            Color.rgb(203, 213, 225),
            11, 7, 5,
            v -> hideInlineEditRow()
        ));

        LinearLayout.LayoutParams editRowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        editRowLp.topMargin = dp(5);
        container.addView(cheatEditRow, editRowLp);

        // Scrollable Results + Frozen List
        cheatListScroll = new ScrollView(this);
        cheatListContainer = new LinearLayout(this);
        cheatListContainer.setOrientation(LinearLayout.VERTICAL);
        cheatListScroll.addView(cheatListContainer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ));
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            computeCheatScrollMaxHeight()
        );
        scrollLp.topMargin = dp(5);
        cheatListScroll.setVisibility(View.GONE);
        container.addView(cheatListScroll, scrollLp);

        return container;
    }

    private int computeCheatScrollMaxHeight() {
        DisplayMetrics dm = getScreenMetrics();
        boolean isLandscape = dm.widthPixels > dm.heightPixels;
        return isLandscape ? dp(112) : dp(190);
    }

    private void updateCheatScrollHeight() {
        if (cheatListScroll == null) return;
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) cheatListScroll.getLayoutParams();
        if (lp != null) {
            lp.height = computeCheatScrollMaxHeight();
            cheatListScroll.setLayoutParams(lp);
        }
    }

    private void switchTab(int tab) {
        activeTab = tab;
        updateTabStyles();
        if (imeTabContainer != null) {
            imeTabContainer.setVisibility(tab == TAB_IME ? View.VISIBLE : View.GONE);
        }
        if (cheatTabContainer != null) {
            cheatTabContainer.setVisibility(tab == TAB_CHEAT ? View.VISIBLE : View.GONE);
        }
        refreshBridgeStatusBadge();
        if (tab == TAB_IME) {
            focusAndShowKeyboard(inputEditText);
        } else {
            hideSoftKeyboard();
            if (procList.isEmpty() && !cheatBusy) {
                sendCheatCommand("procs", null, null, null, null);
            }
        }
    }

    private void updateTabStyles() {
        if (tabImeBtn == null || tabCheatBtn == null) return;
        if (activeTab == TAB_IME) {
            tabImeBtn.setBackground(makeRoundedBg(Color.rgb(59, 158, 255), Color.TRANSPARENT, 8));
            tabImeBtn.setTextColor(Color.WHITE);
            tabCheatBtn.setBackground(makeRoundedBg(Color.argb(200, 30, 41, 59), Color.argb(110, 148, 163, 184), 8));
            tabCheatBtn.setTextColor(Color.rgb(203, 213, 225));
        } else {
            tabImeBtn.setBackground(makeRoundedBg(Color.argb(200, 30, 41, 59), Color.argb(110, 148, 163, 184), 8));
            tabImeBtn.setTextColor(Color.rgb(203, 213, 225));
            tabCheatBtn.setBackground(makeRoundedBg(Color.rgb(16, 185, 129), Color.TRANSPARENT, 8));
            tabCheatBtn.setTextColor(Color.WHITE);
        }
    }

    private String getModeLabel(int mode) {
        if (mode == MODE_WM_CHAR_POST) return "방식: 창 직접";
        if (mode == MODE_CLIPBOARD_PASTE) return "방식: 붙여넣기";
        return "방식: 키보드";
    }

    private void applyExpandedLayoutParams() {
        if (!isAttached || layoutParams == null || windowManager == null) return;
        DisplayMetrics dm = getScreenMetrics();
        int panelWidth = Math.min(Math.max(dp(300), dm.widthPixels - dp(20)), dp(580));

        layoutParams.width = panelWidth;
        layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
        layoutParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        layoutParams.x = 0;
        layoutParams.y = dp(8);
        layoutParams.flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
        layoutParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
            | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING;

        try {
            windowManager.updateViewLayout(rootContainer, layoutParams);
        } catch (Throwable ignored) {
            // Ignore transient window update error
        }
    }

    private void applyCollapsedLayoutParams() {
        if (!isAttached || layoutParams == null || windowManager == null) return;
        layoutParams.width = WindowManager.LayoutParams.WRAP_CONTENT;
        layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
        layoutParams.gravity = Gravity.TOP | Gravity.START;
        layoutParams.x = bubbleX;
        layoutParams.y = bubbleY;
        layoutParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
        layoutParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED;

        try {
            windowManager.updateViewLayout(rootContainer, layoutParams);
        } catch (Throwable ignored) {
            // Ignore transient window update error
        }
    }

    private void focusAndShowKeyboard(EditText target) {
        if (target == null) return;
        mainHandler.postDelayed(() -> {
            if (!isAttached || !isExpanded || target == null) return;
            target.requestFocus();
            target.setSelection(target.getText().length());
            try {
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.showSoftInput(target, InputMethodManager.SHOW_IMPLICIT);
                }
            } catch (Throwable ignored) {
                // Ignore IME show failure
            }
        }, 65);
    }

    private void expandOverlay() {
        if (!isAttached || isExpanded) return;
        isExpanded = true;
        bubbleView.setVisibility(View.GONE);
        expandedPanel.setVisibility(View.VISIBLE);
        applyExpandedLayoutParams();
        updateCheatScrollHeight();
        refreshBridgeStatusBadge();

        if (activeTab == TAB_IME) {
            focusAndShowKeyboard(inputEditText);
        } else if (procList.isEmpty() && !cheatBusy) {
            sendCheatCommand("procs", null, null, null, null);
        }
    }

    private void collapseOverlay() {
        if (!isAttached || !isExpanded) return;
        isExpanded = false;
        hideSoftKeyboard();
        expandedPanel.setVisibility(View.GONE);
        bubbleView.setVisibility(View.VISIBLE);
        updateBubbleAppearance();
        applyCollapsedLayoutParams();
    }

    private void hideSoftKeyboard() {
        View focusView = expandedPanel != null ? expandedPanel.findFocus() : inputEditText;
        if (focusView == null) focusView = inputEditText;
        if (focusView == null) return;
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(focusView.getWindowToken(), 0);
            }
        } catch (Throwable ignored) {
            // Ignore
        }
        focusView.clearFocus();
    }

    /* ---------------- Bridge Heartbeat Status ---------------- */

    private void refreshBridgeStatusBadge() {
        final File targetDir = imeDir != null ? imeDir : resolveDefaultImeDir();
        IO_EXECUTOR.execute(() -> {
            File statusFile = new File(targetDir, "bridge_status.txt");
            boolean alive = false;
            String gameName = "";
            String arch = "";
            if (statusFile.isFile()) {
                long ageMs = System.currentTimeMillis() - statusFile.lastModified();
                if (ageMs >= -5000L && ageMs <= 8000L) {
                    alive = true;
                    String content = readUtf8FileQuietly(statusFile);
                    for (String line : content.split("\n")) {
                        String trimmed = line.trim();
                        if (trimmed.startsWith("game=")) {
                            gameName = trimmed.substring(5).trim();
                        } else if (trimmed.startsWith("arch=")) {
                            arch = trimmed.substring(5).trim();
                        }
                    }
                }
            }
            final boolean isAlive = alive;
            final String label;
            if (isAlive) {
                if (!gameName.isEmpty()) {
                    label = "● 연결(" + gameName + ")";
                } else if (!arch.isEmpty()) {
                    label = "● 브리지(" + arch + "bit)";
                } else {
                    label = "● 브리지 연결됨";
                }
            } else {
                label = "● 브리지 대기중";
            }
            mainHandler.post(() -> {
                if (bridgeStatusChip != null) {
                    bridgeStatusChip.setText(label);
                    bridgeStatusChip.setTextColor(
                        isAlive ? Color.rgb(110, 231, 183) : Color.rgb(251, 191, 36)
                    );
                }
            });
        });
    }

    /* ---------------- Tab 1: IME Payload Queue ---------------- */

    private void submitCurrentText(boolean sendEnterAfter) {
        if (inputEditText == null) return;
        String text = inputEditText.getText() != null ? inputEditText.getText().toString() : "";
        inputEditText.setText("");
        collapseOverlay();

        if (text.isEmpty() && !sendEnterAfter) {
            return;
        }
        int flags = sendEnterAfter ? FLAG_SEND_ENTER : 0;
        enqueueImePayload(inputMode, flags, 0, 110, text);
    }

    private void enqueueImePayload(int mode, int flags, int backspaceCount, int delayMs, String text) {
        final File targetDir = imeDir != null ? imeDir : resolveDefaultImeDir();
        final String safeText = text != null ? text : "";
        final int clampedMode = Math.max(0, Math.min(2, mode));
        final int clampedFlags = flags & 0xFF;
        final int clampedBs = Math.max(0, Math.min(255, backspaceCount));
        final int clampedDelay = Math.max(0, Math.min(255, delayMs));

        IO_EXECUTOR.execute(() -> {
            try {
                if (!targetDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetDir.mkdirs();
                }
                byte[] utf16 = safeText.isEmpty()
                    ? new byte[0]
                    : safeText.getBytes(StandardCharsets.UTF_16LE);

                byte[] tokBytes = ipcSessionToken != null
                    ? ipcSessionToken.getBytes(StandardCharsets.US_ASCII)
                    : new byte[0];
                if (tokBytes.length == 32) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream(40 + utf16.length);
                    baos.write('K');
                    baos.write('I');
                    baos.write('M');
                    baos.write('2');
                    baos.write(clampedMode);
                    baos.write(clampedFlags);
                    baos.write(clampedBs);
                    baos.write(clampedDelay);
                    baos.write(tokBytes);
                    if (utf16.length > 0) {
                        baos.write(utf16);
                    }
                    long ts = System.currentTimeMillis();
                    int seq = MSG_SEQ.incrementAndGet() % 10000;
                    String baseName = String.format(Locale.US, "msg_%013d_%04d", ts, seq);
                    File tmpFile = new File(targetDir, baseName + ".tmp");
                    File finalFile = new File(targetDir, baseName + ".bin");

                    writeFileAtomically(tmpFile, finalFile, baos.toByteArray());
                    return;
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream(8 + utf16.length);
                baos.write('K');
                baos.write('I');
                baos.write('M');
                baos.write('1');
                baos.write(clampedMode);
                baos.write(clampedFlags);
                baos.write(clampedBs);
                baos.write(clampedDelay);
                if (utf16.length > 0) {
                    baos.write(utf16);
                }

                long ts = System.currentTimeMillis();
                int seq = MSG_SEQ.incrementAndGet() % 10000;
                String baseName = String.format(Locale.US, "msg_%013d_%04d", ts, seq);
                File tmpFile = new File(targetDir, baseName + ".tmp");
                File finalFile = new File(targetDir, baseName + ".bin");

                writeFileAtomically(tmpFile, finalFile, baos.toByteArray());
            } catch (Throwable ignored) {
                // Ignore transient external storage write failures
            }
        });
    }

    /* ---------------- Tab 2: Realtime Memory Cheat IPC ---------------- */

    private void cycleOrRefreshProcess() {
        if (procList.size() <= 1) {
            sendCheatCommand("procs", null, null, null, null);
            return;
        }
        int curIdx = -1;
        for (int i = 0; i < procList.size(); i++) {
            if (procList.get(i).pid == selectedPid) {
                curIdx = i;
                break;
            }
        }
        int nextIdx = (curIdx + 1) % procList.size();
        ProcItem next = procList.get(nextIdx);
        selectedPid = next.pid;
        selectedProcName = next.name;
        updateProcLabel();
        sendCheatCommand("procs", null, null, null, null);
    }

    private void updateProcLabel() {
        if (procSelectBtn == null) return;
        if (selectedPid > 0 && !selectedProcName.isEmpty()) {
            procSelectBtn.setText("대상: " + selectedProcName);
        } else {
            procSelectBtn.setText("대상: 자동 탐지");
        }
    }

    private void runFirstScan() {
        if (cheatValInput == null) return;
        String val = cheatValInput.getText() != null ? cheatValInput.getText().toString().trim() : "";
        if (val.isEmpty()) {
            setCheatStatus("스캔할 숫자를 먼저 입력해 주세요.");
            return;
        }
        hideSoftKeyboard();
        hideInlineEditRow();
        sendCheatCommand("scan_first", "eq", val, null, null);
    }

    private void runExactNextScan() {
        if (cheatValInput == null) return;
        String val = cheatValInput.getText() != null ? cheatValInput.getText().toString().trim() : "";
        if (val.isEmpty()) {
            setCheatStatus("재검색할 숫자를 입력하거나 ▲증가/▼감소 버튼을 눌러 주세요.");
            return;
        }
        hideSoftKeyboard();
        hideInlineEditRow();
        sendCheatCommand("scan_next", "eq", val, null, null);
    }

    private void showInlineEditRow(boolean batch, String addrHex, String valType, String currentVal) {
        editBatchMode = batch;
        editTargetAddrHex = addrHex != null ? addrHex : "";
        editTargetValType = valType != null ? valType : "i32";
        if (cheatEditLabel != null) {
            if (batch) {
                cheatEditLabel.setText("전체(" + Math.min(totalHitCount, 64) + "개):");
            } else {
                String shortAddr = editTargetAddrHex.length() > 6
                    ? ".." + editTargetAddrHex.substring(editTargetAddrHex.length() - 6)
                    : editTargetAddrHex;
                cheatEditLabel.setText(shortAddr + "[" + editTargetValType.toUpperCase(Locale.US) + "]");
            }
        }
        if (cheatEditInput != null) {
            cheatEditInput.setText(currentVal != null ? currentVal : "");
        }
        if (cheatEditRow != null) {
            cheatEditRow.setVisibility(View.VISIBLE);
        }
        focusAndShowKeyboard(cheatEditInput);
    }

    private void hideInlineEditRow() {
        if (cheatEditRow != null) {
            cheatEditRow.setVisibility(View.GONE);
        }
    }

    private void applyInlineEdit(boolean andFreeze) {
        if (cheatEditInput == null) return;
        String newVal = cheatEditInput.getText() != null ? cheatEditInput.getText().toString().trim() : "";
        if (newVal.isEmpty()) {
            setCheatStatus("적용할 새 숫자를 입력해 주세요.");
            return;
        }
        hideSoftKeyboard();
        hideInlineEditRow();
        if (editBatchMode) {
            sendCheatCommand("write_all", null, newVal, null, null);
        } else if (andFreeze) {
            sendCheatCommand("freeze", null, newVal, editTargetAddrHex, editTargetValType);
        } else {
            sendCheatCommand("write", null, newVal, editTargetAddrHex, editTargetValType);
        }
    }

    private void setCheatStatus(String msg) {
        if (cheatStatusText != null) {
            cheatStatusText.setText(msg);
        }
    }

    private void sendCheatCommand(String cmd, String op, String val, String addrHex, String valType) {
        if (cheatBusy) {
            setCheatStatus("이전 작업 처리 중입니다...");
            return;
        }
        cheatBusy = true;
        if ("scan_first".equals(cmd) || "scan_next".equals(cmd)) {
            setCheatStatus("메모리 스캔 중... 잠시만 기다려 주세요");
        } else {
            setCheatStatus("브리지 통신 중...");
        }

        final int seq = CHEAT_SEQ.incrementAndGet();
        final long pidToSend = selectedPid;
        final String scanType = CHEAT_TYPES[cheatTypeIndex];
        final File targetDir = imeDir != null ? imeDir : resolveDefaultImeDir();

        CHEAT_EXECUTOR.execute(() -> {
            try {
                if (!targetDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetDir.mkdirs();
                }

                StringBuilder sb = new StringBuilder();
                sb.append("seq=").append(seq).append('\n');
                if (ipcSessionToken != null && !ipcSessionToken.isEmpty()) {
                    sb.append("token=").append(ipcSessionToken).append('\n');
                }
                sb.append("cmd=").append(cmd).append('\n');
                sb.append("pid=").append(pidToSend).append('\n');
                sb.append("type=").append(scanType).append('\n');
                if (op != null && !op.isEmpty()) sb.append("op=").append(op).append('\n');
                if (val != null && !val.isEmpty()) sb.append("val=").append(val).append('\n');
                if (addrHex != null && !addrHex.isEmpty()) sb.append("addr=").append(addrHex).append('\n');
                if (valType != null && !valType.isEmpty()) sb.append("valtype=").append(valType).append('\n');

                File tmpCmd = new File(targetDir, "cheat_cmd.tmp");
                File finalCmd = new File(targetDir, "cheat_cmd.bin");
                writeFileAtomically(tmpCmd, finalCmd, sb.toString().getBytes(StandardCharsets.UTF_8));

                File resFile = new File(targetDir, "cheat_res.txt");
                String expectedPrefix = "seq=" + seq;
                long deadline = System.currentTimeMillis() + 18000L;
                String matchedBody = null;

                while (System.currentTimeMillis() < deadline) {
                    if (resFile.isFile()) {
                        String body = readUtf8FileQuietly(resFile);
                        if (body.startsWith(expectedPrefix + "\n") || body.startsWith(expectedPrefix + "\r")) {
                            matchedBody = body;
                            break;
                        }
                    }
                    try {
                        Thread.sleep(75);
                    } catch (InterruptedException ie) {
                        break;
                    }
                }

                final String finalBody = matchedBody;
                mainHandler.post(() -> {
                    cheatBusy = false;
                    if (finalBody == null) {
                        setCheatStatus("브리지 응답 없음 · GameNative에서 kora_launch.bat 또는 kora_ime_bridge64.exe를 실행해 주세요.");
                        refreshBridgeStatusBadge();
                    } else {
                        applyCheatResponse(finalBody);
                    }
                });
            } catch (Throwable err) {
                mainHandler.post(() -> {
                    cheatBusy = false;
                    setCheatStatus("통신 오류: " + err.getMessage());
                });
            }
        });
    }

    private void applyCheatResponse(String body) {
        String msg = "";
        long pid = 0L;
        boolean hasPid = false;
        String procName = "";
        long total = totalHitCount;
        List<ProcItem> newProcs = new ArrayList<>();
        List<HitItem> newHits = new ArrayList<>();
        List<FreezeItem> newFreezes = new ArrayList<>();
        boolean hasProcRows = false;

        for (String rawLine : body.split("\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("msg=")) {
                msg = line.substring(4);
            } else if (line.startsWith("pid=")) {
                hasPid = true;
                try { pid = Long.parseLong(line.substring(4).trim()); } catch (Throwable ignored) {}
            } else if (line.startsWith("proc=")) {
                procName = line.substring(5).trim();
            } else if (line.startsWith("total=")) {
                try { total = Long.parseLong(line.substring(6).trim()); } catch (Throwable ignored) {}
            } else if (line.startsWith("P|")) {
                hasProcRows = true;
                String[] parts = line.split("\\|", 3);
                if (parts.length >= 3) {
                    try {
                        newProcs.add(new ProcItem(Long.parseLong(parts[1]), parts[2]));
                    } catch (Throwable ignored) {}
                }
            } else if (line.startsWith("H|")) {
                String[] parts = line.split("\\|", 5);
                if (parts.length >= 5) {
                    newHits.add(new HitItem(parts[1], parts[2], parts[3], "1".equals(parts[4])));
                }
            } else if (line.startsWith("F|")) {
                String[] parts = line.split("\\|", 4);
                if (parts.length >= 4) {
                    newFreezes.add(new FreezeItem(parts[1], parts[2], parts[3]));
                }
            }
        }

        if (pid > 0) {
            selectedPid = pid;
            if (!procName.isEmpty()) selectedProcName = procName;
        } else if (hasPid) {
            selectedPid = 0L;
            selectedProcName = "";
        }
        if (hasProcRows) {
            procList.clear();
            procList.addAll(newProcs);
        }
        totalHitCount = total;
        hitList.clear();
        hitList.addAll(newHits);
        freezeList.clear();
        freezeList.addAll(newFreezes);

        updateProcLabel();
        updateBubbleAppearance();
        refreshBridgeStatusBadge();

        if (cheatNextBtn != null) {
            cheatNextBtn.setAlpha(totalHitCount > 0 ? 1.0f : 0.45f);
        }
        if (cheatBatchBtn != null) {
            cheatBatchBtn.setVisibility(totalHitCount > 0 && totalHitCount <= 64 ? View.VISIBLE : View.GONE);
        }

        String suffix = freezeList.isEmpty() ? "" : (" · 고정 " + freezeList.size() + "개");
        setCheatStatus((msg.isEmpty() ? ("결과 " + totalHitCount + "개") : msg) + suffix);

        rebuildCheatListUi();
    }

    private void rebuildCheatListUi() {
        if (cheatListContainer == null || cheatListScroll == null) return;
        cheatListContainer.removeAllViews();

        if (freezeList.isEmpty() && hitList.isEmpty()) {
            cheatListScroll.setVisibility(View.GONE);
            return;
        }
        cheatListScroll.setVisibility(View.VISIBLE);

        // 1. Pinned active frozen values
        for (FreezeItem fi : freezeList) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(7), dp(4), dp(7), dp(4));
            row.setBackground(makeRoundedBg(
                Color.argb(180, 6, 78, 59),
                Color.argb(160, 16, 185, 129),
                8
            ));
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            );
            rowLp.bottomMargin = dp(3);

            String shortAddr = fi.addrHex.length() > 8
                ? ".." + fi.addrHex.substring(fi.addrHex.length() - 8)
                : fi.addrHex;
            TextView info = new TextView(this);
            info.setText("고정 [" + fi.valType.toUpperCase(Locale.US) + "] " + shortAddr + " = " + fi.valStr);
            info.setTextColor(Color.rgb(209, 250, 229));
            info.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            info.setSingleLine(true);
            info.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(info, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

            row.addView(makeActionButton(
                "수정",
                Color.argb(210, 30, 41, 59),
                Color.TRANSPARENT,
                Color.WHITE,
                10, 7, 3,
                v -> showInlineEditRow(false, fi.addrHex, fi.valType, fi.valStr)
            ), wrapMarginEnd(4));

            row.addView(makeActionButton(
                "해제",
                Color.argb(200, 127, 29, 29),
                Color.TRANSPARENT,
                Color.rgb(254, 226, 226),
                10, 7, 3,
                v -> sendCheatCommand("unfreeze", null, "", fi.addrHex, fi.valType)
            ));

            cheatListContainer.addView(row, rowLp);
        }

        // 2. Live scan results (top 40)
        for (HitItem hi : hitList) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(7), dp(4), dp(7), dp(4));
            row.setBackground(makeRoundedBg(
                Color.argb(200, 22, 33, 52),
                Color.argb(80, 148, 163, 184),
                8
            ));
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            );
            rowLp.bottomMargin = dp(3);

            String shortAddr = hi.addrHex.length() > 8
                ? ".." + hi.addrHex.substring(hi.addrHex.length() - 8)
                : hi.addrHex;
            TextView info = new TextView(this);
            info.setText("[" + hi.valType.toUpperCase(Locale.US) + "] " + shortAddr + "  =  " + hi.valStr);
            info.setTextColor(Color.WHITE);
            info.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            info.setSingleLine(true);
            info.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(info, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

            row.addView(makeActionButton(
                "수정",
                Color.rgb(59, 158, 255),
                Color.TRANSPARENT,
                Color.WHITE,
                10, 7, 3,
                v -> showInlineEditRow(false, hi.addrHex, hi.valType, hi.valStr)
            ), wrapMarginEnd(4));

            row.addView(makeActionButton(
                hi.frozen ? "해제" : "고정",
                hi.frozen ? Color.argb(200, 127, 29, 29) : Color.argb(210, 16, 185, 129),
                Color.TRANSPARENT,
                Color.WHITE,
                10, 7, 3,
                v -> {
                    if (hi.frozen) {
                        sendCheatCommand("unfreeze", null, "", hi.addrHex, hi.valType);
                    } else {
                        sendCheatCommand("freeze", null, hi.valStr, hi.addrHex, hi.valType);
                    }
                }
            ));

            cheatListContainer.addView(row, rowLp);
        }
    }

    /* ---------------- File IO Utilities ---------------- */

    private static void writeFileAtomically(File tmpFile, File finalFile, byte[] data) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(tmpFile, false)) {
            fos.write(data);
            fos.flush();
        }
        if (!tmpFile.renameTo(finalFile)) {
            try (FileOutputStream fos = new FileOutputStream(finalFile, false)) {
                fos.write(data);
                fos.flush();
            }
            //noinspection ResultOfMethodCallIgnored
            tmpFile.delete();
        }
    }

    private static String readUtf8FileQuietly(File file) {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) > 0) {
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return "";
        }
    }

    private void removeOverlayQuietly() {
        if (!isAttached || windowManager == null || rootContainer == null) return;
        isAttached = false;
        isExpanded = false;
        try {
            hideSoftKeyboard();
        } catch (Throwable ignored) {
            // Ignore
        }
        try {
            windowManager.removeView(rootContainer);
        } catch (Throwable ignored) {
            // Ignore
        }
        rootContainer = null;
        bubbleView = null;
        expandedPanel = null;
        inputEditText = null;
        modeButton = null;
        tabImeBtn = null;
        tabCheatBtn = null;
        bridgeStatusChip = null;
        imeTabContainer = null;
        cheatTabContainer = null;
        procSelectBtn = null;
        cheatTypeBtn = null;
        cheatValInput = null;
        cheatNextBtn = null;
        cheatBatchBtn = null;
        cheatStatusText = null;
        cheatEditRow = null;
        cheatEditLabel = null;
        cheatEditInput = null;
        cheatListScroll = null;
        cheatListContainer = null;
    }
}

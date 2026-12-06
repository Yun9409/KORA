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
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Floating Korean IME overlay service displayed over Winlator / PC games.
 * Captures native Android IME input (Samsung Keyboard / Gboard Korean composition)
 * and queues UTF-16LE payloads to Download/.KoraGames/ime/msg_*.bin for kora_ime_bridge.exe.
 */
public class KoraPcImeOverlayService extends Service {
    public static final String ACTION_START = "com.korastudio.app.action.START_PC_IME_OVERLAY";
    public static final String ACTION_STOP = "com.korastudio.app.action.STOP_PC_IME_OVERLAY";
    public static final String EXTRA_IME_DIR = "imeDir";

    private static final String PREFS_NAME = "kora_pc_ime_overlay_prefs";
    private static final String KEY_INPUT_MODE = "input_mode";
    private static final String KEY_BUBBLE_X_FRAC = "bubble_x_frac";
    private static final String KEY_BUBBLE_Y_FRAC = "bubble_y_frac";

    private static final int MODE_UNICODE_SENDINPUT = 0;
    private static final int MODE_CLIPBOARD_PASTE = 1;
    private static final int MODE_WM_CHAR_POST = 2;

    private static final int FLAG_SEND_ENTER = 0x01;

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicInteger MSG_SEQ = new AtomicInteger(0);

    private WindowManager windowManager;
    private Handler mainHandler;
    private SharedPreferences prefs;

    private FrameLayout rootContainer;
    private TextView bubbleView;
    private LinearLayout expandedPanel;
    private EditText inputEditText;
    private TextView modeButton;
    private WindowManager.LayoutParams layoutParams;

    private boolean isAttached = false;
    private boolean isExpanded = false;
    private int inputMode = MODE_UNICODE_SENDINPUT;
    private File imeDir;

    private int bubbleX = 24;
    private int bubbleY = 120;

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        mainHandler = new Handler(Looper.getMainLooper());
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        inputMode = prefs.getInt(KEY_INPUT_MODE, MODE_UNICODE_SENDINPUT);
        if (inputMode < 0 || inputMode > MODE_WM_CHAR_POST) {
            inputMode = MODE_UNICODE_SENDINPUT;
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
            } else {
                restoreBubblePositionForCurrentScreen();
                applyCollapsedLayoutParams();
            }
        });
    }

    @Override
    public void onDestroy() {
        removeOverlayQuietly();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private File resolveDefaultImeDir() {
        File dl = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File dir = new File(new File(dl, ".KoraGames"), "ime");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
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

    private TextView buildBubbleView() {
        int size = dp(46);
        TextView tv = new TextView(this);
        tv.setText("한");
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setGravity(Gravity.CENTER);
        tv.setContentDescription("한국어 입력 열기");

        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.argb(215, 15, 23, 42));
        bg.setStroke(dp(2), Color.argb(215, 59, 158, 255));
        tv.setBackground(bg);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(size, size);
        tv.setLayoutParams(lp);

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
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(10), dp(7), dp(10), dp(7));
        btn.setBackground(makeRoundedBg(fillColor, strokeColor, 9));
        btn.setSingleLine(true);
        btn.setOnClickListener(onClick);
        return btn;
    }

    private LinearLayout buildExpandedPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(10), dp(8), dp(10), dp(8));
        panel.setBackground(makeRoundedBg(
            Color.argb(238, 11, 18, 32),
            Color.argb(170, 59, 158, 255),
            14
        ));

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
        LinearLayout.LayoutParams sendLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        sendLp.setMarginEnd(dp(5));
        topRow.addView(sendBtn, sendLp);

        TextView sendEnterBtn = makeActionButton(
            "전송↵",
            Color.rgb(59, 158, 255),
            Color.TRANSPARENT,
            Color.WHITE,
            v -> submitCurrentText(true)
        );
        topRow.addView(sendEnterBtn);

        panel.addView(topRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // Row 2: Direct Game Backspace / Enter / Mode switcher / Collapse / Close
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
            v -> enqueuePayload(inputMode, 0, 1, 0, "")
        );
        LinearLayout.LayoutParams chipLp1 = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        chipLp1.setMarginEnd(dp(5));
        utilRow.addView(bsBtn, chipLp1);

        TextView enterBtn = makeActionButton(
            "게임 ↵",
            Color.argb(210, 30, 41, 59),
            Color.argb(110, 100, 116, 139),
            Color.rgb(226, 232, 240),
            v -> enqueuePayload(inputMode, FLAG_SEND_ENTER, 0, 0, "")
        );
        LinearLayout.LayoutParams chipLp2 = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        chipLp2.setMarginEnd(dp(5));
        utilRow.addView(enterBtn, chipLp2);

        modeButton = makeActionButton(
            getModeLabel(inputMode),
            Color.argb(180, 14, 116, 144),
            Color.argb(160, 56, 189, 248),
            Color.rgb(224, 242, 254),
            v -> {
                inputMode = (inputMode + 1) % 3;
                prefs.edit().putInt(KEY_INPUT_MODE, inputMode).apply();
                modeButton.setText(getModeLabel(inputMode));
            }
        );
        LinearLayout.LayoutParams chipLp3 = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        chipLp3.setMarginEnd(dp(5));
        utilRow.addView(modeButton, chipLp3);

        View spacer = new View(this);
        utilRow.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        TextView collapseBtn = makeActionButton(
            "접기",
            Color.argb(200, 30, 41, 59),
            Color.argb(100, 148, 163, 184),
            Color.rgb(203, 213, 225),
            v -> collapseOverlay()
        );
        LinearLayout.LayoutParams collapseLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        collapseLp.setMarginEnd(dp(5));
        utilRow.addView(collapseBtn, collapseLp);

        TextView closeBtn = makeActionButton(
            "×",
            Color.argb(200, 127, 29, 29),
            Color.argb(150, 248, 113, 113),
            Color.rgb(254, 226, 226),
            v -> stopSelf()
        );
        utilRow.addView(closeBtn);

        panel.addView(utilRow, utilRowLp);
        return panel;
    }

    private String getModeLabel(int mode) {
        if (mode == MODE_CLIPBOARD_PASTE) return "방식: 붙여넣기";
        if (mode == MODE_WM_CHAR_POST) return "방식: 창 직접";
        return "방식: 직접 입력";
    }

    private void applyExpandedLayoutParams() {
        if (!isAttached || layoutParams == null || windowManager == null) return;
        DisplayMetrics dm = getScreenMetrics();
        int panelWidth = Math.min(Math.max(dp(280), dm.widthPixels - dp(24)), dp(560));

        layoutParams.width = panelWidth;
        layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
        layoutParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        layoutParams.x = 0;
        layoutParams.y = dp(10);
        layoutParams.flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
        layoutParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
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

    private void expandOverlay() {
        if (!isAttached || isExpanded) return;
        isExpanded = true;
        bubbleView.setVisibility(View.GONE);
        expandedPanel.setVisibility(View.VISIBLE);
        applyExpandedLayoutParams();

        mainHandler.postDelayed(() -> {
            if (!isAttached || !isExpanded || inputEditText == null) return;
            inputEditText.requestFocus();
            inputEditText.setSelection(inputEditText.getText().length());
            try {
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.showSoftInput(inputEditText, InputMethodManager.SHOW_IMPLICIT);
                }
            } catch (Throwable ignored) {
                // Ignore IME show failure
            }
        }, 65);
    }

    private void collapseOverlay() {
        if (!isAttached || !isExpanded) return;
        isExpanded = false;
        hideSoftKeyboard();
        expandedPanel.setVisibility(View.GONE);
        bubbleView.setVisibility(View.VISIBLE);
        applyCollapsedLayoutParams();
    }

    private void hideSoftKeyboard() {
        if (inputEditText == null) return;
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(inputEditText.getWindowToken(), 0);
            }
        } catch (Throwable ignored) {
            // Ignore
        }
        inputEditText.clearFocus();
    }

    private void submitCurrentText(boolean sendEnterAfter) {
        if (inputEditText == null) return;
        String text = inputEditText.getText() != null ? inputEditText.getText().toString() : "";
        inputEditText.setText("");
        collapseOverlay();

        if (text.isEmpty() && !sendEnterAfter) {
            return;
        }
        int flags = sendEnterAfter ? FLAG_SEND_ENTER : 0;
        // 110ms delay allows Android soft keyboard dismissal to settle cleanly before Wine injection
        enqueuePayload(inputMode, flags, 0, 110, text);
    }

    private void enqueuePayload(int mode, int flags, int backspaceCount, int delayMs, String text) {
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

                try (FileOutputStream fos = new FileOutputStream(tmpFile, false)) {
                    fos.write(baos.toByteArray());
                    fos.flush();
                }
                if (!tmpFile.renameTo(finalFile)) {
                    try (FileOutputStream fos = new FileOutputStream(finalFile, false)) {
                        fos.write(baos.toByteArray());
                        fos.flush();
                    }
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }
            } catch (Throwable ignored) {
                // Ignore transient external storage write failures
            }
        });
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
    }
}

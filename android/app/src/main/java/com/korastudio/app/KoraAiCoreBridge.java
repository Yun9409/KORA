package com.korastudio.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.genai.common.DownloadCallback;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.common.GenAiException;
import com.google.mlkit.genai.common.StreamingCallback;
import com.google.mlkit.genai.prompt.Candidate;
import com.google.mlkit.genai.prompt.Content;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.GenerativeModel;
import com.google.mlkit.genai.prompt.SystemInstruction;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Thread-safe bridge for Android AICore (Gemini Nano) via ML Kit GenAI Prompt API (`com.google.mlkit:genai-prompt:1.0.0`).
 * Never imports full Guava `Futures`; uses `ListenableFuture.get(timeout, unit)` directly on background threads.
 */
final class KoraAiCoreBridge {

    static final class StatusInfo {
        final String status; // "available" | "downloadable" | "downloading" | "unavailable"
        final String reason;
        final String errorCode;
        final String modelName;
        final String baseModelName;
        final Integer tokenLimit;
        final boolean supportsSystemPrompt;
        final boolean loaded;

        StatusInfo(
            String status,
            String reason,
            String errorCode,
            String modelName,
            String baseModelName,
            Integer tokenLimit,
            boolean supportsSystemPrompt,
            boolean loaded
        ) {
            this.status = status;
            this.reason = reason;
            this.errorCode = errorCode;
            this.modelName = modelName;
            this.baseModelName = baseModelName;
            this.tokenLimit = tokenLimit;
            this.supportsSystemPrompt = supportsSystemPrompt;
            this.loaded = loaded;
        }
    }

    static final class GenerateResult {
        final String text;
        final String thinking;
        final String modelName;

        GenerateResult(String text, String thinking, String modelName) {
            this.text = text;
            this.thinking = thinking;
            this.modelName = modelName;
        }
    }

    static final class AiCoreBridgeException extends Exception {
        final String errorCode;
        final int retryDelaySec;

        AiCoreBridgeException(String errorCode, String message, int retryDelaySec, Throwable cause) {
            super(message, cause);
            this.errorCode = errorCode;
            this.retryDelaySec = retryDelaySec;
        }
    }

    interface DownloadListener {
        void onStarted(long totalBytes);
        void onProgress(long downloadedBytes, long totalBytes, int percent);
        void onCompleted();
        void onFailed(String errorCode, String message);
    }

    interface StreamListener {
        void onDelta(String delta);
        void onThought(String thought);
    }

    private final Object lock = new Object();
    private volatile GenerativeModel model = null;
    private volatile GenerativeModelFutures futures = null;
    private volatile ListenableFuture<GenerateContentResponse> activeGeneration = null;
    private volatile ListenableFuture<Void> activeDownload = null;
    private volatile boolean cancelRequested = false;
    private volatile String cachedModelName = "Gemini Nano";
    private volatile String cachedBaseModelName = null;
    private volatile int cachedTokenLimit = 3584;
    private volatile Integer cachedDetectedTokenLimit = null;
    private volatile Boolean cachedSystemPromptAvailable = null;

    boolean isLoaded() {
        return model != null;
    }

    String getCachedModelName() {
        return cachedModelName;
    }

    int getCachedTokenLimit() {
        return cachedTokenLimit;
    }

    GenerativeModel getOrCreateModel() {
        getOrCreateFutures();
        return this.model;
    }

    List<Integer> getAvailableFeaturesBestEffort() {
        try {
            GenerativeModelFutures f = getOrCreateFutures();
            List<Integer> feats = f.getAvailableFeatures().get(3L, TimeUnit.SECONDS);
            return feats != null ? feats : new ArrayList<>();
        } catch (Throwable ignored) {
            return new ArrayList<>();
        }
    }

    private static final int MAX_SESSION_ID_LENGTH = 120;
    private static final String DEFAULT_SESSION_ID = "kora_sess_default";
    private static final Pattern SAFE_SESSION_ID_PATTERN = Pattern.compile("^[A-Za-z0-9_.-]+$");
    private static final Pattern UNSAFE_SESSION_CHAR_PATTERN = Pattern.compile("[^A-Za-z0-9_.-]+");
    private static final Pattern MULTI_UNDERSCORE_PATTERN = Pattern.compile("_{2,}");
    private static final Pattern EDGE_UNDERSCORE_PATTERN = Pattern.compile("^_+|_+$");
    private static final Pattern TRAILING_UNDERSCORE_PATTERN = Pattern.compile("_+$");
    private static final Pattern HAS_ALNUM_PATTERN = Pattern.compile("[A-Za-z0-9]");

    private static String fnv1a32Hex(String input) {
        byte[] bytes = input.getBytes(StandardCharsets.UTF_8);
        int hash = 0x811c9dc5;
        for (byte b : bytes) {
            hash ^= (b & 0xff);
            hash *= 0x01000193;
        }
        return String.format(Locale.ROOT, "%08x", hash);
    }

    static String sanitizeSessionIdOrNull(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;

        if (
            trimmed.length() <= MAX_SESSION_ID_LENGTH &&
            !".".equals(trimmed) &&
            !"..".equals(trimmed) &&
            SAFE_SESSION_ID_PATTERN.matcher(trimmed).matches()
        ) {
            return trimmed;
        }

        String hashHex = fnv1a32Hex(trimmed);
        String cleaned = UNSAFE_SESSION_CHAR_PATTERN.matcher(trimmed).replaceAll("_");
        cleaned = MULTI_UNDERSCORE_PATTERN.matcher(cleaned).replaceAll("_");
        cleaned = EDGE_UNDERSCORE_PATTERN.matcher(cleaned).replaceAll("");

        int maxBaseLen = MAX_SESSION_ID_LENGTH - 1 - hashHex.length();
        if (cleaned.length() > maxBaseLen) {
            cleaned = cleaned.substring(0, maxBaseLen);
            cleaned = TRAILING_UNDERSCORE_PATTERN.matcher(cleaned).replaceAll("");
        }

        if (
            cleaned.isEmpty() ||
            ".".equals(cleaned) ||
            "..".equals(cleaned) ||
            !HAS_ALNUM_PATTERN.matcher(cleaned).find()
        ) {
            return "kora_sess_" + hashHex;
        }
        return cleaned + "_" + hashHex;
    }

    static String sanitizeSessionId(String raw, String fallback) {
        String safe = sanitizeSessionIdOrNull(raw);
        if (safe != null) return safe;
        String safeFallback = sanitizeSessionIdOrNull(fallback);
        return safeFallback != null ? safeFallback : DEFAULT_SESSION_ID;
    }

    void clearSessionTurnState(String sessionId) {
        String clean = sanitizeSessionIdOrNull(sessionId);
        if (clean == null) return;
        try {
            Generation.INSTANCE.clearSessionTurnCount(clean);
        } catch (Throwable ignored) {
            // ignore
        }
    }

    private GenerativeModelFutures getOrCreateFutures() {
        synchronized (lock) {
            if (futures != null && model != null) {
                return futures;
            }
            GenerativeModel client = Generation.INSTANCE.getClient();
            GenerativeModelFutures clientFutures = GenerativeModelFutures.from(client);
            this.model = client;
            this.futures = clientFutures;
            return clientFutures;
        }
    }

    StatusInfo checkStatus() {
        try {
            GenerativeModelFutures f = getOrCreateFutures();
            Integer rawStatus = f.checkStatus().get(12L, TimeUnit.SECONDS);
            int code = rawStatus != null ? rawStatus : FeatureStatus.UNAVAILABLE;

            if (code == FeatureStatus.AVAILABLE) {
                probeMetadataBestEffort(f);
                return new StatusInfo(
                    "available",
                    "AICore (Gemini Nano) 사용 가능",
                    "",
                    cachedModelName,
                    cachedBaseModelName,
                    cachedDetectedTokenLimit,
                    Boolean.TRUE.equals(cachedSystemPromptAvailable),
                    model != null
                );
            }
            if (code == FeatureStatus.DOWNLOADABLE) {
                return new StatusInfo(
                    "downloadable",
                    "Gemini Nano 온디바이스 모델을 다운로드할 수 있습니다.",
                    "",
                    cachedModelName,
                    cachedBaseModelName,
                    cachedDetectedTokenLimit,
                    Boolean.TRUE.equals(cachedSystemPromptAvailable),
                    model != null
                );
            }
            if (code == FeatureStatus.DOWNLOADING) {
                return new StatusInfo(
                    "downloading",
                    "Android AICore가 Gemini Nano 모델을 다운로드하는 중입니다.",
                    "",
                    cachedModelName,
                    cachedBaseModelName,
                    cachedDetectedTokenLimit,
                    Boolean.TRUE.equals(cachedSystemPromptAvailable),
                    model != null
                );
            }
            return new StatusInfo(
                "unavailable",
                "이 기기에서는 Android AICore (Gemini Nano)를 사용할 수 없습니다.",
                "UNAVAILABLE",
                cachedModelName,
                null,
                null,
                false,
                model != null
            );
        } catch (Throwable t) {
            AiCoreBridgeException mapped = mapException(t, "AICore 상태 확인 실패");
            return new StatusInfo(
                "unavailable",
                mapped.getMessage() != null ? mapped.getMessage() : "AICore 상태를 확인할 수 없습니다.",
                mapped.errorCode,
                cachedModelName,
                null,
                null,
                false,
                model != null
            );
        }
    }

    private void probeMetadataBestEffort(GenerativeModelFutures f) {
        try {
            ListenableFuture<String> baseFuture = f.getBaseModelName();
            String baseName = baseFuture != null ? baseFuture.get(3L, TimeUnit.SECONDS) : null;
            if (baseName != null && !baseName.trim().isEmpty()) {
                String trimmed = baseName.trim();
                cachedBaseModelName = trimmed;
                cachedModelName = trimmed;
            }
        } catch (Throwable ignored) {
            // Keep default label and null baseModelName
        }
        try {
            ListenableFuture<Integer> limitFuture = f.getTokenLimit();
            Integer lim = limitFuture != null ? limitFuture.get(3L, TimeUnit.SECONDS) : null;
            if (lim != null && lim > 0) {
                cachedDetectedTokenLimit = lim;
                if (lim > 256) {
                    cachedTokenLimit = lim;
                }
            }
        } catch (Throwable ignored) {
            // Keep conservative default token limit and null detected tokenLimit
        }
        if (cachedSystemPromptAvailable == null) {
            try {
                Boolean sysOk = f.isSystemPromptAvailable().get(3L, TimeUnit.SECONDS);
                if (sysOk != null) {
                    cachedSystemPromptAvailable = sysOk;
                }
            } catch (Throwable ignored) {
                cachedSystemPromptAvailable = Boolean.FALSE;
            }
        }
    }

    void downloadModel(final DownloadListener listener) throws AiCoreBridgeException {
        GenerativeModelFutures f;
        try {
            f = getOrCreateFutures();
            Integer curStatus = f.checkStatus().get(12L, TimeUnit.SECONDS);
            if (curStatus != null && curStatus == FeatureStatus.AVAILABLE) {
                probeMetadataBestEffort(f);
                listener.onCompleted();
                return;
            }
            if (curStatus != null && curStatus == FeatureStatus.UNAVAILABLE) {
                throw new AiCoreBridgeException(
                    "UNAVAILABLE",
                    "이 기기에서는 Android AICore (Gemini Nano) 다운로드를 지원하지 않습니다.",
                    0,
                    null
                );
            }
        } catch (AiCoreBridgeException e) {
            throw e;
        } catch (Throwable t) {
            throw mapException(t, "AICore 다운로드 준비 실패");
        }

        final long[] totalHolder = new long[] { 0L };
        ListenableFuture<Void> dlFuture = f.download(new DownloadCallback() {
            @Override
            public void onDownloadStarted(long totalBytesToDownload) {
                totalHolder[0] = Math.max(0L, totalBytesToDownload);
                listener.onStarted(totalHolder[0]);
            }

            @Override
            public void onDownloadProgress(long totalBytesDownloaded) {
                long total = totalHolder[0];
                int pct = total > 0L
                    ? (int) Math.max(0L, Math.min(100L, (totalBytesDownloaded * 100L) / total))
                    : 0;
                listener.onProgress(Math.max(0L, totalBytesDownloaded), total, pct);
            }

            @Override
            public void onDownloadCompleted() {
                listener.onCompleted();
            }

            @Override
            public void onDownloadFailed(GenAiException e) {
                AiCoreBridgeException mapped = mapException(e, "Gemini Nano 모델 다운로드 실패");
                listener.onFailed(mapped.errorCode, mapped.getMessage());
            }
        });
        activeDownload = dlFuture;
        try {
            dlFuture.get(15L, TimeUnit.MINUTES);
            probeMetadataBestEffort(f);
        } catch (Throwable t) {
            throw mapException(t, "Gemini Nano 모델 다운로드 중 오류가 발생했습니다");
        } finally {
            if (activeDownload == dlFuture) {
                activeDownload = null;
            }
        }
    }

    void cancelGeneration() {
        cancelRequested = true;
        ListenableFuture<GenerateContentResponse> gen = activeGeneration;
        if (gen != null) {
            try {
                gen.cancel(true);
            } catch (Throwable ignored) {
                // ignore
            }
        }
    }

    boolean unload() {
        cancelRequested = true;
        ListenableFuture<GenerateContentResponse> gen = activeGeneration;
        activeGeneration = null;
        if (gen != null) {
            try {
                gen.cancel(true);
            } catch (Throwable ignored) {
                // ignore
            }
        }
        ListenableFuture<Void> dl = activeDownload;
        activeDownload = null;
        if (dl != null) {
            try {
                dl.cancel(true);
            } catch (Throwable ignored) {
                // ignore
            }
        }
        synchronized (lock) {
            GenerativeModel m = this.model;
            this.model = null;
            this.futures = null;
            this.cancelRequested = false;
            if (m != null) {
                try {
                    m.close();
                } catch (Throwable ignored) {
                    // ignore
                }
                return true;
            }
            return false;
        }
    }

    GenerateResult generateStream(
        String systemInstruction,
        JSArray messagesArr,
        double temperature,
        int topK,
        double topP,
        int seed,
        int maxOutputTokens,
        StreamListener listener
    ) throws AiCoreBridgeException {
        return generateStream(
            systemInstruction,
            messagesArr,
            temperature,
            topK,
            topP,
            seed,
            maxOutputTokens,
            null,
            false,
            false,
            null,
            listener
        );
    }

    GenerateResult generateStream(
        String systemInstruction,
        JSArray messagesArr,
        double temperature,
        int topK,
        double topP,
        int seed,
        int maxOutputTokens,
        String sessionId,
        boolean enableSessionCacheWrite,
        boolean jsonMode,
        String responseJsonSchema,
        StreamListener listener
    ) throws AiCoreBridgeException {
        if (messagesArr == null || messagesArr.length() == 0) {
            throw new AiCoreBridgeException("REQUEST_PROCESSING_ERROR", "전송할 메시지가 비어 있습니다.", 0, null);
        }

        final List<Bitmap> decodedBitmaps = new ArrayList<>();
        try {
            GenerativeModelFutures f = getOrCreateFutures();
            Integer st = f.checkStatus().get(10L, TimeUnit.SECONDS);
            int statusCode = st != null ? st : FeatureStatus.UNAVAILABLE;
            if (statusCode != FeatureStatus.AVAILABLE) {
                String msg = statusCode == FeatureStatus.DOWNLOADABLE
                    ? "Gemini Nano 모델이 아직 다운로드되지 않았습니다. [설정 → 로컬 모델]에서 먼저 다운로드해 주세요."
                    : statusCode == FeatureStatus.DOWNLOADING
                        ? "Gemini Nano 모델이 현재 다운로드 중입니다. 완료 후 다시 시도해 주세요."
                        : "이 기기에서는 Android AICore (Gemini Nano)를 사용할 수 없습니다.";
                throw new AiCoreBridgeException("UNAVAILABLE", msg, 0, null);
            }
            probeMetadataBestEffort(f);

            StringBuilder sysBuilder = new StringBuilder();
            if (systemInstruction != null && !systemInstruction.trim().isEmpty()) {
                sysBuilder.append(systemInstruction.trim());
            }

            List<Content> contents = new ArrayList<>();
            for (int i = 0; i < messagesArr.length(); i++) {
                JSONObject item = messagesArr.optJSONObject(i);
                if (item == null) continue;
                String role = item.optString("role", "user").trim().toLowerCase(Locale.ROOT);
                String text = item.optString("content", "");
                JSONArray imagesArr = item.optJSONArray("images");

                if ("system".equals(role)) {
                    if (text != null && !text.trim().isEmpty()) {
                        if (sysBuilder.length() > 0) sysBuilder.append("\n\n");
                        sysBuilder.append(text.trim());
                    }
                    continue;
                }

                int mappedRole = ("assistant".equals(role) || "model".equals(role))
                    ? Content.Role.MODEL
                    : Content.Role.USER;

                Content.Builder cb = new Content.Builder().role(mappedRole);
                boolean hasAnyPart = false;
                if (imagesArr != null && mappedRole == Content.Role.USER) {
                    for (int j = 0; j < imagesArr.length(); j++) {
                        String rawImg = imagesArr.optString(j, "");
                        Bitmap bmp = decodeDataUrlBitmap(rawImg, 1024);
                        if (bmp != null) {
                            decodedBitmaps.add(bmp);
                            cb.image(bmp);
                            hasAnyPart = true;
                        }
                    }
                }
                if (text != null && !text.isEmpty()) {
                    cb.text(text);
                    hasAnyPart = true;
                }
                if (hasAnyPart) {
                    contents.add(cb.build());
                }
            }

            if (contents.isEmpty()) {
                throw new AiCoreBridgeException("REQUEST_PROCESSING_ERROR", "전송할 대화 내용이 비어 있습니다.", 0, null);
            }

            if (jsonMode || (responseJsonSchema != null && !responseJsonSchema.trim().isEmpty())) {
                String lowerSys = sysBuilder.toString().toLowerCase(Locale.ROOT);
                if (!lowerSys.contains("json")) {
                    if (sysBuilder.length() > 0) sysBuilder.append("\n\n");
                    sysBuilder.append("Respond ONLY with a single valid JSON object. Do not include markdown fences or extra prose.");
                }
                if (responseJsonSchema != null && !responseJsonSchema.trim().isEmpty()) {
                    sysBuilder.append("\nTarget JSON schema: ").append(responseJsonSchema.trim());
                }
            }

            String effectiveSys = sysBuilder.toString().trim();
            boolean useNativeSys = Boolean.TRUE.equals(cachedSystemPromptAvailable);
            if (!effectiveSys.isEmpty() && !useNativeSys) {
                // Fold system instruction into the first USER turn when native SystemInstruction feature is absent
                int firstUserIdx = -1;
                for (int i = 0; i < contents.size(); i++) {
                    if (contents.get(i).getRole() == Content.Role.USER) {
                        firstUserIdx = i;
                        break;
                    }
                }
                String prefix = "[System Instructions]\n" + effectiveSys;
                if (firstUserIdx >= 0) {
                    // Rebuild first user content safely preserving text + images
                    Content orig = contents.get(firstUserIdx);
                    Content.Builder rebuilt = new Content.Builder().role(Content.Role.USER);
                    rebuilt.text(prefix + "\n\n");
                    for (com.google.mlkit.genai.prompt.Part part : orig.getParts()) {
                        rebuilt.addPart(part);
                    }
                    contents.set(firstUserIdx, rebuilt.build());
                } else {
                    contents.add(0, new Content.Builder().role(Content.Role.USER).text(prefix).build());
                }
            }

            GenerateContentRequest.Builder reqBuilder = new GenerateContentRequest.Builder(contents);
            if (!effectiveSys.isEmpty() && useNativeSys) {
                reqBuilder.setSystemInstruction(new SystemInstruction(effectiveSys));
            }
            String safeSessionId = sanitizeSessionIdOrNull(sessionId);
            if (safeSessionId != null) {
                reqBuilder.setSessionId(safeSessionId);
                reqBuilder.setEnableSessionCacheWrite(enableSessionCacheWrite);
            }
            if (temperature >= 0.0) {
                reqBuilder.setTemperature((float) Math.max(0.0, Math.min(2.0, temperature)));
            }
            if (topK > 0) {
                reqBuilder.setTopK(Math.max(1, Math.min(128, topK)));
            }
            if (topP > 0.0 && topP <= 1.0) {
                reqBuilder.setTopP((float) Math.max(0.05, Math.min(1.0, topP)));
            }
            if (seed >= 0) {
                reqBuilder.setSeed(seed);
            }
            if (maxOutputTokens > 0) {
                reqBuilder.setMaxOutputTokens(Math.max(64, Math.min(4096, maxOutputTokens)));
            }
            reqBuilder.setCandidateCount(1);

            cancelRequested = false;
            final StringBuilder streamedText = new StringBuilder();
            final StringBuilder streamedThought = new StringBuilder();

            ListenableFuture<GenerateContentResponse> genFuture = f.generateContent(
                reqBuilder.build(),
                new StreamingCallback() {
                    @Override
                    public void onNewText(String chunk) {
                        if (chunk == null || chunk.isEmpty() || cancelRequested) return;
                        streamedText.append(chunk);
                        if (listener != null) {
                            listener.onDelta(chunk);
                        }
                    }

                    @Override
                    public void onNewThought(String thought) {
                        if (thought == null || thought.isEmpty() || cancelRequested) return;
                        streamedThought.append(thought);
                        if (listener != null) {
                            listener.onThought(thought);
                        }
                    }
                }
            );
            activeGeneration = genFuture;
            try {
                GenerateContentResponse response = genFuture.get(180L, TimeUnit.SECONDS);
                if (cancelRequested) {
                    throw new AiCoreBridgeException("CANCELLED", "AICore 생성이 취소되었습니다.", 0, null);
                }

                String finalText = "";
                if (response != null && response.getCandidates() != null && !response.getCandidates().isEmpty()) {
                    Candidate first = response.getCandidates().get(0);
                    if (first != null && first.getText() != null) {
                        finalText = first.getText();
                    }
                }
                if (finalText.isEmpty()) {
                    finalText = streamedText.toString();
                }

                String finalThought = "";
                if (response != null && response.getThoughtProcess() != null && !response.getThoughtProcess().isEmpty()) {
                    StringBuilder tb = new StringBuilder();
                    for (Candidate tc : response.getThoughtProcess()) {
                        if (tc != null && tc.getText() != null && !tc.getText().isEmpty()) {
                            if (tb.length() > 0) tb.append('\n');
                            tb.append(tc.getText());
                        }
                    }
                    finalThought = tb.toString();
                }
                if (finalThought.isEmpty()) {
                    finalThought = streamedThought.toString();
                }

                return new GenerateResult(finalText, finalThought, cachedModelName);
            } finally {
                if (activeGeneration == genFuture) {
                    activeGeneration = null;
                }
            }
        } catch (AiCoreBridgeException e) {
            throw e;
        } catch (Throwable t) {
            if (cancelRequested) {
                throw new AiCoreBridgeException("CANCELLED", "AICore 생성이 취소되었습니다.", 0, t);
            }
            throw mapException(t, "AICore 생성 중 오류가 발생했습니다");
        } finally {
            for (Bitmap bmp : decodedBitmaps) {
                try {
                    if (bmp != null && !bmp.isRecycled()) {
                        bmp.recycle();
                    }
                } catch (Throwable ignored) {
                    // ignore
                }
            }
        }
    }

    private static Bitmap decodeDataUrlBitmap(String rawDataUrl, int maxSide) {
        if (rawDataUrl == null || rawDataUrl.trim().isEmpty()) return null;
        try {
            String clean = rawDataUrl.trim();
            int commaIdx = clean.indexOf(',');
            if (clean.startsWith("data:") && commaIdx >= 0) {
                clean = clean.substring(commaIdx + 1);
            }
            byte[] raw = Base64.decode(clean, Base64.DEFAULT);
            if (raw == null || raw.length == 0) return null;

            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            int largest = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while ((largest / sample) > maxSide * 2) {
                sample *= 2;
            }
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, decOpts);
            if (bmp == null) return null;

            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (Math.max(w, h) > maxSide) {
                double scale = (double) maxSide / (double) Math.max(w, h);
                int nw = Math.max(1, (int) Math.round(w * scale));
                int nh = Math.max(1, (int) Math.round(h * scale));
                Bitmap scaled = Bitmap.createScaledBitmap(bmp, nw, nh, true);
                if (scaled != bmp) {
                    bmp.recycle();
                }
                return scaled;
            }
            return bmp;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static Throwable unwrapExecutionThrowable(Throwable t) {
        Throwable cur = t;
        int guard = 0;
        while (cur instanceof ExecutionException && cur.getCause() != null && guard++ < 6) {
            cur = cur.getCause();
        }
        return cur;
    }

    static AiCoreBridgeException mapException(Throwable raw, String fallbackPrefix) {
        Throwable t = unwrapExecutionThrowable(raw);
        if (t instanceof AiCoreBridgeException) {
            return (AiCoreBridgeException) t;
        }
        if (t instanceof CancellationException || t instanceof InterruptedException) {
            return new AiCoreBridgeException("CANCELLED", "AICore 생성이 취소되었습니다.", 0, t);
        }
        if (t instanceof TimeoutException) {
            return new AiCoreBridgeException("BUSY", "AICore 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.", 5, t);
        }

        if (t instanceof GenAiException) {
            GenAiException ge = (GenAiException) t;
            int code = ge.getErrorCode();
            Duration delayDur = ge.getRetryDelay();
            int retrySec = delayDur != null ? (int) Math.max(0L, delayDur.getSeconds()) : 0;
            String rawMsg = ge.getMessage() != null ? ge.getMessage() : "";
            String lower = rawMsg.toLowerCase(Locale.ROOT);

            if (code == GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED) {
                return new AiCoreBridgeException(
                    "BACKGROUND_USE_BLOCKED",
                    "AICore는 앱이 포그라운드(화면 활성 상태)일 때만 실행할 수 있습니다.",
                    retrySec,
                    ge
                );
            }
            if (code == GenAiException.ErrorCode.BUSY) {
                return new AiCoreBridgeException(
                    "BUSY",
                    "Android AICore가 현재 다른 요청을 처리 중입니다. 잠시 후 다시 시도해 주세요.",
                    retrySec > 0 ? retrySec : 3,
                    ge
                );
            }
            if (code == GenAiException.ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED) {
                return new AiCoreBridgeException(
                    "PER_APP_BATTERY_USE_QUOTA_EXCEEDED",
                    "앱의 AICore 일시적 배터리 사용 할당량을 초과했습니다." +
                        (retrySec > 0 ? " (" + retrySec + "초 후 재시도 가능)" : ""),
                    retrySec,
                    ge
                );
            }
            if (code == GenAiException.ErrorCode.CANCELLED) {
                return new AiCoreBridgeException("CANCELLED", "AICore 생성이 취소되었습니다.", 0, ge);
            }
            if (
                code == GenAiException.ErrorCode.NOT_AVAILABLE ||
                code == GenAiException.ErrorCode.NOT_SUPPORTED ||
                code == GenAiException.ErrorCode.FEATURE_NOT_FOUND ||
                code == GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE ||
                code == GenAiException.ErrorCode.AICORE_INCOMPATIBLE
            ) {
                return new AiCoreBridgeException(
                    "UNAVAILABLE",
                    "이 기기 또는 현재 Android AICore 버전에서 요청한 기능을 사용할 수 없습니다.",
                    0,
                    ge
                );
            }
            if (
                code == GenAiException.ErrorCode.REQUEST_TOO_LARGE ||
                code == GenAiException.ErrorCode.MAX_TURNS_EXCEEDED
            ) {
                return new AiCoreBridgeException(
                    "REQUEST_TOO_LARGE",
                    "입력이 AICore(Gemini Nano) 최대 토큰 한도를 초과했습니다. 컨텍스트를 줄여 주세요.",
                    0,
                    ge
                );
            }
            if (code == GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE) {
                return new AiCoreBridgeException(
                    "NOT_ENOUGH_DISK_SPACE",
                    "Gemini Nano 모델 다운로드에 필요한 기기 저장 공간이 부족합니다.",
                    0,
                    ge
                );
            }
            if (
                lower.contains("safety") ||
                lower.contains("filter") ||
                lower.contains("policy") ||
                lower.contains("unsafe") ||
                lower.contains("recitation") ||
                lower.contains("blocked") ||
                code == GenAiException.ErrorCode.RESPONSE_PROCESSING_ERROR ||
                code == GenAiException.ErrorCode.RESPONSE_GENERATION_ERROR
            ) {
                String codeTag = (lower.contains("safety") || lower.contains("filter") || lower.contains("unsafe") || lower.contains("policy") || lower.contains("recitation"))
                    ? "SAFETY"
                    : "RESPONSE_ERROR";
                String krMsg = "SAFETY".equals(codeTag)
                    ? "AICore 안전 필터에 의해 응답 생성이 차단되었습니다."
                    : "AICore 응답 처리 중 오류가 발생했습니다" + (rawMsg.isEmpty() ? "." : ": " + rawMsg);
                return new AiCoreBridgeException(codeTag, krMsg, retrySec, ge);
            }
            if (code == GenAiException.ErrorCode.INVALID_INPUT_IMAGE) {
                return new AiCoreBridgeException(
                    "INVALID_INPUT_IMAGE",
                    "AICore가 첨부된 이미지 형식을 처리하지 못했습니다.",
                    0,
                    ge
                );
            }
            return new AiCoreBridgeException(
                "GENAI_" + code,
                fallbackPrefix + (rawMsg.isEmpty() ? " (코드 " + code + ")" : ": " + rawMsg),
                retrySec,
                ge
            );
        }

        String msg = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
        String lower = msg.toLowerCase(Locale.ROOT);
        if (lower.contains("safety") || lower.contains("policy") || lower.contains("unsafe")) {
            return new AiCoreBridgeException("SAFETY", "AICore 안전 필터에 의해 응답이 차단되었습니다.", 0, t);
        }
        if (lower.contains("aicore") && (lower.contains("not found") || lower.contains("unavailable") || lower.contains("not installed"))) {
            return new AiCoreBridgeException("UNAVAILABLE", "Android AICore 서비스를 찾을 수 없습니다.", 0, t);
        }
        return new AiCoreBridgeException("UNKNOWN", fallbackPrefix + ": " + msg, 0, t);
    }
}

package com.korastudio.app;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.Contents;
import com.google.ai.edge.litertlm.Conversation;
import com.google.ai.edge.litertlm.ConversationConfig;
import com.google.ai.edge.litertlm.Engine;
import com.google.ai.edge.litertlm.EngineConfig;
import com.google.ai.edge.litertlm.Message;
import com.google.ai.edge.litertlm.SamplerConfig;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "KoraOnDevice")
public class KoraOnDevicePlugin extends Plugin {
    private static final ExecutorService IO_EXECUTOR = Executors.newCachedThreadPool();

    private static final Set<String> VALID_KV_TYPES = new HashSet<>(Arrays.asList(
        "f32", "f16", "bf16", "q8_0", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"
    ));

    private static final Set<String> VALID_BUILTIN_TEMPLATES = new HashSet<>(Arrays.asList(
        "chatml", "llama3", "gemma", "deepseek3", "mistral-v3", "command-r", "phi3", "phi4", "zephyr", "vicuna"
    ));

    // Embedded llama.cpp process state (.gguf)
    private volatile Process llamaProcess = null;
    private volatile String llamaLoadedModel = "";
    private volatile String llamaLoadedPath = "";
    private volatile int llamaPort = 8080;
    private final Deque<String> llamaLogRing = new ArrayDeque<>();

    // Embedded Google AI Edge LiteRT-LM state (.litertlm / .task)
    private final Object liteRtLock = new Object();
    private volatile Engine liteRtEngine = null;
    private volatile Conversation activeLiteRtConversation = null;
    private volatile String liteRtLoadedModel = "";
    private volatile String liteRtLoadedPath = "";
    private volatile String liteRtActiveBackend = "";

    private File getNativeBinary(String fileName) {
        String libDir = getContext().getApplicationInfo().nativeLibraryDir;
        return new File(libDir, fileName);
    }

    private boolean hasAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.READ_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private int safeInt(PluginCall call, String key, int fallback) {
        Integer v = call.getInt(key, fallback);
        return v != null ? v : fallback;
    }

    private double safeDouble(PluginCall call, String key, double fallback) {
        Double v = call.getDouble(key, fallback);
        return v != null ? v : fallback;
    }

    private boolean safeBool(PluginCall call, String key, boolean fallback) {
        Boolean v = call.getBoolean(key, fallback);
        return v != null ? v : fallback;
    }

    @PluginMethod
    public void getEngineStatus(PluginCall call) {
        File llamaBin = getNativeBinary("libllama_server.so");

        double freeGB = 0;
        double totalGB = 0;
        double freeRamGB = 0;
        double totalRamGB = 0;
        try {
            StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
            long blockSize = stat.getBlockSizeLong();
            freeGB = Math.round(((stat.getAvailableBlocksLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
            totalGB = Math.round(((stat.getBlockCountLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
        } catch (Exception ignored) {
            // Fallback to 0
        }
        try {
            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                freeRamGB = Math.round((mi.availMem / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
                totalRamGB = Math.round((mi.totalMem / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
            }
        } catch (Exception ignored) {
            // Fallback to 0
        }

        boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
        boolean liteRtReady = liteRtEngine != null;

        JSObject ret = new JSObject();
        ret.put("hasLlamaBinary", llamaBin.exists() && llamaBin.canExecute());
        ret.put("hasLiteRtEngine", true);
        ret.put("llamaBinaryPath", llamaBin.getAbsolutePath());
        ret.put("nativeLibDir", getContext().getApplicationInfo().nativeLibraryDir);
        ret.put("hasAllFilesAccess", hasAllFilesAccess());
        ret.put("llamaRunning", llamaAlive);
        ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
        ret.put("llamaLoadedPath", llamaAlive ? llamaLoadedPath : "");
        ret.put("llamaBaseUrl", "http://127.0.0.1:" + llamaPort + "/v1");
        ret.put("liteRtLoaded", liteRtReady);
        ret.put("liteRtLoadedModel", liteRtReady ? liteRtLoadedModel : "");
        ret.put("liteRtLoadedPath", liteRtReady ? liteRtLoadedPath : "");
        ret.put("liteRtBackend", liteRtReady ? liteRtActiveBackend : "");
        ret.put("freeStorageGB", freeGB);
        ret.put("totalStorageGB", totalGB);
        ret.put("freeRamGB", freeRamGB);
        ret.put("totalRamGB", totalRamGB);
        ret.put("cpuCores", Runtime.getRuntime().availableProcessors());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStoragePermission(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity를 찾을 수 없습니다.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (Environment.isExternalStorageManager()) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                activity.startActivity(intent);
            } catch (Exception e) {
                Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                activity.startActivity(fallback);
            }
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", true);
            call.resolve(ret);
        } else {
            activity.requestPermissions(
                new String[] {
                    Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                },
                1001
            );
            JSObject ret = new JSObject();
            ret.put("granted", hasAllFilesAccess());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void scanLocalModels(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                List<File> roots = new ArrayList<>();
                File extRoot = Environment.getExternalStorageDirectory();
                if (extRoot != null && extRoot.exists()) {
                    roots.add(new File(extRoot, "Download"));
                    roots.add(new File(extRoot, "Documents"));
                    roots.add(new File(extRoot, "KoraStudio"));
                    roots.add(new File(extRoot, "Models"));
                    roots.add(new File(extRoot, "models"));
                }
                File appExt = getContext().getExternalFilesDir(null);
                if (appExt != null && appExt.exists()) {
                    roots.add(appExt);
                }

                Set<String> seenPaths = new HashSet<>();
                JSArray filesArr = new JSArray();
                JSArray scannedArr = new JSArray();

                for (File root : roots) {
                    if (root.exists() && root.isDirectory() && root.canRead()) {
                        scannedArr.put(root.getAbsolutePath());
                        scanRecursive(root, 0, 5, seenPaths, filesArr);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("files", filesArr);
                ret.put("scannedRoots", scannedArr);
                ret.put("hasAllFilesAccess", hasAllFilesAccess());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("로컬 LLM 모델 스캔 중 오류: " + e.getMessage());
            }
        });
    }

    private boolean isLikelyNonLlmFile(String lowerName) {
        if (lowerName.endsWith(".litertlm") || lowerName.endsWith(".task")) {
            return false;
        }
        return lowerName.contains("flux") ||
            lowerName.contains("sdxl") ||
            lowerName.contains("sd15") ||
            lowerName.contains("sd3") ||
            lowerName.contains("moss") ||
            lowerName.contains("wan2") ||
            lowerName.contains("wan_2") ||
            lowerName.contains("vae") ||
            lowerName.contains("lora") ||
            lowerName.contains("controlnet") ||
            lowerName.contains("mmproj") ||
            lowerName.contains("clip_") ||
            lowerName.contains("t5xxl") ||
            lowerName.contains("umt5") ||
            lowerName.contains("esrgan") ||
            lowerName.contains("z-image") ||
            lowerName.contains("qwen-image") ||
            lowerName.contains("qwen_image");
    }

    private void scanRecursive(File dir, int depth, int maxDepth, Set<String> seen, JSArray out) {
        if (depth > maxDepth || dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;

        for (File f : children) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                if (name.equalsIgnoreCase("Android") && depth == 0) continue;
                scanRecursive(f, depth + 1, maxDepth, seen, out);
            } else if (f.isFile() && f.length() >= 10L * 1024L * 1024L) {
                String lower = name.toLowerCase(Locale.ROOT);
                boolean isSupportedLlmExt =
                    lower.endsWith(".gguf") ||
                    lower.endsWith(".litertlm") ||
                    lower.endsWith(".task");
                if (isSupportedLlmExt && !isLikelyNonLlmFile(lower)) {
                    String path;
                    try {
                        path = f.getCanonicalPath();
                    } catch (Exception e) {
                        path = f.getAbsolutePath();
                    }
                    if (!seen.add(path)) continue;
                    JSObject obj = new JSObject();
                    obj.put("path", path);
                    obj.put("name", name);
                    obj.put("sizeBytes", f.length());
                    obj.put("folder", f.getParent() != null ? f.getParent() : "");
                    out.put(obj);
                }
            }
        }
    }

    @PluginMethod
    public void pickModelFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickModelFile");
    }

    @ActivityCallback
    private void handlePickModelFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("파일 선택이 취소되었습니다.");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("선택된 파일 URI가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                String displayName = queryDisplayName(getContext(), uri);
                long displaySize = queryDisplaySize(getContext(), uri);
                String directPath = resolveRealPathFromUri(getContext(), uri, displayName);

                if (directPath != null) {
                    File directFile = new File(directPath);
                    if (directFile.exists() && directFile.canRead()) {
                        JSObject ret = new JSObject();
                        ret.put("path", directFile.getAbsolutePath());
                        ret.put("name", directFile.getName());
                        ret.put("sizeBytes", directFile.length());
                        ret.put("copied", false);
                        call.resolve(ret);
                        return;
                    }
                }

                File targetDir = new File(getContext().getExternalFilesDir(null), "imported_models");
                if (!targetDir.exists()) targetDir.mkdirs();
                String safeName = (displayName != null && !displayName.isEmpty())
                    ? displayName.replaceAll("[^a-zA-Z0-9._가-힣-]", "_")
                    : ("model_" + System.currentTimeMillis() + ".gguf");
                File outFile = new File(targetDir, safeName);

                try (
                    InputStream in = getContext().getContentResolver().openInputStream(uri);
                    FileOutputStream out = new FileOutputStream(outFile)
                ) {
                    if (in == null) {
                        call.reject("파일 스트림을 열 수 없습니다. 모든 파일 접근 권한을 허용해 주세요.");
                        return;
                    }
                    byte[] buf = new byte[1024 * 1024];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                    }
                    out.flush();
                }

                JSObject ret = new JSObject();
                ret.put("path", outFile.getAbsolutePath());
                ret.put("name", safeName);
                ret.put("sizeBytes", outFile.length() > 0 ? outFile.length() : displaySize);
                ret.put("copied", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일 경로 확인 실패: " + e.getMessage());
            }
        });
    }

    private String queryDisplayName(Context ctx, Uri uri) {
        try (Cursor cursor = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {
            // ignore
        }
        String last = uri.getLastPathSegment();
        if (last != null && last.contains("/")) {
            last = last.substring(last.lastIndexOf('/') + 1);
        }
        return last;
    }

    private long queryDisplaySize(Context ctx, Uri uri) {
        try (Cursor cursor = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0 && !cursor.isNull(idx)) return cursor.getLong(idx);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return 0L;
    }

    private String resolveRealPathFromUri(Context ctx, Uri uri, String displayName) {
        if ("file".equalsIgnoreCase(uri.getScheme())) {
            return uri.getPath();
        }
        if (DocumentsContract.isDocumentUri(ctx, uri)) {
            String authority = uri.getAuthority();
            String docId = DocumentsContract.getDocumentId(uri);
            if ("com.android.externalstorage.documents".equals(authority) && docId != null) {
                String[] parts = docId.split(":", 2);
                if (parts.length == 2) {
                    if ("primary".equalsIgnoreCase(parts[0])) {
                        return Environment.getExternalStorageDirectory() + "/" + parts[1];
                    }
                    File sdCardPath = new File("/storage/" + parts[0] + "/" + parts[1]);
                    if (sdCardPath.exists()) return sdCardPath.getAbsolutePath();
                }
            } else if ("com.android.providers.downloads.documents".equals(authority) && docId != null) {
                if (docId.startsWith("raw:")) {
                    return docId.substring(4);
                }
                if (displayName != null && !displayName.isEmpty()) {
                    File dlCandidate = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), displayName);
                    if (dlCandidate.exists()) return dlCandidate.getAbsolutePath();
                }
            }
        }
        if (displayName != null && !displayName.isEmpty()) {
            File[] commonDirs = new File[] {
                new File(Environment.getExternalStorageDirectory(), "Download"),
                new File(Environment.getExternalStorageDirectory(), "Download/KoraStudio"),
                new File(Environment.getExternalStorageDirectory(), "KoraStudio"),
                new File(Environment.getExternalStorageDirectory(), "Models"),
                new File(Environment.getExternalStorageDirectory(), "Documents"),
            };
            for (File d : commonDirs) {
                File candidate = new File(d, displayName);
                if (candidate.exists() && candidate.canRead()) {
                    return candidate.getAbsolutePath();
                }
            }
        }
        return null;
    }

    // ==================== 1. Embedded llama.cpp Engine (.gguf) ====================

    @PluginMethod
    public void startLlamaServer(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        int port = safeInt(call, "port", 8080);
        int contextSize = safeInt(call, "contextSize", 8192);
        int defaultThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        int threads = safeInt(call, "threads", defaultThreads);
        int threadsBatch = safeInt(call, "threadsBatch", threads);
        int batchSize = safeInt(call, "batchSize", 2048);
        int ubatchSize = safeInt(call, "ubatchSize", 512);
        int nGpuLayers = safeInt(call, "nGpuLayers", -1);

        String kvCacheTypeK = call.getString("kvCacheTypeK", "q8_0");
        String kvCacheTypeV = call.getString("kvCacheTypeV", "q8_0");
        String flashAttn = call.getString("flashAttn", "auto");
        boolean useMmap = safeBool(call, "useMmap", true);
        boolean useMlock = safeBool(call, "useMlock", false);
        boolean contextShift = safeBool(call, "contextShift", true);
        boolean useJinja = safeBool(call, "useJinja", true);
        String chatTemplateMode = call.getString("chatTemplateMode", "auto");
        String customChatTemplate = call.getString("customChatTemplate", "");
        double ropeFreqBase = safeDouble(call, "ropeFreqBase", 0.0);
        double ropeFreqScale = safeDouble(call, "ropeFreqScale", 0.0);

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("실행할 GGUF 모델 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        File modelFile = new File(modelPath);
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + modelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }
        File llamaBin = getNativeBinary("libllama_server.so");
        if (!llamaBin.exists() || !llamaBin.canExecute()) {
            call.reject("내장 llama.cpp 바이너리(libllama_server.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                // Free LiteRT-LM RAM before loading a GGUF model
                unloadLiteRtInternal();
                stopLlamaInternal();

                llamaPort = port;
                llamaLoadedModel = modelFile.getName();
                llamaLoadedPath = modelFile.getAbsolutePath();
                synchronized (llamaLogRing) {
                    llamaLogRing.clear();
                }

                List<String> cmd = new ArrayList<>();
                cmd.add(llamaBin.getAbsolutePath());
                cmd.add("-m");
                cmd.add(modelFile.getAbsolutePath());
                cmd.add("--host");
                cmd.add("127.0.0.1");
                cmd.add("--port");
                cmd.add(String.valueOf(port));
                cmd.add("-c");
                cmd.add(String.valueOf(Math.max(512, contextSize)));
                cmd.add("-t");
                cmd.add(String.valueOf(Math.max(1, threads)));
                cmd.add("-tb");
                cmd.add(String.valueOf(Math.max(1, threadsBatch)));
                cmd.add("-b");
                cmd.add(String.valueOf(Math.max(64, batchSize)));
                cmd.add("-ub");
                cmd.add(String.valueOf(Math.max(32, Math.min(batchSize, ubatchSize))));
                cmd.add("--parallel");
                cmd.add("1");

                // GPU Offload Layers (-ngl)
                cmd.add("-ngl");
                if (nGpuLayers < 0) {
                    cmd.add("auto");
                } else {
                    cmd.add(String.valueOf(nGpuLayers));
                }

                // KV Cache Quantization (--cache-type-k / --cache-type-v)
                String safeK = (kvCacheTypeK != null && VALID_KV_TYPES.contains(kvCacheTypeK.toLowerCase(Locale.ROOT)))
                    ? kvCacheTypeK.toLowerCase(Locale.ROOT)
                    : "f16";
                String safeV = (kvCacheTypeV != null && VALID_KV_TYPES.contains(kvCacheTypeV.toLowerCase(Locale.ROOT)))
                    ? kvCacheTypeV.toLowerCase(Locale.ROOT)
                    : "f16";
                cmd.add("-ctk");
                cmd.add(safeK);
                cmd.add("-ctv");
                cmd.add(safeV);

                // Flash Attention (--flash-attn auto|on|off)
                String faMode = "auto";
                if ("on".equalsIgnoreCase(flashAttn)) faMode = "on";
                else if ("off".equalsIgnoreCase(flashAttn)) faMode = "off";
                cmd.add("--flash-attn");
                cmd.add(faMode);

                // Memory mapping & locking
                if (!useMmap) {
                    cmd.add("--no-mmap");
                }
                if (useMlock) {
                    cmd.add("--mlock");
                }

                // Context shifting
                cmd.add(contextShift ? "--context-shift" : "--no-context-shift");

                // Jinja chat template engine & custom/preset templates
                if ("custom".equalsIgnoreCase(chatTemplateMode) && customChatTemplate != null && !customChatTemplate.trim().isEmpty()) {
                    cmd.add("--jinja");
                    File tplFile = new File(getContext().getCacheDir(), "kora_custom_template.jinja");
                    try (FileOutputStream fos = new FileOutputStream(tplFile, false)) {
                        fos.write(customChatTemplate.getBytes(StandardCharsets.UTF_8));
                        fos.flush();
                    }
                    cmd.add("--chat-template-file");
                    cmd.add(tplFile.getAbsolutePath());
                } else {
                    cmd.add(useJinja ? "--jinja" : "--no-jinja");
                    if (chatTemplateMode != null && VALID_BUILTIN_TEMPLATES.contains(chatTemplateMode.toLowerCase(Locale.ROOT))) {
                        cmd.add("--chat-template");
                        cmd.add(chatTemplateMode.toLowerCase(Locale.ROOT));
                    }
                }

                // Optional RoPE NTK / Linear scaling
                if (ropeFreqBase > 0.0) {
                    cmd.add("--rope-freq-base");
                    cmd.add(String.valueOf(ropeFreqBase));
                }
                if (ropeFreqScale > 0.0) {
                    cmd.add("--rope-freq-scale");
                    cmd.add(String.valueOf(ropeFreqScale));
                }

                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.redirectErrorStream(true);
                pb.directory(getContext().getCacheDir());
                Process proc = pb.start();
                llamaProcess = proc;

                IO_EXECUTOR.execute(() -> {
                    try (InputStream is = proc.getInputStream()) {
                        byte[] buf = new byte[4096];
                        StringBuilder lineBuf = new StringBuilder();
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            String chunk = new String(buf, 0, n);
                            for (int i = 0; i < chunk.length(); i++) {
                                char c = chunk.charAt(i);
                                if (c == '\n' || c == '\r') {
                                    if (lineBuf.length() > 0) {
                                        pushLlamaLog(lineBuf.toString());
                                        lineBuf.setLength(0);
                                    }
                                } else {
                                    lineBuf.append(c);
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        // stream closed on shutdown
                    }
                });

                // Poll /health until ready (up to 90s for large GGUF)
                long deadline = System.currentTimeMillis() + 90_000L;
                while (System.currentTimeMillis() < deadline) {
                    if (!proc.isAlive()) {
                        String tail = getLlamaLogTail();
                        llamaLoadedModel = "";
                        llamaLoadedPath = "";
                        call.reject("내장 llama.cpp 서버가 종료되었습니다 (exit " + proc.exitValue() + "): " + tail);
                        return;
                    }
                    if (checkLocalHttpOk("http://127.0.0.1:" + port + "/health")) {
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("baseUrl", "http://127.0.0.1:" + port + "/v1");
                        ret.put("modelName", modelFile.getName());
                        ret.put("modelPath", modelFile.getAbsolutePath());
                        ret.put("port", port);
                        call.resolve(ret);
                        return;
                    }
                    Thread.sleep(500);
                }

                call.reject("내장 llama.cpp 모델 로딩 시간 초과 (90초). 로그: " + getLlamaLogTail());
            } catch (Exception e) {
                call.reject("내장 llama.cpp 실행 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void stopLlamaServer(PluginCall call) {
        stopLlamaInternal();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void stopLlamaInternal() {
        Process p = llamaProcess;
        llamaProcess = null;
        llamaLoadedModel = "";
        llamaLoadedPath = "";
        if (p != null) {
            try {
                p.destroy();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && p.isAlive()) {
                    p.destroyForcibly();
                }
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private void pushLlamaLog(String line) {
        synchronized (llamaLogRing) {
            if (llamaLogRing.size() >= 30) llamaLogRing.removeFirst();
            llamaLogRing.addLast(line);
        }
    }

    private String getLlamaLogTail() {
        synchronized (llamaLogRing) {
            StringBuilder sb = new StringBuilder();
            for (String s : llamaLogRing) {
                if (sb.length() > 0) sb.append(" | ");
                sb.append(s);
            }
            String full = sb.toString();
            return full.length() > 360 ? full.substring(full.length() - 360) : full;
        }
    }

    private boolean checkLocalHttpOk(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(1000);
            conn.setReadTimeout(1000);
            return conn.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ==================== 2. Embedded Google AI Edge LiteRT-LM Engine (.litertlm / .task) ====================

    @PluginMethod
    public void loadLiteRtModel(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        String preferredBackend = call.getString("backend", "gpu");
        int maxTokens = safeInt(call, "maxTokens", 8192);
        int defaultThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        int threads = safeInt(call, "threads", defaultThreads);

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("로드할 .litertlm 모델 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        File modelFile = new File(modelPath.trim());
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + modelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            synchronized (liteRtLock) {
                try {
                    stopLlamaInternal();
                    unloadLiteRtInternal();

                    File cacheDir = new File(getContext().getCacheDir(), "litert_cache");
                    if (!cacheDir.exists()) cacheDir.mkdirs();

                    int clampedTokens = Math.max(1024, Math.min(32768, maxTokens));
                    boolean wantGpu = !"cpu".equalsIgnoreCase(preferredBackend);
                    Engine loaded = null;
                    String actualBackend = wantGpu ? "GPU" : "CPU";
                    String gpuError = null;

                    if (wantGpu) {
                        try {
                            EngineConfig gpuCfg = new EngineConfig(
                                modelFile.getAbsolutePath(),
                                new Backend.GPU(),
                                null,
                                null,
                                clampedTokens,
                                null,
                                cacheDir.getAbsolutePath()
                            );
                            Engine gpuEngine = new Engine(gpuCfg);
                            gpuEngine.initialize();
                            loaded = gpuEngine;
                            actualBackend = "GPU";
                        } catch (Throwable gpuEx) {
                            gpuError = gpuEx.getMessage();
                        }
                    }

                    if (loaded == null) {
                        EngineConfig cpuCfg = new EngineConfig(
                            modelFile.getAbsolutePath(),
                            new Backend.CPU(Math.max(1, threads), null),
                            null,
                            null,
                            clampedTokens,
                            null,
                            cacheDir.getAbsolutePath()
                        );
                        Engine cpuEngine = new Engine(cpuCfg);
                        cpuEngine.initialize();
                        loaded = cpuEngine;
                        actualBackend = wantGpu ? "CPU (GPU 폴백)" : "CPU";
                    }

                    liteRtEngine = loaded;
                    liteRtLoadedModel = modelFile.getName();
                    liteRtLoadedPath = modelFile.getAbsolutePath();
                    liteRtActiveBackend = actualBackend;

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("modelName", liteRtLoadedModel);
                    ret.put("modelPath", liteRtLoadedPath);
                    ret.put("backend", actualBackend);
                    if (gpuError != null) {
                        ret.put("fallbackNote", gpuError);
                    }
                    call.resolve(ret);
                } catch (Throwable e) {
                    unloadLiteRtInternal();
                    call.reject("LiteRT-LM 모델 로드 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
                }
            }
        });
    }

    @PluginMethod
    public void unloadLiteRtModel(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            synchronized (liteRtLock) {
                unloadLiteRtInternal();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    private void unloadLiteRtInternal() {
        Engine eng = liteRtEngine;
        liteRtEngine = null;
        liteRtLoadedModel = "";
        liteRtLoadedPath = "";
        liteRtActiveBackend = "";
        if (eng != null) {
            try {
                eng.close();
            } catch (Throwable ignored) {
                // ignore
            }
        }
    }

    @PluginMethod
    public void chatLiteRt(PluginCall call) {
        String systemInstruction = call.getString("systemInstruction", "");
        JSArray messagesArr = call.getArray("messages");
        double temperature = Math.max(0.0, Math.min(2.0, safeDouble(call, "temperature", 0.8)));
        double topP = Math.max(0.05, Math.min(1.0, safeDouble(call, "topP", 0.95)));
        int topK = Math.max(1, safeInt(call, "topK", 40));
        int seed = safeInt(call, "seed", -1);

        if (messagesArr == null || messagesArr.length() == 0) {
            call.reject("전송할 메시지가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            synchronized (liteRtLock) {
                Engine eng = liteRtEngine;
                if (eng == null || !eng.isInitialized()) {
                    call.reject("로드된 LiteRT-LM 모델이 없습니다. 먼저 .litertlm 모델을 선택해 실행하세요.");
                    return;
                }

                try {
                    List<Message> initialMessages = new ArrayList<>();
                    String lastUserText = "";

                    JSONArray rawList = messagesArr;
                    int count = rawList.length();

                    int lastUserIdx = -1;
                    for (int i = count - 1; i >= 0; i--) {
                        JSONObject obj = rawList.optJSONObject(i);
                        if (obj != null && "user".equalsIgnoreCase(obj.optString("role", ""))) {
                            lastUserIdx = i;
                            lastUserText = obj.optString("content", "").trim();
                            break;
                        }
                    }

                    int startIdx = Math.max(0, count - 16);
                    for (int i = startIdx; i < count; i++) {
                        if (i == lastUserIdx) continue;
                        JSONObject obj = rawList.optJSONObject(i);
                        if (obj == null) continue;
                        String role = obj.optString("role", "user").toLowerCase(Locale.ROOT);
                        String content = obj.optString("content", "").trim();
                        if (content.isEmpty()) continue;

                        if ("assistant".equals(role) || "model".equals(role)) {
                            initialMessages.add(Message.Companion.model(content));
                        } else if ("system".equals(role)) {
                            initialMessages.add(Message.Companion.system(content));
                        } else {
                            initialMessages.add(Message.Companion.user(content));
                        }
                    }

                    if (lastUserText.isEmpty()) {
                        lastUserText = "계속 이어서 대답해 주세요.";
                    }

                    Contents sysContents = (systemInstruction != null && !systemInstruction.trim().isEmpty())
                        ? Contents.Companion.of(systemInstruction.trim())
                        : null;

                    int resolvedSeed = seed >= 0 ? seed : (int) (System.currentTimeMillis() & 0x7fffffff);
                    SamplerConfig sampler = new SamplerConfig(topK, topP, temperature, resolvedSeed);
                    ConversationConfig convConfig = new ConversationConfig(
                        sysContents,
                        initialMessages,
                        Collections.emptyList(),
                        sampler
                    );

                    String replyText;
                    try (Conversation conv = eng.createConversation(convConfig)) {
                        activeLiteRtConversation = conv;
                        try {
                            Message reply = conv.sendMessage(lastUserText);
                            replyText = reply != null ? reply.toString().trim() : "";
                        } finally {
                            activeLiteRtConversation = null;
                        }
                    }

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("text", replyText);
                    ret.put("model", liteRtLoadedModel);
                    ret.put("backend", liteRtActiveBackend);
                    call.resolve(ret);
                } catch (Throwable e) {
                    call.reject("LiteRT-LM 추론 오류: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
                }
            }
        });
    }

    @PluginMethod
    public void cancelLiteRtChat(PluginCall call) {
        Conversation conv = activeLiteRtConversation;
        if (conv != null) {
            try {
                conv.cancelProcess();
            } catch (Throwable ignored) {
                // ignore if already finished
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        stopLlamaInternal();
        synchronized (liteRtLock) {
            unloadLiteRtInternal();
        }
        super.handleOnDestroy();
    }
}

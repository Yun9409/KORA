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
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "KoraOnDevice")
public class KoraOnDevicePlugin extends Plugin {
    private static final ExecutorService IO_EXECUTOR = Executors.newCachedThreadPool();
    private static final Pattern STEP_PATTERN = Pattern.compile("(\\d+)\\s*/\\s*(\\d+)");

    private volatile Process llamaProcess = null;
    private volatile String llamaLoadedModel = "";
    private volatile int llamaPort = 8080;
    private final Deque<String> llamaLogRing = new ArrayDeque<>();

    private volatile Process sdProcess = null;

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

    @PluginMethod
    public void getEngineStatus(PluginCall call) {
        File sdBin = getNativeBinary("libsd_cli.so");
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
        boolean sdAlive = sdProcess != null && sdProcess.isAlive();

        JSObject ret = new JSObject();
        ret.put("hasSdBinary", sdBin.exists() && sdBin.canExecute());
        ret.put("hasLlamaBinary", llamaBin.exists() && llamaBin.canExecute());
        ret.put("sdBinaryPath", sdBin.getAbsolutePath());
        ret.put("llamaBinaryPath", llamaBin.getAbsolutePath());
        ret.put("nativeLibDir", getContext().getApplicationInfo().nativeLibraryDir);
        ret.put("hasAllFilesAccess", hasAllFilesAccess());
        ret.put("llamaRunning", llamaAlive);
        ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
        ret.put("llamaBaseUrl", "http://127.0.0.1:" + llamaPort + "/v1");
        ret.put("sdRunning", sdAlive);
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
                    roots.add(new File(extRoot, "LocalDream"));
                    roots.add(new File(extRoot, "Nightmare"));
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
                call.reject("모델 스캔 중 오류: " + e.getMessage());
            }
        });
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
            } else if (f.isFile() && f.length() >= 1024L * 1024L) {
                String lower = name.toLowerCase(Locale.ROOT);
                if (
                    lower.endsWith(".gguf") ||
                    lower.endsWith(".safetensors") ||
                    lower.endsWith(".ckpt") ||
                    lower.endsWith(".litertlm") ||
                    lower.endsWith(".tflite") ||
                    lower.endsWith(".qnn") ||
                    lower.endsWith(".bin")
                ) {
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

                // Fallback: copy into app-private external models directory if direct path cannot be accessed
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
        // Best-effort lookup by displayName in common folders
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

    private int safeInt(PluginCall call, String key, int fallback) {
        Integer v = call.getInt(key, fallback);
        return v != null ? v : fallback;
    }

    private long safeLong(PluginCall call, String key, long fallback) {
        Long v = call.getLong(key, fallback);
        return v != null ? v : fallback;
    }

    private double safeDouble(PluginCall call, String key, double fallback) {
        Double v = call.getDouble(key, fallback);
        return v != null ? v : fallback;
    }

    @PluginMethod
    public void startLlamaServer(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        int port = safeInt(call, "port", 8080);
        int contextSize = safeInt(call, "contextSize", 4096);
        int defaultThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        int threads = safeInt(call, "threads", defaultThreads);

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
                stopLlamaInternal();
                llamaPort = port;
                llamaLoadedModel = modelFile.getName();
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
                cmd.add("--parallel");
                cmd.add("1");

                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.redirectErrorStream(true);
                pb.directory(getContext().getCacheDir());
                Process proc = pb.start();
                llamaProcess = proc;

                // Drain stdout/stderr asynchronously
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

                // Poll /health until ready (up to 90 seconds for large 4B~8B GGUF loading)
                long deadline = System.currentTimeMillis() + 90_000L;
                while (System.currentTimeMillis() < deadline) {
                    if (!proc.isAlive()) {
                        String tail = getLlamaLogTail();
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
                    Thread.sleep(600);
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
            int code = conn.getResponseCode();
            return code == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @PluginMethod
    public void runSdGenerate(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        boolean useDiffusionModel = Boolean.TRUE.equals(call.getBoolean("useDiffusionModel", false));
        String vaePath = call.getString("vaePath", "");
        String clipLPath = call.getString("clipLPath", "");
        String clipGPath = call.getString("clipGPath", "");
        String t5xxlPath = call.getString("t5xxlPath", "");
        String loraDir = call.getString("loraDir", "");
        String prompt = call.getString("prompt", "");
        String negativePrompt = call.getString("negativePrompt", "");
        int width = safeInt(call, "width", 512);
        int height = safeInt(call, "height", 512);
        int steps = safeInt(call, "steps", 4);
        double cfgScale = safeDouble(call, "cfgScale", 1.0);
        long seed = safeLong(call, "seed", -1L);
        String sampler = call.getString("sampler", "euler");
        boolean vaeTiling = Boolean.TRUE.equals(call.getBoolean("vaeTiling", true));
        boolean clipOnCpu = Boolean.TRUE.equals(call.getBoolean("clipOnCpu", true));
        boolean offloadToCpu = Boolean.TRUE.equals(call.getBoolean("offloadToCpu", true));
        String initImageDataUrl = call.getString("initImageDataUrl", "");
        double strength = safeDouble(call, "strength", 0.75);
        int defaultThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        int threads = safeInt(call, "threads", defaultThreads);

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("실제 기기 모델 파일(.gguf 또는 .safetensors)을 먼저 등록·선택해 주세요.");
            return;
        }
        String lowerModel = modelPath.toLowerCase(Locale.ROOT);
        if (lowerModel.endsWith(".qnn") || lowerModel.endsWith(".litertlm") || lowerModel.endsWith(".tflite")) {
            call.reject("내장 sd.cpp 엔진은 .gguf 또는 .safetensors 확산 모델만 직접 실행할 수 있습니다. (.qnn/.litertlm 제외)");
            return;
        }
        File modelFile = new File(modelPath);
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + modelPath + " (설정/모델허브에서 모든 파일 접근 권한을 허용하고 실제 파일을 선택해 주세요)");
            return;
        }

        File sdBin = getNativeBinary("libsd_cli.so");
        if (!sdBin.exists() || !sdBin.canExecute()) {
            call.reject("내장 stable-diffusion.cpp 바이너리(libsd_cli.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            File outPng = new File(getContext().getCacheDir(), "kora_sd_out_" + System.currentTimeMillis() + ".png");
            File initPng = null;
            Deque<String> logRing = new ArrayDeque<>();
            try {
                cancelSdInternal();

                List<String> cmd = new ArrayList<>();
                cmd.add(sdBin.getAbsolutePath());

                boolean hasValidVae = vaePath != null && !vaePath.trim().isEmpty() && new File(vaePath.trim()).exists();
                boolean hasValidClipL = clipLPath != null && !clipLPath.trim().isEmpty() && new File(clipLPath.trim()).exists();
                boolean hasValidClipG = clipGPath != null && !clipGPath.trim().isEmpty() && new File(clipGPath.trim()).exists();
                boolean hasValidT5 = t5xxlPath != null && !t5xxlPath.trim().isEmpty() && new File(t5xxlPath.trim()).exists();

                if (useDiffusionModel || hasValidClipL || hasValidT5) {
                    cmd.add("--diffusion-model");
                    cmd.add(modelFile.getAbsolutePath());
                } else {
                    cmd.add("-m");
                    cmd.add(modelFile.getAbsolutePath());
                }

                if (hasValidVae) {
                    cmd.add("--vae");
                    cmd.add(vaePath.trim());
                }
                if (hasValidClipL) {
                    cmd.add("--clip_l");
                    cmd.add(clipLPath.trim());
                }
                if (hasValidClipG) {
                    cmd.add("--clip_g");
                    cmd.add(clipGPath.trim());
                }
                if (hasValidT5) {
                    cmd.add("--t5xxl");
                    cmd.add(t5xxlPath.trim());
                }
                if (loraDir != null && !loraDir.trim().isEmpty() && new File(loraDir.trim()).isDirectory()) {
                    cmd.add("--lora-model-dir");
                    cmd.add(loraDir.trim());
                }

                cmd.add("-p");
                cmd.add(prompt != null ? prompt : "");
                if (negativePrompt != null && !negativePrompt.trim().isEmpty()) {
                    cmd.add("-n");
                    cmd.add(negativePrompt);
                }

                cmd.add("-W");
                cmd.add(String.valueOf(Math.max(64, width)));
                cmd.add("-H");
                cmd.add(String.valueOf(Math.max(64, height)));
                cmd.add("--steps");
                cmd.add(String.valueOf(Math.max(1, steps)));
                cmd.add("--cfg-scale");
                cmd.add(String.format(Locale.US, "%.2f", cfgScale));
                cmd.add("-s");
                cmd.add(String.valueOf(seed));

                String mappedSampler = mapSdSampler(sampler);
                if (mappedSampler != null) {
                    cmd.add("--sampling-method");
                    cmd.add(mappedSampler);
                }

                if (vaeTiling) cmd.add("--vae-tiling");
                if (clipOnCpu) cmd.add("--clip-on-cpu");
                if (offloadToCpu) cmd.add("--offload-to-cpu");

                if (initImageDataUrl != null && initImageDataUrl.contains("base64,")) {
                    String b64 = initImageDataUrl.substring(initImageDataUrl.indexOf("base64,") + 7);
                    byte[] imgBytes = Base64.decode(b64, Base64.DEFAULT);
                    initPng = new File(getContext().getCacheDir(), "kora_sd_init_" + System.currentTimeMillis() + ".png");
                    try (FileOutputStream fos = new FileOutputStream(initPng)) {
                        fos.write(imgBytes);
                    }
                    cmd.add("-i");
                    cmd.add(initPng.getAbsolutePath());
                    cmd.add("--strength");
                    cmd.add(String.format(Locale.US, "%.2f", strength));
                }

                cmd.add("-t");
                cmd.add(String.valueOf(Math.max(1, threads)));
                cmd.add("-o");
                cmd.add(outPng.getAbsolutePath());

                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.redirectErrorStream(true);
                pb.directory(getContext().getCacheDir());
                Process proc = pb.start();
                sdProcess = proc;

                try (InputStream is = new BufferedInputStream(proc.getInputStream())) {
                    byte[] buf = new byte[2048];
                    StringBuilder lineBuf = new StringBuilder();
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        String chunk = new String(buf, 0, n);
                        for (int i = 0; i < chunk.length(); i++) {
                            char c = chunk.charAt(i);
                            if (c == '\n' || c == '\r') {
                                if (lineBuf.length() > 0) {
                                    String line = lineBuf.toString().trim();
                                    lineBuf.setLength(0);
                                    if (!line.isEmpty()) {
                                        if (logRing.size() >= 35) logRing.removeFirst();
                                        logRing.addLast(line);
                                        emitSdProgress(line, steps);
                                    }
                                }
                            } else {
                                lineBuf.append(c);
                            }
                        }
                    }
                }

                int exitCode = proc.waitFor();
                sdProcess = null;

                StringBuilder tailSb = new StringBuilder();
                for (String s : logRing) {
                    if (tailSb.length() > 0) tailSb.append("\n");
                    tailSb.append(s);
                }
                String logTail = tailSb.toString();

                if (exitCode != 0 || !outPng.exists() || outPng.length() == 0) {
                    String shortTail = logTail.length() > 450 ? logTail.substring(logTail.length() - 450) : logTail;
                    call.reject("온디바이스 sd.cpp 생성 실패 (exit " + exitCode + "): " + shortTail);
                    return;
                }

                byte[] pngBytes = readAllBytes(outPng);
                String dataUrl = "data:image/png;base64," + Base64.encodeToString(pngBytes, Base64.NO_WRAP);

                // Best-effort copy to Pictures/KoraStudio
                String savedPublicPath = "";
                try {
                    File picDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "KoraStudio");
                    if (picDir.exists() || picDir.mkdirs()) {
                        File dest = new File(picDir, "kora_" + System.currentTimeMillis() + ".png");
                        try (FileOutputStream fos = new FileOutputStream(dest)) {
                            fos.write(pngBytes);
                        }
                        savedPublicPath = dest.getAbsolutePath();
                    }
                } catch (Exception ignored) {
                    // ignore if public folder isn't writable
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("imageDataUrl", dataUrl);
                ret.put("outputPath", savedPublicPath.isEmpty() ? outPng.getAbsolutePath() : savedPublicPath);
                ret.put("logTail", logTail.length() > 300 ? logTail.substring(logTail.length() - 300) : logTail);
                call.resolve(ret);
            } catch (Exception e) {
                sdProcess = null;
                call.reject("온디바이스 sd.cpp 실행 오류: " + e.getMessage());
            } finally {
                if (outPng.exists()) outPng.delete();
                if (initPng != null && initPng.exists()) initPng.delete();
            }
        });
    }

    @PluginMethod
    public void runSdConvert(PluginCall call) {
        String inputPath = call.getString("inputPath", "");
        String quantType = call.getString("quantType", "q4_k");
        String outputName = call.getString("outputName", "");

        if (inputPath == null || inputPath.trim().isEmpty()) {
            call.reject("변환할 원본 .safetensors 또는 .ckpt 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        File inFile = new File(inputPath.trim());
        if (!inFile.exists() || !inFile.canRead()) {
            call.reject("원본 모델 파일에 접근할 수 없습니다: " + inputPath);
            return;
        }
        File sdBin = getNativeBinary("libsd_cli.so");
        if (!sdBin.exists() || !sdBin.canExecute()) {
            call.reject("내장 sd.cpp 바이너리(libsd_cli.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        String normalizedQuant = mapSdQuantType(quantType);
        String baseName = inFile.getName().replaceAll("\\.(safetensors|ckpt|gguf)$", "");
        String finalOutName = (outputName != null && !outputName.trim().isEmpty())
            ? outputName.trim()
            : (baseName + "_" + normalizedQuant + ".gguf");
        if (!finalOutName.toLowerCase(Locale.ROOT).endsWith(".gguf")) {
            finalOutName = finalOutName + ".gguf";
        }

        File outDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "KoraStudio");
        if (!outDir.exists() && !outDir.mkdirs()) {
            outDir = new File(getContext().getExternalFilesDir(null), "converted_models");
            if (!outDir.exists()) outDir.mkdirs();
        }
        File outFile = new File(outDir, finalOutName);

        IO_EXECUTOR.execute(() -> {
            Deque<String> logRing = new ArrayDeque<>();
            try {
                List<String> cmd = new ArrayList<>();
                cmd.add(sdBin.getAbsolutePath());
                cmd.add("-M");
                cmd.add("convert");
                cmd.add("-m");
                cmd.add(inFile.getAbsolutePath());
                cmd.add("--type");
                cmd.add(normalizedQuant);
                cmd.add("-o");
                cmd.add(outFile.getAbsolutePath());

                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.redirectErrorStream(true);
                pb.directory(getContext().getCacheDir());
                Process proc = pb.start();
                sdProcess = proc;

                try (InputStream is = new BufferedInputStream(proc.getInputStream())) {
                    byte[] buf = new byte[2048];
                    StringBuilder lineBuf = new StringBuilder();
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        String chunk = new String(buf, 0, n);
                        for (int i = 0; i < chunk.length(); i++) {
                            char c = chunk.charAt(i);
                            if (c == '\n' || c == '\r') {
                                if (lineBuf.length() > 0) {
                                    String line = lineBuf.toString().trim();
                                    lineBuf.setLength(0);
                                    if (!line.isEmpty()) {
                                        if (logRing.size() >= 30) logRing.removeFirst();
                                        logRing.addLast(line);
                                        JSObject evt = new JSObject();
                                        evt.put("line", line);
                                        notifyListeners("sdConvertProgress", evt);
                                    }
                                }
                            } else {
                                lineBuf.append(c);
                            }
                        }
                    }
                }

                int exitCode = proc.waitFor();
                sdProcess = null;

                StringBuilder tailSb = new StringBuilder();
                for (String s : logRing) {
                    if (tailSb.length() > 0) tailSb.append("\n");
                    tailSb.append(s);
                }
                String logTail = tailSb.toString();

                if (exitCode != 0 || !outFile.exists() || outFile.length() == 0) {
                    if (outFile.exists() && outFile.length() == 0) outFile.delete();
                    String shortTail = logTail.length() > 400 ? logTail.substring(logTail.length() - 400) : logTail;
                    call.reject("실제 GGUF 양자화 변환 실패 (exit " + exitCode + "): " + shortTail);
                    return;
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("outputPath", outFile.getAbsolutePath());
                ret.put("outputName", outFile.getName());
                ret.put("sizeBytes", outFile.length());
                ret.put("originalSizeBytes", inFile.length());
                ret.put("quantType", normalizedQuant);
                call.resolve(ret);
            } catch (Exception e) {
                sdProcess = null;
                call.reject("GGUF 변환 실행 오류: " + e.getMessage());
            }
        });
    }

    private String mapSdQuantType(String raw) {
        if (raw == null) return "q4_k";
        String q = raw.trim().toLowerCase(Locale.ROOT);
        switch (q) {
            case "q4_k_m":
            case "q4_k":
                return "q4_k";
            case "q5_k_m":
            case "q5_k":
                return "q5_k";
            case "q8_0":
            case "q4_0":
            case "q4_1":
            case "q5_0":
            case "q5_1":
            case "f16":
            case "bf16":
            case "f32":
                return q;
            default:
                return "q4_k";
        }
    }

    @PluginMethod
    public void cancelSdGenerate(PluginCall call) {
        cancelSdInternal();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void cancelSdInternal() {
        Process p = sdProcess;
        sdProcess = null;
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

    private void emitSdProgress(String line, int fallbackTotal) {
        JSObject evt = new JSObject();
        evt.put("line", line);
        Matcher m = STEP_PATTERN.matcher(line);
        if (m.find()) {
            try {
                int cur = Integer.parseInt(m.group(1));
                int tot = Integer.parseInt(m.group(2));
                if (tot > 0 && cur <= tot) {
                    evt.put("step", cur);
                    evt.put("totalSteps", tot);
                }
            } catch (NumberFormatException ignored) {
                // ignore
            }
        } else {
            evt.put("totalSteps", fallbackTotal);
        }
        notifyListeners("sdProgress", evt);
    }

    private String mapSdSampler(String raw) {
        if (raw == null || raw.trim().isEmpty() || "기본값".equals(raw.trim())) return "euler";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        switch (s) {
            case "euler":
            case "euler_a":
            case "heun":
            case "dpm2":
            case "dpm++2s_a":
            case "dpm++2m":
            case "dpm++2mv2":
            case "ipndm":
            case "ipndm_v":
            case "lcm":
            case "ddim_trailing":
            case "tcd":
                return s;
            case "euler ancestral":
            case "euler_ancestral":
                return "euler_a";
            default:
                return "euler";
        }
    }

    private byte[] readAllBytes(File file) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int r;
            while ((r = fis.read(buf)) != -1) {
                bos.write(buf, 0, r);
            }
        }
        return bos.toByteArray();
    }

    @Override
    protected void handleOnDestroy() {
        stopLlamaInternal();
        cancelSdInternal();
        super.handleOnDestroy();
    }
}

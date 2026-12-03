package com.korastudio.app;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.WallpaperManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Debug;
import android.os.Environment;
import android.os.HardwarePropertiesManager;
import android.os.PowerManager;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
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
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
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
    private volatile String llamaLoadedMmprojPath = "";
    private volatile String llamaActiveBackend = "";
    private volatile int llamaPort = 8080;
    private final Deque<String> llamaLogRing = new ArrayDeque<>();
    // Cached runtime capability probe for bundled libllama_server.so (--load-mode vs legacy --no-mmap/--mlock)
    private volatile boolean llamaCapsProbed = false;
    private volatile boolean llamaSupportsLoadModeFlag = false;

    // Embedded Google AI Edge LiteRT-LM state (.litertlm / .task)
    private final Object liteRtLock = new Object();
    private volatile Engine liteRtEngine = null;
    private volatile Conversation activeLiteRtConversation = null;
    private volatile String liteRtLoadedModel = "";
    private volatile String liteRtLoadedPath = "";
    private volatile String liteRtActiveBackend = "";
    private volatile ServerSocket liteRtHttpServer = null;
    private volatile int liteRtHttpPort = 8080;

    // Embedded stable-diffusion.cpp server state (.safetensors / .gguf / .ckpt on port 8081)
    private volatile Process sdProcess = null;
    private volatile String sdLoadedModel = "";
    private volatile String sdLoadedPath = "";
    private volatile String sdActiveBackend = "";
    private volatile String sdPhase = "";
    private volatile int sdCurrentStep = 0;
    private volatile int sdTotalSteps = 0;
    private volatile double sdSecPerStep = 0.0;
    private volatile boolean sdSamplingActive = false;
    private volatile String sdLastLogLine = "";
    private volatile int sdPort = 8081;
    private final Deque<String> sdLogRing = new ArrayDeque<>();
    // Cached runtime capability probe for bundled libsd_server.so (happyyzy Hexagon NPU vs upstream leejet)
    private volatile boolean sdCapsProbed = false;
    private volatile boolean sdSupportsBackendFlag = false;
    private volatile boolean sdSupportsParamsBackendFlag = false;
    private volatile boolean sdSupportsLegacyFlashAttnFlag = false;
    private volatile boolean sdSupportsLegacyConvDirectFlag = false;
    private volatile boolean sdSupportsTokenizerFlag = false;
    private volatile boolean sdSupportsCorsOriginsFlag = false;
    private volatile boolean sdSupportsSlgFlag = false;
    private volatile boolean sdSupportsMaxVramFlag = false;
    private volatile boolean sdSupportsBatchedCfgFlag = false;
    private volatile boolean sdSupportsCondCacheFlag = false;
    private volatile boolean sdSupportsDisablePrefetchFlag = false;
    private volatile boolean sdVulkanDetected = false;
    private volatile boolean sdHexagonDetected = false;
    private volatile int sdHexagonCount = 0;
    private volatile String sdFirstErrorLine = "";
    private volatile int sdExitCode = -1;

    // Native on-device Model / LoRA / Companion file downloader state
    private volatile boolean dlActive = false;
    private volatile boolean dlCancelRequested = false;
    private volatile String dlId = "";
    private volatile String dlFileName = "";
    private volatile String dlTargetPath = "";
    private volatile long dlDownloadedBytes = 0L;
    private volatile long dlTotalBytes = 0L;
    private volatile String dlStatus = "idle";
    private volatile String dlError = "";

    // Native on-device GGUF quantizer/converter (libsd_cli.so -M convert) state
    private volatile Process convertProcess = null;
    private volatile boolean convertActive = false;
    private volatile String convertStatus = "idle";
    private volatile String convertOutputPath = "";
    private volatile String convertOutputName = "";
    private volatile String convertQuantType = "";
    private volatile String convertError = "";
    private volatile long convertOutputBytes = 0L;
    private final Deque<String> convertLogRing = new ArrayDeque<>();

    // Component auto-updater progress state (Web OTA / RisuAI OTA / In-place APK update)
    private volatile boolean updateActive = false;
    private volatile String updateStage = "idle";
    private volatile String updateComponent = "";
    private volatile int updatePercent = 0;
    private volatile long updateDownloadedBytes = 0L;
    private volatile long updateTotalBytes = 0L;
    private volatile String updateMessage = "";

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

    private static final class MemoryStats {
        long totalBytes;
        long availBytes;
        long usedBytes;
        long amAvailBytes;
        long kernelAvailBytes;
        long reclaimableBytes;
        long appPssBytes;
        boolean lowMemory;
    }

    private static final class SweepAppsResult {
        int sweptCount;
        int rootForceStoppedCount;
        boolean osRestrictedOtherApps;
        boolean usedRootKill;
    }

    private static final class ThermalSensorReading {
        final String name;
        final String label;
        final String category; // "chip" | "skin" | "battery" | "other"
        final double tempC;
        final int priority; // lower = preferred chip sensor

        ThermalSensorReading(String name, String label, String category, double tempC, int priority) {
            this.name = name;
            this.label = label;
            this.category = category;
            this.tempC = tempC;
            this.priority = priority;
        }
    }

    private long getChildProcessPid(Process proc) {
        if (proc == null || !proc.isAlive()) return -1L;
        try {
            Method m = proc.getClass().getMethod("pid");
            Object v = m.invoke(proc);
            if (v instanceof Number) return ((Number) v).longValue();
        } catch (Throwable ignored) {
            // Try reflective field fallback for Android UNIXProcess
        }
        try {
            Field f = proc.getClass().getDeclaredField("pid");
            f.setAccessible(true);
            Object v = f.get(proc);
            if (v instanceof Number) return ((Number) v).longValue();
        } catch (Throwable ignored) {
            // Unavailable on this JVM/ART build
        }
        return -1L;
    }

    private long[] readProcessRssStats(Process proc) {
        long[] out = new long[]{ 0L, 0L }; // [0] = VmRSS bytes, [1] = RssFile bytes (mmap'd weights/libs inside /proc/meminfo Cached)
        long pid = getChildProcessPid(proc);
        if (pid <= 0L) return out;
        File statusFile = new File("/proc/" + pid + "/status");
        if (!statusFile.canRead()) return out;
        boolean foundFile = false;
        try (BufferedReader br = new BufferedReader(new FileReader(statusFile))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith("VmRSS:")) {
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2) {
                        out[0] = Math.max(0L, Long.parseLong(parts[1]) * 1024L);
                    }
                } else if (line.startsWith("RssFile:")) {
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2) {
                        out[1] = Math.max(0L, Long.parseLong(parts[1]) * 1024L);
                        foundFile = true;
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore unreadable /proc/<pid>/status
        }
        if (!foundFile && out[0] > 0L) {
            out[1] = out[0];
        }
        return out;
    }

    private MemoryStats readRealMemoryStats() {
        MemoryStats stats = new MemoryStats();
        try {
            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                stats.totalBytes = Math.max(0L, mi.totalMem);
                stats.amAvailBytes = Math.max(0L, mi.availMem);
                stats.availBytes = stats.amAvailBytes;
                stats.lowMemory = mi.lowMemory;
                try {
                    Debug.MemoryInfo[] procInfos = am.getProcessMemoryInfo(new int[]{ android.os.Process.myPid() });
                    if (procInfos != null && procInfos.length > 0 && procInfos[0] != null) {
                        stats.appPssBytes = Math.max(0L, procInfos[0].getTotalPss() * 1024L);
                    }
                } catch (Throwable ignored) {
                    Runtime rt = Runtime.getRuntime();
                    stats.appPssBytes = Math.max(0L, rt.totalMemory() - rt.freeMemory());
                }
            }
        } catch (Throwable ignored) {
            // Ignore ActivityManager fallback
        }

        // Measure active native child server processes (llama-server / sd-server / sd-cli)
        long[] llamaRss = readProcessRssStats(llamaProcess);
        long[] sdRss = readProcessRssStats(sdProcess);
        long[] convertRss = readProcessRssStats(convertProcess);
        long childVmRssBytes = llamaRss[0] + sdRss[0] + convertRss[0];
        long childFileRssBytes = llamaRss[1] + sdRss[1] + convertRss[1];
        stats.appPssBytes += childVmRssBytes;

        // Read /proc/meminfo for accurate available & reclaimable memory breakdown
        long procTotalKb = -1L;
        long procAvailKb = -1L;
        long procFreeKb = -1L;
        long procBuffersKb = 0L;
        long procCachedKb = 0L;
        long procSwapCachedKb = 0L;
        long procSReclaimKb = 0L;
        long procKReclaimKb = 0L;
        long procSUnreclaimKb = 0L;
        long procKernelStackKb = 0L;
        long procPageTablesKb = 0L;
        long procShmemKb = 0L;
        long procUnevictableKb = 0L;
        long procMlockedKb = 0L;
        File meminfo = new File("/proc/meminfo");
        if (meminfo.canRead()) {
            try (BufferedReader br = new BufferedReader(new FileReader(meminfo))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (line.startsWith("MemTotal:")) procTotalKb = parseMeminfoKb(line);
                    else if (line.startsWith("MemAvailable:")) procAvailKb = parseMeminfoKb(line);
                    else if (line.startsWith("MemFree:")) procFreeKb = parseMeminfoKb(line);
                    else if (line.startsWith("Buffers:")) procBuffersKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Cached:")) procCachedKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("SwapCached:")) procSwapCachedKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("SReclaimable:")) procSReclaimKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("KReclaimable:")) procKReclaimKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("SUnreclaim:")) procSUnreclaimKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("KernelStack:")) procKernelStackKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("PageTables:")) procPageTablesKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Shmem:")) procShmemKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Unevictable:")) procUnevictableKb = Math.max(0L, parseMeminfoKb(line));
                    else if (line.startsWith("Mlocked:")) procMlockedKb = Math.max(0L, parseMeminfoKb(line));
                }
            } catch (Throwable ignored) {
                // Keep ActivityManager numbers
            }
        }

        if (procTotalKb > 0L) {
            stats.totalBytes = procTotalKb * 1024L;
        }
        if (procAvailKb >= 0L) {
            stats.kernelAvailBytes = Math.min(stats.totalBytes, procAvailKb * 1024L);
        }

        // Compute true reclaimable available RAM (matching Android/Samsung Device Care accounting):
        // MemFree + Buffers + (Cached - Shmem - Unevictable/Mlocked - active mmap'd local AI server RssFile)
        // + max(KReclaimable, SReclaimable) + SwapCached.
        // Subtracting active childFileRssBytes guarantees an mmap'd GGUF model is NEVER falsely shown as free RAM.
        long kernelReclaimKb = Math.max(procKReclaimKb, procSReclaimKb);
        long lockedOrSharedKb = procShmemKb + Math.max(procUnevictableKb, procMlockedKb);
        long childFileRssKb = childFileRssBytes / 1024L;
        long reclaimableFileCacheKb = Math.max(0L, procCachedKb - lockedOrSharedKb - childFileRssKb);
        long reclaimableTotalKb = procBuffersKb + reclaimableFileCacheKb + kernelReclaimKb + procSwapCachedKb;
        stats.reclaimableBytes = Math.min(stats.totalBytes, Math.max(0L, reclaimableTotalKb * 1024L));

        long freePlusReclaimBytes = procFreeKb >= 0L
            ? Math.min(stats.totalBytes, (procFreeKb * 1024L) + stats.reclaimableBytes)
            : 0L;

        // Hard safety ceiling: unreclaimable kernel slabs + stacks + page tables + shmem + active AI server RSS
        long unreclaimableFloorBytes =
            ((procSUnreclaimKb + procKernelStackKb + procPageTablesKb + lockedOrSharedKb) * 1024L) + childVmRssBytes;
        long maxPlausibleAvail = Math.max(0L, stats.totalBytes - unreclaimableFloorBytes);

        // Preserve Android OS ActivityManager.availMem instead of downgrading it to conservative MemAvailable,
        // while also factoring in true reclaimable page/slab cache (matches Samsung Device Care available RAM).
        long bestAvail = stats.amAvailBytes;
        if (stats.kernelAvailBytes > bestAvail) {
            bestAvail = stats.kernelAvailBytes;
        }
        if (freePlusReclaimBytes > bestAvail) {
            bestAvail = freePlusReclaimBytes;
        }
        if (stats.totalBytes > 0L && unreclaimableFloorBytes > 0L && bestAvail > maxPlausibleAvail) {
            bestAvail = Math.max(stats.amAvailBytes, Math.max(stats.kernelAvailBytes, maxPlausibleAvail));
        }

        stats.availBytes = Math.max(0L, Math.min(stats.totalBytes, bestAvail));
        stats.usedBytes = Math.max(0L, stats.totalBytes - stats.availBytes);
        return stats;
    }

    private Set<String> buildEssentialSystemPackageSet(Context ctx, PackageManager pm) {
        Set<String> essential = new HashSet<>();
        if (ctx != null && ctx.getPackageName() != null) {
            essential.add(ctx.getPackageName());
        }
        // Core Android / Telephony / SystemUI / Security / Connectivity / Biometrics packages
        essential.addAll(Arrays.asList(
            "android",
            "system",
            "com.android.systemui",
            "com.android.phone",
            "com.android.server.telecom",
            "com.android.incallui",
            "com.samsung.android.incallui",
            "com.android.providers.telephony",
            "com.android.providers.settings",
            "com.android.providers.media",
            "com.android.providers.media.module",
            "com.google.android.providers.media.module",
            "com.android.bluetooth",
            "com.google.android.bluetooth",
            "com.android.nfc",
            "com.android.se",
            "com.android.networkstack",
            "com.google.android.networkstack",
            "com.android.networkstack.tethering",
            "com.google.android.networkstack.tethering",
            "com.android.keychain",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.externalstorage",
            "com.android.documentsui",
            "com.google.android.documentsui",
            "com.android.shell",
            "com.android.ims",
            "com.sec.imsservice",
            "com.sec.epdg",
            "com.sec.phone",
            "com.samsung.android.biometrics.app.setting",
            "com.samsung.android.bio.face.service",
            "com.samsung.android.authfw",
            "com.samsung.android.kgclient",
            "com.samsung.android.knox.containercore",
            "com.samsung.android.honeyboard",
            "com.sec.android.app.launcher",
            "com.android.settings",
            "com.android.captiveportallogin",
            "com.google.android.captiveportallogin",
            "com.qualcomm.qti.telephonyservice",
            "com.qti.dpmserviceapp",
            "com.android.localtransport",
            "com.android.inputdevices",
            "com.android.location.fused",
            "com.android.pacprocessor",
            "com.android.proxyhandler",
            "com.android.companiondevicemanager",
            "com.android.cellbroadcastreceiver",
            "com.google.android.cellbroadcastreceiver",
            "com.google.android.cellbroadcastservice",
            "com.google.android.webview",
            "com.android.webview"
        ));

        // Active Default Home Launcher
        try {
            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            ResolveInfo homeInfo = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            if (homeInfo != null && homeInfo.activityInfo != null && homeInfo.activityInfo.packageName != null) {
                essential.add(homeInfo.activityInfo.packageName);
            }
        } catch (Throwable ignored) {
            // Ignore launcher query error
        }

        // Active Default & Enabled Keyboards (IME) so typing never breaks
        try {
            String defIme = Settings.Secure.getString(ctx.getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            if (defIme != null && defIme.contains("/")) {
                essential.add(defIme.substring(0, defIme.indexOf('/')));
            }
            InputMethodManager imm = (InputMethodManager) ctx.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                List<InputMethodInfo> imes = imm.getEnabledInputMethodList();
                if (imes != null) {
                    for (InputMethodInfo imi : imes) {
                        if (imi != null && imi.getPackageName() != null) {
                            essential.add(imi.getPackageName());
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore IME query error
        }

        // Active System WebView provider (CRITICAL so Kora's own Capacitor WebView never dies)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PackageInfo wvPkg = WebView.getCurrentWebViewPackage();
                if (wvPkg != null && wvPkg.packageName != null) {
                    essential.add(wvPkg.packageName);
                }
            } catch (Throwable ignored) {
                // Ignore WebView provider query error
            }
        }

        // Active Live Wallpaper if present
        try {
            WallpaperManager wm = WallpaperManager.getInstance(ctx);
            if (wm != null && wm.getWallpaperInfo() != null && wm.getWallpaperInfo().getPackageName() != null) {
                essential.add(wm.getWallpaperInfo().getPackageName());
            }
        } catch (Throwable ignored) {
            // Ignore wallpaper query error
        }

        return essential;
    }

    private boolean isOverlayOrCoreFrameworkPkg(String pkg) {
        return pkg.startsWith("com.android.internal.")
            || pkg.startsWith("com.android.overlay.")
            || pkg.startsWith("com.samsung.android.overlay.")
            || pkg.startsWith("android.auto_generated_rro")
            || pkg.startsWith("com.google.android.overlay.");
    }

    private boolean hasSuBinary() {
        String[] paths = new String[]{
            "/system/bin/su",
            "/system/xbin/su",
            "/sbin/su",
            "/su/bin/su",
            "/vendor/bin/su"
        };
        for (String p : paths) {
            try {
                File f = new File(p);
                if (f.exists() && f.canExecute()) return true;
            } catch (Throwable ignored) {
                // Ignore permission check failure
            }
        }
        return false;
    }

    private SweepAppsResult sweepNonEssentialBackgroundApps() {
        SweepAppsResult res = new SweepAppsResult();
        Context ctx = getContext();
        if (ctx == null) return res;
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        PackageManager pm = ctx.getPackageManager();
        if (am == null || pm == null) return res;

        Set<String> essential = buildEssentialSystemPackageSet(ctx, pm);
        Set<String> launcherPkgs = new HashSet<>();
        try {
            Intent launchIntent = new Intent(Intent.ACTION_MAIN);
            launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(launchIntent, 0);
            if (resolved != null) {
                for (ResolveInfo ri : resolved) {
                    if (ri != null && ri.activityInfo != null && ri.activityInfo.packageName != null) {
                        launcherPkgs.add(ri.activityInfo.packageName);
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore launcher enumeration error
        }

        Set<String> targets = new LinkedHashSet<>();

        // 1) Collect all non-essential, non-stopped installed apps (user apps, updated OEM/Google apps, launchable apps)
        try {
            List<ApplicationInfo> installed = pm.getInstalledApplications(0);
            if (installed != null) {
                for (ApplicationInfo app : installed) {
                    if (app == null || app.packageName == null || app.packageName.isEmpty()) continue;
                    String pkg = app.packageName;
                    if (essential.contains(pkg) || isOverlayOrCoreFrameworkPkg(pkg)) continue;
                    if ((app.flags & ApplicationInfo.FLAG_PERSISTENT) != 0) continue;
                    if (app.uid < android.os.Process.FIRST_APPLICATION_UID) continue;
                    if ((app.flags & ApplicationInfo.FLAG_STOPPED) != 0) continue;

                    boolean isUserApp = (app.flags & ApplicationInfo.FLAG_SYSTEM) == 0;
                    boolean isUpdatedSystem = (app.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
                    boolean isLaunchable = launcherPkgs.contains(pkg);
                    boolean isHeavyOemOrGoogle =
                        pkg.startsWith("com.google.android.apps.")
                            || pkg.startsWith("com.samsung.android.app.")
                            || pkg.startsWith("com.sec.android.app.")
                            || pkg.startsWith("com.samsung.android.game.")
                            || pkg.startsWith("com.samsung.android.bixby.")
                            || pkg.equals("com.google.android.youtube")
                            || pkg.equals("com.android.chrome")
                            || pkg.equals("com.android.vending");
                    if (isUserApp || isUpdatedSystem || isLaunchable || isHeavyOemOrGoogle) {
                        targets.add(pkg);
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore package enumeration error
        }

        // 2) Also include any currently visible running app processes / services not in essential whitelist
        try {
            List<ActivityManager.RunningAppProcessInfo> procs = am.getRunningAppProcesses();
            if (procs != null) {
                for (ActivityManager.RunningAppProcessInfo p : procs) {
                    if (p == null) continue;
                    if (p.pkgList != null) {
                        for (String pkg : p.pkgList) {
                            if (pkg != null && !pkg.isEmpty() && !essential.contains(pkg) && !isOverlayOrCoreFrameworkPkg(pkg)) {
                                targets.add(pkg);
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Ignore running process query error
        }

        // 3) Terminate background processes via ActivityManager (works natively on Android 12-13 & OEM-permissive builds)
        for (String pkg : targets) {
            try {
                am.killBackgroundProcesses(pkg);
                res.sweptCount++;
            } catch (Throwable ignored) {
                // Ignore individual package rejection
            }
        }

        // 4) On Android 14+ (API 34+), OS blocks unprivileged killBackgroundProcesses() for other apps.
        // If the device is rooted (su binary present), execute real am kill-all + force-stop for non-essential targets.
        if (Build.VERSION.SDK_INT >= 34) {
            if (hasSuBinary() && !targets.isEmpty()) {
                Process suProc = null;
                try {
                    StringBuilder cmd = new StringBuilder();
                    cmd.append("am kill-all >/dev/null 2>&1;");
                    int count = 0;
                    for (String pkg : targets) {
                        if (pkg.matches("^[a-zA-Z0-9._]+$")) {
                            cmd.append("am force-stop ").append(pkg).append(" >/dev/null 2>&1;");
                            count++;
                            if (count >= 120) break;
                        }
                    }
                    suProc = new ProcessBuilder("su", "-c", cmd.toString()).start();
                    boolean finished = suProc.waitFor(2500, TimeUnit.MILLISECONDS);
                    if (finished && suProc.exitValue() == 0) {
                        res.usedRootKill = true;
                        res.rootForceStoppedCount = count;
                    }
                } catch (Throwable ignored) {
                    // Root unavailable or denied
                } finally {
                    if (suProc != null) {
                        try {
                            suProc.destroyForcibly();
                        } catch (Throwable ignored) {
                            // Ignore cleanup
                        }
                    }
                }
            }
            res.osRestrictedOtherApps = !res.usedRootKill;
        } else {
            res.osRestrictedOtherApps = false;
        }

        return res;
    }

    private long parseMeminfoKb(String line) {
        try {
            String[] parts = line.trim().split("\\s+");
            if (parts.length >= 2) {
                return Long.parseLong(parts[1]);
            }
        } catch (Throwable ignored) {
            // Ignore malformed line
        }
        return -1L;
    }

    private String readSmallSysfsFile(File f) {
        if (f == null || !f.exists() || !f.canRead()) return null;
        try (BufferedReader br = new BufferedReader(new FileReader(f))) {
            String line = br.readLine();
            return line != null ? line.trim() : null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private boolean isNonTempThermalZoneName(String lower) {
        // Qualcomm/Exynos/Samsung kernels expose non-temperature BCL (Battery Current Limiting),
        // voltage/current alarm, step-trip threshold, and virtual ceiling zones that output constant
        // sentinel values such as 100000/105000 (100°C/105°C) even when the phone is cool.
        return lower.contains("bcl")
            || lower.contains("step")
            || lower.contains("trip")
            || lower.contains("limit")
            || lower.contains("alarm")
            || lower.contains("crit")
            || lower.contains("virtual")
            || lower.contains("test")
            || lower.contains("lmh")
            || lower.contains("ibat")
            || lower.contains("vbat")
            || lower.contains("vph")
            || lower.contains("socd")
            || lower.contains("modem-lte")
            || lower.contains("sdr")
            || lower.contains("cw-")
            || lower.equals("cw");
    }

    private double normalizeRawTempC(double raw) {
        if (Double.isNaN(raw) || Double.isInfinite(raw)) return Double.NaN;
        double abs = Math.abs(raw);
        double c;
        if (abs >= 1000.0) {
            c = raw / 1000.0;
        } else if (abs >= 200.0) {
            c = raw / 10.0;
        } else {
            c = raw;
        }
        // Reject impossible/sentinel values (smartphone SoCs shut down around 92-95°C)
        if (c < 10.0 || c > 95.0) return Double.NaN;
        return Math.round(c * 10.0) / 10.0;
    }

    private ThermalSensorReading classifyThermalSensor(String rawName, double tempC) {
        String cleanName = (rawName == null || rawName.trim().isEmpty()) ? "sensor" : rawName.trim();
        String lower = cleanName.toLowerCase(Locale.ROOT);

        // Battery sensors (lowest priority when chip temperature is available)
        if (lower.contains("batt") || lower.contains("bms") || lower.equals("fg") || lower.contains("bcold") || lower.contains("battery")) {
            return new ThermalSensorReading(cleanName, "배터리 (" + cleanName + ")", "battery", tempC, 6);
        }
        // Primary Chip / CPU / SoC sensors (prefer -usr / real CPU die sensors)
        if (lower.contains("cpu") || lower.contains("cpuss") || lower.contains("soc")
                || lower.startsWith("ap_") || lower.startsWith("ap-") || lower.contains("apss")
                || lower.contains("mtktscpu") || lower.contains("mtktsap")
                || lower.equals("big") || lower.equals("mid") || lower.equals("little")
                || lower.contains("big-") || lower.contains("mid-") || lower.contains("little-")
                || lower.contains("prime") || lower.contains("gold") || lower.contains("silver")
                || lower.contains("cluster") || lower.contains("exynos") || lower.contains("aoss")
                || lower.contains("ddr") || lower.contains("core")) {
            int prio = lower.contains("usr") || lower.contains("avg") ? 1 : 2;
            return new ThermalSensorReading(cleanName, "칩/CPU (" + cleanName + ")", "chip", tempC, prio);
        }
        // GPU / NPU / TPU / DSP chip sensors
        if (lower.contains("gpu") || lower.contains("g3d") || lower.contains("npu")
                || lower.contains("tpu") || lower.contains("nsp") || lower.contains("mdss")
                || lower.contains("video") || lower.contains("isp")) {
            return new ThermalSensorReading(cleanName, "칩/GPU (" + cleanName + ")", "chip", tempC, 2);
        }
        // Generic SoC die / tsens sensors
        if (lower.contains("tsens") || lower.contains("msm_therm") || lower.contains("qcom")
                || lower.contains("chip") || lower.contains("die") || lower.contains("silicon")) {
            return new ThermalSensorReading(cleanName, "SoC 칩 (" + cleanName + ")", "chip", tempC, 3);
        }
        // Board / Skin / PMIC / Charger / Modem sensors
        if (lower.contains("skin") || lower.contains("quiet") || lower.contains("board")
                || lower.contains("pmic") || lower.contains("pm8") || lower.contains("xo")
                || lower.contains("modem") || lower.contains("pa_therm") || lower.contains("chg")
                || lower.contains("charger") || lower.contains("usb") || lower.contains("flash")
                || lower.contains("display") || lower.contains("wifi") || lower.contains("wlan")
                || lower.contains("shell")) {
            return new ThermalSensorReading(cleanName, "보드/스킨 (" + cleanName + ")", "skin", tempC, 4);
        }
        return new ThermalSensorReading(cleanName, cleanName, "other", tempC, 5);
    }

    private void scanThermalZonesDir(File dir, Map<String, ThermalSensorReading> out) {
        if (dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File zone : children) {
            String zName = zone.getName();
            if (!zName.startsWith("thermal_zone")) continue;
            String typeStr = readSmallSysfsFile(new File(zone, "type"));
            String sensorName = (typeStr != null && !typeStr.isEmpty()) ? typeStr : zName;
            String key = sensorName.toLowerCase(Locale.ROOT);
            if (isNonTempThermalZoneName(key)) continue;
            String tempStr = readSmallSysfsFile(new File(zone, "temp"));
            if (tempStr == null || tempStr.isEmpty()) continue;
            try {
                double tempC = normalizeRawTempC(Double.parseDouble(tempStr));
                if (Double.isNaN(tempC)) continue;
                ThermalSensorReading reading = classifyThermalSensor(sensorName, tempC);
                ThermalSensorReading existing = out.get(key);
                if (existing == null || reading.tempC > existing.tempC) {
                    out.put(key, reading);
                }
            } catch (Throwable ignored) {
                // Ignore non-numeric thermal zone
            }
        }
    }

    private void scanHwmonDir(File dir, Map<String, ThermalSensorReading> out) {
        if (dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File hw : children) {
            if (!hw.isDirectory()) continue;
            String baseName = readSmallSysfsFile(new File(hw, "name"));
            if (baseName == null || baseName.isEmpty()) baseName = hw.getName();
            File[] files = hw.listFiles();
            if (files == null) continue;
            for (File f : files) {
                String fn = f.getName();
                if (!fn.startsWith("temp") || !fn.endsWith("_input")) continue;
                String tempStr = readSmallSysfsFile(f);
                if (tempStr == null || tempStr.isEmpty()) continue;
                try {
                    double tempC = normalizeRawTempC(Double.parseDouble(tempStr));
                    if (Double.isNaN(tempC)) continue;
                    String labelFile = fn.replace("_input", "_label");
                    String subLabel = readSmallSysfsFile(new File(hw, labelFile));
                    String sensorName = (subLabel != null && !subLabel.isEmpty())
                        ? (baseName + ":" + subLabel)
                        : baseName;
                    String key = sensorName.toLowerCase(Locale.ROOT);
                    ThermalSensorReading reading = classifyThermalSensor(sensorName, tempC);
                    if (!out.containsKey(key)) {
                        out.put(key, reading);
                    }
                } catch (Throwable ignored) {
                    // Ignore malformed hwmon entry
                }
            }
        }
    }

    private void populateHardwareMetrics(JSObject ret, MemoryStats mem) {
        double gbDiv = 1024.0 * 1024.0 * 1024.0;
        double totalRamGB = Math.round((mem.totalBytes / gbDiv) * 100.0) / 100.0;
        double usedRamGB = Math.round((mem.usedBytes / gbDiv) * 100.0) / 100.0;
        double freeRamGB = Math.round((mem.availBytes / gbDiv) * 100.0) / 100.0;
        double kernelAvailGB = Math.round((mem.kernelAvailBytes / gbDiv) * 100.0) / 100.0;
        double amAvailGB = Math.round((mem.amAvailBytes / gbDiv) * 100.0) / 100.0;
        double reclaimableCacheGB = Math.round((mem.reclaimableBytes / gbDiv) * 100.0) / 100.0;
        int ramUsagePercent = mem.totalBytes > 0L
            ? (int) Math.max(0L, Math.min(100L, Math.round((mem.usedBytes * 100.0) / mem.totalBytes)))
            : 0;
        int appRamMB = (int) Math.max(0L, Math.round(mem.appPssBytes / (1024.0 * 1024.0)));

        ret.put("totalRamGB", totalRamGB);
        ret.put("usedRamGB", usedRamGB);
        ret.put("freeRamGB", freeRamGB);
        ret.put("kernelAvailGB", kernelAvailGB);
        ret.put("amAvailGB", amAvailGB);
        ret.put("reclaimableCacheGB", reclaimableCacheGB);
        ret.put("ramUsagePercent", ramUsagePercent);
        ret.put("appRamMB", appRamMB);
        ret.put("lowMemory", mem.lowMemory);
        ret.put("androidSdkInt", Build.VERSION.SDK_INT);
        ret.put("cpuCores", Runtime.getRuntime().availableProcessors());

        // Collect real hardware temperature sensors (Chip/SoC/CPU/GPU preferred over battery)
        Map<String, ThermalSensorReading> sensorMap = new LinkedHashMap<>();

        // 1) Android HardwarePropertiesManager (API 24+, works when system/OEM permits)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                HardwarePropertiesManager hpm =
                    (HardwarePropertiesManager) getContext().getSystemService(Context.HARDWARE_PROPERTIES_SERVICE);
                if (hpm != null) {
                    int[] types = new int[]{
                        HardwarePropertiesManager.DEVICE_TEMPERATURE_CPU,
                        HardwarePropertiesManager.DEVICE_TEMPERATURE_GPU,
                        HardwarePropertiesManager.DEVICE_TEMPERATURE_SKIN,
                        HardwarePropertiesManager.DEVICE_TEMPERATURE_BATTERY
                    };
                    String[] names = new String[]{ "CPU-HW", "GPU-HW", "Skin-HW", "Battery-HW" };
                    String[] labels = new String[]{ "칩/CPU", "칩/GPU", "보드/스킨", "배터리" };
                    String[] cats = new String[]{ "chip", "chip", "skin", "battery" };
                    int[] prios = new int[]{ 1, 2, 4, 6 };
                    for (int i = 0; i < types.length; i++) {
                        try {
                            float[] temps = hpm.getDeviceTemperatures(types[i], HardwarePropertiesManager.TEMPERATURE_CURRENT);
                            if (temps != null) {
                                double maxValid = Double.NaN;
                                for (float t : temps) {
                                    if (t != HardwarePropertiesManager.UNDEFINED_TEMPERATURE && t >= 5f && t <= 125f) {
                                        if (Double.isNaN(maxValid) || t > maxValid) maxValid = t;
                                    }
                                }
                                if (!Double.isNaN(maxValid)) {
                                    double rounded = Math.round(maxValid * 10.0) / 10.0;
                                    sensorMap.put(names[i].toLowerCase(Locale.ROOT),
                                        new ThermalSensorReading(names[i], labels[i], cats[i], rounded, prios[i]));
                                }
                            }
                        } catch (Throwable ignored) {
                            // Individual type blocked by SELinux
                        }
                    }
                }
            } catch (Throwable ignored) {
                // HardwarePropertiesManager unavailable
            }
        }

        // 2) Linux sysfs thermal zones & hwmon
        scanThermalZonesDir(new File("/sys/class/thermal"), sensorMap);
        if (sensorMap.isEmpty()) {
            scanThermalZonesDir(new File("/sys/devices/virtual/thermal"), sensorMap);
        }
        scanHwmonDir(new File("/sys/class/hwmon"), sensorMap);

        // 3) Android BatteryManager temperature (always available fallback)
        double batteryTempC = -1.0;
        try {
            Intent battIntent = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (battIntent != null) {
                int rawTenths = battIntent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1);
                if (rawTenths > 0) {
                    double bt = Math.round((rawTenths / 10.0) * 10.0) / 10.0;
                    if (bt >= 5.0 && bt <= 95.0) {
                        batteryTempC = bt;
                        boolean hasBatterySensor = false;
                        for (ThermalSensorReading r : sensorMap.values()) {
                            if ("battery".equals(r.category)) {
                                hasBatterySensor = true;
                                break;
                            }
                        }
                        if (!hasBatterySensor) {
                            sensorMap.put("battery", new ThermalSensorReading("battery", "배터리", "battery", bt, 6));
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            // Battery intent unavailable
        }

        // 4) Android PowerManager SoC thermal status & headroom (works even on strict SELinux Android 12-16)
        int thermalStatus = 0;
        double thermalHeadroom = -1.0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    thermalStatus = pm.getCurrentThermalStatus();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        float hr = pm.getThermalHeadroom(10);
                        if (!Float.isNaN(hr) && !Float.isInfinite(hr) && hr >= 0f) {
                            thermalHeadroom = Math.round(hr * 100.0) / 100.0;
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Ignore thermal status errors
            }
        }

        // Cross-check sensors against OS thermalStatus & batteryTempC to drop stuck sentinel/trip zones
        double maxPlausibleChipC = (thermalStatus <= 1) ? 80.0 : (thermalStatus == 2 ? 88.0 : 95.0);
        if (batteryTempC > 0.0 && thermalStatus <= 1) {
            maxPlausibleChipC = Math.min(maxPlausibleChipC, batteryTempC + 36.0);
        }
        List<ThermalSensorReading> sorted = new ArrayList<>();
        for (ThermalSensorReading r : sensorMap.values()) {
            if ("battery".equals(r.category)) {
                sorted.add(r);
                continue;
            }
            if (r.tempC > maxPlausibleChipC) continue;
            sorted.add(r);
        }
        Collections.sort(sorted, new Comparator<ThermalSensorReading>() {
            @Override
            public int compare(ThermalSensorReading a, ThermalSensorReading b) {
                if (a.priority != b.priority) return Integer.compare(a.priority, b.priority);
                return Double.compare(b.tempC, a.tempC);
            }
        });

        // Pick a realistic representative chip sensor (avoid single hot/stuck outlier when multiple chip sensors exist)
        List<ThermalSensorReading> chipList = new ArrayList<>();
        for (ThermalSensorReading r : sorted) {
            if ("chip".equals(r.category)) chipList.add(r);
        }
        ThermalSensorReading bestChip = null;
        if (chipList.size() >= 3) {
            // Take upper-median (index 1 or 25% from top) of chip sensors to ignore single stuck sensors
            bestChip = chipList.get(Math.min(1, chipList.size() - 1));
        } else if (!chipList.isEmpty()) {
            bestChip = chipList.get(0);
        }
        ThermalSensorReading bestPrimary = bestChip != null ? bestChip : (sorted.isEmpty() ? null : sorted.get(0));
        for (ThermalSensorReading r : sorted) {
            if (batteryTempC < 0 && "battery".equals(r.category)) batteryTempC = r.tempC;
        }

        JSArray sensorArr = new JSArray();
        int limit = Math.min(sorted.size(), 24);
        for (int i = 0; i < limit; i++) {
            ThermalSensorReading r = sorted.get(i);
            JSObject item = new JSObject();
            item.put("name", r.name);
            item.put("label", r.label);
            item.put("category", r.category);
            item.put("tempC", r.tempC);
            sensorArr.put(item);
        }

        ret.put("primaryTempC", bestPrimary != null ? bestPrimary.tempC : -1.0);
        ret.put("primaryTempLabel", bestPrimary != null ? bestPrimary.label : "");
        ret.put("primaryTempSource", bestPrimary != null ? bestPrimary.category : "none");
        ret.put("chipTempC", bestChip != null ? bestChip.tempC : -1.0);
        ret.put("chipTempLabel", bestChip != null ? bestChip.label : "");
        ret.put("batteryTempC", batteryTempC);
        ret.put("thermalStatus", thermalStatus);
        ret.put("thermalHeadroom", thermalHeadroom);
        ret.put("thermalSensors", sensorArr);
    }

    @PluginMethod
    public void getHardwareMetrics(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                MemoryStats mem = readRealMemoryStats();
                boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
                boolean liteRtReady = liteRtEngine != null;
                boolean sdAlive = sdProcess != null && sdProcess.isAlive();

                JSObject ret = new JSObject();
                populateHardwareMetrics(ret, mem);
                ret.put("llamaRunning", llamaAlive);
                ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
                ret.put("liteRtLoaded", liteRtReady);
                ret.put("liteRtLoadedModel", liteRtReady ? liteRtLoadedModel : "");
                ret.put("sdRunning", sdAlive);
                ret.put("sdLoadedModel", sdAlive ? sdLoadedModel : "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("하드웨어 모니터링 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void cleanupDeviceMemory(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                MemoryStats before = readRealMemoryStats();
                JSArray stopped = new JSArray();

                if (llamaProcess != null && llamaProcess.isAlive()) {
                    stopped.put(llamaLoadedModel.isEmpty() ? "llama.cpp" : llamaLoadedModel);
                    stopLlamaInternal();
                }
                if (liteRtEngine != null) {
                    stopped.put(liteRtLoadedModel.isEmpty() ? "LiteRT-LM" : liteRtLoadedModel);
                    unloadLiteRtInternal();
                }
                if (sdProcess != null && sdProcess.isAlive()) {
                    stopped.put(sdLoadedModel.isEmpty() ? "SD.cpp" : sdLoadedModel);
                    stopSdInternal();
                }

                // Remove only transient scratch files in app cache (never user models, saves, or IndexedDB)
                try {
                    File cacheDir = getContext().getCacheDir();
                    if (cacheDir != null && cacheDir.isDirectory()) {
                        File[] tmpFiles = cacheDir.listFiles();
                        if (tmpFiles != null) {
                            for (File f : tmpFiles) {
                                String fn = f.getName().toLowerCase(Locale.ROOT);
                                if (f.isFile() && (fn.endsWith(".tmp") || fn.equals("kora_custom_template.jinja"))) {
                                    //noinspection ResultOfMethodCallIgnored
                                    f.delete();
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Best-effort cache file sweep
                }

                // Trim MainActivity file-resolution caches + WebView in-memory HTTP/image decode cache
                try {
                    if (getActivity() instanceof MainActivity) {
                        ((MainActivity) getActivity()).clearRuntimeCaches();
                    }
                    if (getActivity() != null && getBridge() != null && getBridge().getWebView() != null) {
                        getActivity().runOnUiThread(() -> {
                            try {
                                getBridge().getWebView().clearCache(false);
                            } catch (Throwable ignored) {
                                // Ignore WebView cache clear issues
                            }
                        });
                    }
                } catch (Throwable ignored) {
                    // Ignore UI thread bridge access errors
                }

                // Evict all non-essential background apps (keeps only core OS, launcher, keyboard, WebView & Kora Studio)
                SweepAppsResult sweep = sweepNonEssentialBackgroundApps();

                // Trigger JVM/ART finalization & GC and give Linux kernel a brief moment to reclaim child & killed pages
                System.runFinalization();
                Runtime.getRuntime().gc();
                System.gc();
                try {
                    Thread.sleep(450);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }

                MemoryStats after = readRealMemoryStats();
                long freedByUsed = Math.max(0L, before.usedBytes - after.usedBytes);
                long freedByAvail = Math.max(0L, after.availBytes - before.availBytes);
                long freedByKernel = Math.max(0L, after.kernelAvailBytes - before.kernelAvailBytes);
                long freedByApp = Math.max(0L, before.appPssBytes - after.appPssBytes);
                long bestFreedBytes = Math.max(Math.max(freedByUsed, freedByAvail), Math.max(freedByKernel, freedByApp));
                int freedMB = (int) Math.max(0L, Math.round(bestFreedBytes / (1024.0 * 1024.0)));

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("freedMB", freedMB);
                ret.put("beforeUsedGB", Math.round((before.usedBytes / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0);
                ret.put("afterUsedGB", Math.round((after.usedBytes / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0);
                ret.put("sweptAppsCount", sweep.usedRootKill ? sweep.rootForceStoppedCount : sweep.sweptCount);
                ret.put("osRestrictedOtherApps", sweep.osRestrictedOtherApps);
                ret.put("usedRootKill", sweep.usedRootKill);
                ret.put("stoppedEngines", stopped);
                populateHardwareMetrics(ret, after);
                ret.put("llamaRunning", false);
                ret.put("llamaLoadedModel", "");
                ret.put("liteRtLoaded", false);
                ret.put("liteRtLoadedModel", "");
                ret.put("sdRunning", false);
                ret.put("sdLoadedModel", "");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("메모리 정리 중 오류가 발생했습니다: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openSystemMemoryCleaner(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("컨텍스트를 가져올 수 없습니다.");
            return;
        }
        List<Intent> candidates = new ArrayList<>();

        // 1) Samsung Galaxy Device Care -> Memory screen direct entry points
        Intent samMem1 = new Intent();
        samMem1.setComponent(new ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.memory.MemoryActivity"));
        candidates.add(samMem1);

        Intent samMem2 = new Intent("com.samsung.android.sm.ACTION_RAM");
        samMem2.setPackage("com.samsung.android.lool");
        candidates.add(samMem2);

        Intent samMem3 = new Intent();
        samMem3.setComponent(new ComponentName("com.samsung.android.sm_cn", "com.samsung.android.sm.ui.memory.MemoryActivity"));
        candidates.add(samMem3);

        Intent samDash = new Intent("com.samsung.android.sm.ACTION_DASHBOARD");
        samDash.setPackage("com.samsung.android.lool");
        candidates.add(samDash);

        try {
            Intent samLaunch = ctx.getPackageManager().getLaunchIntentForPackage("com.samsung.android.lool");
            if (samLaunch != null) candidates.add(samLaunch);
        } catch (Throwable ignored) {
            // Not a Samsung device
        }

        // 2) Standard Android Settings -> Memory / Running Services / Apps fallbacks
        Intent aospMem = new Intent();
        aospMem.setComponent(new ComponentName("com.android.settings", "com.android.settings.Settings$MemorySettingsActivity"));
        candidates.add(aospMem);

        Intent runningServices = new Intent();
        runningServices.setComponent(new ComponentName("com.android.settings", "com.android.settings.Settings$RunningServicesActivity"));
        candidates.add(runningServices);

        candidates.add(new Intent(Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS));
        candidates.add(new Intent(Settings.ACTION_SETTINGS));

        for (Intent intent : candidates) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("target", intent.getComponent() != null
                    ? intent.getComponent().flattenToShortString()
                    : (intent.getAction() != null ? intent.getAction() : "settings"));
                call.resolve(ret);
                return;
            } catch (Throwable ignored) {
                // Try next intent candidate
            }
        }
        call.reject("기기 기본 메모리 관리 화면을 열 수 없습니다.");
    }

    @PluginMethod
    public void getEngineStatus(PluginCall call) {
        File llamaBin = getNativeBinary("libllama_server.so");
        File sdBin = getNativeBinary("libsd_server.so");
        File sdCliBin = getNativeBinary("libsd_cli.so");

        double freeGB = 0;
        double totalGB = 0;
        try {
            StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
            long blockSize = stat.getBlockSizeLong();
            freeGB = Math.round(((stat.getAvailableBlocksLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
            totalGB = Math.round(((stat.getBlockCountLong() * blockSize) / (1024.0 * 1024.0 * 1024.0)) * 100.0) / 100.0;
        } catch (Exception ignored) {
            // Fallback to 0
        }

        MemoryStats mem = readRealMemoryStats();

        boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
        boolean liteRtReady = liteRtEngine != null;
        boolean sdAlive = sdProcess != null && sdProcess.isAlive();

        JSObject ret = new JSObject();
        ret.put("hasLlamaBinary", llamaBin.exists() && llamaBin.canExecute());
        ret.put("hasLiteRtEngine", true);
        ret.put("hasSdBinary", sdBin.exists() && sdBin.canExecute());
        ret.put("hasSdCliBinary", sdCliBin.exists() && sdCliBin.canExecute());
        ret.put("hasNightmareEmbedded", isNightmareEmbeddedAvailable());
        ret.put("llamaBinaryPath", llamaBin.getAbsolutePath());
        ret.put("nativeLibDir", getContext().getApplicationInfo().nativeLibraryDir);
        ret.put("hasAllFilesAccess", hasAllFilesAccess());
        ret.put("llamaRunning", llamaAlive);
        ret.put("llamaLoadedModel", llamaAlive ? llamaLoadedModel : "");
        ret.put("llamaLoadedPath", llamaAlive ? llamaLoadedPath : "");
        ret.put("llamaLoadedMmprojPath", llamaAlive ? llamaLoadedMmprojPath : "");
        ret.put("llamaHasVision", llamaAlive && !llamaLoadedMmprojPath.isEmpty());
        ret.put("llamaActiveBackend", llamaAlive ? llamaActiveBackend : "");
        ret.put("llamaBaseUrl", "http://127.0.0.1:" + llamaPort + "/v1");
        ret.put("liteRtLoaded", liteRtReady);
        ret.put("liteRtLoadedModel", liteRtReady ? liteRtLoadedModel : "");
        ret.put("liteRtLoadedPath", liteRtReady ? liteRtLoadedPath : "");
        ret.put("liteRtBackend", liteRtReady ? liteRtActiveBackend : "");
        ret.put("sdRunning", sdAlive);
        ret.put("sdLoadedModel", sdAlive ? sdLoadedModel : "");
        ret.put("sdLoadedPath", sdAlive ? sdLoadedPath : "");
        ret.put("sdActiveBackend", sdAlive ? sdActiveBackend : "");
        ret.put("sdBaseUrl", "http://127.0.0.1:" + sdPort);
        ret.put("freeStorageGB", freeGB);
        ret.put("totalStorageGB", totalGB);
        populateHardwareMetrics(ret, mem);
        call.resolve(ret);
    }

    private void configureNativeAcceleratorEnv(ProcessBuilder pb, String accelerator) {
        configureNativeAcceleratorEnv(pb, accelerator, 4);
    }

    private void configureNativeAcceleratorEnv(ProcessBuilder pb, String accelerator, int hexagonDevices) {
        String nativeDir = getContext().getApplicationInfo().nativeLibraryDir;
        java.util.Map<String, String> env = pb.environment();
        // CRITICAL ORDER (verified on Snapdragon Android 12-16):
        //   nativeDir -> /system/lib64 -> /vendor/lib64 -> /vendor/lib64/egl
        // Putting /system/lib64 STRICTLY BEFORE /vendor/lib64 ensures /system/lib64/libvulkan.so
        // resolves /system/lib64/libc++.so (never /vendor/lib64/libc++.so), while /vendor/lib64
        // allows ggml-hexagon (htpdrv_init) to dlopen("libcdsprpc.so") and OpenCL to load libOpenCL.so.
        StringBuilder ld = new StringBuilder();
        ld.append(nativeDir)
          .append(":/system/lib64:/vendor/lib64:/vendor/lib64/egl");
        String existingLd = env.get("LD_LIBRARY_PATH");
        if (existingLd != null && !existingLd.isEmpty()) {
            for (String part : existingLd.split(":")) {
                String p = part.trim();
                if (!p.isEmpty()
                        && !p.equals(nativeDir)
                        && !p.equals("/system/lib64")
                        && !p.equals("/vendor/lib64")
                        && !p.equals("/vendor/lib64/egl")
                        && !p.startsWith("/apex/")) {
                    ld.append(':').append(p);
                }
            }
        }
        env.put("LD_LIBRARY_PATH", ld.toString());

        // Hexagon NPU (Snapdragon HTP) DSP skel lookup (set BOTH ADSP_LIBRARY_PATH and DSP_LIBRARY_PATH)
        String dspPath = nativeDir + ";/vendor/lib/rfsa/adsp;/vendor/dsp/cdsp;/system/lib/rfsa/adsp;/dsp";
        env.put("GGML_HEXAGON_LIBHTP_DIR", nativeDir);
        env.put("ADSP_LIBRARY_PATH", dspPath);
        env.put("DSP_LIBRARY_PATH", dspPath);
        env.put("GGML_OPENCL_KERNEL_CACHE_DIR", getContext().getCacheDir().getAbsolutePath());

        int htpCount = Math.max(1, Math.min(4, hexagonDevices));
        String acc = accelerator != null ? accelerator.trim().toLowerCase(Locale.ROOT) : "auto";
        if ("cpu".equals(acc)) {
            env.put("GGML_DISABLE_VULKAN", "1");
            env.put("GGML_VK_VISIBLE_DEVICES", "");
            // Note: ggml-hexagon clamps numeric "0" back to 1; "none" cleanly sets opt_ndev = 0.
            env.put("GGML_HEXAGON_DEVICES", "none");
            env.remove("GGML_HEXAGON_NDEV");
            env.remove("GGML_HEXAGON_POWER_MODE");
            env.remove("GGML_HEXAGON_NHVX");
            env.remove("GGML_HEXAGON_NHMX");
            env.remove("GGML_HEXAGON_OPFUSION");
            env.remove("GGML_OPENCL_DEVICE");
        } else if ("vulkan".equals(acc)) {
            env.remove("GGML_DISABLE_VULKAN");
            env.remove("GGML_VK_VISIBLE_DEVICES");
            env.put("GGML_HEXAGON_DEVICES", "none");
            env.remove("GGML_HEXAGON_NDEV");
            env.remove("GGML_HEXAGON_POWER_MODE");
            env.remove("GGML_HEXAGON_NHVX");
            env.remove("GGML_HEXAGON_NHMX");
            env.remove("GGML_HEXAGON_OPFUSION");
            env.remove("GGML_OPENCL_DEVICE");
        } else if ("hexagon_sd".equals(acc)) {
            // Hybrid SD Hexagon NPU mode: single HTP0 session (burst clock, all HVX+HMX, zero multi-session RAM bloat)
            // while keeping Vulkan visible as a peer device for K-quant LLM encoders (e.g. Qwen3.5 Q4_K_M) & safetensors VAE.
            env.put("GGML_HEXAGON_DEVICES", "1");
            env.remove("GGML_HEXAGON_NDEV");
            env.put("GGML_HEXAGON_POWER_MODE", "burst");
            env.put("GGML_HEXAGON_NHVX", "0");
            env.put("GGML_HEXAGON_NHMX", "1");
            env.put("GGML_HEXAGON_OPFUSION", "1");
            env.put("GGML_HEXAGON_HOSTBUF", "1");
            env.remove("GGML_DISABLE_VULKAN");
            env.remove("GGML_VK_VISIBLE_DEVICES");
            env.remove("GGML_OPENCL_DEVICE");
        } else if ("hexagon".equals(acc)) {
            // Full-load Hexagon NPU: up to 4 virtual HTP sessions (HTP0~HTP3), burst clock, all HVX + HMX + op fusion
            env.put("GGML_HEXAGON_DEVICES", String.valueOf(htpCount));
            env.remove("GGML_HEXAGON_NDEV");
            env.put("GGML_HEXAGON_POWER_MODE", "burst");
            env.put("GGML_HEXAGON_NHVX", "0");
            env.put("GGML_HEXAGON_NHMX", "1");
            env.put("GGML_HEXAGON_OPFUSION", "1");
            env.put("GGML_HEXAGON_HOSTBUF", "1");
            env.put("GGML_DISABLE_VULKAN", "1");
            env.put("GGML_VK_VISIBLE_DEVICES", "");
            env.remove("GGML_OPENCL_DEVICE");
        } else {
            // auto: full-load Hexagon NPU (HTP0~HTP3, burst clock, all HVX+HMX) + Vulkan GPU fallback
            env.remove("GGML_DISABLE_VULKAN");
            env.remove("GGML_VK_VISIBLE_DEVICES");
            env.put("GGML_HEXAGON_DEVICES", String.valueOf(htpCount));
            env.remove("GGML_HEXAGON_NDEV");
            env.put("GGML_HEXAGON_POWER_MODE", "burst");
            env.put("GGML_HEXAGON_NHVX", "0");
            env.put("GGML_HEXAGON_NHMX", "1");
            env.put("GGML_HEXAGON_OPFUSION", "1");
            env.put("GGML_HEXAGON_HOSTBUF", "1");
            env.remove("GGML_OPENCL_DEVICE");
        }
    }

    private String detectHardwareBackendFromLog(String line, String current) {
        if (line == null || line.isEmpty()) return current;
        String lower = line.toLowerCase(Locale.ROOT);
        if (lower.contains("htp3") && !lower.contains("error") && !lower.contains("failed")) {
            return "Hexagon NPU (HTP0~3 풀로드)";
        }
        if (lower.contains("htp1") && !lower.contains("error") && !lower.contains("failed")
                && !current.contains("HTP0~3")) {
            return "Hexagon NPU (HTP0~1+)";
        }
        if (lower.contains("htp0") || lower.contains("ggml-hex: device") || lower.contains("ggml_hexagon")) {
            if (lower.contains("error") || lower.contains("failed") || lower.contains("not found") || lower.contains("skipping")) {
                return current;
            }
            if (!current.contains("Hexagon NPU")) {
                return current.isEmpty() || "CPU".equals(current)
                    ? "Hexagon NPU (HTP)"
                    : "Hexagon NPU + " + current;
            }
        }
        int vkIdx = lower.indexOf("vulkan0:");
        if (vkIdx >= 0) {
            String rest = line.substring(vkIdx + 8).trim();
            int pipe = rest.indexOf('|');
            if (pipe > 0) rest = rest.substring(0, pipe).trim();
            int paren = rest.indexOf('(');
            if (paren > 28) rest = rest.substring(0, paren).trim();
            if (rest.length() > 36) rest = rest.substring(0, 36).trim();
            String vkName = rest.isEmpty() ? "Vulkan GPU" : ("Vulkan GPU (" + rest + ")");
            if (current.contains("Hexagon NPU")) {
                return "Hexagon NPU + " + vkName;
            }
            return vkName;
        }
        if (lower.contains("using vulkan") || lower.contains("ggml_vulkan: found")) {
            if (current.isEmpty() || "CPU".equals(current)) {
                return "Vulkan GPU";
            }
        }
        if (lower.contains("ggml_opencl") && !lower.contains("error") && !lower.contains("failed")) {
            if (current.isEmpty() || "CPU".equals(current)) {
                return "OpenCL GPU";
            }
        }
        if (lower.contains("using cpu backend") && current.isEmpty()) {
            return "CPU";
        }
        return current;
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
                    roots.add(new File(extRoot, "StableDiffusion"));
                    roots.add(new File(extRoot, "SD"));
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
                call.reject("로컬 모델 스캔 중 오류: " + e.getMessage());
            }
        });
    }

    private String classifyModelCategory(String lowerName) {
        if (lowerName.endsWith(".litertlm") || lowerName.endsWith(".task")) {
            return "llm";
        }
        if (lowerName.contains("lora")) {
            return "lora";
        }
        if (lowerName.contains("vae") || lowerName.contains("taesd") || lowerName.equals("ae.safetensors") || lowerName.equals("ae.gguf")) {
            return "vae";
        }
        if (lowerName.contains("t5xxl") || lowerName.contains("umt5") || lowerName.contains("clip_l") ||
            lowerName.contains("clip_g") || lowerName.contains("clip-l") || lowerName.contains("clip-g") ||
            lowerName.contains("mmproj") || lowerName.contains("text_encoder") ||
            ((lowerName.endsWith(".safetensors") || lowerName.endsWith(".ckpt")) && lowerName.contains("qwen2vl"))) {
            return "encoder";
        }
        // Safetensors Qwen text encoders cannot run in llama.cpp, so keep them as SD.cpp encoders;
        // GGUF Qwen3 / Qwen3.5 models are full chat LLMs that also work as SD.cpp --llm text encoders!
        if ((lowerName.endsWith(".safetensors") || lowerName.endsWith(".ckpt")) &&
            (lowerName.contains("qwen_3") || lowerName.contains("qwen3_4b") || lowerName.contains("qwen3.5") || lowerName.contains("qwen-3"))) {
            return "encoder";
        }
        if (lowerName.endsWith(".safetensors") || lowerName.endsWith(".ckpt")) {
            return "image";
        }
        if (lowerName.contains("moss") ||
            lowerName.contains("anima") ||
            lowerName.contains("krea") ||
            lowerName.contains("ideogram") ||
            lowerName.contains("minimax") ||
            lowerName.contains("flux") ||
            lowerName.contains("sdxl") ||
            lowerName.contains("illustrious") ||
            lowerName.contains("pony") ||
            lowerName.contains("noobai") ||
            lowerName.contains("sd15") ||
            lowerName.contains("sd_xl") ||
            lowerName.contains("sd3") ||
            lowerName.contains("chroma") ||
            lowerName.contains("z-image") ||
            lowerName.contains("z_image") ||
            lowerName.contains("qwen-image") ||
            lowerName.contains("qwen_image") ||
            lowerName.contains("wan2") ||
            lowerName.contains("wan_2") ||
            lowerName.contains("ovis-image") ||
            lowerName.contains("hidream")) {
            return "image";
        }
        return "llm";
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
            } else if (f.isFile() && f.length() >= 8L * 1024L * 1024L) {
                String lower = name.toLowerCase(Locale.ROOT);
                boolean isSupportedModelExt =
                    lower.endsWith(".gguf") ||
                    lower.endsWith(".litertlm") ||
                    lower.endsWith(".task") ||
                    lower.endsWith(".safetensors") ||
                    lower.endsWith(".ckpt");
                if (isSupportedModelExt) {
                    String path;
                    try {
                        path = f.getCanonicalPath();
                    } catch (Exception e) {
                        path = f.getAbsolutePath();
                    }
                    if (!seen.add(path)) continue;
                    String category = classifyModelCategory(lower);
                    JSObject obj = new JSObject();
                    obj.put("path", path);
                    obj.put("name", name);
                    obj.put("sizeBytes", f.length());
                    obj.put("folder", f.getParent() != null ? f.getParent() : "");
                    obj.put("category", category);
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
        String mmprojPath = call.getString("mmprojPath", "");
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
        String accelerator = call.getString("accelerator", "auto");
        boolean maxMemoryMode = safeBool(call, "maxMemoryMode", true);

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("실행할 GGUF 모델 파일 경로를 먼저 선택해 주세요.");
            return;
        }
        File modelFile = new File(modelPath);
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + modelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }
        File mmprojFile = null;
        if (mmprojPath != null && !mmprojPath.trim().isEmpty()) {
            File candidateMmproj = new File(mmprojPath.trim());
            if (!candidateMmproj.exists() || !candidateMmproj.canRead()) {
                call.reject("비전 프로젝터(mmproj) 파일에 접근할 수 없습니다: " + mmprojPath);
                return;
            }
            mmprojFile = candidateMmproj;
        }
        File llamaBin = getNativeBinary("libllama_server.so");
        if (!llamaBin.exists() || !llamaBin.canExecute()) {
            call.reject("내장 llama.cpp 바이너리(libllama_server.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        final File resolvedMmproj = mmprojFile;

        IO_EXECUTOR.execute(() -> {
            try {
                // Free competing native runtimes (LiteRT-LM & SD.cpp) before loading a GGUF model
                unloadLiteRtInternal();
                stopSdInternal();
                stopLlamaInternal();

                long totalWeightBytes = modelFile.length() + (resolvedMmproj != null ? resolvedMmproj.length() : 0L);
                if (maxMemoryMode && totalWeightBytes > 2L * 1024L * 1024L * 1024L) {
                    sweepNonEssentialBackgroundApps();
                    System.gc();
                } else if (totalWeightBytes > 3L * 1024L * 1024L * 1024L) {
                    System.gc();
                }

                long availRamBytes = readRealMemoryStats().availBytes;

                int effCtx = Math.max(512, contextSize);
                int effBatch = Math.max(64, batchSize);
                int effUbatch = Math.max(32, Math.min(effBatch, ubatchSize));
                boolean effMmap = useMmap;
                boolean effMlock = useMlock;
                String safeK = (kvCacheTypeK != null && VALID_KV_TYPES.contains(kvCacheTypeK.toLowerCase(Locale.ROOT)))
                    ? kvCacheTypeK.toLowerCase(Locale.ROOT)
                    : "f16";
                String safeV = (kvCacheTypeV != null && VALID_KV_TYPES.contains(kvCacheTypeV.toLowerCase(Locale.ROOT)))
                    ? kvCacheTypeV.toLowerCase(Locale.ROOT)
                    : "f16";
                String faMode = "auto";
                if ("on".equalsIgnoreCase(flashAttn)) faMode = "on";
                else if ("off".equalsIgnoreCase(flashAttn)) faMode = "off";

                String effAcc = accelerator != null ? accelerator : "auto";
                String nglArg;
                if ("cpu".equalsIgnoreCase(effAcc)) {
                    nglArg = "0";
                } else if ("hexagon".equalsIgnoreCase(effAcc) && nGpuLayers < 0) {
                    nglArg = "99";
                } else if (nGpuLayers < 0) {
                    nglArg = "auto";
                } else {
                    nglArg = String.valueOf(nGpuLayers);
                }

                boolean noMmprojOffload = false;
                boolean appliedAutoTightFit = false;

                // RAM-aware large-model optimization: prevents Vulkan anonymous allocation OOM / Android LMK SIGKILL
                if (maxMemoryMode && availRamBytes > 0L) {
                    double pressure = (double) totalWeightBytes / (double) availRamBytes;
                    if (pressure > 0.50) {
                        effMlock = false;
                        effMmap = true;
                    }
                    if (pressure > 0.60) {
                        appliedAutoTightFit = true;
                        effBatch = Math.min(effBatch, 512);
                        effUbatch = Math.min(effUbatch, 256);
                        if ("f16".equals(safeK) || "bf16".equals(safeK) || "f32".equals(safeK) || "q8_0".equals(safeK)) {
                            safeK = "q4_0";
                        }
                        if ("f16".equals(safeV) || "bf16".equals(safeV) || "f32".equals(safeV) || "q8_0".equals(safeV)) {
                            safeV = "q4_0";
                        }
                        faMode = "on";
                        if (resolvedMmproj != null) {
                            noMmprojOffload = true;
                        }
                    }
                    if (pressure > 0.90 && "auto".equalsIgnoreCase(effAcc) && nGpuLayers < 0) {
                        // Model exceeds ~90% of free anonymous RAM: use demand-paged CPU mmap so UFS storage backs weights safely
                        nglArg = "0";
                        effAcc = "cpu";
                        effCtx = Math.min(effCtx, 4096);
                    }
                }

                probeLlamaCapabilities(llamaBin);

                long bootTimeoutMs = totalWeightBytes > 5L * 1024L * 1024L * 1024L ? 180_000L : 90_000L;
                // Default full-load 4/4 HTP sessions (HTP0~HTP3) on Snapdragon Hexagon NPU
                int initialHtpDevices = ("hexagon".equalsIgnoreCase(effAcc) || "auto".equalsIgnoreCase(effAcc)) ? 4 : 1;

                String firstErr = launchLlamaAttempt(
                    llamaBin, modelFile, resolvedMmproj, port, effCtx, threads, threadsBatch,
                    effBatch, effUbatch, nglArg, safeK, safeV, faMode, effMmap, effMlock,
                    contextShift, useJinja, chatTemplateMode, customChatTemplate,
                    ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload, bootTimeoutMs, initialHtpDevices
                );

                // If 4 concurrent HTP sessions fail on a chipset with lower CDSP session cap, retry cleanly with 1 HTP session
                if (firstErr != null && initialHtpDevices > 1 && !looksLikeLlamaOomError(firstErr)) {
                    stopLlamaInternal();
                    firstErr = launchLlamaAttempt(
                        llamaBin, modelFile, resolvedMmproj, port, effCtx, threads, threadsBatch,
                        effBatch, effUbatch, nglArg, safeK, safeV, faMode, effMmap, effMlock,
                        contextShift, useJinja, chatTemplateMode, customChatTemplate,
                        ropeFreqBase, ropeFreqScale, effAcc, maxMemoryMode, noMmprojOffload, bootTimeoutMs, 1
                    );
                }

                boolean memoryRescueUsed = appliedAutoTightFit && "0".equals(nglArg);

                // Automatic Ultra-Low-RAM CPU mmap rescue retry if GPU offload hit Vulkan OOM / LMK SIGKILL (exit 137)
                if (firstErr != null && maxMemoryMode && !"0".equals(nglArg) && looksLikeLlamaOomError(firstErr)) {
                    stopLlamaInternal();
                    System.gc();
                    int rescueCtx = Math.min(effCtx, 4096);
                    String rescueErr = launchLlamaAttempt(
                        llamaBin, modelFile, resolvedMmproj, port, rescueCtx, threads, threadsBatch,
                        512, 256, "0", "q4_0", "q4_0", "on", true, false,
                        contextShift, useJinja, chatTemplateMode, customChatTemplate,
                        ropeFreqBase, ropeFreqScale, "cpu", true, resolvedMmproj != null,
                        Math.max(bootTimeoutMs, 150_000L), 1
                    );
                    if (rescueErr == null) {
                        firstErr = null;
                        memoryRescueUsed = true;
                    } else {
                        firstErr = rescueErr;
                    }
                }

                if (firstErr != null) {
                    call.reject(firstErr);
                    return;
                }

                String detected = llamaActiveBackend.isEmpty() ? "CPU" : llamaActiveBackend;
                if (memoryRescueUsed && !detected.contains("메모리 최적화")) {
                    detected = detected + " (대용량 메모리 최적화)";
                }
                llamaActiveBackend = detected;
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("baseUrl", "http://127.0.0.1:" + port + "/v1");
                ret.put("modelName", modelFile.getName());
                ret.put("modelPath", modelFile.getAbsolutePath());
                ret.put("mmprojPath", resolvedMmproj != null ? resolvedMmproj.getAbsolutePath() : "");
                ret.put("hasVision", resolvedMmproj != null);
                ret.put("port", port);
                ret.put("backend", detected);
                ret.put("memoryRescueMode", memoryRescueUsed);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("내장 llama.cpp 실행 실패: " + e.getMessage());
            }
        });
    }

    private synchronized void probeLlamaCapabilities(File llamaBin) {
        if (llamaCapsProbed) return;
        try {
            List<String> helpCmd = new ArrayList<>();
            helpCmd.add(llamaBin.getAbsolutePath());
            helpCmd.add("--help");
            String helpOut = runQuickProbeCommand(helpCmd, "cpu", 4L);
            llamaSupportsLoadModeFlag = helpOut.contains("--load-mode");
        } catch (Exception ignored) {
            llamaSupportsLoadModeFlag = false;
        } finally {
            llamaCapsProbed = true;
        }
    }

    private boolean looksLikeLlamaOomError(String errText) {
        if (errText == null) return false;
        String lower = errText.toLowerCase(Locale.ROOT);
        return lower.contains("exit 137") ||
            lower.contains("exit 9") ||
            lower.contains("out of memory") ||
            lower.contains("out_of_device_memory") ||
            lower.contains("out_of_host_memory") ||
            lower.contains("failed to allocate") ||
            lower.contains("bad_alloc") ||
            lower.contains("not enough memory") ||
            lower.contains("vulkan");
    }

    private String launchLlamaAttempt(
        File llamaBin,
        File modelFile,
        File mmprojFile,
        int port,
        int contextSize,
        int threads,
        int threadsBatch,
        int batchSize,
        int ubatchSize,
        String nglArg,
        String safeK,
        String safeV,
        String faMode,
        boolean useMmap,
        boolean useMlock,
        boolean contextShift,
        boolean useJinja,
        String chatTemplateMode,
        String customChatTemplate,
        double ropeFreqBase,
        double ropeFreqScale,
        String accelerator,
        boolean maxMemoryMode,
        boolean noMmprojOffload,
        long timeoutMs,
        int hexagonDevices
    ) throws Exception {
        llamaPort = port;
        llamaLoadedModel = modelFile.getName();
        llamaLoadedPath = modelFile.getAbsolutePath();
        llamaLoadedMmprojPath = mmprojFile != null ? mmprojFile.getAbsolutePath() : "";
        llamaActiveBackend = "";
        synchronized (llamaLogRing) {
            llamaLogRing.clear();
        }

        List<String> cmd = new ArrayList<>();
        cmd.add(llamaBin.getAbsolutePath());
        cmd.add("-m");
        cmd.add(modelFile.getAbsolutePath());
        if (mmprojFile != null) {
            cmd.add("--mmproj");
            cmd.add(mmprojFile.getAbsolutePath());
            if (noMmprojOffload) {
                cmd.add("--no-mmproj-offload");
            }
        }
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

        if (maxMemoryMode) {
            cmd.add("--no-warmup");
            cmd.add("--no-webui");
        }

        cmd.add("-ngl");
        cmd.add(nglArg);

        cmd.add("-ctk");
        cmd.add(safeK);
        cmd.add("-ctv");
        cmd.add(safeV);

        cmd.add("--flash-attn");
        cmd.add(faMode);

        if (llamaSupportsLoadModeFlag) {
            if (!useMmap && !useMlock) {
                cmd.add("--load-mode");
                cmd.add("none");
            } else if (!useMmap && useMlock) {
                cmd.add("--load-mode");
                cmd.add("mlock");
            } else if (useMmap && useMlock) {
                cmd.add("--load-mode");
                cmd.add("mmap+mlock");
            }
        } else {
            if (!useMmap) {
                cmd.add("--no-mmap");
            }
            if (useMlock) {
                cmd.add("--mlock");
            }
        }

        cmd.add(contextShift ? "--context-shift" : "--no-context-shift");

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

        if (ropeFreqBase > 0.0) {
            cmd.add("--rope-freq-base");
            cmd.add(String.valueOf(ropeFreqBase));
        }
        if (ropeFreqScale > 0.0) {
            cmd.add("--rope-freq-scale");
            cmd.add(String.valueOf(ropeFreqScale));
        }

        ProcessBuilder pb = new ProcessBuilder(cmd);
        configureNativeAcceleratorEnv(pb, accelerator, hexagonDevices);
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

        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (!proc.isAlive()) {
                String tail = getLlamaLogTail();
                llamaLoadedModel = "";
                llamaLoadedPath = "";
                llamaLoadedMmprojPath = "";
                llamaActiveBackend = "";
                return "내장 llama.cpp 서버가 종료되었습니다 (exit " + proc.exitValue() + "): " + tail;
            }
            if (checkLocalHttpOk("http://127.0.0.1:" + port + "/health")) {
                return null;
            }
            Thread.sleep(450);
        }

        stopLlamaInternal();
        return "내장 llama.cpp 모델 로딩 시간 초과 (" + (timeoutMs / 1000L) + "초). 로그: " + getLlamaLogTail();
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
        llamaLoadedMmprojPath = "";
        llamaActiveBackend = "";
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
        llamaActiveBackend = detectHardwareBackendFromLog(line, llamaActiveBackend);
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
            conn.setRequestProperty("Connection", "close");
            return conn.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ==================== 1B. Embedded stable-diffusion.cpp Engine (.safetensors / .gguf / .ckpt) ====================

    private String runQuickProbeCommand(List<String> cmd, String accelerator, long timeoutSec) {
        Process proc = null;
        try {
            ProcessBuilder pb = new ProcessBuilder(cmd);
            configureNativeAcceleratorEnv(pb, accelerator);
            pb.redirectErrorStream(true);
            pb.directory(getContext().getCacheDir());
            proc = pb.start();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream is = proc.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) {
                    if (out.size() < 65536) {
                        out.write(buf, 0, n);
                    }
                }
            }
            proc.waitFor(timeoutSec, java.util.concurrent.TimeUnit.SECONDS);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Exception ignored) {
            return "";
        } finally {
            if (proc != null && proc.isAlive()) {
                proc.destroyForcibly();
            }
        }
    }

    private synchronized void probeSdCapabilities(File sdBin) {
        if (sdCapsProbed) return;
        try {
            List<String> helpCmd = new ArrayList<>();
            helpCmd.add(sdBin.getAbsolutePath());
            helpCmd.add("--help");
            String helpOut = runQuickProbeCommand(helpCmd, "cpu", 4L);

            sdSupportsBackendFlag = helpOut.contains("--backend");
            sdSupportsParamsBackendFlag = helpOut.contains("--params-backend");
            sdSupportsLegacyFlashAttnFlag = helpOut.contains("--flash-attn");
            sdSupportsLegacyConvDirectFlag = helpOut.contains("--conv-direct");
            sdSupportsTokenizerFlag = helpOut.contains("--tokenizer");
            sdSupportsCorsOriginsFlag = helpOut.contains("--cors-origins");
            sdSupportsSlgFlag = helpOut.contains("--slg-scale");
            sdSupportsMaxVramFlag = helpOut.contains("--max-vram");
            sdSupportsBatchedCfgFlag = helpOut.contains("--batched-cfg");
            sdSupportsCondCacheFlag = helpOut.contains("--conditioning-cache-size");
            sdSupportsDisablePrefetchFlag = helpOut.contains("--disable-prefetch");

            boolean hasSdHtpSkel = false;
            File nativeDir = new File(getContext().getApplicationInfo().nativeLibraryDir);
            File[] libs = nativeDir.listFiles();
            if (libs != null) {
                for (File f : libs) {
                    String nm = f.getName();
                    if (nm.startsWith("libggml-sd-htp-") && nm.endsWith(".so")) {
                        hasSdHtpSkel = true;
                        break;
                    }
                }
            }

            if (helpOut.contains("--list-devices")) {
                List<String> devCmd = new ArrayList<>();
                devCmd.add(sdBin.getAbsolutePath());
                devCmd.add("--list-devices");
                String devOut = runQuickProbeCommand(devCmd, hasSdHtpSkel ? "hexagon_sd" : "vulkan", 6L);
                String lowerDevOut = devOut.toLowerCase(Locale.ROOT);
                sdVulkanDetected = lowerDevOut.contains("vulkan0") || lowerDevOut.contains("vulkan");
                if (hasSdHtpSkel) {
                    boolean cdspFailed = devOut.contains("failed to load libcdsprpc.so")
                        || devOut.contains("failed to load /vendor/lib64/libcdsprpc.so");
                    int count = 0;
                    if (!cdspFailed) {
                        for (int idx = 0; idx < 4; idx++) {
                            if (devOut.contains("HTP" + idx)) {
                                count++;
                            }
                        }
                    }
                    sdHexagonCount = count;
                    sdHexagonDetected = count > 0;
                } else {
                    sdHexagonCount = 0;
                    sdHexagonDetected = false;
                }
            } else {
                sdVulkanDetected = false;
                sdHexagonCount = 0;
                sdHexagonDetected = false;
            }
        } catch (Exception ignored) {
            sdHexagonCount = 0;
            sdHexagonDetected = false;
        } finally {
            sdCapsProbed = true;
        }
    }

    private boolean isHexagonIncompatibleKQuant(String lowerFileName) {
        if (lowerFileName == null || !lowerFileName.endsWith(".gguf")) return false;
        return lowerFileName.contains("q2_k")
            || lowerFileName.contains("q3_k")
            || lowerFileName.contains("q4_k")
            || lowerFileName.contains("q5_k")
            || lowerFileName.contains("q6_k")
            || lowerFileName.contains("iq2_")
            || lowerFileName.contains("iq3_")
            || lowerFileName.contains("iq4_");
    }

    /**
     * ggml-hexagon natively accelerates Q4_0 / Q5_0 / Q5_1 / Q8_0 / MXFP4 GGUF tensors on Snapdragon HTP.
     * Safetensors (e.g. INT8 ConvRot, FP8, BF16, FP16) and K-quants (Q4_K_M, Q5_K, Q6_K) fall back/repack
     * heavily on HTP and cause massive RAM spikes, so Auto mode routes them to Adreno Vulkan GPU instead.
     */
    private boolean isHexagonOptimalSdModel(String lowerFileName) {
        if (lowerFileName == null || !lowerFileName.endsWith(".gguf")) return false;
        if (isHexagonIncompatibleKQuant(lowerFileName)) return false;
        return lowerFileName.contains("q4_0")
            || lowerFileName.contains("q5_0")
            || lowerFileName.contains("q5_1")
            || lowerFileName.contains("q8_0")
            || lowerFileName.contains("mxfp4");
    }

    @PluginMethod
    public void startSdServer(PluginCall call) {
        String modelPath = call.getString("modelPath", "");
        int port = safeInt(call, "port", 8081);
        boolean useDiffusionModelFlag = safeBool(call, "useDiffusionModelFlag", false);
        String vaePath = call.getString("vaePath", "");
        String taesdPath = call.getString("taesdPath", "");
        String llmPath = call.getString("llmPath", "");
        String t5xxlPath = call.getString("t5xxlPath", "");
        String clipLPath = call.getString("clipLPath", "");
        String clipGPath = call.getString("clipGPath", "");
        String tokenizerPath = call.getString("tokenizerPath", "");
        String controlNetPath = call.getString("controlNetPath", "");
        String embdDir = call.getString("embdDir", "");
        String loraDir = call.getString("loraDir", "");
        int defaultThreads = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() / 2));
        int threads = safeInt(call, "threads", defaultThreads);
        String flashAttn = call.getString("flashAttn", "auto");
        double flowShift = safeDouble(call, "flowShift", 0.0);
        int clipSkip = safeInt(call, "clipSkip", -1);
        double eta = safeDouble(call, "eta", -1.0);
        String customSigmas = call.getString("customSigmas", "");
        boolean vaeTiling = safeBool(call, "vaeTiling", true);
        double vaeTileOverlap = safeDouble(call, "vaeTileOverlap", 0.5);
        boolean offloadToCpu = safeBool(call, "offloadToCpu", false);
        boolean useMmap = safeBool(call, "useMmap", true);
        String weightType = call.getString("weightType", "auto");
        String tensorTypeRules = call.getString("tensorTypeRules", "");
        String prediction = call.getString("prediction", "auto");
        String rng = call.getString("rng", "auto");
        String samplerRng = call.getString("samplerRng", "auto");
        String stepCacheMode = call.getString("stepCacheMode", "default");
        double stepCacheThreshold = safeDouble(call, "stepCacheThreshold", 0.15);
        double stepCacheStart = safeDouble(call, "stepCacheStart", 0.15);
        double stepCacheEnd = safeDouble(call, "stepCacheEnd", 0.95);
        String slgLayers = call.getString("slgLayers", "");
        double slgScale = safeDouble(call, "slgScale", 0.0);
        double slgStart = safeDouble(call, "slgStart", 0.01);
        double slgEnd = safeDouble(call, "slgEnd", 0.2);
        String extraModelArgs = call.getString("extraModelArgs", "");
        String loraApplyMode = call.getString("loraApplyMode", "auto");
        boolean clipOnCpu = safeBool(call, "clipOnCpu", false);
        boolean vaeOnCpu = safeBool(call, "vaeOnCpu", false);
        boolean diffusionFlashAttn = safeBool(call, "diffusionFlashAttn", true);
        boolean diffusionConvDirect = safeBool(call, "diffusionConvDirect", false);
        boolean vaeConvDirect = safeBool(call, "vaeConvDirect", false);
        String accelerator = call.getString("accelerator", "auto");
        boolean vulkanSafeMode = safeBool(call, "vulkanSafeMode", false);

        if (modelPath == null || modelPath.trim().isEmpty()) {
            call.reject("실행할 이미지 생성 모델 파일(.safetensors / .gguf / .ckpt)을 먼저 선택해 주세요.");
            return;
        }
        File modelFile = new File(modelPath.trim());
        if (!modelFile.exists() || !modelFile.canRead()) {
            call.reject("모델 파일에 접근할 수 없습니다: " + modelPath + " (모든 파일 접근 권한을 확인해 주세요)");
            return;
        }
        File sdBin = getNativeBinary("libsd_server.so");
        if (!sdBin.exists() || !sdBin.canExecute()) {
            call.reject("내장 stable-diffusion.cpp 바이너리(libsd_server.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                stopSdInternal();

                // Reclaim cached background apps BEFORE measuring availGiB so --max-vram gets accurate headroom
                long totalSdWeightBytes = modelFile.length();
                if (llmPath != null && !llmPath.trim().isEmpty()) {
                    File lf = new File(llmPath.trim());
                    if (lf.isFile()) totalSdWeightBytes += lf.length();
                }
                if (t5xxlPath != null && !t5xxlPath.trim().isEmpty()) {
                    File tf = new File(t5xxlPath.trim());
                    if (tf.isFile()) totalSdWeightBytes += tf.length();
                }
                if (totalSdWeightBytes > 2L * 1024L * 1024L * 1024L) {
                    sweepNonEssentialBackgroundApps();
                    System.gc();
                }

                sdPort = port;
                sdLoadedModel = modelFile.getName();
                sdLoadedPath = modelFile.getAbsolutePath();
                sdActiveBackend = "";
                sdPhase = "모델 로드 및 하드웨어 초기화 중...";
                sdCurrentStep = 0;
                sdTotalSteps = 0;
                sdSecPerStep = 0.0;
                sdSamplingActive = false;
                sdLastLogLine = "";
                sdFirstErrorLine = "";
                synchronized (sdLogRing) {
                    sdLogRing.clear();
                }

                probeSdCapabilities(sdBin);

                String lowerFile = modelFile.getName().toLowerCase(Locale.ROOT);
                boolean looksStandaloneDit =
                    lowerFile.contains("moss") ||
                    lowerFile.contains("anima") ||
                    lowerFile.contains("flux") ||
                    lowerFile.contains("z-image") ||
                    lowerFile.contains("z_image") ||
                    lowerFile.contains("qwen-image") ||
                    lowerFile.contains("qwen_image") ||
                    lowerFile.contains("chroma") ||
                    lowerFile.contains("krea");

                boolean autoDiffusionFlag = useDiffusionModelFlag || looksStandaloneDit || (
                    (llmPath != null && !llmPath.trim().isEmpty()) ||
                    (t5xxlPath != null && !t5xxlPath.trim().isEmpty())
                );

                String requestedAcc = accelerator != null ? accelerator.trim().toLowerCase(Locale.ROOT) : "auto";
                String effectiveAcc = requestedAcc;
                boolean useHexagonNpu = false;

                if ("hexagon".equals(requestedAcc)) {
                    if (sdHexagonDetected && sdSupportsBackendFlag) {
                        useHexagonNpu = true;
                        effectiveAcc = "hexagon";
                    } else {
                        effectiveAcc = "vulkan";
                        pushSdLog("Hexagon NPU (HTP0) 미감지 또는 미지원 빌드 — Vulkan GPU로 자동 전환합니다.");
                    }
                } else if ("auto".equals(requestedAcc)) {
                    if (sdHexagonDetected && sdSupportsBackendFlag && isHexagonOptimalSdModel(lowerFile)) {
                        useHexagonNpu = true;
                        effectiveAcc = "hexagon";
                    } else {
                        effectiveAcc = "vulkan";
                    }
                } else if (!"cpu".equals(requestedAcc)) {
                    effectiveAcc = "vulkan";
                }

                int availCores = Runtime.getRuntime().availableProcessors();
                int effectiveThreads = Math.max(1, threads);
                if (effectiveThreads <= 4 && availCores >= 6) {
                    effectiveThreads = Math.min(6, Math.max(4, availCores - 2));
                }

                String launchErr = null;
                if (useHexagonNpu) {
                    // Single HTP0 full-load session (100% HVX/HMX/MAX burst clock without 4x virtual session RAM bloat)
                    launchErr = launchSdAttempt(
                        sdBin, modelFile, port, autoDiffusionFlag,
                        vaePath, taesdPath, llmPath, t5xxlPath, clipLPath, clipGPath,
                        tokenizerPath, controlNetPath, embdDir, loraDir,
                        effectiveThreads, flashAttn, flowShift, clipSkip, eta, customSigmas,
                        vaeTiling, vaeTileOverlap, offloadToCpu, useMmap,
                        weightType, tensorTypeRules, prediction, rng, samplerRng,
                        stepCacheMode, stepCacheThreshold, stepCacheStart, stepCacheEnd,
                        slgLayers, slgScale, slgStart, slgEnd, extraModelArgs, loraApplyMode,
                        clipOnCpu, vaeOnCpu, diffusionFlashAttn, diffusionConvDirect, vaeConvDirect,
                        "hexagon", 1, vulkanSafeMode
                    );

                    // Automatic Vulkan GPU fallback if Hexagon FastRPC session fails on this device/model
                    if (launchErr != null) {
                        stopSdInternal();
                        launchErr = launchSdAttempt(
                            sdBin, modelFile, port, autoDiffusionFlag,
                            vaePath, taesdPath, llmPath, t5xxlPath, clipLPath, clipGPath,
                            tokenizerPath, controlNetPath, embdDir, loraDir,
                            effectiveThreads, flashAttn, flowShift, clipSkip, eta, customSigmas,
                            vaeTiling, vaeTileOverlap, offloadToCpu, useMmap,
                            weightType, tensorTypeRules, prediction, rng, samplerRng,
                            stepCacheMode, stepCacheThreshold, stepCacheStart, stepCacheEnd,
                            slgLayers, slgScale, slgStart, slgEnd, extraModelArgs, loraApplyMode,
                            clipOnCpu, vaeOnCpu, diffusionFlashAttn, diffusionConvDirect, vaeConvDirect,
                            "vulkan", 1, vulkanSafeMode
                        );
                    }
                } else {
                    launchErr = launchSdAttempt(
                        sdBin, modelFile, port, autoDiffusionFlag,
                        vaePath, taesdPath, llmPath, t5xxlPath, clipLPath, clipGPath,
                        tokenizerPath, controlNetPath, embdDir, loraDir,
                        effectiveThreads, flashAttn, flowShift, clipSkip, eta, customSigmas,
                        vaeTiling, vaeTileOverlap, offloadToCpu, useMmap,
                        weightType, tensorTypeRules, prediction, rng, samplerRng,
                        stepCacheMode, stepCacheThreshold, stepCacheStart, stepCacheEnd,
                        slgLayers, slgScale, slgStart, slgEnd, extraModelArgs, loraApplyMode,
                        clipOnCpu, vaeOnCpu, diffusionFlashAttn, diffusionConvDirect, vaeConvDirect,
                        effectiveAcc, 1, vulkanSafeMode
                    );
                }

                if (launchErr != null) {
                    call.reject(launchErr);
                    return;
                }

                String detected = sdActiveBackend.isEmpty() ? "CPU" : sdActiveBackend;
                sdActiveBackend = detected;
                sdPhase = "준비 완료 (" + detected + ")";
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("baseUrl", "http://127.0.0.1:" + port);
                ret.put("modelName", modelFile.getName());
                ret.put("modelPath", modelFile.getAbsolutePath());
                ret.put("port", port);
                ret.put("backend", detected);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("내장 stable-diffusion.cpp 실행 실패: " + e.getMessage());
            }
        });
    }

    private String launchSdAttempt(
        File sdBin,
        File modelFile,
        int port,
        boolean autoDiffusionFlag,
        String vaePath,
        String taesdPath,
        String llmPath,
        String t5xxlPath,
        String clipLPath,
        String clipGPath,
        String tokenizerPath,
        String controlNetPath,
        String embdDir,
        String loraDir,
        int effectiveThreads,
        String flashAttn,
        double flowShift,
        int clipSkip,
        double eta,
        String customSigmas,
        boolean vaeTiling,
        double vaeTileOverlap,
        boolean offloadToCpu,
        boolean useMmap,
        String weightType,
        String tensorTypeRules,
        String prediction,
        String rng,
        String samplerRng,
        String stepCacheMode,
        double stepCacheThreshold,
        double stepCacheStart,
        double stepCacheEnd,
        String slgLayers,
        double slgScale,
        double slgStart,
        double slgEnd,
        String extraModelArgs,
        String loraApplyMode,
        boolean clipOnCpu,
        boolean vaeOnCpu,
        boolean diffusionFlashAttn,
        boolean diffusionConvDirect,
        boolean vaeConvDirect,
        String attemptAcc,
        int attemptHexDevices,
        boolean vulkanSafeMode
    ) throws Exception {
        boolean useHexagonNpu = "hexagon".equalsIgnoreCase(attemptAcc);
        boolean isCpuOnly = "cpu".equalsIgnoreCase(attemptAcc);

        sdPort = port;
        sdLoadedModel = modelFile.getName();
        sdLoadedPath = modelFile.getAbsolutePath();
        sdActiveBackend = "";
        sdPhase = useHexagonNpu
            ? "Hexagon NPU 초기화 및 모델 로드 중..."
            : (isCpuOnly ? "CPU 모델 로드 중..." : "Vulkan GPU 초기화 및 모델 로드 중...");
        sdCurrentStep = 0;
        sdTotalSteps = 0;
        sdSecPerStep = 0.0;
        sdSamplingActive = false;
        sdLastLogLine = "";
        sdFirstErrorLine = "";
        sdExitCode = -1;
        synchronized (sdLogRing) {
            sdLogRing.clear();
        }

        List<String> cmd = new ArrayList<>();
        cmd.add(sdBin.getAbsolutePath());
        cmd.add("--listen-ip");
        cmd.add("127.0.0.1");
        cmd.add("--listen-port");
        cmd.add(String.valueOf(port));
        if (sdSupportsCorsOriginsFlag) {
            cmd.add("--cors-origins");
            cmd.add("http://localhost,https://localhost,capacitor://localhost,http://127.0.0.1:3000,http://localhost:3000");
        }

        if (autoDiffusionFlag) {
            cmd.add("--diffusion-model");
        } else {
            cmd.add("-m");
        }
        cmd.add(modelFile.getAbsolutePath());

        if (vaePath != null && !vaePath.trim().isEmpty()) {
            File vf = new File(vaePath.trim());
            if (vf.isFile() && vf.canRead()) {
                cmd.add("--vae");
                cmd.add(vf.getAbsolutePath());
            }
        }
        if (taesdPath != null && !taesdPath.trim().isEmpty()) {
            File taf = new File(taesdPath.trim());
            if (taf.isFile() && taf.canRead()) {
                cmd.add("--taesd");
                cmd.add(taf.getAbsolutePath());
            }
        }
        if (llmPath != null && !llmPath.trim().isEmpty()) {
            File lf = new File(llmPath.trim());
            if (lf.isFile() && lf.canRead()) {
                cmd.add("--llm");
                cmd.add(lf.getAbsolutePath());
            }
        }
        if (t5xxlPath != null && !t5xxlPath.trim().isEmpty()) {
            File tf = new File(t5xxlPath.trim());
            if (tf.isFile() && tf.canRead()) {
                cmd.add("--t5xxl");
                cmd.add(tf.getAbsolutePath());
            }
        }
        if (clipLPath != null && !clipLPath.trim().isEmpty()) {
            File cf = new File(clipLPath.trim());
            if (cf.isFile() && cf.canRead()) {
                cmd.add("--clip_l");
                cmd.add(cf.getAbsolutePath());
            }
        }
        if (clipGPath != null && !clipGPath.trim().isEmpty()) {
            File cg = new File(clipGPath.trim());
            if (cg.isFile() && cg.canRead()) {
                cmd.add("--clip_g");
                cmd.add(cg.getAbsolutePath());
            }
        }
        if (tokenizerPath != null && !tokenizerPath.trim().isEmpty() && sdSupportsTokenizerFlag) {
            File tkf = new File(tokenizerPath.trim());
            if (tkf.isFile() && tkf.canRead()) {
                cmd.add("--tokenizer");
                cmd.add(tkf.getAbsolutePath());
            }
        }
        if (controlNetPath != null && !controlNetPath.trim().isEmpty()) {
            File cnf = new File(controlNetPath.trim());
            if (cnf.isFile() && cnf.canRead()) {
                cmd.add("--control-net");
                cmd.add(cnf.getAbsolutePath());
            }
        }
        if (embdDir != null && !embdDir.trim().isEmpty()) {
            File ed = new File(embdDir.trim());
            if (ed.isDirectory() && ed.canRead()) {
                cmd.add("--embd-dir");
                cmd.add(ed.getAbsolutePath());
            }
        }
        if (loraDir != null && !loraDir.trim().isEmpty()) {
            File ld = new File(loraDir.trim());
            if (ld.isDirectory() && ld.canRead()) {
                cmd.add("--lora-model-dir");
                cmd.add(ld.getAbsolutePath());
            }
        } else if (modelFile.getParentFile() != null && modelFile.getParentFile().canRead()) {
            cmd.add("--lora-model-dir");
            cmd.add(modelFile.getParentFile().getAbsolutePath());
        }

        cmd.add("-t");
        cmd.add(String.valueOf(effectiveThreads));

        // Measure live Android available RAM so we can keep peak RAM well below Android lmkd OOM threshold
        Runtime.getRuntime().gc();
        MemoryStats memStats = readRealMemoryStats();
        double availGiB = memStats.availBytes / (1024.0 * 1024.0 * 1024.0);
        double totalGiB = memStats.totalBytes / (1024.0 * 1024.0 * 1024.0);

        boolean hasCompanionEncoder =
            (llmPath != null && !llmPath.trim().isEmpty()) ||
            (t5xxlPath != null && !t5xxlPath.trim().isEmpty()) ||
            (clipLPath != null && !clipLPath.trim().isEmpty()) ||
            (clipGPath != null && !clipGPath.trim().isEmpty());

        // CRITICAL ANDROID UNIFIED-MEMORY FIX:
        // On Android, CPU RAM and GPU/NPU memory share the SAME physical RAM.
        // Using `--offload-to-cpu` (`--params-backend *=cpu`) keeps TE + DiT + VAE permanently in RAM AND
        // stages a second GPU/NPU copy (2x-3x RAM => OOM on MOSS-Image + Qwen3.5 + LoRA!).
        // Using `--params-backend disk` loads ONLY the active stage (TE -> DiT -> VAE) into compute memory,
        // keeps it resident across all sampling steps, and IMMEDIATELY RELEASES it when each stage finishes!
        boolean useDiskParams = sdSupportsParamsBackendFlag && (
            offloadToCpu || hasCompanionEncoder || modelFile.length() > 2_500_000_000L
        );

        int sdHexDevices = 1;
        if (useHexagonNpu) {
            String lowerLlm = llmPath != null ? llmPath.trim().toLowerCase(Locale.ROOT) : "";
            String lowerT5 = t5xxlPath != null ? t5xxlPath.trim().toLowerCase(Locale.ROOT) : "";
            String lowerVae = vaePath != null ? vaePath.trim().toLowerCase(Locale.ROOT) : "";
            boolean teNeedsVulkan = (!lowerLlm.isEmpty() && !isHexagonOptimalSdModel(lowerLlm))
                || (!lowerT5.isEmpty() && !isHexagonOptimalSdModel(lowerT5));
            boolean vaeNeedsVulkan = !lowerVae.isEmpty() && !isHexagonOptimalSdModel(lowerVae);

            String teTarget = clipOnCpu ? "cpu" : (teNeedsVulkan ? (sdVulkanDetected ? "vulkan0" : "cpu") : "HTP0");
            String vaeTarget = vaeOnCpu ? "cpu" : (vaeNeedsVulkan ? (sdVulkanDetected ? "vulkan0" : "cpu") : "HTP0");
            cmd.add("--backend");
            cmd.add("diffusion=HTP0,te=" + teTarget + ",vae=" + vaeTarget);
            sdActiveBackend = (teNeedsVulkan || vaeNeedsVulkan)
                ? "Hexagon NPU (HTP0) + Vulkan GPU"
                : "Hexagon NPU (HTP0 풀로드)";
        } else if (isCpuOnly && sdSupportsBackendFlag) {
            cmd.add("--backend");
            cmd.add("cpu");
        } else if (sdSupportsBackendFlag && sdVulkanDetected) {
            String teTarget = clipOnCpu ? "cpu" : "vulkan0";
            String vaeTarget = vaeOnCpu ? "cpu" : "vulkan0";
            cmd.add("--backend");
            cmd.add("diffusion=vulkan0,te=" + teTarget + ",vae=" + vaeTarget);
        } else if (sdSupportsBackendFlag && (clipOnCpu || vaeOnCpu)) {
            StringBuilder be = new StringBuilder("diffusion=vulkan0");
            if (clipOnCpu) be.append(",te=cpu");
            if (vaeOnCpu) be.append(",vae=cpu");
            cmd.add("--backend");
            cmd.add(be.toString());
        }

        if (useDiskParams) {
            cmd.add("--params-backend");
            cmd.add("disk");
        } else if (offloadToCpu && !useHexagonNpu) {
            cmd.add("--offload-to-cpu");
        }

        // Bound managed compute/weight memory below Android's physical RAM ceiling while giving each
        // stage (Text Encoder -> DiT -> VAE) enough room to run unsegmented (~62-65% of total RAM on 16GB = ~9.5 GiB).
        // Because --params-backend disk releases each stage before loading the next, peak total system RAM stays ~12-13 GB
        // without forcing Qwen3.5 9B into slow 100s disk thrashing or "prompt encoding failed".
        if (sdSupportsMaxVramFlag && !isCpuOnly && availGiB > 1.5 && totalGiB > 2.0) {
            double budgetGiB = useDiskParams
                ? Math.min(Math.max(availGiB - 1.8, totalGiB * 0.52), totalGiB * 0.65)
                : Math.min(availGiB - 2.5, totalGiB * 0.50);
            budgetGiB = Math.max(3.5, Math.min(budgetGiB, 12.0));
            cmd.add("--max-vram");
            cmd.add(String.format(Locale.US, "%.1f", budgetGiB));
        }

        // Disable async next-segment prefetch on Android disk-backed execution to avoid double staging RAM
        // and Qualcomm Adreno Vulkan async transfer queue hazards (upstream PR #2479).
        if (sdSupportsDisablePrefetchFlag && (useDiskParams || vulkanSafeMode)) {
            cmd.add("--disable-prefetch");
        }

        // Unbatched CFG cuts diffusion activation/attention peak RAM nearly in half when cfg_scale > 1.0
        if (sdSupportsBatchedCfgFlag && (useDiskParams || availGiB < 14.0)) {
            cmd.add("--batched-cfg");
            cmd.add("off");
        }

        // Prevent sd-server from hoarding up to 4 large Qwen/T5 prompt conditioning tensors in RAM
        if (sdSupportsCondCacheFlag) {
            cmd.add("--conditioning-cache-size");
            cmd.add("0");
        }

        if (sdSupportsLegacyConvDirectFlag) {
            String convDirectVal = "auto";
            if (diffusionConvDirect && vaeConvDirect) {
                convDirectVal = "on";
            } else if (diffusionConvDirect) {
                convDirectVal = "auto,diffusion=on,controlnet=on";
            } else if (vaeConvDirect) {
                convDirectVal = "auto,vae=on";
            }
            cmd.add("--conv-direct");
            cmd.add(convDirectVal);
        } else {
            if (diffusionConvDirect) {
                cmd.add("--diffusion-conv-direct");
            }
            if (vaeConvDirect || useHexagonNpu) {
                cmd.add("--vae-conv-direct");
            }
        }

        // Never pass --auto-fit on when explicit --backend or --params-backend disk / --offload-to-cpu is used
        if (!useHexagonNpu && !isCpuOnly && !offloadToCpu && !useDiskParams) {
            cmd.add("--auto-fit");
            cmd.add("on");
        }

        if (sdSupportsLegacyFlashAttnFlag) {
            String faMode;
            if (vulkanSafeMode) {
                faMode = "off";
            } else {
                faMode = diffusionFlashAttn ? "on" : "auto";
                if ("on".equalsIgnoreCase(flashAttn)) {
                    faMode = "on";
                } else if ("off".equalsIgnoreCase(flashAttn)) {
                    faMode = diffusionFlashAttn ? "off,diffusion=on" : "off";
                }
            }
            cmd.add("--flash-attn");
            cmd.add(faMode);
        } else if (!vulkanSafeMode) {
            if ("on".equalsIgnoreCase(flashAttn) || (useHexagonNpu && !"off".equalsIgnoreCase(flashAttn))) {
                cmd.add("--fa");
            } else if (diffusionFlashAttn && !"off".equalsIgnoreCase(flashAttn)) {
                cmd.add("--diffusion-fa");
            }
        }

        if (flowShift > 0.0) {
            cmd.add("--flow-shift");
            cmd.add(String.valueOf(flowShift));
        }
        if (clipSkip >= 0) {
            cmd.add("--clip-skip");
            cmd.add(String.valueOf(clipSkip));
        }
        if (eta >= 0.0) {
            cmd.add("--eta");
            cmd.add(String.valueOf(eta));
        }
        if (customSigmas != null && !customSigmas.trim().isEmpty()) {
            cmd.add("--sigmas");
            cmd.add(customSigmas.trim());
        }
        if (weightType != null && !weightType.trim().isEmpty() && !"auto".equalsIgnoreCase(weightType.trim())) {
            cmd.add("--type");
            cmd.add(weightType.trim().toLowerCase(Locale.ROOT));
        }
        if (tensorTypeRules != null && !tensorTypeRules.trim().isEmpty()) {
            cmd.add("--tensor-type-rules");
            cmd.add(tensorTypeRules.trim());
        }
        if (prediction != null && !prediction.trim().isEmpty() && !"auto".equalsIgnoreCase(prediction.trim())) {
            cmd.add("--prediction");
            cmd.add(prediction.trim().toLowerCase(Locale.ROOT));
        }
        if (rng != null && !rng.trim().isEmpty() && !"auto".equalsIgnoreCase(rng.trim())) {
            cmd.add("--rng");
            cmd.add(rng.trim().toLowerCase(Locale.ROOT));
        }
        if (samplerRng != null && !samplerRng.trim().isEmpty() && !"auto".equalsIgnoreCase(samplerRng.trim())) {
            cmd.add("--sampler-rng");
            cmd.add(samplerRng.trim().toLowerCase(Locale.ROOT));
        }
        if (loraApplyMode != null && ("immediately".equalsIgnoreCase(loraApplyMode) || "at_runtime".equalsIgnoreCase(loraApplyMode))) {
            cmd.add("--lora-apply-mode");
            cmd.add(loraApplyMode.trim().toLowerCase(Locale.ROOT));
        } else if (useDiskParams) {
            // Avoid staging a full merged copy of 5B+ DiT weights when applying LoRA on mobile RAM
            cmd.add("--lora-apply-mode");
            cmd.add("at_runtime");
        }
        if (!useHexagonNpu && !sdSupportsBackendFlag && clipOnCpu) {
            cmd.add("--clip-on-cpu");
        }
        if (!useHexagonNpu && !sdSupportsBackendFlag && vaeOnCpu) {
            cmd.add("--vae-on-cpu");
        }
        // Always honor VAE tiling on BOTH Vulkan GPU and Hexagon NPU to avoid 2-3 GB untiled VAE decode spikes
        if (vaeTiling) {
            cmd.add("--vae-tiling");
            if (vaeTileOverlap > 0.0 && vaeTileOverlap < 1.0 && Math.abs(vaeTileOverlap - 0.5) > 0.001) {
                cmd.add("--vae-tile-overlap");
                cmd.add(String.valueOf(vaeTileOverlap));
            }
        }
        if (useMmap && isCpuOnly) {
            cmd.add("--mmap");
        }
        if (stepCacheMode != null && !stepCacheMode.trim().isEmpty()
                && !"default".equalsIgnoreCase(stepCacheMode.trim())
                && !"disabled".equalsIgnoreCase(stepCacheMode.trim())) {
            cmd.add("--cache-mode");
            cmd.add(stepCacheMode.trim().toLowerCase(Locale.ROOT));
            String cacheOpt = String.format(
                Locale.US,
                "threshold=%.3f,start=%.2f,end=%.2f",
                Math.max(0.01, stepCacheThreshold),
                Math.max(0.0, Math.min(1.0, stepCacheStart)),
                Math.max(0.0, Math.min(1.0, stepCacheEnd))
            );
            cmd.add("--cache-option");
            cmd.add(cacheOpt);
        }
        if (sdSupportsSlgFlag && slgScale > 0.0) {
            cmd.add("--slg-scale");
            cmd.add(String.valueOf(slgScale));
            if (slgLayers != null && !slgLayers.trim().isEmpty()) {
                cmd.add("--skip-layers");
                cmd.add(slgLayers.trim());
            }
            cmd.add("--skip-layer-start");
            cmd.add(String.valueOf(Math.max(0.0, Math.min(1.0, slgStart))));
            cmd.add("--skip-layer-end");
            cmd.add(String.valueOf(Math.max(0.0, Math.min(1.0, slgEnd))));
        }
        if (extraModelArgs != null && !extraModelArgs.trim().isEmpty()) {
            String[] tokens = extraModelArgs.trim().split("\\s+");
            for (String tk : tokens) {
                if (!tk.isEmpty()) cmd.add(tk);
            }
        }

        ProcessBuilder pb = new ProcessBuilder(cmd);
        configureNativeAcceleratorEnv(pb, useHexagonNpu ? "hexagon_sd" : attemptAcc, sdHexDevices);
        if (!isCpuOnly) {
            java.util.Map<String, String> sdEnv = pb.environment();
            // Prevent Qualcomm Adreno Vulkan driver SIGSEGV (exit 139) in vkCreateComputePipelines:
            // - GGML_VK_DISABLE_COOPMAT / COOPMAT2: avoids Adreno libllvm-qgl.so SIGSEGV on KHR coopmat fp16 shaders (llama.cpp #29952)
            // - GGML_VK_DISABLE_FUSION: avoids Adreno CreateQGLCProgram SIGSEGV on require_full_subgroups fused MOSS shaders (llama.cpp #29165, sd.cpp #2273)
            sdEnv.put("GGML_VK_DISABLE_COOPMAT", "1");
            sdEnv.put("GGML_VK_DISABLE_COOPMAT2", "1");
            sdEnv.put("GGML_VK_DISABLE_FUSION", "1");
            if (vulkanSafeMode) {
                sdEnv.put("GGML_VK_DISABLE_INTEGER_DOT_PRODUCT", "1");
                sdEnv.put("GGML_VK_DISABLE_ASYNC", "1");
                sdEnv.put("GGML_VK_SERIALIZE_SUBMISSIONS", "1");
                sdActiveBackend = "Vulkan GPU (안전 호환 모드)";
            }
        }
        pb.redirectErrorStream(true);
        pb.directory(getContext().getCacheDir());
        Process proc = pb.start();
        sdProcess = proc;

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
                                pushSdLog(lineBuf.toString());
                                lineBuf.setLength(0);
                            }
                        } else {
                            lineBuf.append(c);
                        }
                    }
                }
            } catch (Exception ignored) {
                // stream closed on shutdown
            } finally {
                try {
                    int code = proc.waitFor();
                    if (proc == sdProcess) {
                        sdExitCode = code;
                    }
                } catch (InterruptedException ignored) {
                    // ignore
                }
            }
        });

        long deadline = System.currentTimeMillis() + 300_000L;
        while (System.currentTimeMillis() < deadline) {
            if (!proc.isAlive()) {
                try { Thread.sleep(150); } catch (InterruptedException ignored) {}
                int exitCode = proc.exitValue();
                sdExitCode = exitCode;
                String errSummary = !sdFirstErrorLine.isEmpty()
                    ? (sdFirstErrorLine + " | " + getSdLogTail())
                    : getSdLogTail();
                sdLoadedModel = "";
                sdLoadedPath = "";
                sdActiveBackend = "";
                return "내장 stable-diffusion.cpp 서버가 종료되었습니다 (exit " + exitCode
                    + ", 모델: " + modelFile.getName() + "): " + errSummary;
            }
            if (checkLocalHttpOk("http://127.0.0.1:" + port + "/sdapi/v1/samplers") ||
                checkLocalHttpOk("http://127.0.0.1:" + port + "/")) {
                return null;
            }
            Thread.sleep(500);
        }

        stopSdInternal();
        return "내장 stable-diffusion.cpp 모델 로딩 시간 초과 (300초). 로그: " + getSdLogTail();
    }

    @PluginMethod
    public void getSdProgress(PluginCall call) {
        boolean alive = sdProcess != null && sdProcess.isAlive();
        int exitCode = sdExitCode;
        if (!alive && exitCode < 0 && sdProcess != null) {
            try {
                exitCode = sdProcess.exitValue();
                sdExitCode = exitCode;
            } catch (IllegalThreadStateException ignored) {
                // still running
            }
        }
        JSObject ret = new JSObject();
        ret.put("running", alive);
        ret.put("exitCode", exitCode);
        ret.put("firstError", sdFirstErrorLine);
        ret.put("backend", sdActiveBackend.isEmpty() ? (alive ? "초기화 중" : "") : sdActiveBackend);
        ret.put("phase", sdPhase);
        ret.put("step", sdCurrentStep);
        ret.put("totalSteps", sdTotalSteps);
        ret.put("secPerStep", sdSecPerStep);
        ret.put("lastLog", sdLastLogLine);
        ret.put("logTail", getSdLogTail());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopSdServer(PluginCall call) {
        stopSdInternal();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void stopSdInternal() {
        Process p = sdProcess;
        sdProcess = null;
        sdLoadedModel = "";
        sdLoadedPath = "";
        sdActiveBackend = "";
        sdPhase = "";
        sdCurrentStep = 0;
        sdTotalSteps = 0;
        sdSecPerStep = 0.0;
        sdSamplingActive = false;
        sdLastLogLine = "";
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

    private void pushSdLog(String line) {
        String trimmed = line != null ? line.trim() : "";
        if (trimmed.isEmpty()) return;
        sdLastLogLine = trimmed.length() > 160 ? trimmed.substring(0, 160) : trimmed;
        sdActiveBackend = detectHardwareBackendFromLog(trimmed, sdActiveBackend);

        String lower = trimmed.toLowerCase(Locale.ROOT);
        boolean isPrimaryError = lower.contains("[kora-crash]") || lower.contains("[error")
            || lower.contains("error:") || lower.contains("unknown argument") || lower.contains("invalid argument");
        boolean isSecondaryError = lower.contains("failed to") || lower.contains("cannot ");
        if (!trimmed.startsWith("--") && !trimmed.startsWith("-")) {
            if (isPrimaryError && (sdFirstErrorLine.isEmpty() || sdFirstErrorLine.startsWith("ggml-hex:") || lower.contains("[kora-crash]"))) {
                sdFirstErrorLine = trimmed.length() > 300 ? trimmed.substring(0, 300) : trimmed;
            } else if (sdFirstErrorLine.isEmpty() && isSecondaryError) {
                sdFirstErrorLine = trimmed.length() > 260 ? trimmed.substring(0, 260) : trimmed;
            }
        }
        if (lower.contains("loading tensors completed") || lower.contains("load tensors completed")) {
            sdSamplingActive = false;
            sdPhase = "가중치 로드 완료 · 프롬프트 인코딩 / GPU 준비 중...";
        } else if (lower.contains("loading model") || lower.contains("load_from_file") || lower.contains("loading tensors")) {
            sdSamplingActive = false;
            sdPhase = "모델 가중치 로드 중...";
        } else if (lower.contains("get_learned_condition") || lower.contains("encoding") || lower.contains("tokenize")
                || lower.contains("cond_stage") || lower.contains("clip") && lower.contains("compute")) {
            sdSamplingActive = false;
            sdPhase = "텍스트 프롬프트 인코딩 중...";
            sdCurrentStep = 0;
            sdTotalSteps = 0;
        } else if (lower.contains("sampling started") || lower.contains("sampling using") || lower.contains("start sampling") || lower.contains("generate_image")) {
            sdSamplingActive = true;
            sdPhase = "이미지 디노이징 샘플링 중...";
            sdCurrentStep = 0;
            sdTotalSteps = 0;
        } else if (lower.contains("sampling completed")) {
            sdSamplingActive = false;
            sdPhase = "VAE 최종 이미지 디코딩 준비 중...";
        } else if (lower.contains("decoding") || lower.contains("decode_first_stage")) {
            sdSamplingActive = false;
            sdPhase = "VAE 최종 이미지 디코딩 중...";
        }

        // Parse stable-diffusion.cpp progress bar: "| 4/24 - 5.12s/it" or "4/24 - 1.25it/s"
        // Gate behind sdSamplingActive so tensor-loading bars (e.g. "| 378/378") never overwrite denoising steps.
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(?:\\|\\s*|step\\s*)(\\d+)\\s*/\\s*(\\d+)(?:\\s*[-,]\\s*([0-9.]+)\\s*(s/it|it/s))?", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(trimmed);
            if (m.find()) {
                int st = Integer.parseInt(m.group(1));
                int tot = Integer.parseInt(m.group(2));
                String speedVal = m.group(3);
                String speedUnit = m.group(4);
                boolean looksLikeTensorLoad = lower.contains("tensor") || lower.contains("model_loader") || lower.contains("loading");
                if (sdSamplingActive && !looksLikeTensorLoad && tot > 0 && tot <= 200 && st >= 0 && st <= tot) {
                    sdCurrentStep = st;
                    sdTotalSteps = tot;
                    sdPhase = "이미지 디노이징 샘플링 중 (" + st + "/" + tot + ")";
                    if (speedVal != null && speedUnit != null) {
                        double v = Double.parseDouble(speedVal);
                        if ("s/it".equalsIgnoreCase(speedUnit)) {
                            sdSecPerStep = v;
                        } else if ("it/s".equalsIgnoreCase(speedUnit) && v > 0.0001) {
                            sdSecPerStep = 1.0 / v;
                        }
                    }
                } else if (!sdSamplingActive && tot > 0 && st >= 0 && st <= tot) {
                    sdPhase = "모델 가중치 로드 중 (" + st + "/" + tot + ")";
                }
            }
        } catch (Exception ignored) {
            // ignore regex parse edge case
        }

        synchronized (sdLogRing) {
            if (sdLogRing.size() >= 50) sdLogRing.removeFirst();
            sdLogRing.addLast(trimmed);
        }
    }

    private String getSdLogTail() {
        synchronized (sdLogRing) {
            StringBuilder sb = new StringBuilder();
            for (String s : sdLogRing) {
                if (sb.length() > 0) sb.append(" | ");
                sb.append(s);
            }
            String full = sb.toString();
            return full.length() > 1200 ? full.substring(full.length() - 1200) : full;
        }
    }

    // ==================== 1C. Native On-Device Model / LoRA / Companion Downloader ====================

    @PluginMethod
    public void downloadModelFile(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String rawName = call.getString("fileName", "");
        String rawSubdir = call.getString("subdir", "Models");
        String authToken = call.getString("authToken", "");

        if (rawUrl == null || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("유효한 http/https 다운로드 URL이 필요합니다.");
            return;
        }
        if (dlActive) {
            call.reject("이미 다른 모델 다운로드가 진행 중입니다: " + dlFileName);
            return;
        }

        String safeName = (rawName != null && !rawName.trim().isEmpty())
            ? rawName.trim().replaceAll("[^a-zA-Z0-9._가-힣-]", "_")
            : ("model_" + System.currentTimeMillis() + ".safetensors");
        String safeSubdir = (rawSubdir != null && !rawSubdir.trim().isEmpty())
            ? rawSubdir.trim().replaceAll("[^a-zA-Z0-9_-]", "")
            : "Models";

        File baseDir;
        if (hasAllFilesAccess()) {
            File extRoot = Environment.getExternalStorageDirectory();
            baseDir = new File(new File(extRoot, "Download/KoraStudio"), safeSubdir);
        } else {
            File appExt = getContext().getExternalFilesDir(null);
            baseDir = new File(appExt != null ? appExt : getContext().getFilesDir(), safeSubdir);
        }
        if (!baseDir.exists()) {
            baseDir.mkdirs();
        }
        File targetFile = new File(baseDir, safeName);
        File partFile = new File(baseDir, safeName + ".part");

        String newId = "dl-" + System.currentTimeMillis();
        dlId = newId;
        dlFileName = safeName;
        dlTargetPath = targetFile.getAbsolutePath();
        dlDownloadedBytes = 0L;
        dlTotalBytes = 0L;
        dlError = "";
        dlCancelRequested = false;
        dlStatus = "downloading";
        dlActive = true;

        JSObject immediate = new JSObject();
        immediate.put("ok", true);
        immediate.put("downloadId", newId);
        immediate.put("targetPath", targetFile.getAbsolutePath());
        call.resolve(immediate);

        IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = rawUrl.trim();
                for (int hops = 0; hops < 8; hops++) {
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(25000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "KoraStudio/1.0 (Android)");
                    if (authToken != null && !authToken.trim().isEmpty()) {
                        String tok = authToken.trim();
                        if (currentUrl.contains("huggingface.co") || currentUrl.contains("civitai.com")) {
                            conn.setRequestProperty("Authorization", "Bearer " + tok);
                        }
                    }
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) {
                            throw new IOException("리다이렉트 위치가 비어 있습니다 (HTTP " + code + ")");
                        }
                        if (loc.startsWith("/")) {
                            URL base = new URL(currentUrl);
                            loc = base.getProtocol() + "://" + base.getHost() + loc;
                        }
                        currentUrl = loc;
                        continue;
                    }
                    if (code < 200 || code >= 300) {
                        throw new IOException("다운로드 실패 (HTTP " + code + ") — 비공개 모델이면 설정에서 HF/CivitAI 토큰을 입력해 주세요.");
                    }
                    break;
                }
                if (conn == null) throw new IOException("연결 초기화 실패");

                long contentLen = conn.getContentLengthLong();
                if (contentLen > 0) dlTotalBytes = contentLen;

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream(), 65536);
                    FileOutputStream out = new FileOutputStream(partFile, false)
                ) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (dlCancelRequested) {
                            throw new IOException("CANCELLED_BY_USER");
                        }
                        out.write(buf, 0, n);
                        dlDownloadedBytes += n;
                    }
                    out.flush();
                }

                if (targetFile.exists()) targetFile.delete();
                if (!partFile.renameTo(targetFile)) {
                    throw new IOException("다운로드 임시 파일 이름 변경 실패");
                }
                dlTotalBytes = Math.max(dlTotalBytes, targetFile.length());
                dlDownloadedBytes = targetFile.length();
                dlStatus = "completed";
            } catch (Exception e) {
                if (partFile.exists()) partFile.delete();
                if ("CANCELLED_BY_USER".equals(e.getMessage()) || dlCancelRequested) {
                    dlStatus = "cancelled";
                    dlError = "사용자가 다운로드를 취소했습니다.";
                } else {
                    dlStatus = "error";
                    dlError = e.getMessage() != null ? e.getMessage() : "다운로드 오류";
                }
            } finally {
                if (conn != null) conn.disconnect();
                dlActive = false;
            }
        });
    }

    @PluginMethod
    public void getDownloadStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", dlActive);
        ret.put("downloadId", dlId);
        ret.put("fileName", dlFileName);
        ret.put("targetPath", dlTargetPath);
        ret.put("downloadedBytes", dlDownloadedBytes);
        ret.put("totalBytes", dlTotalBytes);
        int pct = (dlTotalBytes > 0)
            ? (int) Math.min(100L, Math.round((dlDownloadedBytes * 100.0) / dlTotalBytes))
            : (dlStatus.equals("completed") ? 100 : 0);
        ret.put("percent", pct);
        ret.put("status", dlStatus);
        ret.put("error", dlError);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        dlCancelRequested = true;
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    // ==================== 1D. Native On-Device GGUF Model Converter / Quantizer (libsd_cli.so -M convert) ====================

    private void pushConvertLog(String line) {
        synchronized (convertLogRing) {
            if (convertLogRing.size() >= 40) convertLogRing.removeFirst();
            convertLogRing.addLast(line);
        }
    }

    private String getConvertLogTail() {
        synchronized (convertLogRing) {
            StringBuilder sb = new StringBuilder();
            for (String s : convertLogRing) {
                if (sb.length() > 0) sb.append("\n");
                sb.append(s);
            }
            return sb.toString();
        }
    }

    @PluginMethod
    public void convertModelToGguf(PluginCall call) {
        String sourcePath = call.getString("sourcePath", "");
        String quantType = call.getString("quantType", "q8_0");
        String vaePath = call.getString("vaePath", "");
        String tensorTypeRules = call.getString("tensorTypeRules", "");
        String outputFileName = call.getString("outputFileName", "");

        if (sourcePath == null || sourcePath.trim().isEmpty()) {
            call.reject("변환할 원본 모델 파일(.safetensors / .ckpt)을 선택해 주세요.");
            return;
        }
        if (convertActive) {
            call.reject("이미 GGUF 변환 작업이 진행 중입니다: " + convertOutputName);
            return;
        }
        File srcFile = new File(sourcePath.trim());
        if (!srcFile.exists() || !srcFile.canRead()) {
            call.reject("원본 파일에 접근할 수 없습니다: " + sourcePath);
            return;
        }
        File sdCliBin = getNativeBinary("libsd_cli.so");
        if (!sdCliBin.exists() || !sdCliBin.canExecute()) {
            call.reject("내장 GGUF 변환 바이너리(libsd_cli.so)가 APK에 포함되어 있지 않습니다.");
            return;
        }

        String safeQuant = (quantType != null && !quantType.trim().isEmpty())
            ? quantType.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_]", "")
            : "q8_0";

        String baseName = srcFile.getName().replaceAll("\\.(safetensors|ckpt|gguf)$", "");
        String finalName = (outputFileName != null && !outputFileName.trim().isEmpty())
            ? outputFileName.trim().replaceAll("[^a-zA-Z0-9._가-힣-]", "_")
            : (baseName + "-" + safeQuant.toUpperCase(Locale.ROOT) + ".gguf");
        if (!finalName.toLowerCase(Locale.ROOT).endsWith(".gguf")) {
            finalName = finalName + ".gguf";
        }

        File outDir;
        if (hasAllFilesAccess()) {
            outDir = new File(Environment.getExternalStorageDirectory(), "Download/KoraStudio/converted");
        } else {
            File appExt = getContext().getExternalFilesDir(null);
            outDir = new File(appExt != null ? appExt : getContext().getFilesDir(), "converted");
        }
        if (!outDir.exists()) outDir.mkdirs();
        File outFile = new File(outDir, finalName);

        convertActive = true;
        convertStatus = "converting";
        convertOutputPath = outFile.getAbsolutePath();
        convertOutputName = finalName;
        convertQuantType = safeQuant;
        convertError = "";
        convertOutputBytes = 0L;
        synchronized (convertLogRing) {
            convertLogRing.clear();
        }
        pushConvertLog("변환 시작: " + srcFile.getName() + " → " + finalName + " (" + safeQuant.toUpperCase(Locale.ROOT) + ")");

        JSObject immediate = new JSObject();
        immediate.put("ok", true);
        immediate.put("outputPath", outFile.getAbsolutePath());
        immediate.put("outputName", finalName);
        call.resolve(immediate);

        IO_EXECUTOR.execute(() -> {
            try {
                // Free RAM by stopping running servers before heavy quantization
                stopSdInternal();

                List<String> cmd = new ArrayList<>();
                cmd.add(sdCliBin.getAbsolutePath());
                cmd.add("-M");
                cmd.add("convert");
                cmd.add("-m");
                cmd.add(srcFile.getAbsolutePath());
                cmd.add("-o");
                cmd.add(outFile.getAbsolutePath());
                cmd.add("--type");
                cmd.add(safeQuant);
                if (vaePath != null && !vaePath.trim().isEmpty()) {
                    File vf = new File(vaePath.trim());
                    if (vf.isFile() && vf.canRead()) {
                        cmd.add("--vae");
                        cmd.add(vf.getAbsolutePath());
                    }
                }
                if (tensorTypeRules != null && !tensorTypeRules.trim().isEmpty()) {
                    cmd.add("--tensor-type-rules");
                    cmd.add(tensorTypeRules.trim());
                }
                cmd.add("-v");

                ProcessBuilder pb = new ProcessBuilder(cmd);
                // Quantization runs on CPU; skip initializing Vulkan/Hexagon DSP sessions to save ~300MB RAM
                configureNativeAcceleratorEnv(pb, "cpu");
                pb.redirectErrorStream(true);
                pb.directory(getContext().getCacheDir());
                Process proc = pb.start();
                convertProcess = proc;

                try (InputStream is = proc.getInputStream()) {
                    byte[] buf = new byte[4096];
                    StringBuilder lineBuf = new StringBuilder();
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        String chunk = new String(buf, 0, n, StandardCharsets.UTF_8);
                        for (int i = 0; i < chunk.length(); i++) {
                            char c = chunk.charAt(i);
                            if (c == '\n' || c == '\r') {
                                if (lineBuf.length() > 0) {
                                    pushConvertLog(lineBuf.toString());
                                    lineBuf.setLength(0);
                                }
                            } else {
                                lineBuf.append(c);
                            }
                        }
                        if (outFile.exists()) {
                            convertOutputBytes = outFile.length();
                        }
                    }
                    if (lineBuf.length() > 0) {
                        pushConvertLog(lineBuf.toString());
                    }
                }

                int exitCode = proc.waitFor();
                if (exitCode == 0 && outFile.exists() && outFile.length() > 1024L) {
                    convertOutputBytes = outFile.length();
                    convertStatus = "completed";
                    pushConvertLog("변환 완료 (" + Math.round(outFile.length() / (1024.0 * 1024.0)) + " MB)");
                } else {
                    if (outFile.exists()) outFile.delete();
                    if ("cancelled".equals(convertStatus)) {
                        convertError = "사용자가 변환을 취소했습니다.";
                    } else {
                        convertStatus = "error";
                        convertError = "GGUF 변환 실패 (exit " + exitCode + "). 메모리가 부족하면 다른 앱을 닫고 Q4_0(Hexagon NPU 권장) 또는 Q4_K(Vulkan GPU용)로 시도해 주세요.";
                    }
                }
            } catch (Exception e) {
                if (!"cancelled".equals(convertStatus)) {
                    convertStatus = "error";
                    convertError = e.getMessage() != null ? e.getMessage() : "변환 오류";
                }
            } finally {
                convertProcess = null;
                convertActive = false;
            }
        });
    }

    @PluginMethod
    public void getConvertStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", convertActive);
        ret.put("status", convertStatus);
        ret.put("outputPath", convertOutputPath);
        ret.put("outputName", convertOutputName);
        ret.put("quantType", convertQuantType);
        ret.put("outputBytes", convertOutputBytes);
        ret.put("error", convertError);
        ret.put("logTail", getConvertLogTail());
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelConvert(PluginCall call) {
        convertStatus = "cancelled";
        Process p = convertProcess;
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
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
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

                    // Expose OpenAI-compatible local endpoint at 127.0.0.1:8080/v1 so embedded official RisuAI can use LiteRT-LM directly!
                    startLiteRtHttpBridge(8080);

                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("modelName", liteRtLoadedModel);
                    ret.put("modelPath", liteRtLoadedPath);
                    ret.put("backend", actualBackend);
                    ret.put("baseUrl", "http://127.0.0.1:" + liteRtHttpPort + "/v1");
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
        stopLiteRtHttpBridge();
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

    private void stopLiteRtHttpBridge() {
        ServerSocket srv = liteRtHttpServer;
        liteRtHttpServer = null;
        if (srv != null) {
            try {
                srv.close();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private void startLiteRtHttpBridge(int port) {
        stopLiteRtHttpBridge();
        try {
            ServerSocket server = new ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"));
            liteRtHttpServer = server;
            liteRtHttpPort = port;
            IO_EXECUTOR.execute(() -> {
                while (liteRtHttpServer == server && !server.isClosed()) {
                    try {
                        Socket client = server.accept();
                        IO_EXECUTOR.execute(() -> handleLiteRtHttpClient(client));
                    } catch (Exception ignored) {
                        break;
                    }
                }
            });
        } catch (Exception ignored) {
            // If port is busy, direct Capacitor plugin chatLiteRt still works
        }
    }

    private void handleLiteRtHttpClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(120_000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int prev3 = -1, prev2 = -1, prev1 = -1, cur;
            while ((cur = in.read()) != -1) {
                headerBuf.write(cur);
                if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && cur == '\n') break;
                if (headerBuf.size() > 65536) break;
                prev3 = prev2;
                prev2 = prev1;
                prev1 = cur;
            }
            String headerText = headerBuf.toString(StandardCharsets.UTF_8.name());
            if (headerText.trim().isEmpty()) return;

            String[] lines = headerText.split("\r\n");
            String[] reqLine = lines[0].split(" ");
            if (reqLine.length < 2) return;
            String method = reqLine[0].toUpperCase(Locale.ROOT);
            String path = reqLine[1].split("\\?")[0];

            int contentLength = 0;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    String k = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    if ("content-length".equals(k)) {
                        try {
                            contentLength = Integer.parseInt(lines[i].substring(colon + 1).trim());
                        } catch (Exception ignored) {
                            contentLength = 0;
                        }
                    }
                }
            }

            String bodyStr = "";
            if (contentLength > 0 && contentLength <= 8 * 1024 * 1024) {
                byte[] bodyBytes = new byte[contentLength];
                int readTotal = 0;
                while (readTotal < contentLength) {
                    int n = in.read(bodyBytes, readTotal, contentLength - readTotal);
                    if (n == -1) break;
                    readTotal += n;
                }
                bodyStr = new String(bodyBytes, 0, readTotal, StandardCharsets.UTF_8);
            }

            if ("OPTIONS".equals(method)) {
                writeHttpResponse(out, 204, "No Content", "text/plain", new byte[0]);
                return;
            }

            if ("/health".equals(path)) {
                JSONObject okObj = new JSONObject();
                okObj.put("status", liteRtEngine != null ? "ok" : "unavailable");
                okObj.put("engine", "litertlm");
                okObj.put("model", liteRtLoadedModel);
                writeHttpResponse(out, 200, "OK", "application/json", okObj.toString().getBytes(StandardCharsets.UTF_8));
                return;
            }

            if ("/v1/models".equals(path) || "/models".equals(path)) {
                JSONObject item = new JSONObject();
                item.put("id", liteRtLoadedModel.isEmpty() ? "litert-local" : liteRtLoadedModel);
                item.put("object", "model");
                JSONArray arr = new JSONArray();
                arr.put(item);
                JSONObject resp = new JSONObject();
                resp.put("object", "list");
                resp.put("data", arr);
                writeHttpResponse(out, 200, "OK", "application/json", resp.toString().getBytes(StandardCharsets.UTF_8));
                return;
            }

            if ("POST".equals(method) && (path.endsWith("/chat/completions") || "/chat/completions".equals(path))) {
                JSONObject reqJson = new JSONObject(bodyStr.isEmpty() ? "{}" : bodyStr);
                JSONArray msgs = reqJson.optJSONArray("messages");
                double temp = Math.max(0.0, Math.min(2.0, reqJson.optDouble("temperature", 0.8)));
                double topP = Math.max(0.05, Math.min(1.0, reqJson.optDouble("top_p", 0.95)));
                int topK = Math.max(1, reqJson.optInt("top_k", 40));
                int seed = reqJson.optInt("seed", -1);
                boolean wantStream = reqJson.optBoolean("stream", false);

                StringBuilder sysBuilder = new StringBuilder();
                JSONArray chatMsgs = new JSONArray();
                if (msgs != null) {
                    for (int i = 0; i < msgs.length(); i++) {
                        JSONObject m = msgs.optJSONObject(i);
                        if (m == null) continue;
                        String role = m.optString("role", "user").toLowerCase(Locale.ROOT);
                        String content = extractOpenAiMessageText(m.opt("content"));
                        if ("system".equals(role) || "developer".equals(role)) {
                            if (sysBuilder.length() > 0) sysBuilder.append("\n\n");
                            sysBuilder.append(content);
                        } else {
                            JSONObject cleanM = new JSONObject();
                            cleanM.put("role", role);
                            cleanM.put("content", content);
                            chatMsgs.put(cleanM);
                        }
                    }
                }

                String replyText = runLiteRtInferenceBlocking(sysBuilder.toString(), chatMsgs, temp, topP, topK, seed);
                String modelId = liteRtLoadedModel.isEmpty() ? "litert-local" : liteRtLoadedModel;
                long created = System.currentTimeMillis() / 1000L;
                String id = "chatcmpl-litert-" + created;

                if (wantStream) {
                    JSONObject delta1 = new JSONObject();
                    delta1.put("role", "assistant");
                    delta1.put("content", replyText);
                    JSONObject choice1 = new JSONObject();
                    choice1.put("index", 0);
                    choice1.put("delta", delta1);
                    choice1.put("finish_reason", JSONObject.NULL);
                    JSONObject chunk1 = new JSONObject();
                    chunk1.put("id", id);
                    chunk1.put("object", "chat.completion.chunk");
                    chunk1.put("created", created);
                    chunk1.put("model", modelId);
                    chunk1.put("choices", new JSONArray().put(choice1));

                    JSONObject choice2 = new JSONObject();
                    choice2.put("index", 0);
                    choice2.put("delta", new JSONObject());
                    choice2.put("finish_reason", "stop");
                    JSONObject chunk2 = new JSONObject();
                    chunk2.put("id", id);
                    chunk2.put("object", "chat.completion.chunk");
                    chunk2.put("created", created);
                    chunk2.put("model", modelId);
                    chunk2.put("choices", new JSONArray().put(choice2));

                    String sse = "data: " + chunk1.toString() + "\n\n"
                        + "data: " + chunk2.toString() + "\n\n"
                        + "data: [DONE]\n\n";
                    writeHttpResponse(out, 200, "OK", "text/event-stream; charset=utf-8", sse.getBytes(StandardCharsets.UTF_8));
                } else {
                    JSONObject msgObj = new JSONObject();
                    msgObj.put("role", "assistant");
                    msgObj.put("content", replyText);
                    JSONObject choice = new JSONObject();
                    choice.put("index", 0);
                    choice.put("message", msgObj);
                    choice.put("finish_reason", "stop");
                    JSONObject resp = new JSONObject();
                    resp.put("id", id);
                    resp.put("object", "chat.completion");
                    resp.put("created", created);
                    resp.put("model", modelId);
                    resp.put("choices", new JSONArray().put(choice));
                    writeHttpResponse(out, 200, "OK", "application/json", resp.toString().getBytes(StandardCharsets.UTF_8));
                }
                return;
            }

            JSONObject notFound = new JSONObject();
            notFound.put("error", "Not found: " + path);
            writeHttpResponse(out, 404, "Not Found", "application/json", notFound.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Throwable e) {
            try {
                OutputStream out = socket.getOutputStream();
                JSONObject errObj = new JSONObject();
                JSONObject inner = new JSONObject();
                inner.put("message", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                errObj.put("error", inner);
                writeHttpResponse(out, 500, "Internal Server Error", "application/json", errObj.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private String extractOpenAiMessageText(Object rawContent) {
        if (rawContent == null || rawContent == JSONObject.NULL) return "";
        if (rawContent instanceof String) return (String) rawContent;
        if (rawContent instanceof JSONArray) {
            JSONArray arr = (JSONArray) rawContent;
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject part = arr.optJSONObject(i);
                if (part != null && part.has("text")) {
                    if (sb.length() > 0) sb.append("\n");
                    sb.append(part.optString("text", ""));
                }
            }
            return sb.toString();
        }
        return String.valueOf(rawContent);
    }

    private void writeHttpResponse(OutputStream out, int code, String reason, String contentType, byte[] body) throws Exception {
        String headers = "HTTP/1.1 " + code + " " + reason + "\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Headers: *\r\n"
            + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        if (body.length > 0) out.write(body);
        out.flush();
    }

    private String runLiteRtInferenceBlocking(
        String systemInstruction,
        JSONArray rawList,
        double temperature,
        double topP,
        int topK,
        int seed
    ) throws Exception {
        synchronized (liteRtLock) {
            Engine eng = liteRtEngine;
            if (eng == null || !eng.isInitialized()) {
                throw new IllegalStateException("로드된 LiteRT-LM 모델이 없습니다. 먼저 .litertlm 모델을 선택해 실행하세요.");
            }
            List<Message> initialMessages = new ArrayList<>();
            String lastUserText = "";
            int count = rawList != null ? rawList.length() : 0;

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

            try (Conversation conv = eng.createConversation(convConfig)) {
                activeLiteRtConversation = conv;
                try {
                    Message reply = conv.sendMessage(lastUserText);
                    return reply != null ? reply.toString().trim() : "";
                } finally {
                    activeLiteRtConversation = null;
                }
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

    @PluginMethod
    public void clearAppCache(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            long freed = 0L;
            try {
                boolean llamaAlive = llamaProcess != null && llamaProcess.isAlive();
                File internalCache = getContext().getCacheDir();
                if (internalCache != null && internalCache.exists()) {
                    freed += deleteCacheDirContentsSafe(internalCache, llamaAlive);
                }
                File extCache = getContext().getExternalCacheDir();
                if (extCache != null && extCache.exists()) {
                    freed += deleteDirContents(extCache);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    File codeCache = getContext().getCodeCacheDir();
                    if (codeCache != null && codeCache.exists()) {
                        freed += deleteDirContents(codeCache);
                    }
                }
                // Clear ONLY WebView HTTP disk cache on UI thread (never touches IndexedDB, LocalStorage, OPFS, databases, files, or shared_prefs)
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("freedBytes", freed);
                ret.put("freedMB", Math.round((freed / (1024.0 * 1024.0)) * 100.0) / 100.0);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("캐시 삭제 중 오류: " + e.getMessage());
            }
        });
    }

    private long deleteCacheDirContentsSafe(File dir, boolean keepLlamaTemplate) {
        long freed = 0L;
        if (dir == null || !dir.exists()) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (keepLlamaTemplate && "kora_custom_template.jinja".equals(child.getName())) {
                continue;
            }
            if (child.isDirectory()) {
                freed += deleteCacheDirContentsSafe(child, keepLlamaTemplate);
                child.delete();
            } else {
                long len = child.length();
                if (child.delete()) {
                    freed += len;
                }
            }
        }
        return freed;
    }

    private long deleteDirContents(File dir) {
        long freed = 0L;
        if (dir == null || !dir.exists()) return 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File child : children) {
            if (child.isDirectory()) {
                freed += deleteDirContents(child);
                child.delete();
            } else {
                long len = child.length();
                if (child.delete()) {
                    freed += len;
                }
            }
        }
        return freed;
    }

    @PluginMethod
    public void getInstalledAppVersion(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                PackageInfo pkg = pm.getPackageInfo(ctx.getPackageName(), 0);
                long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pkg.getLongVersionCode()
                    : pkg.versionCode;
                String versionName = pkg.versionName != null ? pkg.versionName : "1.0.0";

                File webOtaDir = new File(ctx.getFilesDir(), "kora_web_ota");
                File webOtaIndex = new File(webOtaDir, "index.html");
                File webOtaMeta = new File(webOtaDir, "kora-components.json");
                boolean hasWebOta = webOtaDir.isDirectory() && webOtaIndex.isFile();
                String webSha = "";
                String webShortSha = "";
                String webBuiltAt = "";
                if (hasWebOta && webOtaMeta.isFile()) {
                    try {
                        JSONObject obj = new JSONObject(readFileUtf8(webOtaMeta));
                        JSONObject wb = obj.optJSONObject("webBundle");
                        if (wb != null) {
                            webSha = wb.optString("sha", "");
                            webShortSha = wb.optString("shortSha", webSha.length() >= 7 ? webSha.substring(0, 7) : webSha);
                            webBuiltAt = wb.optString("builtAt", obj.optString("builtAt", ""));
                        } else {
                            webSha = obj.optString("sha", "");
                            webShortSha = obj.optString("shortSha", webSha.length() >= 7 ? webSha.substring(0, 7) : webSha);
                            webBuiltAt = obj.optString("builtAt", "");
                        }
                    } catch (Exception ignored) {
                        // Ignore malformed meta
                    }
                }

                File risuOtaDir = new File(ctx.getFilesDir(), "risu_ota");
                File risuOtaIndex = new File(risuOtaDir, "index.html");
                File risuOtaMeta = new File(risuOtaDir, "kora-risu-meta.json");
                boolean hasRisuOta = risuOtaDir.isDirectory() && risuOtaIndex.isFile();
                String risuSha = "";
                String risuShortSha = "";
                if (hasRisuOta && risuOtaMeta.isFile()) {
                    try {
                        JSONObject obj = new JSONObject(readFileUtf8(risuOtaMeta));
                        risuSha = obj.optString("sha", "");
                        risuShortSha = obj.optString("shortSha", risuSha.length() >= 7 ? risuSha.substring(0, 7) : risuSha);
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }

                JSObject ret = new JSObject();
                ret.put("versionName", versionName);
                ret.put("versionCode", versionCode);
                ret.put("hasWebOtaOverride", hasWebOta);
                ret.put("webOtaSha", webSha);
                ret.put("webOtaShortSha", webShortSha);
                ret.put("webOtaBuiltAt", webBuiltAt);
                ret.put("hasRisuOtaOverride", hasRisuOta);
                ret.put("risuOtaSha", risuSha);
                ret.put("risuOtaShortSha", risuShortSha);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("앱 버전 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getComponentUpdateProgress(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", updateActive);
        ret.put("stage", updateStage);
        ret.put("component", updateComponent);
        ret.put("percent", updatePercent);
        ret.put("downloadedBytes", updateDownloadedBytes);
        ret.put("totalBytes", updateTotalBytes);
        ret.put("message", updateMessage);
        call.resolve(ret);
    }

    @PluginMethod
    public void installWebOtaFromUrl(PluginCall call) {
        final String manifestUrl = call.getString("manifestUrl", "").trim();
        final String currentSha = call.getString("currentSha", "").trim();
        final boolean force = safeBool(call, "force", false);

        if (manifestUrl.isEmpty() || (!manifestUrl.startsWith("https://") && !manifestUrl.startsWith("http://"))) {
            call.reject("유효한 구성요소 매니페스트 URL을 입력해 주세요.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            File zipTemp = null;
            File stagingDir = new File(getContext().getFilesDir(), "kora_web_ota_staging");
            File targetDir = new File(getContext().getFilesDir(), "kora_web_ota");
            File backupDir = new File(getContext().getFilesDir(), "kora_web_ota_prev");

            updateActive = true;
            updateStage = "downloading";
            updateComponent = "코라 스튜디오 웹 코어";
            updatePercent = 0;
            updateDownloadedBytes = 0L;
            updateTotalBytes = 0L;
            updateMessage = "최신 웹 코어 매니페스트 확인 중...";

            try {
                String manifestJson = downloadTextWithRedirects(manifestUrl, 20000);
                JSONObject manifest = new JSONObject(manifestJson);
                JSONObject wb = manifest.optJSONObject("webBundle");
                String remoteSha = wb != null ? wb.optString("sha", "").trim() : manifest.optString("sha", "").trim();
                String shortSha = wb != null
                    ? wb.optString("shortSha", remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha)
                    : manifest.optString("shortSha", remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha);
                String builtAt = wb != null
                    ? wb.optString("builtAt", manifest.optString("builtAt", ""))
                    : manifest.optString("builtAt", "");
                String bundleUrl = wb != null
                    ? wb.optString("bundleUrl", "").trim()
                    : manifest.optString("bundleUrl", "").trim();

                if (bundleUrl.isEmpty()) {
                    int slash = manifestUrl.lastIndexOf('/');
                    if (slash > 0) {
                        bundleUrl = manifestUrl.substring(0, slash + 1) + "kora-web-bundle.zip";
                    }
                }
                if (bundleUrl.isEmpty()) {
                    call.reject("매니페스트에 kora-web-bundle.zip 경로가 없습니다.");
                    return;
                }

                if (!force && !remoteSha.isEmpty() && !currentSha.isEmpty() && remoteSha.equalsIgnoreCase(currentSha)) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("updated", false);
                    ret.put("upToDate", true);
                    ret.put("sha", remoteSha);
                    ret.put("shortSha", shortSha);
                    ret.put("builtAt", builtAt);
                    ret.put("message", "이미 최신 코라 웹 코어 버전입니다.");
                    call.resolve(ret);
                    return;
                }

                updateMessage = "웹 코어 OTA 번들 다운로드 중...";
                zipTemp = new File(getContext().getCacheDir(), "kora-web-ota-" + System.currentTimeMillis() + ".zip");
                downloadFileWithProgress(bundleUrl, zipTemp, 120000);

                updateStage = "extracting";
                updateMessage = "웹 코어 압축 해제 및 무결성 검증 중...";
                deleteDirRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IOException("임시 웹 업데이트 폴더를 생성할 수 없습니다.");
                }
                unzipSafely(zipTemp, stagingDir);

                File stagedIndex = new File(stagingDir, "index.html");
                if (!stagedIndex.isFile()) {
                    throw new IOException("다운로드된 웹 번들에 index.html이 없습니다.");
                }

                File stagedMeta = new File(stagingDir, "kora-components.json");
                try (FileOutputStream fos = new FileOutputStream(stagedMeta)) {
                    fos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                }

                // Stamp the current APK install metadata so a future APK upgrade automatically invalidates older Web OTA files
                try {
                    Context stampCtx = getContext();
                    PackageInfo stampPkg = stampCtx.getPackageManager().getPackageInfo(stampCtx.getPackageName(), 0);
                    long stampVc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? stampPkg.getLongVersionCode()
                        : stampPkg.versionCode;
                    String apkStamp = stampVc + ":" + stampPkg.lastUpdateTime;
                    File stagedStamp = new File(stagingDir, ".apk_stamp");
                    try (FileOutputStream fos = new FileOutputStream(stagedStamp)) {
                        fos.write(apkStamp.getBytes(StandardCharsets.UTF_8));
                    }
                } catch (Exception ignored) {
                    // Best-effort APK stamp
                }

                deleteDirRecursive(backupDir);
                if (targetDir.exists()) {
                    if (!targetDir.renameTo(backupDir)) {
                        deleteDirRecursive(targetDir);
                    }
                }
                if (!stagingDir.renameTo(targetDir)) {
                    if (backupDir.exists()) {
                        backupDir.renameTo(targetDir);
                    }
                    throw new IOException("웹 OTA 폴더 교체에 실패했습니다.");
                }
                deleteDirRecursive(backupDir);

                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("updated", true);
                ret.put("upToDate", false);
                ret.put("sha", remoteSha);
                ret.put("shortSha", shortSha);
                ret.put("builtAt", builtAt);
                ret.put("message", "코라 스튜디오 웹 코어(" + shortSha + ")를 적용했습니다.");
                call.resolve(ret);
            } catch (Exception e) {
                deleteDirRecursive(stagingDir);
                call.reject("웹 OTA 업데이트 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                if (zipTemp != null && zipTemp.exists()) {
                    zipTemp.delete();
                }
                updateActive = false;
                updateStage = "idle";
            }
        });
    }

    @PluginMethod
    public void resetWebOta(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File targetDir = new File(getContext().getFilesDir(), "kora_web_ota");
                deleteDirRecursive(targetDir);
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("웹 OTA 초기화 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void downloadAndInstallApkUpdate(PluginCall call) {
        final String apkUrl = call.getString("apkUrl", "").trim();
        final String fileName = call.getString("fileName", "KoraStudio-update.apk").trim();
        if (apkUrl.isEmpty() || !apkUrl.startsWith("https://")) {
            call.reject("보안상 HTTPS APK 다운로드 주소만 지원합니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            updateActive = true;
            updateStage = "downloading";
            updateComponent = "통합 네이티브 APK";
            updatePercent = 0;
            updateDownloadedBytes = 0L;
            updateTotalBytes = 0L;
            updateMessage = "최신 통합 APK 다운로드 중...";
            try {
                Context ctx = getContext();
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();
                String safeName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
                if (!safeName.endsWith(".apk")) safeName = safeName + ".apk";
                File apkFile = new File(updatesDir, safeName);

                downloadFileWithProgress(apkUrl, apkFile, 300000);
                if (!apkFile.isFile() || apkFile.length() < 1024 * 1024) {
                    throw new IOException("다운로드된 APK 파일이 손상되었거나 크기가 너무 작습니다.");
                }

                updateStage = "installing";
                updatePercent = 100;
                updateMessage = "안드로이드 설치 화면 실행 중...";

                Activity act = getActivity();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    if (act != null) {
                        act.runOnUiThread(() -> {
                            try {
                                Intent permIntent = new Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + ctx.getPackageName())
                                );
                                act.startActivity(permIntent);
                            } catch (Throwable ignored) {
                                // Ignore
                            }
                        });
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("needsInstallPermission", true);
                    ret.put("apkPath", apkFile.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                if (act != null) {
                    act.runOnUiThread(() -> {
                        try {
                            act.startActivity(installIntent);
                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            ret.put("needsInstallPermission", false);
                            ret.put("apkPath", apkFile.getAbsolutePath());
                            call.resolve(ret);
                        } catch (Throwable t) {
                            call.reject("APK 설치 창 실행 실패: " + t.getMessage());
                        }
                    });
                } else {
                    ctx.startActivity(installIntent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("needsInstallPermission", false);
                    ret.put("apkPath", apkFile.getAbsolutePath());
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("APK 업데이트 다운로드 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                updateActive = false;
                updateStage = "idle";
            }
        });
    }

    private void downloadFileWithProgress(String urlStr, File destFile, int timeoutMs) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs);
        try {
            long total = conn.getContentLengthLong();
            updateTotalBytes = Math.max(0L, total);
            updateDownloadedBytes = 0L;
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 OutputStream out = new FileOutputStream(destFile)) {
                byte[] buf = new byte[32768];
                long readSum = 0L;
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    readSum += n;
                    updateDownloadedBytes = readSum;
                    if (total > 0) {
                        updatePercent = (int) Math.min(99, (readSum * 100L) / total);
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
    }

    @PluginMethod
    public void getRisuOtaStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File otaDir = new File(getContext().getFilesDir(), "risu_ota");
                File indexFile = new File(otaDir, "index.html");
                File metaFile = new File(otaDir, "kora-risu-meta.json");

                JSObject ret = new JSObject();
                boolean hasOverride = otaDir.isDirectory() && indexFile.isFile();
                ret.put("hasOtaOverride", hasOverride);
                String sha = "";
                String shortSha = "";
                String commitDate = "";
                String commitMessage = "";
                String builtAt = "";

                if (hasOverride && metaFile.isFile()) {
                    String raw = readFileUtf8(metaFile);
                    JSONObject obj = new JSONObject(raw);
                    sha = obj.optString("sha", "");
                    shortSha = obj.optString("shortSha", sha.length() >= 7 ? sha.substring(0, 7) : sha);
                    commitDate = obj.optString("commitDate", "");
                    commitMessage = obj.optString("commitMessage", "");
                    builtAt = obj.optString("builtAt", "");
                }

                ret.put("sha", sha);
                ret.put("shortSha", shortSha);
                ret.put("commitDate", commitDate);
                ret.put("commitMessage", commitMessage);
                ret.put("builtAt", builtAt);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("RisuAI OTA 상태 확인 오류: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void installRisuOtaFromUrl(PluginCall call) {
        final String manifestUrl = call.getString("manifestUrl", "").trim();
        final String currentSha = call.getString("currentSha", "").trim();
        final boolean force = safeBool(call, "force", false);

        if (manifestUrl.isEmpty() || (!manifestUrl.startsWith("https://") && !manifestUrl.startsWith("http://"))) {
            call.reject("유효한 RisuAI 업데이트 매니페스트 URL을 입력해 주세요.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            File zipTemp = null;
            File stagingDir = new File(getContext().getFilesDir(), "risu_ota_staging");
            File targetDir = new File(getContext().getFilesDir(), "risu_ota");
            File backupDir = new File(getContext().getFilesDir(), "risu_ota_prev");

            try {
                String manifestJson = downloadTextWithRedirects(manifestUrl, 20000);
                JSONObject manifest = new JSONObject(manifestJson);
                String remoteSha = manifest.optString("sha", "").trim();
                String shortSha = manifest.optString(
                    "shortSha",
                    remoteSha.length() >= 7 ? remoteSha.substring(0, 7) : remoteSha
                );
                String commitDate = manifest.optString("commitDate", "");
                String commitMessage = manifest.optString("commitMessage", "");
                String builtAt = manifest.optString("builtAt", "");
                String bundleUrl = manifest.optString("bundleUrl", "").trim();

                if (bundleUrl.isEmpty()) {
                    // Derive sibling risu-bundle.zip from manifestUrl
                    int slash = manifestUrl.lastIndexOf('/');
                    if (slash > 0) {
                        bundleUrl = manifestUrl.substring(0, slash + 1) + "risu-bundle.zip";
                    }
                }
                if (bundleUrl.isEmpty()) {
                    call.reject("매니페스트에 risu-bundle.zip 경로가 없습니다.");
                    return;
                }

                // Already on latest version?
                if (!force && !remoteSha.isEmpty() && !currentSha.isEmpty() && remoteSha.equalsIgnoreCase(currentSha)) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("updated", false);
                    ret.put("upToDate", true);
                    ret.put("sha", remoteSha);
                    ret.put("shortSha", shortSha);
                    ret.put("commitDate", commitDate);
                    ret.put("commitMessage", commitMessage);
                    ret.put("builtAt", builtAt);
                    ret.put("message", "이미 최신 RisuAI 버전입니다.");
                    call.resolve(ret);
                    return;
                }

                // Download zip to cache
                zipTemp = new File(getContext().getCacheDir(), "risu-ota-" + System.currentTimeMillis() + ".zip");
                downloadFileWithRedirects(bundleUrl, zipTemp, 120000);

                // Clean staging dir and extract zip safely
                deleteDirRecursive(stagingDir);
                if (!stagingDir.mkdirs()) {
                    throw new IOException("임시 업데이트 폴더를 생성할 수 없습니다.");
                }
                unzipSafely(zipTemp, stagingDir);

                File stagedIndex = new File(stagingDir, "index.html");
                if (!stagedIndex.isFile()) {
                    throw new IOException("다운로드된 번들에 index.html이 없습니다.");
                }

                // Write kora-risu-meta.json if not already included in zip
                File stagedMeta = new File(stagingDir, "kora-risu-meta.json");
                if (!stagedMeta.isFile()) {
                    try (FileOutputStream fos = new FileOutputStream(stagedMeta)) {
                        fos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                    }
                }

                // Atomic-style swap into filesDir/risu_ota
                deleteDirRecursive(backupDir);
                if (targetDir.exists()) {
                    if (!targetDir.renameTo(backupDir)) {
                        deleteDirRecursive(targetDir);
                    }
                }
                if (!stagingDir.renameTo(targetDir)) {
                    if (backupDir.exists()) {
                        backupDir.renameTo(targetDir);
                    }
                    throw new IOException("RisuAI OTA 폴더 교체에 실패했습니다.");
                }
                deleteDirRecursive(backupDir);

                // Clear WebView cache on UI thread so updated assets load immediately
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("updated", true);
                ret.put("upToDate", false);
                ret.put("sha", remoteSha);
                ret.put("shortSha", shortSha);
                ret.put("commitDate", commitDate);
                ret.put("commitMessage", commitMessage);
                ret.put("builtAt", builtAt);
                ret.put("message", "RisuAI 최신 버전(" + shortSha + ")을 적용했습니다.");
                call.resolve(ret);
            } catch (Exception e) {
                deleteDirRecursive(stagingDir);
                call.reject("RisuAI OTA 업데이트 실패: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            } finally {
                if (zipTemp != null && zipTemp.exists()) {
                    zipTemp.delete();
                }
            }
        });
    }

    @PluginMethod
    public void resetRisuOta(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File targetDir = new File(getContext().getFilesDir(), "risu_ota");
                deleteDirRecursive(targetDir);
                Activity act = getActivity();
                if (act != null && getBridge() != null && getBridge().getWebView() != null) {
                    act.runOnUiThread(() -> {
                        try {
                            getBridge().getWebView().clearCache(true);
                        } catch (Throwable ignored) {
                            // Ignore
                        }
                    });
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("OTA 초기화 실패: " + e.getMessage());
            }
        });
    }

    private String readFileUtf8(File file) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        }
        return out.toString("UTF-8");
    }

    private HttpURLConnection openHttpWithRedirects(String urlStr, int timeoutMs) throws IOException {
        String current = urlStr;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", "KoraStudio-Android/1.0");
            conn.setRequestProperty("Accept", "*/*");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("HTTP " + code + " 리다이렉트 주소 없음");
                }
                current = new URL(new URL(current), location).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("리다이렉트 횟수 초과");
    }

    private String downloadTextWithRedirects(String urlStr, int timeoutMs) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs);
        try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        } finally {
            conn.disconnect();
        }
    }

    private void downloadFileWithRedirects(String urlStr, File destFile, int timeoutMs) throws IOException {
        HttpURLConnection conn = openHttpWithRedirects(urlStr, timeoutMs);
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             OutputStream out = new FileOutputStream(destFile)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        } finally {
            conn.disconnect();
        }
    }

    private void unzipSafely(File zipFile, File destDir) throws IOException {
        File canonicalDest = destDir.getCanonicalFile();
        String destPrefix = canonicalDest.getPath() + File.separator;
        byte[] buf = new byte[16384];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (name == null || name.isEmpty()) continue;
                File outFile = new File(canonicalDest, name).getCanonicalFile();
                if (!outFile.getPath().startsWith(destPrefix) && !outFile.equals(canonicalDest)) {
                    throw new IOException("잘못된 ZIP 경로가 감지되었습니다: " + name);
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buf)) > 0) {
                            fos.write(buf, 0, len);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void deleteDirRecursive(File dir) {
        if (dir == null || !dir.exists()) return;
        deleteDirContents(dir);
        dir.delete();
    }

    // ==================== 6. Embedded Nightmare Mobile Native Library (:nightmare) ====================

    private boolean isNightmareEmbeddedAvailable() {
        try {
            Class.forName("com.abrah.nightmare.KoraBridge");
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private JSObject buildNightmareUnavailableResult() {
        JSObject ret = new JSObject();
        ret.put("embedded", false);
        ret.put("running", false);
        ret.put("baseUrl", "http://127.0.0.1:8820");
        ret.put("token", "");
        ret.put("version", "");
        ret.put("activeModelId", "");
        ret.put("installedCount", 0);
        ret.put("installedModels", new JSArray());
        ret.put("koreanTagCount", 0);
        return ret;
    }

    @PluginMethod
    public void openNightmareStudio(PluginCall call) {
        Activity activity = getActivity();
        Context ctx = activity != null ? activity : getContext();
        if (ctx == null) {
            call.reject("안드로이드 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        try {
            Class<?> bridge = Class.forName("com.abrah.nightmare.KoraBridge");
            java.lang.reflect.Method openMethod = bridge.getMethod("openStudio", Context.class);
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    try {
                        openMethod.invoke(null, ctx);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        call.resolve(ret);
                    } catch (Throwable t) {
                        Throwable cause = t.getCause() != null ? t.getCause() : t;
                        call.reject("내장 나이트메어 스튜디오 실행 실패: " + cause.getMessage());
                    }
                });
            } else {
                openMethod.invoke(null, ctx);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }
        } catch (ClassNotFoundException e) {
            call.reject("이 APK 빌드에는 내장 나이트메어 라이브러리가 포함되어 있지 않습니다.");
        } catch (Throwable t) {
            Throwable cause = t.getCause() != null ? t.getCause() : t;
            call.reject("내장 나이트메어 스튜디오 실행 오류: " + cause.getMessage());
        }
    }

    @PluginMethod
    public void ensureNightmareApi(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                Class<?> bridge = Class.forName("com.abrah.nightmare.KoraBridge");
                java.lang.reflect.Method method = bridge.getMethod("ensureApiRunning", Context.class);
                Object raw = method.invoke(null, getContext().getApplicationContext());
                String json = raw != null ? raw.toString() : "{}";
                call.resolve(new JSObject(json));
            } catch (ClassNotFoundException e) {
                call.resolve(buildNightmareUnavailableResult());
            } catch (Throwable t) {
                Throwable cause = t.getCause() != null ? t.getCause() : t;
                call.reject("내장 나이트메어 API 자동 시작 실패: " + cause.getMessage());
            }
        });
    }

    @PluginMethod
    public void getNightmareStatus(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                Class<?> bridge = Class.forName("com.abrah.nightmare.KoraBridge");
                java.lang.reflect.Method method = bridge.getMethod("getStatus", Context.class);
                Object raw = method.invoke(null, getContext().getApplicationContext());
                String json = raw != null ? raw.toString() : "{}";
                call.resolve(new JSObject(json));
            } catch (ClassNotFoundException e) {
                call.resolve(buildNightmareUnavailableResult());
            } catch (Throwable t) {
                Throwable cause = t.getCause() != null ? t.getCause() : t;
                call.reject("내장 나이트메어 상태 조회 실패: " + cause.getMessage());
            }
        });
    }

    @PluginMethod
    public void openWebUiBrowser(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "웹UI 브라우저");
        boolean desktopMode = safeBool(call, "desktopMode", true);
        boolean autoCapture = safeBool(call, "autoCapture", true);
        String comfyUrl = call.getString("comfyUrl", "");
        String forgeUrl = call.getString("forgeUrl", "");
        String customUrl = call.getString("customUrl", "");
        String koreanCsv = call.getString("koreanCsv", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("접속할 엔드포인트 주소를 입력해 주세요.");
            return;
        }
        Activity activity = getActivity();
        Context ctx = activity != null ? activity : getContext();
        if (ctx == null) {
            call.reject("안드로이드 컨텍스트를 찾을 수 없습니다.");
            return;
        }
        Intent intent = new Intent(ctx, WebUiBrowserActivity.class);
        intent.putExtra(WebUiBrowserActivity.EXTRA_URL, url.trim());
        intent.putExtra(WebUiBrowserActivity.EXTRA_TITLE, title);
        intent.putExtra(WebUiBrowserActivity.EXTRA_DESKTOP_MODE, desktopMode);
        intent.putExtra(WebUiBrowserActivity.EXTRA_AUTO_CAPTURE, autoCapture);
        if (comfyUrl != null && !comfyUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_COMFY_URL, comfyUrl.trim());
        }
        if (forgeUrl != null && !forgeUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_FORGE_URL, forgeUrl.trim());
        }
        if (customUrl != null && !customUrl.trim().isEmpty()) {
            intent.putExtra(WebUiBrowserActivity.EXTRA_CUSTOM_URL, customUrl.trim());
        }
        if (koreanCsv != null && !koreanCsv.trim().isEmpty()) {
            // Keep Intent extras safely under Binder transaction limit (~200KB cap)
            String safeCsv = koreanCsv.length() > 160_000 ? koreanCsv.substring(0, 160_000) : koreanCsv;
            intent.putExtra(WebUiBrowserActivity.EXTRA_KOREAN_CSV, safeCsv);
        }
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("웹UI 브라우저 실행 실패: " + e.getMessage());
                }
            });
        } else {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void drainCapturedWebUiImages(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                File queueDir = new File(getContext().getFilesDir(), WebUiBrowserActivity.GALLERY_QUEUE_DIR);
                JSArray imagesArr = new JSArray();
                if (queueDir.exists() && queueDir.isDirectory()) {
                    File[] metaFiles = queueDir.listFiles((dir, name) -> name.endsWith(".json"));
                    if (metaFiles != null) {
                        Arrays.sort(metaFiles, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
                        for (File metaFile : metaFiles) {
                            try {
                                String rawMeta = readFileUtf8(metaFile);
                                JSONObject meta = new JSONObject(rawMeta);
                                String fileName = meta.optString("fileName", "");
                                File imgFile = new File(queueDir, fileName);
                                if (imgFile.exists() && imgFile.isFile()) {
                                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                                    try (InputStream is = new FileInputStream(imgFile)) {
                                        byte[] buf = new byte[16384];
                                        int n;
                                        while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                                    }
                                    String mime = meta.optString("mime", "image/png");
                                    String b64 = android.util.Base64.encodeToString(
                                        baos.toByteArray(),
                                        android.util.Base64.NO_WRAP
                                    );
                                    JSObject item = new JSObject();
                                    item.put("id", meta.optString("id", "webui-" + System.currentTimeMillis()));
                                    item.put("dataUrl", "data:" + mime + ";base64," + b64);
                                    item.put("prompt", meta.optString("prompt", "웹UI 브라우저에서 생성됨"));
                                    item.put("width", meta.optInt("width", 1024));
                                    item.put("height", meta.optInt("height", 1024));
                                    item.put("model", meta.optString("model", "웹UI 브라우저"));
                                    item.put("sourceUrl", meta.optString("sourceUrl", ""));
                                    item.put("createdAt", meta.optString("createdAt", ""));
                                    imagesArr.put(item);
                                    imgFile.delete();
                                }
                            } catch (Exception ignored) {
                                // Skip malformed entry cleanly
                            } finally {
                                metaFile.delete();
                            }
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("images", imagesArr);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("웹UI 자동 저장 이미지 동기화 실패: " + e.getMessage());
            }
        });
    }

    // ==================== 7. RPG Maker MV / MZ Native Player & Game Manager ====================

    private File getRpgMakerRegistryFile() {
        return new File(getContext().getFilesDir(), "rpgmaker_registry.json");
    }

    private File getRpgMakerManagedGamesDir() {
        File dir = new File(getContext().getFilesDir(), "rpgmaker_games");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private synchronized JSONArray loadRpgMakerRegistry() {
        File regFile = getRpgMakerRegistryFile();
        if (!regFile.isFile()) return new JSONArray();
        try {
            return new JSONArray(readFileUtf8(regFile));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private synchronized void saveRpgMakerRegistry(JSONArray arr) throws IOException {
        File regFile = getRpgMakerRegistryFile();
        try (FileOutputStream fos = new FileOutputStream(regFile, false)) {
            fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
    }

    private String detectRpgMakerEngine(File gameRoot) {
        if (gameRoot == null || !gameRoot.isDirectory()) return null;
        if (!new File(gameRoot, "index.html").isFile() && findChildIgnoreCase(gameRoot, "index.html") == null) {
            return null;
        }
        // 1. RPG Maker MZ / MV
        File jsDir = findChildIgnoreCase(gameRoot, "js");
        if (jsDir != null && jsDir.isDirectory()) {
            if (findChildIgnoreCase(jsDir, "rmmz_core.js") != null || findChildIgnoreCase(jsDir, "rmmz_managers.js") != null) return "MZ";
            if (findChildIgnoreCase(jsDir, "rpg_core.js") != null || findChildIgnoreCase(jsDir, "rpg_managers.js") != null) return "MV";
            File dataDir = findChildIgnoreCase(gameRoot, "data");
            if (dataDir != null && dataDir.isDirectory() && findChildIgnoreCase(dataDir, "System.json") != null
                    && findChildIgnoreCase(jsDir, "main.js") != null) {
                return findChildIgnoreCase(jsDir, "libs") != null ? "MV" : "MZ";
            }
        }
        // 2. TyranoScript / TyranoBuilder (PC .exe NW.js / Electron or Web export)
        File tyranoDir = findChildIgnoreCase(gameRoot, "tyrano");
        if (tyranoDir != null && tyranoDir.isDirectory()) {
            return "TYRANO";
        }
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if (dataDir != null && dataDir.isDirectory()) {
            File sysDir = findChildIgnoreCase(dataDir, "system");
            if (sysDir != null && sysDir.isDirectory() && findChildIgnoreCase(sysDir, "Config.tjs") != null) {
                return "TYRANO";
            }
        }
        // 3. Generic NW.js / Electron HTML5 Visual Novel & Indie PC builds
        boolean hasPkg = findChildIgnoreCase(gameRoot, "package.json") != null;
        boolean hasAssets = (dataDir != null && dataDir.isDirectory())
            || (jsDir != null && jsDir.isDirectory())
            || (findChildIgnoreCase(gameRoot, "assets") != null);
        String dirName = gameRoot.getName().toLowerCase(Locale.ROOT);
        boolean isKnownContainer = "app".equals(dirName) || "www".equals(dirName) || "app_asar".equals(dirName);
        if (hasPkg || (isKnownContainer && hasAssets)) {
            return "HTML5";
        }
        return null;
    }

    private File findChildIgnoreCase(File parent, String targetName) {
        if (parent == null || !parent.isDirectory()) return null;
        File exact = new File(parent, targetName);
        if (exact.exists()) return exact;
        File[] children = parent.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (child.getName().equalsIgnoreCase(targetName)) {
                return child;
            }
        }
        return null;
    }

    private File findElectronAsar(File baseDir, int maxDepth) {
        if (baseDir == null || !baseDir.isDirectory() || maxDepth < 0) return null;
        File direct = findChildIgnoreCase(baseDir, "app.asar");
        if (direct != null && direct.isFile()) return direct;
        File resDir = findChildIgnoreCase(baseDir, "resources");
        if (resDir != null && resDir.isDirectory()) {
            File inRes = findChildIgnoreCase(resDir, "app.asar");
            if (inRes != null && inRes.isFile()) return inRes;
        }
        if (maxDepth == 0) return null;
        File[] children = baseDir.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (!child.isDirectory() || child.getName().startsWith(".")) continue;
            File found = findElectronAsar(child, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private static int readUint32Le(byte[] b, int off) {
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    private void copyDirectoryRecursive(File src, File dst) throws IOException {
        if (src == null || !src.isDirectory()) return;
        dst.mkdirs();
        File[] children = src.listFiles();
        if (children == null) return;
        byte[] buf = new byte[65536];
        for (File child : children) {
            File target = new File(dst, child.getName());
            if (child.isDirectory()) {
                copyDirectoryRecursive(child, target);
            } else if (child.isFile()) {
                try (InputStream is = new FileInputStream(child);
                     FileOutputStream fos = new FileOutputStream(target)) {
                    int n;
                    while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                }
            }
        }
    }

    /**
     * Unpacks an Electron `resources/app.asar` (used by packaged TyranoBuilder / HTML5 PC .exe games)
     * into `destDir` so Kora's WebView can run the embedded game natively without a PC emulator.
     */
    private File extractElectronAsar(File asarFile, File destDir) throws IOException {
        if (asarFile == null || !asarFile.isFile()) return null;
        destDir.mkdirs();
        File canonicalDest = destDir.getCanonicalFile();
        String destPrefix = canonicalDest.getPath() + File.separator;

        try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(asarFile, "r")) {
            if (raf.length() < 16) return null;
            byte[] headerMeta = new byte[16];
            raf.readFully(headerMeta);
            int headerSizeField = readUint32Le(headerMeta, 4);
            int jsonLen = readUint32Le(headerMeta, 12);
            if (jsonLen <= 0 || jsonLen > 32 * 1024 * 1024) return null;
            long baseOffset = 8L + (headerSizeField & 0xFFFFFFFFL);
            if (baseOffset > raf.length()) return null;

            byte[] jsonBytes = new byte[jsonLen];
            raf.readFully(jsonBytes);
            JSONObject root = new JSONObject(new String(jsonBytes, StandardCharsets.UTF_8));
            byte[] buf = new byte[65536];
            extractAsarNode(raf, root, "", baseOffset, canonicalDest, destPrefix, buf);
        } catch (org.json.JSONException je) {
            throw new IOException("ASAR 헤더 파싱 실패: " + je.getMessage());
        }

        // Also copy sibling `app.asar.unpacked` assets if present
        File unpackedDir = new File(asarFile.getParentFile(), asarFile.getName() + ".unpacked");
        if (unpackedDir.isDirectory()) {
            copyDirectoryRecursive(unpackedDir, destDir);
        }
        return destDir;
    }

    private void extractAsarNode(
        java.io.RandomAccessFile raf,
        JSONObject node,
        String relPrefix,
        long baseOffset,
        File canonicalDest,
        String destPrefix,
        byte[] buf
    ) throws IOException {
        JSONObject files = node.optJSONObject("files");
        if (files == null) return;
        java.util.Iterator<String> keys = files.keys();
        while (keys.hasNext()) {
            String name = keys.next();
            if (name == null || name.isEmpty() || name.contains("..") || name.contains("/") || name.contains("\\")) {
                continue;
            }
            JSONObject child = files.optJSONObject(name);
            if (child == null) continue;
            String childRel = relPrefix.isEmpty() ? name : (relPrefix + "/" + name);
            if (child.has("files")) {
                File dirOut = new File(canonicalDest, childRel).getCanonicalFile();
                if (dirOut.getPath().startsWith(destPrefix)) {
                    dirOut.mkdirs();
                    extractAsarNode(raf, child, childRel, baseOffset, canonicalDest, destPrefix, buf);
                }
            } else if (!child.optBoolean("unpacked", false) && child.has("offset") && child.has("size")) {
                long offsetVal;
                try {
                    offsetVal = Long.parseLong(String.valueOf(child.opt("offset")));
                } catch (Exception ignored) {
                    continue;
                }
                long sizeVal = child.optLong("size", 0L);
                if (offsetVal < 0 || sizeVal < 0 || baseOffset + offsetVal < baseOffset || baseOffset + offsetVal + sizeVal > raf.length()) continue;
                File outFile = new File(canonicalDest, childRel).getCanonicalFile();
                if (!outFile.getPath().startsWith(destPrefix)) continue;
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                raf.seek(baseOffset + offsetVal);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    long remaining = sizeVal;
                    while (remaining > 0) {
                        int toRead = (int) Math.min(buf.length, remaining);
                        int n = raf.read(buf, 0, toRead);
                        if (n <= 0) break;
                        fos.write(buf, 0, n);
                        remaining -= n;
                    }
                }
            }
        }
    }

    private File findRpgMakerGameRoot(File baseDir, int maxDepth) {
        if (baseDir == null || !baseDir.isDirectory() || maxDepth < 0) return null;
        String selfEngine = detectRpgMakerEngine(baseDir);
        // Prefer specific known engines (MZ, MV, TYRANO) immediately
        if (selfEngine != null && !"HTML5".equals(selfEngine)) {
            return baseDir;
        }
        // Fast path for RPG Maker MV outer folder (`www/index.html`) — check BEFORE accepting outer generic HTML5!
        File wwwDir = findChildIgnoreCase(baseDir, "www");
        if (wwwDir != null && wwwDir.isDirectory() && detectRpgMakerEngine(wwwDir) != null) {
            return wwwDir;
        }
        // Fast path for unpacked Electron TyranoBuilder / HTML5 PC builds (`resources/app/index.html`)
        File resDir = findChildIgnoreCase(baseDir, "resources");
        if (resDir != null && resDir.isDirectory()) {
            File appDir = findChildIgnoreCase(resDir, "app");
            if (appDir != null && appDir.isDirectory() && detectRpgMakerEngine(appDir) != null) {
                return appDir;
            }
        }
        if (selfEngine != null) {
            return baseDir;
        }
        if (maxDepth == 0) return null;
        File[] children = baseDir.listFiles();
        if (children == null) return null;
        for (File child : children) {
            if (!child.isDirectory() || child.getName().startsWith(".")) continue;
            File found = findRpgMakerGameRoot(child, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private String encodeThumbnailDataUrl(File imageFile) {
        if (imageFile == null || !imageFile.isFile() || imageFile.length() <= 0) return "";
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(imageFile.getAbsolutePath(), opts);
            if (opts.outWidth <= 0 || opts.outHeight <= 0) return "";
            int maxDim = 420;
            int sample = 1;
            while ((opts.outWidth / sample) > maxDim * 2 || (opts.outHeight / sample) > maxDim * 2) {
                sample *= 2;
            }
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeFile(imageFile.getAbsolutePath(), decOpts);
            if (bmp == null) return "";
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            Bitmap scaled = bmp;
            if (w > maxDim || h > maxDim) {
                float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
                scaled = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)), true);
                if (scaled != bmp) bmp.recycle();
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 80, baos);
            scaled.recycle();
            String b64 = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
            return "data:image/jpeg;base64," + b64;
        } catch (Throwable ignored) {
            return "";
        }
    }

    private String findFirstImageInDir(File dir, String preferPrefix) {
        if (dir == null || !dir.isDirectory()) return "";
        File[] files = dir.listFiles();
        if (files == null) return "";
        if (preferPrefix != null && !preferPrefix.isEmpty()) {
            for (File f : files) {
                String n = f.getName().toLowerCase(Locale.ROOT);
                if (f.isFile() && n.startsWith(preferPrefix) && (n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".jpg") || n.endsWith(".jpeg"))) {
                    String dataUrl = encodeThumbnailDataUrl(f);
                    if (!dataUrl.isEmpty()) return dataUrl;
                }
            }
        }
        for (File f : files) {
            String n = f.getName().toLowerCase(Locale.ROOT);
            if (f.isFile() && (n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".jpg") || n.endsWith(".jpeg"))) {
                String dataUrl = encodeThumbnailDataUrl(f);
                if (!dataUrl.isEmpty()) return dataUrl;
            }
        }
        return "";
    }

    private String extractRpgMakerCover(File gameRoot, String title1Name) {
        File imgDir = findChildIgnoreCase(gameRoot, "img");
        if (imgDir != null && imgDir.isDirectory()) {
            File titles1 = findChildIgnoreCase(imgDir, "titles1");
            if (titles1 != null && titles1.isDirectory()) {
                if (title1Name != null && !title1Name.trim().isEmpty()) {
                    String[] exts = new String[] { ".png", ".webp", ".jpg", ".jpeg" };
                    for (String ext : exts) {
                        File cand = findChildIgnoreCase(titles1, title1Name.trim() + ext);
                        if (cand != null && cand.isFile()) {
                            String dataUrl = encodeThumbnailDataUrl(cand);
                            if (!dataUrl.isEmpty()) return dataUrl;
                        }
                    }
                }
                String firstTitle = findFirstImageInDir(titles1, "");
                if (!firstTitle.isEmpty()) return firstTitle;
            }
        }
        // TyranoScript / Visual Novel cover paths (`data/bgimage/title*`, `data/bgimage/*`, `data/image/*`)
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if (dataDir != null && dataDir.isDirectory()) {
            File bgDir = findChildIgnoreCase(dataDir, "bgimage");
            String bgCover = findFirstImageInDir(bgDir, "title");
            if (!bgCover.isEmpty()) return bgCover;
            File dImgDir = findChildIgnoreCase(dataDir, "image");
            String imgCover = findFirstImageInDir(dImgDir, "title");
            if (!imgCover.isEmpty()) return imgCover;
        }
        File iconDir = findChildIgnoreCase(gameRoot, "icon");
        if (iconDir != null && iconDir.isDirectory()) {
            File iconPng = findChildIgnoreCase(iconDir, "icon.png");
            if (iconPng != null && iconPng.isFile()) {
                return encodeThumbnailDataUrl(iconPng);
            }
        }
        File rootIcon = findChildIgnoreCase(gameRoot, "icon.png");
        if (rootIcon != null && rootIcon.isFile()) {
            return encodeThumbnailDataUrl(rootIcon);
        }
        return "";
    }

    private JSONObject inspectAndBuildRpgGameJson(String gameId, File gameRoot, String fallbackName, boolean managedCopy, String managedDirPath) {
        String engine = detectRpgMakerEngine(gameRoot);
        if (engine == null) return null;

        String gameTitle = fallbackName != null ? fallbackName.trim() : "";
        String locale = "";
        String title1Name = "";
        File dataDir = findChildIgnoreCase(gameRoot, "data");
        if ("MV".equals(engine) || "MZ".equals(engine)) {
            if (dataDir != null && dataDir.isDirectory()) {
                File sysFile = findChildIgnoreCase(dataDir, "System.json");
                if (sysFile != null && sysFile.isFile()) {
                    try {
                        String raw = readFileUtf8(sysFile);
                        if (raw.startsWith("\uFEFF")) raw = raw.substring(1);
                        JSONObject sys = new JSONObject(raw);
                        String t = sys.optString("gameTitle", "").trim();
                        if (!t.isEmpty()) gameTitle = t;
                        locale = sys.optString("locale", "").trim();
                        title1Name = sys.optString("title1Name", "").trim();
                    } catch (Exception ignored) {
                        // Use fallback title
                    }
                }
            }
        } else {
            // TyranoScript `data/system/Config.tjs` title
            if (dataDir != null && dataDir.isDirectory()) {
                File sysDir = findChildIgnoreCase(dataDir, "system");
                File cfgFile = sysDir != null ? findChildIgnoreCase(sysDir, "Config.tjs") : null;
                if (cfgFile != null && cfgFile.isFile()) {
                    try {
                        String tjs = readFileUtf8(cfgFile);
                        java.util.regex.Matcher m = java.util.regex.Pattern
                            .compile("System\\.title\\s*=\\s*[\"']([^\"']+)[\"']")
                            .matcher(tjs);
                        if (m.find() && m.group(1) != null && !m.group(1).trim().isEmpty()) {
                            gameTitle = m.group(1).trim();
                        }
                    } catch (Exception ignored) {}
                }
            }
            // Fallback: index.html <title> or package.json productName/name
            if (gameTitle.isEmpty() || gameTitle.equals(fallbackName != null ? fallbackName.trim() : "")) {
                File idxFile = findChildIgnoreCase(gameRoot, "index.html");
                if (idxFile != null && idxFile.isFile()) {
                    try {
                        String html = readFileUtf8(idxFile);
                        java.util.regex.Matcher m = java.util.regex.Pattern
                            .compile("<title[^>]*>([^<]+)</title>", java.util.regex.Pattern.CASE_INSENSITIVE)
                            .matcher(html);
                        if (m.find() && m.group(1) != null) {
                            String t = m.group(1).trim();
                            if (!t.isEmpty() && !t.equalsIgnoreCase("Loading") && !t.equalsIgnoreCase("TyranoScript")) {
                                gameTitle = t;
                            }
                        }
                    } catch (Exception ignored) {}
                }
            }
            File pkgFile = findChildIgnoreCase(gameRoot, "package.json");
            if (pkgFile != null && pkgFile.isFile() && (gameTitle.isEmpty() || gameTitle.equals(fallbackName != null ? fallbackName.trim() : ""))) {
                try {
                    JSONObject pkg = new JSONObject(readFileUtf8(pkgFile));
                    String t = pkg.optString("productName", pkg.optString("name", "")).trim();
                    if (!t.isEmpty()) gameTitle = t;
                } catch (Exception ignored) {}
            }
        }
        if (gameTitle.isEmpty()) {
            File displayDir = gameRoot;
            String n = displayDir.getName().toLowerCase(Locale.ROOT);
            if (("www".equals(n) || "app".equals(n) || "app_asar".equals(n)) && displayDir.getParentFile() != null) {
                displayDir = displayDir.getParentFile();
                if ("resources".equalsIgnoreCase(displayDir.getName()) && displayDir.getParentFile() != null) {
                    displayDir = displayDir.getParentFile();
                }
            }
            gameTitle = displayDir.getName();
        }
        String coverDataUrl = extractRpgMakerCover(gameRoot, title1Name);

        JSONObject obj = new JSONObject();
        try {
            obj.put("id", gameId);
            obj.put("title", gameTitle);
            obj.put("engine", engine);
            obj.put("locale", locale);
            obj.put("rootPath", gameRoot.getCanonicalPath());
            obj.put("managedCopy", managedCopy);
            obj.put("managedDirPath", managedDirPath != null ? managedDirPath : "");
            obj.put("coverDataUrl", coverDataUrl);
            obj.put("launchUrl", "/rpgmaker/" + gameId + "/index.html");
            obj.put("addedAt", System.currentTimeMillis());
            obj.put("exists", true);
        } catch (Exception ignored) {
            // ignore
        }
        return obj;
    }

    private synchronized JSONObject upsertRpgMakerGame(JSONObject entry) throws IOException {
        JSONArray reg = loadRpgMakerRegistry();
        String newRoot = entry.optString("rootPath", "");
        String newId = entry.optString("id", "");
        for (int i = 0; i < reg.length(); i++) {
            JSONObject existing = reg.optJSONObject(i);
            if (existing == null) continue;
            if (!newRoot.isEmpty() && newRoot.equals(existing.optString("rootPath", ""))) {
                // Keep existing gameId so save data stays linked!
                try {
                    String keepId = existing.optString("id", newId);
                    entry.put("id", keepId);
                    entry.put("launchUrl", "/rpgmaker/" + keepId + "/index.html");
                    reg.put(i, entry);
                    saveRpgMakerRegistry(reg);
                    return entry;
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }
        reg.put(entry);
        saveRpgMakerRegistry(reg);
        return entry;
    }

    private String resolveTreeUriToPath(Uri treeUri) {
        if (treeUri == null) return null;
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId == null) return null;
            String[] parts = docId.split(":", 2);
            if (parts.length == 2) {
                if ("primary".equalsIgnoreCase(parts[0])) {
                    return Environment.getExternalStorageDirectory().getAbsolutePath()
                        + (parts[1].isEmpty() ? "" : ("/" + parts[1]));
                }
                File sd = new File("/storage/" + parts[0] + "/" + parts[1]);
                if (sd.exists()) return sd.getAbsolutePath();
            } else if ("primary".equalsIgnoreCase(docId)) {
                return Environment.getExternalStorageDirectory().getAbsolutePath();
            }
        } catch (Exception ignored) {
            // ignore
        }
        return null;
    }

    private volatile String pendingZipCharset = "auto";
    private volatile String pendingMojibakeCharset = "MS932";
    private volatile boolean pendingMojibakeDryRun = true;

    private void unzipRpgMakerStream(Context ctx, Uri uri, File destDir, String preferredCharset) throws IOException {
        Charset[] charsets;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            List<Charset> list = new ArrayList<>();
            if (preferredCharset != null && !preferredCharset.isEmpty() && !"auto".equalsIgnoreCase(preferredCharset)) {
                try { list.add(Charset.forName(preferredCharset)); } catch (Exception ignored) {}
            }
            if (!list.contains(StandardCharsets.UTF_8)) list.add(StandardCharsets.UTF_8);
            for (String csName : new String[] { "MS932", "GBK", "Big5", "EUC-KR" }) {
                try {
                    Charset c = Charset.forName(csName);
                    if (!list.contains(c)) list.add(c);
                } catch (Exception ignored) {}
            }
            charsets = list.toArray(new Charset[0]);
        } else {
            charsets = new Charset[] { StandardCharsets.UTF_8 };
        }

        IOException lastIo = null;
        for (Charset cs : charsets) {
            deleteDirContents(destDir);
            destDir.mkdirs();
            try (InputStream rawIn = ctx.getContentResolver().openInputStream(uri)) {
                if (rawIn == null) {
                    throw new IOException("ZIP 파일 스트림을 열 수 없습니다.");
                }
                ZipInputStream zis = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                    ? new ZipInputStream(new BufferedInputStream(rawIn, 65536), cs)
                    : new ZipInputStream(new BufferedInputStream(rawIn, 65536));
                try {
                    File canonicalDest = destDir.getCanonicalFile();
                    String destPrefix = canonicalDest.getPath() + File.separator;
                    byte[] buf = new byte[65536];
                    ZipEntry entry;
                    while ((entry = zis.getNextEntry()) != null) {
                        String rawName = entry.getName();
                        if (rawName == null || rawName.isEmpty()) continue;
                        if (StandardCharsets.UTF_8.equals(cs) && rawName.indexOf('\uFFFD') >= 0) {
                            throw new IllegalArgumentException("ZIP entry name contains U+FFFD under UTF-8");
                        }
                        String normName = rawName.replace('\\', '/');
                        while (normName.startsWith("/")) normName = normName.substring(1);
                        if (normName.isEmpty() || normName.contains("../")) {
                            zis.closeEntry();
                            continue;
                        }
                        File outFile = new File(canonicalDest, normName).getCanonicalFile();
                        if (!outFile.getPath().startsWith(destPrefix) && !outFile.equals(canonicalDest)) {
                            throw new IOException("잘못된 ZIP 경로가 감지되었습니다: " + normName);
                        }
                        if (entry.isDirectory() || normName.endsWith("/")) {
                            outFile.mkdirs();
                        } else {
                            File parent = outFile.getParentFile();
                            if (parent != null && !parent.exists()) {
                                parent.mkdirs();
                            }
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                int len;
                                while ((len = zis.read(buf)) > 0) {
                                    fos.write(buf, 0, len);
                                }
                            }
                        }
                        zis.closeEntry();
                    }
                    return; // Success!
                } finally {
                    try { zis.close(); } catch (Exception ignored) {}
                }
            } catch (IllegalArgumentException charsetErr) {
                // Retry with next charset (e.g. Shift-JIS / EUC-KR Windows RPG Maker archive)
                lastIo = new IOException("ZIP 파일명 인코딩 변환 실패: " + charsetErr.getMessage());
            } catch (IOException ioErr) {
                lastIo = ioErr;
                break;
            }
        }
        if (lastIo != null) throw lastIo;
    }

    @PluginMethod
    public void pickRpgMakerFolder(PluginCall call) {
        if (!hasAllFilesAccess()) {
            call.reject("외부 폴더의 게임을 직접 실행하려면 먼저 '모든 파일 접근 권한'을 허용해 주세요. (또는 ZIP 가져오기 사용)");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickRpgMakerFolder");
    }

    @ActivityCallback
    private void handlePickRpgMakerFolder(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("폴더 선택이 취소되었습니다.");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("선택된 폴더 URI가 비어 있습니다.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                String realPath = resolveTreeUriToPath(treeUri);
                if (realPath == null || realPath.trim().isEmpty()) {
                    call.reject("선택한 폴더의 실제 저장소 경로를 확인할 수 없습니다. 내부 저장소의 폴더를 선택하거나 ZIP으로 가져와 주세요.");
                    return;
                }
                File pickedDir = new File(realPath);
                if (!pickedDir.isDirectory() || !pickedDir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다: " + realPath + " (모든 파일 접근 권한을 확인해 주세요)");
                    return;
                }
                File gameRoot = findRpgMakerGameRoot(pickedDir, 4);
                String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(pickedDir.getAbsolutePath().hashCode() % 10000);
                boolean managedCopy = false;
                String managedDirPath = "";
                if (gameRoot == null) {
                    // Check for packed Electron `resources/app.asar` (e.g. TyranoBuilder v2 PC .exe builds)
                    File asarFile = findElectronAsar(pickedDir, 3);
                    if (asarFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        extractElectronAsar(asarFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    call.reject("선택한 폴더에서 지원되는 게임(RPG Maker MV/MZ, TyranoScript/TyranoBuilder, Electron/NW.js HTML5)을 찾지 못했습니다.");
                    return;
                }
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, pickedDir.getName(), managedCopy, managedDirPath);
                if (built == null) {
                    call.reject("게임 메타데이터 분석에 실패했습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Exception e) {
                call.reject("게임 폴더 등록 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void importRpgMakerZip(PluginCall call) {
        pendingZipCharset = call.getString("charset", "auto");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/zip", "application/x-zip-compressed", "application/octet-stream" });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handleImportRpgMakerZip");
    }

    @ActivityCallback
    private void handleImportRpgMakerZip(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("ZIP 선택이 취소되었습니다.");
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("선택된 파일 URI가 비어 있습니다.");
            return;
        }

        final String chosenCharset = pendingZipCharset;
        IO_EXECUTOR.execute(() -> {
            String gameId = "rm_" + System.currentTimeMillis();
            File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
            try {
                String displayName = queryDisplayName(getContext(), uri);
                String fallbackTitle = displayName != null
                    ? displayName.replaceFirst("(?i)\\.zip$", "")
                    : "Game";

                unzipRpgMakerStream(getContext(), uri, extractDir, chosenCharset);

                File gameRoot = findRpgMakerGameRoot(extractDir, 4);
                if (gameRoot == null) {
                    File asarFile = findElectronAsar(extractDir, 4);
                    if (asarFile != null) {
                        File asarOut = new File(extractDir, "app_asar");
                        extractElectronAsar(asarFile, asarOut);
                        gameRoot = findRpgMakerGameRoot(asarOut, 3);
                    }
                }
                if (gameRoot == null) {
                    deleteDirRecursive(extractDir);
                    call.reject("ZIP 압축 안에 지원되는 게임(RPG Maker MV/MZ, TyranoScript, Electron/NW.js HTML5)이 없습니다.");
                    return;
                }
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, fallbackTitle, true, extractDir.getAbsolutePath());
                if (built == null) {
                    deleteDirRecursive(extractDir);
                    call.reject("게임 구조를 인식하지 못했습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Exception e) {
                deleteDirRecursive(extractDir);
                call.reject("ZIP 게임 가져오기 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void registerRpgMakerGamePath(PluginCall call) {
        String rawPath = call.getString("path", "");
        if (rawPath == null || rawPath.trim().isEmpty()) {
            call.reject("게임 폴더 경로를 입력해 주세요.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                File dir = new File(rawPath.trim());
                if (!dir.exists() || !dir.isDirectory() || !dir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다: " + rawPath.trim());
                    return;
                }
                File gameRoot = findRpgMakerGameRoot(dir, 4);
                String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(dir.getAbsolutePath().hashCode() % 10000);
                boolean managedCopy = false;
                String managedDirPath = "";
                if (gameRoot == null) {
                    File asarFile = findElectronAsar(dir, 3);
                    if (asarFile != null) {
                        File extractDir = new File(getRpgMakerManagedGamesDir(), gameId);
                        extractElectronAsar(asarFile, extractDir);
                        gameRoot = findRpgMakerGameRoot(extractDir, 3);
                        if (gameRoot != null) {
                            managedCopy = true;
                            managedDirPath = extractDir.getAbsolutePath();
                        } else {
                            deleteDirRecursive(extractDir);
                        }
                    }
                }
                if (gameRoot == null) {
                    call.reject("해당 경로에서 지원되는 게임(RPG Maker MV/MZ, TyranoScript, Electron/NW.js HTML5)을 찾지 못했습니다.");
                    return;
                }
                JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, dir.getName(), managedCopy, managedDirPath);
                if (built == null) {
                    call.reject("게임 구조를 분석할 수 없습니다.");
                    return;
                }
                JSONObject saved = upsertRpgMakerGame(built);
                call.resolve(new JSObject(saved.toString()));
            } catch (Exception e) {
                call.reject("경로 등록 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void scanRpgMakerGames(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                List<File> roots = new ArrayList<>();
                File ext = Environment.getExternalStorageDirectory();
                if (ext != null && ext.exists()) {
                    roots.add(new File(ext, "Download"));
                    roots.add(new File(ext, "Games"));
                    roots.add(new File(ext, "RPGMaker"));
                    roots.add(new File(ext, "JoiPlay"));
                    roots.add(new File(ext, "KoraStudio"));
                    roots.add(new File(ext, "Documents"));
                }
                File appExt = getContext().getExternalFilesDir(null);
                if (appExt != null && appExt.exists()) {
                    roots.add(appExt);
                }

                JSArray scannedArr = new JSArray();
                Set<String> foundRoots = new HashSet<>();
                for (File root : roots) {
                    if (root.exists() && root.isDirectory() && root.canRead()) {
                        scannedArr.put(root.getAbsolutePath());
                        scanRpgMakerRecursive(root, 0, 3, foundRoots);
                    }
                }

                int addedCount = 0;
                JSONArray reg = loadRpgMakerRegistry();
                Set<String> existingPaths = new HashSet<>();
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item != null) existingPaths.add(item.optString("rootPath", ""));
                }

                for (String canonicalPath : foundRoots) {
                    if (existingPaths.contains(canonicalPath)) continue;
                    File gameRoot = new File(canonicalPath);
                    String gameId = "rm_" + System.currentTimeMillis() + "_" + Math.abs(canonicalPath.hashCode() % 100000);
                    JSONObject built = inspectAndBuildRpgGameJson(gameId, gameRoot, "", false, "");
                    if (built != null) {
                        upsertRpgMakerGame(built);
                        existingPaths.add(canonicalPath);
                        addedCount++;
                    }
                }

                JSObject ret = new JSObject();
                ret.put("games", new JSArray(loadRpgMakerRegistry().toString()));
                ret.put("scannedRoots", scannedArr);
                ret.put("hasAllFilesAccess", hasAllFilesAccess());
                ret.put("addedCount", addedCount);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 자동 스캔 실패: " + e.getMessage());
            }
        });
    }

    private void scanRpgMakerRecursive(File dir, int depth, int maxDepth, Set<String> foundRoots) {
        if (depth > maxDepth || dir == null || !dir.isDirectory()) return;
        String engine = detectRpgMakerEngine(dir);
        if (engine != null) {
            try {
                foundRoots.add(dir.getCanonicalPath());
            } catch (Exception e) {
                foundRoots.add(dir.getAbsolutePath());
            }
            return; // Don't recurse inside an already-found game root
        }
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (!child.isDirectory()) continue;
            String n = child.getName();
            if (n.startsWith(".") || n.equalsIgnoreCase("Android") || n.equalsIgnoreCase("node_modules")) continue;
            scanRpgMakerRecursive(child, depth + 1, maxDepth, foundRoots);
        }
    }

    @PluginMethod
    public void listRpgMakerGames(PluginCall call) {
        IO_EXECUTOR.execute(() -> {
            try {
                JSONArray reg = loadRpgMakerRegistry();
                JSArray out = new JSArray();
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item == null) continue;
                    String rp = item.optString("rootPath", "");
                    boolean exists = !rp.isEmpty() && new File(rp).isDirectory();
                    item.put("exists", exists);
                    out.put(new JSObject(item.toString()));
                }
                JSObject ret = new JSObject();
                ret.put("games", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 목록 조회 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteRpgMakerGame(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || id.trim().isEmpty()) {
            call.reject("삭제할 게임 ID가 필요합니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                JSONArray reg = loadRpgMakerRegistry();
                JSONArray next = new JSONArray();
                boolean removed = false;
                for (int i = 0; i < reg.length(); i++) {
                    JSONObject item = reg.optJSONObject(i);
                    if (item == null) continue;
                    if (id.equals(item.optString("id", ""))) {
                        removed = true;
                        if (item.optBoolean("managedCopy", false)) {
                            String managedDir = item.optString("managedDirPath", "");
                            if (!managedDir.isEmpty()) {
                                File f = new File(managedDir);
                                File managedRoot = getRpgMakerManagedGamesDir().getCanonicalFile();
                                if (f.getCanonicalPath().startsWith(managedRoot.getPath() + File.separator)) {
                                    deleteDirRecursive(f);
                                }
                            }
                        }
                    } else {
                        next.put(item);
                    }
                }
                saveRpgMakerRegistry(next);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("removed", removed);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("게임 제거 실패: " + e.getMessage());
            }
        });
    }

    // ==================== 8. Standalone Locale Emulator Config & Mojibake Filename Repair ====================

    @PluginMethod
    public void saveLocaleConfig(PluginCall call) {
        String configJson = call.getString("configJson", "");
        if (configJson == null || configJson.trim().isEmpty()) {
            call.reject("로케일 설정 JSON이 비어 있습니다.");
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                // Validate JSON syntax before persisting
                new JSONObject(configJson);
                File cfgFile = new File(getContext().getFilesDir(), "locale_config.json");
                try (FileOutputStream fos = new FileOutputStream(cfgFile, false)) {
                    fos.write(configJson.getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("로케일 설정 저장 실패: " + e.getMessage());
            }
        });
    }

    private boolean isAsciiOnly(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) > 0x7F) return false;
        }
        return true;
    }

    private boolean containsCjkOrHangul(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c >= 0x3040 && c <= 0x30FF) // Hiragana / Katakana
                || (c >= 0x4E00 && c <= 0x9FFF) // CJK Unified Ideographs
                || (c >= 0xAC00 && c <= 0xD7AF)) { // Hangul Syllables
                return true;
            }
        }
        return false;
    }

    private String tryRecoverMojibakeName(String name, Charset targetCharset) {
        if (name == null || name.isEmpty() || isAsciiOnly(name)) return null;
        // Try recovering Latin-1 (ISO-8859-1) or Windows-1252 or EUC-KR mis-decoded filenames into targetCharset
        String[] wrongCharsets = new String[] { "ISO-8859-1", "windows-1252", "EUC-KR" };
        for (String wrongCsName : wrongCharsets) {
            if (wrongCsName.equalsIgnoreCase(targetCharset.name())) continue;
            try {
                Charset wrongCs = Charset.forName(wrongCsName);
                // Check if name can be cleanly encoded back to raw bytes in wrongCs
                byte[] raw = name.getBytes(wrongCs);
                String roundTrip = new String(raw, wrongCs);
                if (!name.equals(roundTrip)) continue;
                String candidate = new String(raw, targetCharset);
                if (candidate.equals(name) || candidate.contains("\uFFFD") || candidate.contains("/") || candidate.contains("\\")) {
                    continue;
                }
                if (containsCjkOrHangul(candidate)) {
                    return candidate;
                }
            } catch (Exception ignored) {
                // try next
            }
        }
        return null;
    }

    private void repairMojibakeRecursive(
        File dir,
        Charset targetCharset,
        boolean dryRun,
        int[] stats,
        JSArray samples
    ) {
        if (dir == null || !dir.isDirectory()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        // Depth-first: fix children before renaming parent directories
        for (File child : children) {
            if (child.isDirectory()) {
                repairMojibakeRecursive(child, targetCharset, dryRun, stats, samples);
            }
        }
        // Re-list after child fixes
        children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            stats[0]++;
            String origName = child.getName();
            String fixed = tryRecoverMojibakeName(origName, targetCharset);
            if (fixed != null && !fixed.equals(origName)) {
                File targetFile = new File(dir, fixed);
                if (!targetFile.exists()) {
                    boolean ok = dryRun || child.renameTo(targetFile);
                    if (ok) {
                        stats[1]++;
                        if (samples.length() < 30) {
                            JSObject s = new JSObject();
                            s.put("before", origName);
                            s.put("after", fixed);
                            samples.put(s);
                        }
                    }
                }
            }
        }
    }

    private void executeMojibakeRepair(PluginCall call, File dir, String sourceCharsetName, boolean dryRun) {
        IO_EXECUTOR.execute(() -> {
            try {
                if (dir == null || !dir.isDirectory() || !dir.canRead()) {
                    call.reject("폴더에 접근할 수 없습니다. 모든 파일 접근 권한을 확인해 주세요.");
                    return;
                }
                Charset cs = Charset.forName(
                    (sourceCharsetName == null || sourceCharsetName.isEmpty()) ? "MS932" : sourceCharsetName
                );
                int[] stats = new int[] { 0, 0 }; // [scanned, repaired]
                JSArray samples = new JSArray();
                repairMojibakeRecursive(dir, cs, dryRun, stats, samples);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("folderPath", dir.getAbsolutePath());
                ret.put("scannedCount", stats[0]);
                ret.put("repairedCount", stats[1]);
                ret.put("samples", samples);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일명 깨짐 복구 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void pickAndRepairMojibakeFolder(PluginCall call) {
        if (!hasAllFilesAccess()) {
            call.reject("폴더 파일명을 복구하려면 먼저 '모든 파일 접근 권한'을 허용해 주세요.");
            return;
        }
        pendingMojibakeCharset = call.getString("sourceCharset", "MS932");
        pendingMojibakeDryRun = safeBool(call, "dryRun", true);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickMojibakeFolder");
    }

    @ActivityCallback
    private void handlePickMojibakeFolder(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("폴더 선택이 취소되었습니다.");
            return;
        }
        Uri treeUri = result.getData().getData();
        String realPath = resolveTreeUriToPath(treeUri);
        if (realPath == null || realPath.isEmpty()) {
            call.reject("선택한 폴더의 실제 저장소 경로를 확인할 수 없습니다.");
            return;
        }
        executeMojibakeRepair(call, new File(realPath), pendingMojibakeCharset, pendingMojibakeDryRun);
    }

    @PluginMethod
    public void repairMojibakeFolder(PluginCall call) {
        String path = call.getString("path", "");
        String cs = call.getString("sourceCharset", "MS932");
        boolean dryRun = safeBool(call, "dryRun", false);
        if (path == null || path.trim().isEmpty()) {
            call.reject("복구할 폴더 경로를 입력해 주세요.");
            return;
        }
        executeMojibakeRepair(call, new File(path.trim()), cs, dryRun);
    }

    @PluginMethod
    public void setScreenOrientation(PluginCall call) {
        String orientation = call.getString("orientation", "auto");
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        int requested;
        if ("landscape".equalsIgnoreCase(orientation)) {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        } else if ("portrait".equalsIgnoreCase(orientation)) {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        } else {
            requested = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        }
        activity.runOnUiThread(() -> {
            try {
                activity.setRequestedOrientation(requested);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("orientation", orientation);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("화면 방향 전환 실패: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void setImmersiveMode(PluginCall call) {
        boolean enabled = safeBool(call, "enabled", false);
        Activity activity = getActivity();
        if (activity == null || activity.getWindow() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                android.view.Window win = activity.getWindow();
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                    android.view.WindowManager.LayoutParams lp = win.getAttributes();
                    lp.layoutInDisplayCutoutMode = enabled
                        ? android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        : android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                    win.setAttributes(lp);
                }
                androidx.core.view.WindowInsetsControllerCompat controller =
                    androidx.core.view.WindowCompat.getInsetsController(win, win.getDecorView());
                if (controller != null) {
                    if (enabled) {
                        controller.setSystemBarsBehavior(
                            androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                        controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
                    } else {
                        controller.show(androidx.core.view.WindowInsetsCompat.Type.systemBars());
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("enabled", enabled);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("전체화면 모드 전환 실패: " + e.getMessage());
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        stopLlamaInternal();
        stopSdInternal();
        synchronized (liteRtLock) {
            unloadLiteRtInternal();
        }
        super.handleOnDestroy();
    }
}

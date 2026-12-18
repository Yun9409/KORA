package com.korastudio.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import java.util.HashMap;
import java.util.Map;

public class KoraKeepAliveService extends Service {
    private static final String TAG = "KoraKeepAliveService";
    private static final String CHANNEL_ID = "kora_keep_alive";
    private static final int NOTIFICATION_ID = 10421;
    // Safety timeout prevents leaked/infinite WakeLock or WifiLock if a caller crashes unexpectedly.
    private static final long SAFETY_LOCK_TIMEOUT_MS = 30L * 60L * 1000L;

    private static final Object LOCK = new Object();
    private static final Map<String, Integer> ACTIVE_TASK_COUNTS = new HashMap<>();
    private static int sTotalActiveTasks = 0;
    private static PowerManager.WakeLock sWakeLock = null;
    private static WifiManager.WifiLock sWifiLock = null;
    private static volatile KoraKeepAliveService sInstance = null;
    private static boolean sPendingStopWhenIdle = false;
    private static final Handler WATCHDOG_HANDLER = new Handler(Looper.getMainLooper());
    private static final Runnable SAFETY_RELEASE_RUNNABLE = () -> {
        Log.w(TAG, "Safety timeout reached; releasing keep-alive WakeLock/WifiLock");
        releaseAllLocksInternal(true);
    };

    private static String normalizeTag(String tag) {
        if (tag == null) return "default";
        String trimmed = tag.trim();
        return trimmed.isEmpty() ? "default" : trimmed;
    }

    public static void acquireTask(Context ctx, String tag) {
        final String key = normalizeTag(tag);
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldEnsureService;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            int next = (prev != null ? prev : 0) + 1;
            ACTIVE_TASK_COUNTS.put(key, next);
            sTotalActiveTasks += 1;
            sPendingStopWhenIdle = false;
            acquireOrRefreshLocksLocked(appCtx);
            shouldEnsureService = (sInstance == null && appCtx != null);
        }
        if (shouldEnsureService) {
            try {
                appCtx.startForegroundService(new Intent(appCtx, KoraKeepAliveService.class));
            } catch (Throwable t) {
                Log.w(TAG, "Could not start foreground keep-alive service for tag=" + key, t);
            }
        }
    }

    public static void releaseTask(String tag) {
        final String key = normalizeTag(tag);
        final KoraKeepAliveService serviceToStop;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            if (prev == null || prev <= 0) {
                return;
            }
            if (prev == 1) {
                ACTIVE_TASK_COUNTS.remove(key);
            } else {
                ACTIVE_TASK_COUNTS.put(key, prev - 1);
            }
            sTotalActiveTasks = Math.max(0, sTotalActiveTasks - 1);
            if (sTotalActiveTasks == 0) {
                releaseLocksLocked();
                serviceToStop = sPendingStopWhenIdle ? sInstance : null;
                sPendingStopWhenIdle = false;
            } else {
                serviceToStop = null;
            }
        }
        if (serviceToStop != null) {
            try {
                serviceToStop.stopForeground(STOP_FOREGROUND_REMOVE);
            } catch (Throwable t) {
                Log.w(TAG, "stopForeground failed on idle shutdown", t);
            }
            try {
                serviceToStop.stopSelf();
            } catch (Throwable t) {
                Log.w(TAG, "stopSelf failed on idle shutdown", t);
            }
        }
    }

    public static void setTaskActive(Context ctx, String tag, boolean active) {
        final String key = normalizeTag(tag);
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldEnsureService;
        final KoraKeepAliveService serviceToStop;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            int prevCount = prev != null ? prev : 0;
            if (active) {
                if (prevCount == 0) {
                    ACTIVE_TASK_COUNTS.put(key, 1);
                    sTotalActiveTasks += 1;
                }
                sPendingStopWhenIdle = false;
                acquireOrRefreshLocksLocked(appCtx);
                shouldEnsureService = (sInstance == null && appCtx != null);
                serviceToStop = null;
            } else {
                shouldEnsureService = false;
                if (prevCount > 0) {
                    ACTIVE_TASK_COUNTS.remove(key);
                    sTotalActiveTasks = Math.max(0, sTotalActiveTasks - prevCount);
                }
                if (sTotalActiveTasks == 0) {
                    releaseLocksLocked();
                    serviceToStop = sPendingStopWhenIdle ? sInstance : null;
                    sPendingStopWhenIdle = false;
                } else {
                    serviceToStop = null;
                }
            }
        }
        if (shouldEnsureService) {
            try {
                appCtx.startForegroundService(new Intent(appCtx, KoraKeepAliveService.class));
            } catch (Throwable t) {
                Log.w(TAG, "Could not start foreground keep-alive service for tag=" + key, t);
            }
        } else if (serviceToStop != null) {
            try {
                serviceToStop.stopForeground(STOP_FOREGROUND_REMOVE);
            } catch (Throwable t) {
                Log.w(TAG, "stopForeground failed on idle shutdown", t);
            }
            try {
                serviceToStop.stopSelf();
            } catch (Throwable t) {
                Log.w(TAG, "stopSelf failed on idle shutdown", t);
            }
        }
    }

    public static boolean hasActiveTasks() {
        synchronized (LOCK) {
            return sTotalActiveTasks > 0;
        }
    }

    public static void releaseAllLocksForShutdown() {
        releaseAllLocksInternal(false);
    }

    private static void releaseAllLocksInternal(boolean stopIfPending) {
        final KoraKeepAliveService serviceToStop;
        synchronized (LOCK) {
            ACTIVE_TASK_COUNTS.clear();
            sTotalActiveTasks = 0;
            releaseLocksLocked();
            serviceToStop = (stopIfPending && sPendingStopWhenIdle) ? sInstance : null;
            sPendingStopWhenIdle = false;
        }
        if (serviceToStop != null) {
            try {
                serviceToStop.stopForeground(STOP_FOREGROUND_REMOVE);
            } catch (Throwable t) {
                Log.w(TAG, "stopForeground failed after safety timeout", t);
            }
            try {
                serviceToStop.stopSelf();
            } catch (Throwable t) {
                Log.w(TAG, "stopSelf failed after safety timeout", t);
            }
        }
    }

    private static void acquireOrRefreshLocksLocked(Context ctx) {
        Context effCtx = ctx;
        if (effCtx == null && sInstance != null) {
            effCtx = sInstance.getApplicationContext();
        }
        if (effCtx == null) return;

        try {
            PowerManager pm = (PowerManager) effCtx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (sWakeLock == null) {
                    sWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KoraStudio:KeepAliveWork");
                    sWakeLock.setReferenceCounted(false);
                }
                sWakeLock.acquire(SAFETY_LOCK_TIMEOUT_MS);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to acquire PARTIAL_WAKE_LOCK", t);
        }

        try {
            WifiManager wm = (WifiManager) effCtx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                if (sWifiLock == null) {
                    int wifiMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    sWifiLock = wm.createWifiLock(wifiMode, "KoraStudio:KeepAliveWifi");
                    sWifiLock.setReferenceCounted(false);
                }
                if (!sWifiLock.isHeld()) {
                    sWifiLock.acquire();
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to acquire WifiLock", t);
        }

        WATCHDOG_HANDLER.removeCallbacks(SAFETY_RELEASE_RUNNABLE);
        WATCHDOG_HANDLER.postDelayed(SAFETY_RELEASE_RUNNABLE, SAFETY_LOCK_TIMEOUT_MS);
    }

    private static void releaseLocksLocked() {
        WATCHDOG_HANDLER.removeCallbacks(SAFETY_RELEASE_RUNNABLE);
        try {
            if (sWakeLock != null && sWakeLock.isHeld()) {
                sWakeLock.release();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to release PARTIAL_WAKE_LOCK", t);
        } finally {
            sWakeLock = null;
        }
        try {
            if (sWifiLock != null && sWifiLock.isHeld()) {
                sWifiLock.release();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to release WifiLock", t);
        } finally {
            sWifiLock = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        synchronized (LOCK) {
            sInstance = this;
            sPendingStopWhenIdle = false;
            if (sTotalActiveTasks > 0) {
                acquireOrRefreshLocksLocked(getApplicationContext());
            }
        }
        ensureNotificationChannel();

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        Notification notification = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_kora_notif)
            .setContentTitle("Kora Studio")
            .setContentText("백그라운드에서 실행 유지 중")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentIntent)
            .build();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            Log.e(TAG, "startForeground failed; stopping keep-alive service", t);
            releaseAllLocksForShutdown();
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void ensureNotificationChannel() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "백그라운드 실행 유지",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("로컬 AI 및 대화 세션이 백그라운드에서 종료되지 않도록 유지합니다.");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        boolean activeNow;
        synchronized (LOCK) {
            activeNow = sTotalActiveTasks > 0;
            if (activeNow) {
                sPendingStopWhenIdle = true;
            }
        }
        if (activeNow) {
            Log.w(TAG, "Task removed while background work is active; deferring stop until tasks finish");
            super.onTaskRemoved(rootIntent);
            return;
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground failed in onTaskRemoved", t);
        } finally {
            releaseAllLocksForShutdown();
        }
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground failed in onDestroy", t);
        } finally {
            releaseAllLocksForShutdown();
            synchronized (LOCK) {
                if (sInstance == this) {
                    sInstance = null;
                }
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

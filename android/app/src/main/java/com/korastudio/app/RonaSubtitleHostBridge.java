package com.korastudio.app;

import android.content.Context;

import org.json.JSONObject;

import java.io.File;

/**
 * Dependency-inversion callback contract bridging the ASR/subtitle engine
 * to host LLM/AICore runtime controls and media vault settings without
 * static coupling to KoraOnDevicePlugin or KoraMediaVaultManager.
 */
public final class RonaSubtitleHostBridge {
    public interface LlmDelegate {
        String prepareMediaSubtitleLlmSwap(Context ctx, File targetGguf, int requestedCtx);
        void releaseMediaSubtitleLlmSwap(boolean restoreMainLlm);
        String getLocalLlamaCompletionsUrl();
        String getLocalLlamaBearerToken();
        boolean isAiCoreAvailable();
        String translateViaAiCoreLightweight(String prompt);
        String getActiveMediaSwapModelName();
        boolean hasSavedMainSlotSnapshot();
    }

    public interface MediaSettingsProvider {
        JSONObject getMediaSettings(Context ctx);
        File getKoSrtFileForMedia(File mediaFile);
    }

    private static volatile LlmDelegate sLlmDelegate;
    private static volatile MediaSettingsProvider sMediaSettingsProvider;

    private RonaSubtitleHostBridge() {}

    public static void setLlmDelegate(LlmDelegate delegate) {
        sLlmDelegate = delegate;
    }

    public static LlmDelegate getLlmDelegate() {
        return sLlmDelegate;
    }

    public static void setMediaSettingsProvider(MediaSettingsProvider provider) {
        sMediaSettingsProvider = provider;
    }

    public static MediaSettingsProvider getMediaSettingsProvider() {
        return sMediaSettingsProvider;
    }

    public static String prepareMediaSubtitleLlmSwap(Context ctx, File targetGguf, int requestedCtx) {
        LlmDelegate d = sLlmDelegate;
        if (d == null) {
            return "네이티브 온디바이스 엔진 플러그인이 아직 초기화되지 않았습니다.";
        }
        return d.prepareMediaSubtitleLlmSwap(ctx, targetGguf, requestedCtx);
    }

    public static void releaseMediaSubtitleLlmSwap(boolean restoreMainLlm) {
        LlmDelegate d = sLlmDelegate;
        if (d != null) {
            d.releaseMediaSubtitleLlmSwap(restoreMainLlm);
        }
    }

    public static String getLocalLlamaCompletionsUrl() {
        LlmDelegate d = sLlmDelegate;
        return d != null ? d.getLocalLlamaCompletionsUrl() : "";
    }

    public static String getLocalLlamaBearerToken() {
        LlmDelegate d = sLlmDelegate;
        return d != null ? d.getLocalLlamaBearerToken() : "";
    }

    public static boolean isAiCoreAvailable() {
        LlmDelegate d = sLlmDelegate;
        return d != null && d.isAiCoreAvailable();
    }

    public static String translateViaAiCoreLightweight(String prompt) {
        LlmDelegate d = sLlmDelegate;
        return d != null ? d.translateViaAiCoreLightweight(prompt) : "";
    }

    public static String getActiveMediaSwapModelName() {
        LlmDelegate d = sLlmDelegate;
        return d != null ? d.getActiveMediaSwapModelName() : "";
    }

    public static boolean hasSavedMainSlotSnapshot() {
        LlmDelegate d = sLlmDelegate;
        return d != null && d.hasSavedMainSlotSnapshot();
    }

    public static JSONObject getMediaSettings(Context ctx) {
        MediaSettingsProvider p = sMediaSettingsProvider;
        if (p != null) {
            JSONObject obj = p.getMediaSettings(ctx);
            if (obj != null) return obj;
        }
        return new JSONObject();
    }

    public static File getKoSrtFileForMedia(File mediaFile) {
        MediaSettingsProvider p = sMediaSettingsProvider;
        if (p != null) {
            return p.getKoSrtFileForMedia(mediaFile);
        }
        if (mediaFile == null) return null;
        File parent = mediaFile.getParentFile();
        String name = mediaFile.getName();
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        return new File(parent, stem + ".ko.srt");
    }
}

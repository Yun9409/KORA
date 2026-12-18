package com.korastudio.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;

import java.io.File;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Shared gallery synchronization & tombstone persistence across host and WebUI browser modules.
 */
public final class RonaGallerySyncStore {
    private static final Object GALLERY_STATE_LOCK = new Object();
    private static final int MAX_PERSISTED_GALLERY_KEYS = 4000;

    private RonaGallerySyncStore() {}

    public static Set<String> loadGallerySyncSet(Context ctx, String key) {
        Set<String> out = new LinkedHashSet<>();
        if (ctx == null || key == null) return out;
        synchronized (GALLERY_STATE_LOCK) {
            try {
                SharedPreferences prefs = ctx.getApplicationContext()
                    .getSharedPreferences(RonaVaultContract.PREFS_GALLERY_SYNC, Context.MODE_PRIVATE);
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
                .getSharedPreferences(RonaVaultContract.PREFS_GALLERY_SYNC, Context.MODE_PRIVATE);
            prefs.edit().putString(key, arr.toString()).apply();
        } catch (Throwable ignored) {
        }
    }

    public static void addToGallerySyncSet(Context ctx, String key, Collection<String> values) {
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

    public static void removeFromGallerySyncSet(Context ctx, String key, Collection<String> values) {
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

    public static void recordNativeGalleryTombstones(
        Context ctx,
        Collection<String> ids,
        Collection<String> hashes,
        Collection<String> fileKeys
    ) {
        if (ctx == null) return;
        if (ids != null && !ids.isEmpty()) {
            addToGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_IDS, ids);
        }
        if (hashes != null && !hashes.isEmpty()) {
            Set<String> lowerHashes = new LinkedHashSet<>();
            for (String h : hashes) {
                if (h != null && !h.trim().isEmpty()) {
                    lowerHashes.add(h.trim().toLowerCase(Locale.ROOT));
                }
            }
            if (!lowerHashes.isEmpty()) {
                addToGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_HASHES, lowerHashes);
            }
        }
        if (fileKeys != null && !fileKeys.isEmpty()) {
            addToGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_FILE_KEYS, fileKeys);
        }
    }

    public static boolean isOutputAlreadyCapturedOrTombstoned(
        Context ctx,
        String hash,
        String fileName,
        long fileSize
    ) {
        if (ctx == null) return false;
        try {
            String h = hash != null ? hash.trim().toLowerCase(Locale.ROOT) : "";
            if (!h.isEmpty()) {
                if (loadGallerySyncSet(ctx, RonaVaultContract.KEY_DOWNLOADED_HASHES).contains(h)) return true;
                if (loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_HASHES).contains(h)) return true;
            }
            if (fileName != null && !fileName.trim().isEmpty() && fileSize > 0L) {
                String base = new File(fileName.trim()).getName().toLowerCase(Locale.ROOT);
                String fk = base + ":" + fileSize;
                if (loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_FILE_KEYS).contains(fk)) return true;
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    public static boolean isNativeGalleryTombstoned(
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
                if (loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_IDS).contains(id.trim())) return true;
            }
            String h = hash != null ? hash.trim().toLowerCase(Locale.ROOT) : "";
            if (!h.isEmpty()) {
                if (loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_HASHES).contains(h)) return true;
            }
            Set<String> fileKeys = loadGallerySyncSet(ctx, RonaVaultContract.KEY_TOMBSTONE_FILE_KEYS);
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
}

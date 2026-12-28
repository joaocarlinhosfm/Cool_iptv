package com.vorta.tv;

import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;

import org.json.JSONArray;

/** Transferência thread-safe da sessão de reprodução, deteção de Android TV (isTvDevice) e registo de safe-insets. */
public final class PlayerSession {
    public static final class Snapshot {
        public final JSONArray playlist;
        public final JSONArray liveMatches;
        public final int startIndex;
        public final boolean isXtream;
        public final String liveFormat;

        Snapshot(JSONArray playlist, JSONArray liveMatches, int startIndex, boolean isXtream, String liveFormat) {
            this.playlist = playlist != null ? playlist : new JSONArray();
            this.liveMatches = liveMatches != null ? liveMatches : new JSONArray();
            this.startIndex = startIndex;
            this.isXtream = isXtream;
            this.liveFormat = liveFormat != null ? liveFormat : "m3u8";
        }
    }

    /** Pacote de handoff 0-conexões extra do Live Preview TV para o ExoPlayerActivity. */
    static final class PreviewHandoff {
        final androidx.media3.exoplayer.ExoPlayer player;
        final androidx.media3.exoplayer.trackselection.DefaultTrackSelector trackSelector;
        final VortaAudioDelayProcessor audioDelayProcessor;
        final String url;

        PreviewHandoff(
            androidx.media3.exoplayer.ExoPlayer player,
            androidx.media3.exoplayer.trackselection.DefaultTrackSelector trackSelector,
            VortaAudioDelayProcessor audioDelayProcessor,
            String url
        ) {
            this.player = player;
            this.trackSelector = trackSelector;
            this.audioDelayProcessor = audioDelayProcessor;
            this.url = url != null ? url : "";
        }
    }

    private static JSONArray playlist = null;
    private static JSONArray liveMatches = new JSONArray();
    private static int startIndex = 0;
    private static boolean isXtream = false;
    private static String liveFormat = "m3u8";
    private static PreviewHandoff previewHandoff = null;

    private static volatile int safeTopDp = 0;
    private static volatile int safeBottomDp = 0;

    private PlayerSession() {}

    public static void setSafeInsetsDp(int topDp, int bottomDp) {
        safeTopDp = Math.max(0, topDp);
        safeBottomDp = Math.max(0, bottomDp);
    }

    public static int getSafeTopDp() {
        return safeTopDp;
    }

    public static int getSafeBottomDp() {
        return safeBottomDp;
    }

    static synchronized void setPreviewHandoff(PreviewHandoff handoff) {
        releasePreviewHandoffLocked();
        previewHandoff = handoff;
    }

    static synchronized PreviewHandoff takePreviewHandoff(String expectedUrl) {
        if (previewHandoff == null) return null;
        PreviewHandoff cur = previewHandoff;
        previewHandoff = null;
        if (expectedUrl != null && !expectedUrl.trim().isEmpty() && expectedUrl.trim().equals(cur.url)) {
            return cur;
        }
        try {
            cur.player.stop();
            cur.player.release();
        } catch (Exception ignored) {
            // Ignorar limpeza de handoff descartado
        }
        return null;
    }

    private static void releasePreviewHandoffLocked() {
        if (previewHandoff != null) {
            try {
                previewHandoff.player.stop();
                previewHandoff.player.release();
            } catch (Exception ignored) {
                // Ignorar erro de limpeza
            }
            previewHandoff = null;
        }
    }

    public static synchronized void setSession(
        JSONArray nextPlaylist,
        JSONArray nextLiveMatches,
        int nextStartIndex,
        boolean nextIsXtream,
        String nextLiveFormat
    ) {
        playlist = nextPlaylist;
        liveMatches = nextLiveMatches != null ? nextLiveMatches : new JSONArray();
        startIndex = Math.max(0, nextStartIndex);
        isXtream = nextIsXtream;
        liveFormat = nextLiveFormat != null ? nextLiveFormat : "m3u8";
    }

    public static synchronized Snapshot snapshot() {
        return new Snapshot(playlist, liveMatches, startIndex, isXtream, liveFormat);
    }

    public static synchronized void setLiveFormat(String format) {
        liveFormat = format != null ? format : "m3u8";
    }

    public static synchronized void clear() {
        releasePreviewHandoffLocked();
        playlist = null;
        liveMatches = new JSONArray();
        startIndex = 0;
    }

    /**
     * Deteção unificada de Android TV / TV Box (inclui boxes AOSP sem FEATURE_LEANBACK).
     */
    public static boolean isTvDevice(Context ctx) {
        if (ctx == null) return false;
        try {
            PackageManager pm = ctx.getPackageManager();
            boolean hasLeanback = pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK);
            UiModeManager uiModeManager = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
            boolean isTvUiMode = uiModeManager != null
                && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
            boolean hasTouch = pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
            return hasLeanback || isTvUiMode || !hasTouch;
        } catch (Exception e) {
            return false;
        }
    }
}

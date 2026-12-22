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

    private static JSONArray playlist = null;
    private static JSONArray liveMatches = new JSONArray();
    private static int startIndex = 0;
    private static boolean isXtream = false;
    private static String liveFormat = "m3u8";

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

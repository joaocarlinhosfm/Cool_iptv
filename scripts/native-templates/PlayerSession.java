package com.vorta.tv;

import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;

import org.json.JSONArray;

public class PlayerSession {
    public static JSONArray playlist = null;
    public static JSONArray liveMatches = new JSONArray();
    public static int startIndex = 0;
    public static boolean isXtream = false;
    public static String liveFormat = "m3u8";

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

package com.vorta.tv;

import org.json.JSONArray;

public class PlayerSession {
    public static JSONArray playlist = new JSONArray();
    public static JSONArray liveMatches = new JSONArray();
    public static int startIndex = 0;
    public static boolean isXtream = false;
    public static String liveFormat = "m3u8";
}

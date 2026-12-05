package com.vorta.tv;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.view.View;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    @PluginMethod
    public void play(PluginCall call) {
        JSArray playlist = call.getArray("playlist");
        JSArray liveMatches = call.getArray("liveMatches");
        int startIndex = call.getInt("startIndex", 0);
        boolean isXtream = Boolean.TRUE.equals(call.getBoolean("isXtream", false));
        String liveFormat = call.getString("liveFormat", "m3u8");

        if (playlist == null || playlist.length() == 0) {
            call.reject("Lista de canais vazia.");
            return;
        }

        PlayerSession.playlist = playlist;
        PlayerSession.liveMatches = liveMatches != null ? liveMatches : new JSONArray();
        PlayerSession.startIndex = startIndex;
        PlayerSession.isXtream = isXtream;
        PlayerSession.liveFormat = liveFormat;

        Intent intent = new Intent(getContext(), ExoPlayerActivity.class);
        startActivityForResult(call, intent, "onExoPlayerResult");
    }

    @ActivityCallback
    private void onExoPlayerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (data != null) {
            ret.put("lastIndex", data.getIntExtra("lastIndex", 0));
            ret.put("lastChannelId", data.getStringExtra("lastChannelId"));
            ret.put("liveFormat", data.getStringExtra("liveFormat"));
            String favJson = data.getStringExtra("favoriteChanges");
            try {
                ret.put("favoriteChanges", favJson != null ? new JSONArray(favJson) : new JSONArray());
            } catch (Exception e) {
                ret.put("favoriteChanges", new JSONArray());
            }
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");

        if (url == null || url.trim().isEmpty()) {
            call.reject("URL do canal em falta.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(url), "video/*");
            if (title != null && !title.isEmpty()) {
                intent.putExtra("title", title);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Abrir canal com");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Nenhum leitor externo disponível: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final boolean landscape = Boolean.TRUE.equals(call.getBoolean("landscape", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            View decorView = activity.getWindow().getDecorView();
            if (enabled) {
                decorView.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                );
                if (landscape) {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                }
            } else {
                decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
            call.resolve();
        });
    }
}

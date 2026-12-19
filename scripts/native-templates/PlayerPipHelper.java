package com.vorta.tv;

import android.app.Activity;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Log;
import android.util.Rational;

import androidx.annotation.Nullable;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;

import java.util.ArrayList;
import java.util.List;

/**
 * Gestor moderno de Picture-in-Picture (PiP) para Android 8–15+:
 * - Controlos dentro da janela flutuante (Play/Pausa e Seguinte / +10s)
 * - Entrada automática suave ao deslizar para a Home no Android 12+ (setAutoEnterEnabled)
 */
@UnstableApi
final class PlayerPipHelper {

    private static final String TAG = "VORTA-PiP";
    private static final String ACTION_PIP_CONTROL = "com.vorta.tv.ACTION_PIP_CONTROL";
    private static final String EXTRA_CMD = "pip_cmd";
    private static final int CMD_PLAY_PAUSE = 1;
    private static final int CMD_NEXT = 2;

    interface Host {
        boolean isPlaying();
        boolean isVodMode();
        @Nullable VideoSize getVideoSize();
        void onPipTogglePlayPause();
        void onPipNext();
    }

    private final Activity activity;
    private final boolean supportsPip;
    private final Host host;
    private BroadcastReceiver pipReceiver = null;

    PlayerPipHelper(Activity activity, boolean supportsPip, Host host) {
        this.activity = activity;
        this.supportsPip = supportsPip;
        this.host = host;
    }

    void registerReceiver() {
        if (!supportsPip || Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pipReceiver != null) {
            return;
        }
        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || !ACTION_PIP_CONTROL.equals(intent.getAction())) return;
                int cmd = intent.getIntExtra(EXTRA_CMD, 0);
                if (cmd == CMD_PLAY_PAUSE) {
                    host.onPipTogglePlayPause();
                    syncParams();
                } else if (cmd == CMD_NEXT) {
                    host.onPipNext();
                    syncParams();
                }
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_PIP_CONTROL);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.registerReceiver(pipReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                activity.registerReceiver(pipReceiver, filter);
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed registering PiP receiver", e);
        }
    }

    void unregisterReceiver() {
        if (pipReceiver != null) {
            try {
                activity.unregisterReceiver(pipReceiver);
            } catch (Exception e) {
                Log.w(TAG, "Failed unregistering PiP receiver", e);
            }
            pipReceiver = null;
        }
    }

    @Nullable
    PictureInPictureParams buildParams() {
        if (!supportsPip || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        try {
            Rational aspect = new Rational(16, 9);
            VideoSize vs = host.getVideoSize();
            if (vs != null && vs.width > 0 && vs.height > 0) {
                float ratio = (float) vs.width / (float) vs.height;
                if (ratio >= 0.45f && ratio <= 2.35f) {
                    aspect = new Rational(vs.width, vs.height);
                }
            }

            boolean playing = host.isPlaying();
            boolean vod = host.isVodMode();
            List<RemoteAction> actions = new ArrayList<>(2);

            actions.add(buildRemoteAction(
                CMD_PLAY_PAUSE,
                playing ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play,
                playing ? "Pausa" : "Reproduzir"
            ));
            actions.add(buildRemoteAction(
                CMD_NEXT,
                R.drawable.ic_vorta_skip_next,
                vod ? "Avançar 10s" : "Canal seguinte"
            ));

            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                .setAspectRatio(aspect)
                .setActions(actions);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setAutoEnterEnabled(playing);
                builder.setSeamlessResizeEnabled(true);
            }
            return builder.build();
        } catch (Exception e) {
            Log.w(TAG, "Failed building PiP params", e);
            return null;
        }
    }

    private RemoteAction buildRemoteAction(int cmd, int iconRes, String title) {
        Intent intent = new Intent(ACTION_PIP_CONTROL);
        intent.setPackage(activity.getPackageName());
        intent.putExtra(EXTRA_CMD, cmd);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(activity, cmd, intent, flags);
        Icon icon = Icon.createWithResource(activity, iconRes);
        return new RemoteAction(icon, title, title, pi);
    }

    void syncParams() {
        if (!supportsPip || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (activity.isFinishing() || activity.isDestroyed()) return;
        try {
            PictureInPictureParams params = buildParams();
            if (params != null) {
                activity.setPictureInPictureParams(params);
            }
        } catch (Exception e) {
            Log.w(TAG, "syncParams failed", e);
        }
    }

    boolean enterPip() {
        if (!supportsPip || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            PictureInPictureParams params = buildParams();
            if (params != null) {
                return activity.enterPictureInPictureMode(params);
            }
        } catch (Exception e) {
            Log.w(TAG, "enterPip failed", e);
        }
        return false;
    }
}

package com.vorta.tv;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Outline;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;

import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import java.util.HashMap;
import java.util.Map;

/**
 * Mini-ExoPlayer nativo para Live Preview no menu de Canais Android TV (VORTA v2.44.0).
 * - Alinha-se sobre as coordenadas CSS do retângulo #tv-preview-stage na MainActivity.
 * - Não captura foco D-Pad nem toques (focusable=false, clickable=false).
 * - Liberta imediatamente a ligação IPTV ao abrir ecrã inteiro, mudar de separador ou pausar a app.
 */
@UnstableApi
final class TvPreviewOverlay {

    private static final String PREVIEW_UA = "VLC/3.0.20 LibVLC/3.0.20";
    private static volatile TvPreviewOverlay activeInstance = null;

    private final Activity activity;
    private FrameLayout container;
    private PlayerView playerView;
    private ExoPlayer player;
    private String activeUrl = "";

    private TvPreviewOverlay(Activity activity) {
        this.activity = activity;
    }

    static void start(
        @Nullable Activity activity,
        String url,
        float leftDp,
        float topDp,
        float widthDp,
        float heightDp,
        boolean muted
    ) {
        if (activity == null || url == null || url.trim().isEmpty()) {
            stopActive();
            return;
        }
        final String cleanUrl = url.trim();
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            TvPreviewOverlay inst = activeInstance;
            if (inst == null || inst.activity != activity) {
                if (inst != null) inst.releaseOnUiThread();
                inst = new TvPreviewOverlay(activity);
                activeInstance = inst;
            }
            inst.showAndPlayOnUiThread(cleanUrl, leftDp, topDp, widthDp, heightDp, muted);
        });
    }

    static void stopActive() {
        final TvPreviewOverlay inst = activeInstance;
        if (inst == null) return;
        activeInstance = null;
        if (inst.activity != null && !inst.activity.isDestroyed()) {
            inst.activity.runOnUiThread(inst::releaseOnUiThread);
        }
    }

    private void ensureViewsOnUiThread() {
        if (container != null && playerView != null) return;
        View root = activity.findViewById(android.R.id.content);
        if (!(root instanceof ViewGroup)) return;
        ViewGroup rootGroup = (ViewGroup) root;

        float density = Math.max(1f, activity.getResources().getDisplayMetrics().density);
        final float radiusPx = 12f * density;

        container = new FrameLayout(activity);
        container.setBackgroundColor(Color.BLACK);
        container.setFocusable(false);
        container.setFocusableInTouchMode(false);
        container.setClickable(false);
        container.setClipToOutline(true);
        container.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), radiusPx);
            }
        });

        playerView = new PlayerView(activity);
        playerView.setUseController(false);
        playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        playerView.setShutterBackgroundColor(Color.BLACK);
        playerView.setFocusable(false);
        playerView.setFocusableInTouchMode(false);
        playerView.setClickable(false);

        container.addView(
            playerView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        rootGroup.addView(container);
    }

    private void ensurePlayerOnUiThread() {
        if (player != null) return;
        Map<String, String> headers = new HashMap<>();
        headers.put("User-Agent", PREVIEW_UA);
        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())
            .setUserAgent(PREVIEW_UA)
            .setDefaultRequestProperties(headers);
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(activity, httpFactory);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(1500, 6000, 600, 1200)
            .build();
        player = new ExoPlayer.Builder(activity)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(loadControl)
            .build();
        player.setPlayWhenReady(true);
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        if (playerView != null) {
            playerView.setPlayer(player);
        }
    }

    private void showAndPlayOnUiThread(
        String url,
        float leftDp,
        float topDp,
        float widthDp,
        float heightDp,
        boolean muted
    ) {
        ensureViewsOnUiThread();
        if (container == null || playerView == null) return;

        float density = Math.max(1f, activity.getResources().getDisplayMetrics().density);
        int wPx = Math.max(1, Math.round(widthDp * density));
        int hPx = Math.max(1, Math.round(heightDp * density));
        int lPx = Math.max(0, Math.round(leftDp * density));
        int tPx = Math.max(0, Math.round(topDp * density));

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(wPx, hPx, Gravity.TOP | Gravity.START);
        lp.leftMargin = lPx;
        lp.topMargin = tPx;
        container.setLayoutParams(lp);
        container.setVisibility(View.VISIBLE);
        container.bringToFront();

        ensurePlayerOnUiThread();
        if (player == null) return;
        player.setVolume(muted ? 0f : 0.85f);

        if (!url.equals(activeUrl)) {
            activeUrl = url;
            player.stop();
            player.clearMediaItems();
            player.setMediaItem(MediaItem.fromUri(url));
            player.prepare();
            player.setPlayWhenReady(true);
        }
    }

    private void releaseOnUiThread() {
        activeUrl = "";
        if (player != null) {
            try {
                player.stop();
                player.release();
            } catch (Exception ignored) {
                // Ignorar erro de limpeza
            }
            player = null;
        }
        if (playerView != null) {
            playerView.setPlayer(null);
        }
        if (container != null) {
            ViewGroup parent = (ViewGroup) container.getParent();
            if (parent != null) {
                parent.removeView(container);
            }
            container = null;
            playerView = null;
        }
    }
}

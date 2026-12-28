package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Outline;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;

import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

/**
 * Mini-ExoPlayer nativo para Live Preview no menu de Canais Android TV (VORTA v3.7.0).
 * - Alinhado com ExoPlayerActivity: FFmpeg decoder (AC3/EAC3/DTS), flags MPEG-TS non-IDR, DRM e headers por canal.
 * - Handoff contínuo 0-conexões extra (handoffIfMatchingUrl): ao abrir ecrã inteiro no mesmo canal,
 *   transfere a instância ExoPlayer viva (ApplicationContext) para PlayerSession sem reabrir ligação HTTP.
 */
@UnstableApi
final class TvPreviewOverlay {

    private static volatile TvPreviewOverlay activeInstance = null;

    private final Activity activity;
    private FrameLayout container;
    private PlayerView playerView;
    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private VortaAudioDelayProcessor audioDelayProcessor;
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
        start(activity, url, leftDp, topDp, widthDp, heightDp, muted, null);
    }

    static void start(
        @Nullable Activity activity,
        String url,
        float leftDp,
        float topDp,
        float widthDp,
        float heightDp,
        boolean muted,
        @Nullable JSONObject channelMeta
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
            inst.showAndPlayOnUiThread(cleanUrl, leftDp, topDp, widthDp, heightDp, muted, channelMeta);
        });
    }

    /**
     * Se o canal que vai abrir em ecrã inteiro for exatamente o que já está em Live Preview,
     * destaca o ExoPlayer vivo para PlayerSession (0 ms de transição e 0 ligações simultâneas extra).
     */
    static boolean handoffIfMatchingUrl(@Nullable String expectedUrl) {
        final TvPreviewOverlay inst = activeInstance;
        if (inst == null || expectedUrl == null || expectedUrl.trim().isEmpty()) return false;
        final String target = expectedUrl.trim();
        if (!target.equals(inst.activeUrl) || inst.player == null) return false;

        activeInstance = null;
        final ExoPlayer handedPlayer = inst.player;
        final DefaultTrackSelector handedSelector = inst.trackSelector;
        final VortaAudioDelayProcessor handedDelay = inst.audioDelayProcessor;
        inst.player = null;
        inst.trackSelector = null;
        inst.audioDelayProcessor = null;
        inst.activeUrl = "";

        PlayerSession.setPreviewHandoff(
            new PlayerSession.PreviewHandoff(handedPlayer, handedSelector, handedDelay, target)
        );

        if (inst.activity != null && !inst.activity.isDestroyed()) {
            inst.activity.runOnUiThread(() -> {
                handedPlayer.setVolume(1f);
                inst.detachViewOnlyOnUiThread();
            });
        }
        return true;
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
        Context appCtx = activity.getApplicationContext();

        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())
            .setUserAgent(PlayerEngineHelper.DEFAULT_USER_AGENT);
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(appCtx, httpFactory);
        DefaultMediaSourceFactory defaultFactory = new DefaultMediaSourceFactory(
            dataSourceFactory,
            PlayerEngineHelper.createExtractorsFactory()
        );

        audioDelayProcessor = new VortaAudioDelayProcessor();
        boolean passthrough = PlayerEngineHelper.isHdmiPassthroughEnabled(appCtx);
        DefaultRenderersFactory renderersFactory = VortaAudioDelayProcessor.createRenderersFactory(
            appCtx,
            audioDelayProcessor,
            passthrough
        );

        DisplayMetrics dm = activity.getResources().getDisplayMetrics();
        int maxW = Math.max(dm.widthPixels, dm.heightPixels);
        int maxH = Math.min(dm.widthPixels, dm.heightPixels);
        trackSelector = new DefaultTrackSelector(appCtx);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setMaxVideoSize(maxW, maxH)
                .setExceedVideoConstraintsIfNecessary(true)
        );

        DefaultLoadControl loadControl = PlayerEngineHelper.buildLoadControl(
            PlayerEngineHelper.getBufferProfile(appCtx)
        );
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();

        player = new ExoPlayer.Builder(appCtx, renderersFactory)
            .setTrackSelector(trackSelector)
            .setMediaSourceFactory(defaultFactory)
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttributes, true)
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
        boolean muted,
        @Nullable JSONObject channelMeta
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
            MediaSource mediaSource = PlayerEngineHelper.buildMediaSource(
                activity.getApplicationContext(),
                url,
                channelMeta,
                null
            );
            player.setMediaSource(mediaSource);
            player.prepare();
            player.setPlayWhenReady(true);
        }
    }

    private void detachViewOnlyOnUiThread() {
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
        trackSelector = null;
        audioDelayProcessor = null;
        detachViewOnlyOnUiThread();
    }
}

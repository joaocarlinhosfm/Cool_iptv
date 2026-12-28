package com.vorta.tv;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.UnrecognizedInputFormatException;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Leitor nativo Media3 1.9.2 ExoPlayer + FFmpeg 1.9.0+1 (VORTA v3.7.0):
 * DRM ClearKey/Widevine, headers por canal, RTSP/DASH/HLS/TS, handoff 0-conexões, 50/60Hz TV, Passthrough, Watchdog, Failover e Catch-up.
 */
@UnstableApi
public class ExoPlayerActivity extends AppCompatActivity {

    private static final long[] RECONNECT_DELAYS_MS = new long[]{2000L, 4000L, 6000L};
    private static final long WATCHDOG_TICK_MS = 3000L;
    private static final int MAX_AUTO_FAILOVERS = 2;
    private static final int[] RESIZE_MODES = new int[]{
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private static final String[] RESIZE_LABELS = new String[]{"Original", "Preencher", "Esticar"};

    private ExoPlayer player;
    private PlayerView playerView;
    private PlayerOverlayController ui;
    private PlayerGestureController gestureController;
    private PlayerPipHelper pipHelper;

    private ImageButton btnClose, btnPip, btnFav, btnLock, btnPrev, btnPlayPause, btnNext, btnOptions, btnDrawerClose, btnSheetClose;
    private Button btnLiveGames, btnLast, btnList, btnAspect, btnRetry, btnErrFmt, btnErrVlc;
    private TextView txtTitle;
    private View txtLivePill, tapZone;

    private JSONArray playlist = new JSONArray();
    private JSONArray liveMatches = new JSONArray();
    private int currentIndex = 0;
    private int previousIndex = -1;
    private boolean hasPlayedOnce = false;
    private boolean isXtream = false;
    private String liveFormat = "m3u8";
    private String currentUrl = "";
    private int aspectIdx = 0;
    private boolean isLandscapeLocked = false, isTvDevice = false, currentPlayedAsHls = false, formatFallbackTried = false;
    private boolean supportsPip = false, hasFfmpegDecoder = false, wasPlayingBeforePause = false, diagVisible = false;
    private boolean isVodMode = false, isCatchupSession = false, adoptedPreviewThisTurn = false, startPositionApplied = false;
    private long pendingStartPositionMs = 0L;

    private AudioManager audioManager;
    private int playToken = 0, reconnectAttempt = 0, autoFailoverCount = 0, lastRenderedFrameCount = -1;
    private long bufferingStartedElapsedMs = 0L, lastFrameProgressElapsedMs = 0L;

    private VortaAudioDelayProcessor audioDelayProcessor = new VortaAudioDelayProcessor();
    private final Set<String> triedFailoverIds = new HashSet<>();
    private final Map<String, Boolean> toggledFavorites = new HashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pendingZapRunnable = null, pendingReconnectRunnable = null;

    private final Runnable diagRefreshRunnable = new Runnable() {
        @Override public void run() {
            if (diagVisible && !isInPipModeSafe()) {
                updateDiagnosticsHud();
                handler.postDelayed(this, 2000L);
            }
        }
    };

    private final Runnable vodProgressRunnable = new Runnable() {
        @Override public void run() {
            if (isVodMode && player != null && ui != null && ui.isOsdVisible() && !isInPipModeSafe()) {
                updateVodProgressUi();
                handler.postDelayed(this, 1000L);
            }
        }
    };

    private final Runnable stallWatchdogRunnable = new Runnable() {
        @Override public void run() {
            checkLiveStreamStall();
            handler.postDelayed(this, WATCHDOG_TICK_MS);
        }
    };

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_BUFFERING) {
                if (bufferingStartedElapsedMs == 0L) bufferingStartedElapsedMs = SystemClock.elapsedRealtime();
                if (!isInPipModeSafe()) ui.showLoading("A carregar buffer...");
            } else if (playbackState == Player.STATE_READY) {
                bufferingStartedElapsedMs = 0L;
                lastFrameProgressElapsedMs = SystemClock.elapsedRealtime();
                lastRenderedFrameCount = PlayerEngineHelper.readRenderedVideoFrames(player);
                reconnectAttempt = 0;
                ui.hideStatus();
                btnPlayPause.setImageResource(player != null && player.isPlaying() ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play);
                if (!isInPipModeSafe()) ui.bumpOsdHide();
            } else if (playbackState == Player.STATE_ENDED) {
                bufferingStartedElapsedMs = 0L;
                btnPlayPause.setImageResource(R.drawable.ic_vorta_play);
                if (!isInPipModeSafe()) ui.showOsd(false);
            } else {
                bufferingStartedElapsedMs = 0L;
            }
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (isPlaying) {
                lastFrameProgressElapsedMs = SystemClock.elapsedRealtime();
                lastRenderedFrameCount = PlayerEngineHelper.readRenderedVideoFrames(player);
            }
            btnPlayPause.setImageResource(isPlaying ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play);
            if (pipHelper != null) pipHelper.syncParams();
        }

        @Override
        public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
            refreshStreamTechInfo();
            if (pipHelper != null) pipHelper.syncParams();
        }

        @Override
        public void onTracksChanged(@NonNull Tracks tracks) {
            refreshStreamTechInfo();
            if (isTvDevice) {
                float fps = PlayerEngineHelper.detectActiveVideoFrameRate(player);
                if (fps > 0f) PlayerEngineHelper.applyTvFrameRate(ExoPlayerActivity.this, playerView, fps);
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            handlePlaybackError(error);
        }
    };

    private void updateVodProgressUi() {
        if (!isVodMode || player == null || ui == null) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long rawDur = player.getDuration();
        long dur = (rawDur > 0L && rawDur != C.TIME_UNSET) ? rawDur : 0L;
        ui.updateVodProgressUi(pos, dur, getCurrentItem());
    }

    private void seekVodBy(long deltaMs) {
        if (!isVodMode || player == null) return;
        long cur = Math.max(0L, player.getCurrentPosition());
        long rawDur = player.getDuration();
        long target = (rawDur > 0L && rawDur != C.TIME_UNSET)
            ? Math.max(0L, Math.min(rawDur - 1000L, cur + deltaMs))
            : Math.max(0L, cur + deltaMs);
        player.seekTo(target);
        ui.showGlassToast((deltaMs > 0 ? "+" : "") + (deltaMs / 1000L) + "s · " + PlayerTrackDiagnostics.formatDurationMs(target));
        updateVodProgressUi();
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_exo_player);
        applyImmersiveMode();

        PlayerSession.Snapshot snap = PlayerSession.snapshot();
        playlist = snap.playlist;
        liveMatches = snap.liveMatches;
        currentIndex = Math.max(0, Math.min(snap.startIndex, Math.max(0, playlist.length() - 1)));
        isXtream = snap.isXtream;
        liveFormat = snap.liveFormat;
        isTvDevice = PlayerSession.isTvDevice(this);
        supportsPip = !isTvDevice
            && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        hasFfmpegDecoder = PlayerTrackDiagnostics.detectFfmpegDecoder();
        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);

        pipHelper = new PlayerPipHelper(this, supportsPip, new PlayerPipHelper.Host() {
            @Override public boolean isPlaying() { return player != null && player.isPlaying(); }
            @Override public boolean isVodMode() { return isVodMode; }
            @Override public @Nullable VideoSize getVideoSize() { return player != null ? player.getVideoSize() : null; }
            @Override public void onPipTogglePlayPause() { togglePlayPause(); }
            @Override public void onPipNext() { if (isVodMode) seekVodBy(10000L); else zap(1); }
        });
        pipHelper.registerReceiver();

        bindViews();
        if (playlist.length() == 0) {
            setResult(RESULT_CANCELED);
            finish();
            return;
        }

        String initialUrl = resolveUrlForItem(playlist.optJSONObject(currentIndex));
        PlayerSession.PreviewHandoff handoff = PlayerSession.takePreviewHandoff(initialUrl);
        if (handoff != null && handoff.player != null) adoptPreviewPlayer(handoff);
        else initExoPlayer();

        bindEvents();
        handler.postDelayed(stallWatchdogRunnable, WATCHDOG_TICK_MS);
        playAtIndex(currentIndex, true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        PlayerSession.Snapshot snap = PlayerSession.snapshot();
        if (snap.playlist.length() == 0) return;
        cancelPendingTimers();
        playlist = snap.playlist;
        liveMatches = snap.liveMatches;
        currentIndex = Math.max(0, Math.min(snap.startIndex, Math.max(0, playlist.length() - 1)));
        isXtream = snap.isXtream;
        liveFormat = snap.liveFormat;
        toggledFavorites.clear();
        playAtIndex(currentIndex, true);
    }

    private boolean isInPipModeSafe() {
        return isInPictureInPictureMode();
    }

    private void bindViews() {
        playerView = findViewById(R.id.exo_player_view);
        ui = new PlayerOverlayController(this, handler, new PlayerOverlayController.Host() {
            @Override public boolean isInPipMode() { return isInPipModeSafe(); }
            @Override public boolean isTvDevice() { return isTvDevice; }
            @Override public boolean isVodMode() { return isVodMode; }
            @Override public boolean isXtream() { return isXtream; }
            @Override public @Nullable JSONObject getCurrentItem() { return ExoPlayerActivity.this.getCurrentItem(); }
            @Override public JSONArray getPlaylist() { return playlist; }
            @Override public int getCurrentIndex() { return currentIndex; }
            @Override public void onDrawerItemPicked(int position) { playAtIndex(position, true); }
            @Override public void refreshMediaProgressOnShow() {
                if (isVodMode) updateVodProgressUi();
                else ui.updateEpgUi(getCurrentItem());
            }
            @Override public void refreshSideRails() { ExoPlayerActivity.this.refreshSideRails(); }
        });
        ui.setVodTickCallback(vodProgressRunnable);

        btnClose = findViewById(R.id.btn_exo_close);
        txtTitle = findViewById(R.id.txt_exo_title);
        txtLivePill = findViewById(R.id.txt_exo_live_pill);
        btnLiveGames = findViewById(R.id.btn_exo_live_games);
        btnPip = findViewById(R.id.btn_exo_pip);
        btnFav = findViewById(R.id.btn_exo_fav);
        btnLock = findViewById(R.id.btn_exo_lock);
        tapZone = findViewById(R.id.exo_tap_zone);
        btnPrev = findViewById(R.id.btn_exo_prev);
        btnPlayPause = ui.btnPlayPause;
        btnNext = findViewById(R.id.btn_exo_next);
        btnLast = findViewById(R.id.btn_exo_last);
        btnList = ui.btnList;
        btnAspect = findViewById(R.id.btn_exo_aspect);
        btnOptions = findViewById(R.id.btn_exo_options);
        btnDrawerClose = findViewById(R.id.btn_exo_drawer_close);
        btnSheetClose = findViewById(R.id.btn_exo_sheet_close);
        btnRetry = ui.btnRetry;
        btnErrFmt = ui.btnErrFmt;
        btnErrVlc = findViewById(R.id.btn_exo_err_vlc);

        if (!isTvDevice) {
            btnLock.setVisibility(View.VISIBLE);
            ui.brightRail.setVisibility(View.VISIBLE);
            ui.volRail.setVisibility(View.VISIBLE);
        }
        updateAspectButtonLabel();
        btnPip.setVisibility(supportsPip ? View.VISIBLE : View.GONE);
        updateLiveGamesButton();
    }

    private void updateLiveGamesButton() {
        int count = liveMatches != null ? liveMatches.length() : 0;
        if (count > 0) {
            btnLiveGames.setText(count == 1 ? "● 1 Jogo" : ("● Jogos (" + count + ")"));
            btnLiveGames.setVisibility(View.VISIBLE);
        } else {
            btnLiveGames.setVisibility(View.GONE);
        }
    }

    private void adoptPreviewPlayer(PlayerSession.PreviewHandoff handoff) {
        player = handoff.player;
        if (handoff.audioDelayProcessor != null) audioDelayProcessor = handoff.audioDelayProcessor;
        adoptedPreviewThisTurn = true;
        player.setVolume(1f);
        playerView.setPlayer(player);
        playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
        player.addListener(playerListener);
    }

    private void initExoPlayer() {
        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())
            .setUserAgent(PlayerEngineHelper.DEFAULT_USER_AGENT);
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpFactory);
        DefaultExtractorsFactory extractorsFactory = PlayerEngineHelper.createExtractorsFactory();
        DefaultMediaSourceFactory defaultMediaSourceFactory = new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory);

        boolean passthrough = PlayerEngineHelper.isHdmiPassthroughEnabled(this);
        DefaultRenderersFactory renderersFactory = VortaAudioDelayProcessor.createRenderersFactory(
            this, audioDelayProcessor, passthrough
        );

        DisplayMetrics dm = getResources().getDisplayMetrics();
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setMaxVideoSize(Math.max(dm.widthPixels, dm.heightPixels), Math.min(dm.widthPixels, dm.heightPixels))
                .setExceedVideoConstraintsIfNecessary(true)
        );

        DefaultLoadControl loadControl = PlayerEngineHelper.buildLoadControl(PlayerEngineHelper.getBufferProfile(this));
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();

        player = new ExoPlayer.Builder(this, renderersFactory)
            .setTrackSelector(trackSelector)
            .setMediaSourceFactory(defaultMediaSourceFactory)
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttributes, true)
            .build();

        playerView.setPlayer(player);
        playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
        player.addListener(playerListener);
    }

    private void rebuildPlayerPreservingState(String toastMsg) {
        long savedPos = 0L;
        if (player != null) {
            if (isVodMode) savedPos = Math.max(0L, player.getCurrentPosition());
            player.removeListener(playerListener);
            playerView.setPlayer(null);
            player.stop();
            player.release();
            player = null;
        }
        initExoPlayer();
        if (isVodMode && savedPos > 5000L) {
            pendingStartPositionMs = savedPos;
            startPositionApplied = false;
        }
        if (currentUrl != null && !currentUrl.trim().isEmpty()) prepareAndPlayUrl(currentUrl, null);
        if (toastMsg != null && !toastMsg.isEmpty()) ui.showGlassToast(toastMsg);
    }

    private void checkLiveStreamStall() {
        if (player == null || isVodMode || isInPipModeSafe() || pendingReconnectRunnable != null || !player.getPlayWhenReady()) {
            return;
        }
        long now = SystemClock.elapsedRealtime();
        int state = player.getPlaybackState();
        if (state == Player.STATE_BUFFERING && bufferingStartedElapsedMs > 0L) {
            if (now - bufferingStartedElapsedMs >= PlayerEngineHelper.STALL_BUFFERING_TIMEOUT_MS) {
                bufferingStartedElapsedMs = now;
                triggerSilentStallRecovery("Buffer bloqueado");
            }
            return;
        }
        if (state == Player.STATE_READY && player.isPlaying()) {
            int rendered = PlayerEngineHelper.readRenderedVideoFrames(player);
            if (rendered < 0) return;
            if (rendered != lastRenderedFrameCount) {
                lastRenderedFrameCount = rendered;
                lastFrameProgressElapsedMs = now;
            } else if (rendered > 0 && lastFrameProgressElapsedMs > 0L
                && (now - lastFrameProgressElapsedMs >= PlayerEngineHelper.STALL_FROZEN_FRAMES_TIMEOUT_MS)) {
                lastFrameProgressElapsedMs = now;
                triggerSilentStallRecovery("Imagem congelada");
            }
        }
    }

    private void triggerSilentStallRecovery(String reason) {
        final int token = playToken;
        if (reconnectAttempt < RECONNECT_DELAYS_MS.length) {
            reconnectAttempt++;
            ui.showLoading(reason + ". A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");
            stopPlayerSavingVodPos();
            pendingReconnectRunnable = () -> {
                pendingReconnectRunnable = null;
                if (token != playToken || player == null) return;
                prepareAndPlayUrl(currentUrl);
            };
            handler.postDelayed(pendingReconnectRunnable, 900L);
            return;
        }
        if (!tryFailoverAlternativeSource(true)) {
            reconnectAttempt = 0;
            ui.showError(reason + " (sem resposta do servidor).");
        }
    }

    private void updateAspectButtonLabel() {
        if (btnAspect != null) btnAspect.setText("Proporção · " + RESIZE_LABELS[aspectIdx]);
    }

    private void cycleAspectRatio() {
        aspectIdx = (aspectIdx + 1) % RESIZE_MODES.length;
        playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
        updateAspectButtonLabel();
        ui.showGlassToast("Proporção: " + RESIZE_LABELS[aspectIdx]);
        ui.bumpOsdHide();
    }

    private void setAspectZoom(boolean fillScreen) {
        int nextIdx = fillScreen ? 1 : 0;
        if (aspectIdx == nextIdx) return;
        aspectIdx = nextIdx;
        playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
        updateAspectButtonLabel();
        ui.showGlassToast("Proporção: " + RESIZE_LABELS[aspectIdx]);
    }

    private void togglePlayPause() {
        if (player == null) return;
        if (player.isPlaying()) {
            player.pause();
            if (!isInPipModeSafe()) ui.showOsd(false);
        } else if (player.getPlaybackState() == Player.STATE_IDLE) {
            playAtIndex(currentIndex, false);
        } else {
            player.play();
            if (!isInPipModeSafe()) ui.bumpOsdHide();
        }
    }

    private void refreshSideRails() {
        if (isTvDevice || gestureController == null || ui == null) return;
        ui.updateRailFill(ui.brightTrack, ui.brightFill, gestureController.readBrightnessPercent());
        ui.updateRailFill(ui.volTrack, ui.volFill, gestureController.readVolumePercent());
    }

    private void bindEvents() {
        if (isTvDevice) {
            View.OnClickListener toggleOsdClick = v -> ui.toggleOsdVisibility();
            playerView.setOnClickListener(toggleOsdClick);
            tapZone.setOnClickListener(toggleOsdClick);
        } else {
            gestureController = new PlayerGestureController(this, audioManager, new PlayerGestureController.Host() {
                @Override public boolean isInPipMode() { return isInPipModeSafe(); }
                @Override public boolean isLocked() { return ui.isScreenLocked(); }
                @Override public void onLockedTap() { ui.revealUnlockButtonTemporarily(); }
                @Override public boolean isDrawerVisible() { return ui.isDrawerVisible(); }
                @Override public void closeDrawer() { ui.closeDrawer(); }
                @Override public boolean isOsdVisible() { return ui.isOsdVisible(); }
                @Override public boolean isVodMode() { return isVodMode; }
                @Override public void toggleOsd() { ui.toggleOsdVisibility(); }
                @Override public void showGestureFeedback(String label, int pct) { if (!ui.isOsdVisible()) ui.showGestureFeedback(label, pct); }
                @Override public void onBrightnessChanged(int pct) { ui.updateRailFill(ui.brightTrack, ui.brightFill, pct); }
                @Override public void onVolumeChanged(int pct) { ui.updateRailFill(ui.volTrack, ui.volFill, pct); }
                @Override public void scheduleHideGestureFeedback() { ui.scheduleHideGestureFeedback(); }
                @Override public void onDoubleTapSeek(long deltaMs) { seekVodBy(deltaMs); if (ui.isOsdVisible()) ui.bumpOsdHide(); }
                @Override public void onDoubleTapCenter() {
                    togglePlayPause();
                    if (player != null) ui.showGlassToast(player.isPlaying() ? "A reproduzir" : "Em pausa");
                }
                @Override public void onPinchZoom(boolean fill) { setAspectZoom(fill); }
                @Override public void onHorizontalSwipeZap(int dir) { zap(dir); }
            });
            playerView.setOnTouchListener(gestureController);
            tapZone.setOnTouchListener(gestureController);

            ui.brightTrack.setOnTouchListener((v, ev) -> {
                if (!ui.isScreenLocked() && gestureController != null) {
                    gestureController.applyBrightnessFraction(1f - (ev.getY() / (float) Math.max(1, v.getHeight())));
                    ui.bumpOsdHide();
                }
                return true;
            });
            ui.volTrack.setOnTouchListener((v, ev) -> {
                if (!ui.isScreenLocked() && gestureController != null) {
                    gestureController.applyVolumeFraction(1f - (ev.getY() / (float) Math.max(1, v.getHeight())));
                    ui.bumpOsdHide();
                }
                return true;
            });
            btnLock.setOnClickListener(v -> ui.setScreenLocked(true));
            ui.lockOverlay.setOnClickListener(v -> ui.revealUnlockButtonTemporarily());
            ui.btnUnlock.setOnClickListener(v -> ui.setScreenLocked(false));
        }

        ui.epgProgress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                if (!fromUser || !isVodMode || player == null) return;
                long rawDur = player.getDuration();
                if (rawDur > 0L && rawDur != C.TIME_UNSET) {
                    ui.showScrubPreview((rawDur * progress) / 1000L, rawDur, progress, seekBar.getMax());
                }
            }
            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {
                if (!isVodMode) return;
                ui.setUserSeeking(true);
                ui.cancelAutoHide();
            }
            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {
                if (isVodMode && player != null) {
                    long rawDur = player.getDuration();
                    if (rawDur > 0L && rawDur != C.TIME_UNSET) player.seekTo((rawDur * seekBar.getProgress()) / 1000L);
                }
                ui.hideScrubPreview();
                ui.setUserSeeking(false);
                if (isVodMode) ui.bumpOsdHide();
            }
        });

        btnClose.setOnClickListener(v -> finishWithResult());
        ui.bindAudioDelayControls(
            () -> ui.updateAudioDelayLabel(audioDelayProcessor.stepDelayMs(-VortaAudioDelayProcessor.STEP_MS)),
            () -> ui.updateAudioDelayLabel(audioDelayProcessor.stepDelayMs(VortaAudioDelayProcessor.STEP_MS))
        );
        btnAspect.setOnClickListener(v -> cycleAspectRatio());
        btnPrev.setOnClickListener(v -> { if (isVodMode) { seekVodBy(-10000L); ui.bumpOsdHide(); } else zap(-1); });
        btnNext.setOnClickListener(v -> { if (isVodMode) { seekVodBy(10000L); ui.bumpOsdHide(); } else zap(1); });
        btnLast.setOnClickListener(v -> switchToPreviousChannel());
        btnPip.setOnClickListener(v -> enterPipMode());
        btnLiveGames.setOnClickListener(v -> { ui.cancelAutoHide(); openLiveGamesDialog(); });
        btnPlayPause.setOnClickListener(v -> togglePlayPause());
        btnList.setOnClickListener(v -> ui.openDrawer());
        btnDrawerClose.setOnClickListener(v -> ui.closeDrawer());
        ui.sheetScrim.setOnClickListener(v -> ui.closeGlassSheet());
        btnSheetClose.setOnClickListener(v -> ui.closeGlassSheet());
        btnFav.setOnClickListener(v -> toggleCurrentFavorite());
        btnOptions.setOnClickListener(v -> { ui.cancelAutoHide(); openOptionsSheet(); });
        btnErrFmt.setOnClickListener(v -> switchXtreamFormat());
        btnErrVlc.setOnClickListener(v -> openInExternalPlayer());
        btnRetry.setOnClickListener(v -> playAtIndex(currentIndex, true));
    }

    private void enterPipMode() {
        if (!supportsPip || pipHelper == null) return;
        ui.hideAllForPip(true, false);
        handler.removeCallbacks(diagRefreshRunnable);
        if (!pipHelper.enterPip()) ui.showGlassToast("PiP indisponível neste dispositivo.");
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && supportsPip && player != null
            && player.isPlaying() && !isFinishing() && !isInPipModeSafe()) {
            enterPipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (isInPictureInPictureMode) {
            ui.hideAllForPip(false, true);
            handler.removeCallbacks(diagRefreshRunnable);
        } else {
            applyImmersiveMode();
            if (diagVisible) {
                ui.diagBox.setVisibility(View.VISIBLE);
                handler.post(diagRefreshRunnable);
            }
        }
    }

    private void switchToPreviousChannel() {
        if (previousIndex >= 0 && previousIndex < playlist.length() && previousIndex != currentIndex) {
            playAtIndex(previousIndex, true);
        } else {
            ui.showGlassToast("Sem canal anterior nesta sessão.");
        }
    }

    private void openLiveGamesDialog() {
        if (liveMatches == null || liveMatches.length() == 0) {
            ui.showGlassToast("Sem outros jogos a decorrer agora.");
            ui.bumpOsdHide();
            return;
        }
        JSONObject curItem = getCurrentItem();
        String curId = curItem != null ? curItem.optString("id", "") : "";
        ui.showGlassSheet("Jogos a Dar Agora", PlayerEngineHelper.buildLiveGamesRows(liveMatches, curId, this::jumpToLiveMatch));
    }

    private void jumpToLiveMatch(@Nullable JSONObject matchObj) {
        if (matchObj == null) return;
        String targetId = matchObj.optString("channelId", "");
        if (!targetId.isEmpty()) {
            for (int i = 0; i < playlist.length(); i++) {
                JSONObject item = playlist.optJSONObject(i);
                if (item != null && targetId.equals(item.optString("id", ""))) {
                    playAtIndex(i, true);
                    return;
                }
            }
        }
        try {
            playlist.put(PlayerEngineHelper.buildMatchPlaylistEntry(matchObj));
            ui.notifyPlaylistChanged();
            playAtIndex(playlist.length() - 1, true);
        } catch (Exception e) {
            ui.showGlassToast("Não foi possível abrir o canal do jogo.");
        }
    }

    private boolean tryFailoverAlternativeSource(boolean automatic) {
        if (isVodMode || (automatic && autoFailoverCount >= MAX_AUTO_FAILOVERS)) return false;
        JSONObject curItem = getCurrentItem();
        JSONObject alt = PlayerEngineHelper.findFailoverAlternative(curItem, playlist, currentIndex, triedFailoverIds);
        if (alt == null) return false;

        String altId = alt.optString("id", "");
        if (!altId.isEmpty()) triedFailoverIds.add(altId);
        if (automatic) autoFailoverCount++;

        ui.showGlassToast((automatic ? "Sinal falhou · Fonte: " : "Fonte alternativa: ") + alt.optString("name", "Fonte alternativa"));

        int existingIdx = alt.optInt("__playlistIndex", -1);
        if (existingIdx < 0 && !altId.isEmpty()) {
            for (int i = 0; i < playlist.length(); i++) {
                JSONObject it = playlist.optJSONObject(i);
                if (it != null && altId.equals(it.optString("id", ""))) {
                    existingIdx = i;
                    break;
                }
            }
        }
        if (existingIdx >= 0) {
            playAtIndex(existingIdx, false);
            return true;
        }
        try {
            playlist.put(PlayerEngineHelper.buildFailoverPlaylistEntry(alt, curItem));
            ui.notifyPlaylistChanged();
            playAtIndex(playlist.length() - 1, false);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void startCatchupFromBeginning() {
        JSONObject item = getCurrentItem();
        if (item == null || player == null) return;
        String catchupUrl = item.optString("catchupUrl", "").trim();
        if (catchupUrl.isEmpty()) return;

        cancelPendingTimers();
        reconnectAttempt = 0;
        isCatchupSession = true;
        isVodMode = true;
        currentUrl = catchupUrl;
        pendingStartPositionMs = 0L;
        startPositionApplied = false;

        txtTitle.setText("⏪ " + item.optString("catchupTitle", item.optString("name", "Catch-up")));
        txtLivePill.setVisibility(View.GONE);
        btnPrev.setVisibility(View.VISIBLE);
        btnNext.setVisibility(View.VISIBLE);
        updateVodProgressUi();

        player.stop();
        player.clearMediaItems();
        ui.showLoading("A iniciar programa do início...");
        ui.showOsd(true);
        formatFallbackTried = false;
        prepareAndPlayUrl(currentUrl, null);
    }

    private void switchXtreamFormat() {
        if (!isXtream) return;
        liveFormat = "m3u8".equalsIgnoreCase(liveFormat) ? "ts" : "m3u8";
        PlayerSession.setLiveFormat(liveFormat);
        ui.showGlassToast("Stream alterado para " + liveFormat.toUpperCase(Locale.ROOT));
        playAtIndex(currentIndex, true);
    }

    private void toggleDiagnosticsHud() {
        diagVisible = !diagVisible;
        handler.removeCallbacks(diagRefreshRunnable);
        if (diagVisible) {
            ui.diagBox.setVisibility(View.VISIBLE);
            handler.post(diagRefreshRunnable);
        } else {
            ui.diagBox.setVisibility(View.GONE);
            ui.dismissTransientOverlaysOnDiagOff();
        }
        ui.bumpOsdHide();
    }

    private void updateDiagnosticsHud() {
        if (player == null || ui == null) return;
        ui.txtDiag.setText(PlayerTrackDiagnostics.buildDiagnosticsText(player, currentUrl, hasFfmpegDecoder));
    }

    private void openOptionsSheet() {
        List<PlayerAdapters.SheetItem> rows = PlayerEngineHelper.buildOptionsSheetRows(
            this, getCurrentItem(), playlist, currentIndex, isVodMode, isCatchupSession, isTvDevice,
            isXtream, liveFormat, supportsPip, isLandscapeLocked, diagVisible,
            RESIZE_LABELS[aspectIdx], audioDelayProcessor.getDelayMs(),
            new PlayerEngineHelper.OptionsHost() {
                @Override public void onReturnToLive() { playAtIndex(currentIndex, true); }
                @Override public void onStartCatchup() { startCatchupFromBeginning(); }
                @Override public void onSwitchAlternativeSource() { tryFailoverAlternativeSource(false); }
                @Override public void onOpenTrackSelector() { openTrackSelectorDialog(); }
                @Override public void onCycleAspectRatio() { cycleAspectRatio(); }
                @Override public void onBufferProfileChanged(String next) {
                    rebuildPlayerPreservingState("Buffer: " + PlayerEngineHelper.getBufferProfileLabel(next));
                }
                @Override public void onHdmiPassthroughChanged(boolean next) {
                    if (next) audioDelayProcessor.resetDelay();
                    rebuildPlayerPreservingState(next ? "HDMI Passthrough ativado" : "Áudio PCM interno ativado");
                }
                @Override public void onAutoFrameRateChanged(boolean next) {
                    if (next) {
                        float fps = PlayerEngineHelper.detectActiveVideoFrameRate(player);
                        if (fps > 0f) PlayerEngineHelper.applyTvFrameRate(ExoPlayerActivity.this, playerView, fps);
                    } else {
                        PlayerEngineHelper.resetTvFrameRate(ExoPlayerActivity.this);
                    }
                    ui.showGlassToast(next ? "Taxa 50/60 Hz automática ativada" : "Taxa de ecrã fixa");
                }
                @Override public void onSwitchXtreamFormat() { switchXtreamFormat(); }
                @Override public void onEnterPip() { enterPipMode(); }
                @Override public void onToggleOrientation() {
                    isLandscapeLocked = !isLandscapeLocked;
                    setRequestedOrientation(isLandscapeLocked
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    ui.bumpOsdHide();
                }
                @Override public void onToggleDiagnostics() { toggleDiagnosticsHud(); }
                @Override public void onOpenExternalPlayer() { openInExternalPlayer(); }
            }
        );
        ui.showGlassSheet("Definições", rows);
    }

    private JSONObject getCurrentItem() {
        return playlist.optJSONObject(currentIndex);
    }

    private String resolveUrlForItem(JSONObject item) {
        return PlayerEngineHelper.resolveUrlForItem(item, isXtream, liveFormat);
    }

    private void playAtIndex(int index, boolean userInitiated) {
        if (playlist.length() == 0 || player == null) return;
        int bounded = ((index % playlist.length()) + playlist.length()) % playlist.length();
        if (hasPlayedOnce && bounded != currentIndex) previousIndex = currentIndex;
        hasPlayedOnce = true;
        currentIndex = bounded;

        if (userInitiated) {
            autoFailoverCount = 0;
            triedFailoverIds.clear();
        }

        JSONObject item = getCurrentItem();
        if (item == null) return;

        final int token = ++playToken;
        reconnectAttempt = 0;
        isCatchupSession = false;
        bufferingStartedElapsedMs = 0L;
        lastRenderedFrameCount = -1;
        cancelPendingTimers();

        currentUrl = resolveUrlForItem(item);
        isVodMode = item.optBoolean("isVod", false);
        pendingStartPositionMs = item.optLong("startPositionMs", 0L);
        startPositionApplied = false;

        String rawName = item.optString("name", isVodMode ? "Vídeo" : "Canal");
        txtTitle.setText(isVodMode ? rawName : ((currentIndex + 1) + " · " + rawName));
        txtLivePill.setVisibility(isVodMode ? View.GONE : View.VISIBLE);
        btnLiveGames.setVisibility(isVodMode ? View.GONE : (liveMatches.length() > 0 ? View.VISIBLE : View.GONE));
        btnFav.setVisibility(isVodMode ? View.GONE : View.VISIBLE);
        btnList.setText(isVodMode ? "Fontes" : "Lista de canais");
        if (isVodMode) updateVodProgressUi();
        else ui.updateEpgUi(item);
        updateFavButton(item);

        boolean multi = playlist.length() > 1;
        btnPrev.setVisibility((multi || isVodMode) ? View.VISIBLE : View.GONE);
        btnNext.setVisibility((multi || isVodMode) ? View.VISIBLE : View.GONE);
        btnList.setVisibility((!isVodMode || multi) ? View.VISIBLE : View.GONE);
        btnLast.setVisibility(!isVodMode && previousIndex >= 0 && previousIndex != currentIndex ? View.VISIBLE : View.GONE);

        if (adoptedPreviewThisTurn) {
            adoptedPreviewThisTurn = false;
            currentPlayedAsHls = PlayerTrackDiagnostics.isHlsUrl(currentUrl, null);
            if (player.getPlaybackState() == Player.STATE_READY) {
                ui.hideStatus();
                btnPlayPause.setImageResource(player.isPlaying() ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play);
                if (isTvDevice) {
                    float fps = PlayerEngineHelper.detectActiveVideoFrameRate(player);
                    if (fps > 0f) PlayerEngineHelper.applyTvFrameRate(this, playerView, fps);
                }
            } else {
                ui.showLoading("A sintonizar canal...");
            }
            if (!isInPipModeSafe()) {
                if (isTvDevice && !isVodMode) ui.showZappingBanner();
                else ui.showOsd(true);
            }
            player.play();
            return;
        }

        player.stop();
        player.clearMediaItems();

        if (!isInPipModeSafe()) {
            ui.showLoading("A sintonizar canal...");
            if (isTvDevice && !isVodMode) ui.showZappingBanner();
            else ui.showOsd(true);
        }

        pendingZapRunnable = () -> {
            if (token != playToken || player == null) return;
            if (currentUrl == null || currentUrl.trim().isEmpty()) {
                ui.showError("URL do canal vazio.");
                return;
            }
            formatFallbackTried = false;
            prepareAndPlayUrl(currentUrl, null);
        };
        handler.postDelayed(pendingZapRunnable, 90L);
    }

    private void prepareAndPlayUrl(String url) {
        prepareAndPlayUrl(url, formatFallbackTried ? currentPlayedAsHls : null);
    }

    private void prepareAndPlayUrl(String url, @Nullable Boolean forceHls) {
        if (player == null || url == null || url.trim().isEmpty()) return;
        currentPlayedAsHls = PlayerTrackDiagnostics.isHlsUrl(url, forceHls);
        MediaSource mediaSource = PlayerEngineHelper.buildMediaSource(this, url, getCurrentItem(), forceHls);
        player.setMediaSource(mediaSource);

        if (isVodMode && pendingStartPositionMs > 5000L && !startPositionApplied) {
            player.seekTo(pendingStartPositionMs);
            startPositionApplied = true;
        }
        bufferingStartedElapsedMs = SystemClock.elapsedRealtime();
        player.prepare();
        player.play();
    }

    private void zap(int delta) {
        if (playlist.length() <= 1) return;
        playAtIndex(currentIndex + delta, true);
    }

    private void stopPlayerSavingVodPos() {
        if (player == null) return;
        if (isVodMode) {
            long curPos = Math.max(0L, player.getCurrentPosition());
            if (curPos > 5000L) {
                pendingStartPositionMs = curPos;
                startPositionApplied = false;
            }
        }
        player.stop();
        player.clearMediaItems();
    }

    private void handlePlaybackError(PlaybackException error) {
        final int token = playToken;
        boolean isFormatError = error != null && (
            error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED
            || (error.getCause() instanceof UnrecognizedInputFormatException)
        );

        boolean isDashOrRtsp = PlayerTrackDiagnostics.isDashUrl(currentUrl) || PlayerTrackDiagnostics.isRtspUrl(currentUrl);
        if (isFormatError && !formatFallbackTried && !isDashOrRtsp && currentUrl != null && !currentUrl.trim().isEmpty()) {
            formatFallbackTried = true;
            boolean nextHls = !currentPlayedAsHls;
            if (!isInPipModeSafe()) ui.showLoading(nextHls ? "A tentar formato HLS..." : "A tentar formato direto...");
            stopPlayerSavingVodPos();
            prepareAndPlayUrl(currentUrl, nextHls);
            return;
        }

        if (reconnectAttempt < RECONNECT_DELAYS_MS.length) {
            long delay = RECONNECT_DELAYS_MS[reconnectAttempt++];
            if (!isInPipModeSafe()) {
                ui.showLoading("Sinal instável. A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");
            }
            stopPlayerSavingVodPos();
            pendingReconnectRunnable = () -> {
                pendingReconnectRunnable = null;
                if (token != playToken || player == null) return;
                prepareAndPlayUrl(currentUrl);
            };
            handler.postDelayed(pendingReconnectRunnable, delay);
            return;
        }

        if (tryFailoverAlternativeSource(true)) return;
        if (!isInPipModeSafe()) {
            ui.showError("Sem sinal (" + (error != null ? error.getErrorCodeName() : "TIMEOUT") + ").");
        }
    }

    private void refreshStreamTechInfo() {
        if (player != null && diagVisible && !isInPipModeSafe()) updateDiagnosticsHud();
    }

    private void updateFavButton(JSONObject item) {
        if (item == null) return;
        String id = item.optString("id", "");
        boolean isFav = toggledFavorites.containsKey(id)
            ? Boolean.TRUE.equals(toggledFavorites.get(id))
            : item.optBoolean("isFav", false);
        btnFav.setImageResource(isFav ? R.drawable.ic_vorta_star_filled : R.drawable.ic_vorta_star);
    }

    private void toggleCurrentFavorite() {
        JSONObject item = getCurrentItem();
        if (item == null) return;
        String id = item.optString("id", "");
        boolean cur = toggledFavorites.containsKey(id)
            ? Boolean.TRUE.equals(toggledFavorites.get(id))
            : item.optBoolean("isFav", false);
        boolean next = !cur;
        toggledFavorites.put(id, next);
        btnFav.setImageResource(next ? R.drawable.ic_vorta_star_filled : R.drawable.ic_vorta_star);
        ui.showGlassToast(next ? "Adicionado aos favoritos." : "Removido dos favoritos.");
        ui.bumpOsdHide();
    }

    private void openTrackSelectorDialog() {
        List<PlayerAdapters.SheetItem> rows = PlayerTrackDiagnostics.buildTrackSelectorItems(player);
        ui.updateAudioDelayLabel(audioDelayProcessor.getDelayMs());
        ui.showGlassSheet("Áudio e Legendas", rows, rows.isEmpty() ? null : "FAIXA", true);
    }

    private void openInExternalPlayer() {
        if (currentUrl == null) return;
        String safeUrl = currentUrl.trim();
        String lowerUrl = safeUrl.toLowerCase(Locale.ROOT);
        if (!(lowerUrl.startsWith("http://") || lowerUrl.startsWith("https://") || lowerUrl.startsWith("rtsp://"))) {
            ui.showGlassToast("URL de stream inválido.");
            return;
        }
        if (player != null) player.pause();
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(safeUrl), "video/*");
            JSONObject item = getCurrentItem();
            if (item != null) intent.putExtra("title", item.optString("name", ""));
            startActivity(Intent.createChooser(intent, "Abrir canal com"));
        } catch (Exception e) {
            ui.showGlassToast("Nenhum leitor externo encontrado.");
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
                handler.postDelayed(this::refreshSideRails, 60L);
                return super.dispatchKeyEvent(event);
            }
            if (ui.isScreenLocked()) {
                if (code == KeyEvent.KEYCODE_BACK) { ui.setScreenLocked(false); return true; }
                ui.revealUnlockButtonTemporarily();
                return true;
            }
            if (code == KeyEvent.KEYCODE_BACK) {
                if (ui.closeGlassSheet()) return true;
                if (ui.isDrawerVisible()) { ui.closeDrawer(); return true; }
                if (isCatchupSession) {
                    playAtIndex(currentIndex, true);
                    ui.showGlassToast("De volta à emissão em direto");
                    return true;
                }
                finishWithResult();
                return true;
            }
            if (!ui.isDrawerVisible()) {
                if (isVodMode) {
                    boolean osdHiddenVod = !ui.isOsdVisible();
                    if (code == KeyEvent.KEYCODE_MEDIA_REWIND || (osdHiddenVod && code == KeyEvent.KEYCODE_DPAD_LEFT)) {
                        seekVodBy(-10000L);
                        return true;
                    }
                    if (code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || (osdHiddenVod && code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                        seekVodBy(10000L);
                        return true;
                    }
                    if (osdHiddenVod && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN)) {
                        ui.showOsd(true);
                        btnPlayPause.requestFocus();
                        return true;
                    }
                    if (ui.isOsdVisible()) ui.bumpOsdHide();
                    return super.dispatchKeyEvent(event);
                }
                if (ui.handleNumericKey(code)) return true;
                if ((code == KeyEvent.KEYCODE_LAST_CHANNEL || code == KeyEvent.KEYCODE_0)
                    && previousIndex >= 0 && previousIndex != currentIndex) {
                    switchToPreviousChannel();
                    return true;
                }
                boolean osdHidden = !ui.isOsdVisible() || ui.isZappingBannerMode();
                if (code == KeyEvent.KEYCODE_CHANNEL_UP || code == KeyEvent.KEYCODE_PAGE_UP || (osdHidden && code == KeyEvent.KEYCODE_DPAD_UP)) {
                    zap(1);
                    return true;
                }
                if (code == KeyEvent.KEYCODE_CHANNEL_DOWN || code == KeyEvent.KEYCODE_PAGE_DOWN || (osdHidden && code == KeyEvent.KEYCODE_DPAD_DOWN)) {
                    zap(-1);
                    return true;
                }
                if ((code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) && ui.commitNumericChannelIfPending()) {
                    return true;
                }
                if (osdHidden && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                    ui.showOsd(true);
                    btnPlayPause.requestFocus();
                    return true;
                }
                if (osdHidden && code == KeyEvent.KEYCODE_DPAD_LEFT) { ui.openDrawer(); return true; }
                if (osdHidden && code == KeyEvent.KEYCODE_DPAD_RIGHT) { ui.showOsd(true); btnOptions.requestFocus(); return true; }
                if (ui.isOsdVisible()) ui.bumpOsdHide();
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void applyImmersiveMode() {
        PlayerEngineHelper.applyImmersiveWindow(getWindow());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && !isInPipModeSafe()) applyImmersiveMode();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (isInPipModeSafe()) return;
        if (player != null) {
            wasPlayingBeforePause = player.isPlaying();
            if (wasPlayingBeforePause) player.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null && player.isPlaying()) {
            wasPlayingBeforePause = true;
            player.pause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!isInPipModeSafe()) applyImmersiveMode();
        if (player != null && wasPlayingBeforePause) {
            wasPlayingBeforePause = false;
            if (player.getPlaybackState() == Player.STATE_IDLE && currentUrl != null && !currentUrl.isEmpty()) {
                prepareAndPlayUrl(currentUrl);
            } else {
                player.play();
            }
        }
    }

    private void cancelPendingTimers() {
        if (pendingZapRunnable != null) {
            handler.removeCallbacks(pendingZapRunnable);
            pendingZapRunnable = null;
        }
        if (pendingReconnectRunnable != null) {
            handler.removeCallbacks(pendingReconnectRunnable);
            pendingReconnectRunnable = null;
        }
    }

    private void finishWithResult() {
        JSONObject curItem = getCurrentItem();
        Intent data = new Intent();
        data.putExtra("lastIndex", currentIndex);
        data.putExtra("lastChannelId", curItem != null ? curItem.optString("id", "") : "");
        long posMs = player != null ? Math.max(0L, player.getCurrentPosition()) : 0L;
        long rawDur = player != null ? player.getDuration() : C.TIME_UNSET;
        long durMs = (rawDur > 0L && rawDur != C.TIME_UNSET) ? rawDur : 0L;
        data.putExtra("liveFormat", liveFormat);
        data.putExtra("isVod", isVodMode && !isCatchupSession);
        data.putExtra("positionMs", posMs);
        data.putExtra("durationMs", durMs);
        data.putExtra("favoriteChanges", PlayerEngineHelper.serializeFavoriteChanges(toggledFavorites));
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        cancelPendingTimers();
        handler.removeCallbacksAndMessages(null);
        if (isTvDevice) PlayerEngineHelper.resetTvFrameRate(this);
        if (pipHelper != null) pipHelper.unregisterReceiver();
        if (player != null) {
            player.removeListener(playerListener);
            player.stop();
            player.release();
            player = null;
        }
        PlayerSession.clear();
        super.onDestroy();
    }
}

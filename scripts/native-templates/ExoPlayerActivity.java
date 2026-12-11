package com.vorta.tv;

import android.app.PictureInPictureParams;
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
import android.util.DisplayMetrics;
import android.util.Rational;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.view.View;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.UnrecognizedInputFormatException;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@UnstableApi
public class ExoPlayerActivity extends AppCompatActivity {

    private static final String TAG = "VORTA-Player";
    private static final long[] RECONNECT_DELAYS_MS = new long[]{2000L, 4000L, 6000L};
    private static final int[] RESIZE_MODES = new int[]{
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private static final String[] RESIZE_LABELS = new String[]{"Original", "Preencher", "Esticar"};



    private ExoPlayer player;
    private PlayerView playerView;

    private LinearLayout diagBox;
    private TextView txtDiag;

    private LinearLayout gesturePill;
    private TextView txtGestureLabel;
    private ProgressBar gestureProgress;

    private View idleSpinner;
    private LinearLayout statusBox;
    private TextView statusText;
    private LinearLayout errorActions;
    private Button btnRetry;
    private Button btnErrFmt;
    private Button btnErrVlc;

    private LinearLayout osd;
    private View osdTopBar;
    private View osdCenterCluster;
    private View osdCenterControls;
    private View osdCenterLoader;
    private TextView txtCenterStatus;
    private View osdBottomBar;
    private ImageButton btnClose;
    private TextView txtTitle;
    private View txtLivePill;
    private Button btnLiveGames;
    private ImageButton btnPip;
    private ImageButton btnFav;
    private ImageButton btnLock;
    private View tapZone;

    private View brightRail;
    private View brightTrack;
    private View brightFill;
    private View volRail;
    private View volTrack;
    private View volFill;

    private View lockOverlay;
    private Button btnUnlock;

    private LinearLayout epgBox;
    private TextView txtEpgNow;
    private TextView txtEpgNext;
    private SeekBar epgProgress;

    private ImageButton btnPrev;
    private ImageButton btnPlayPause;
    private ImageButton btnNext;
    private Button btnLast;
    private Button btnList;
    private Button btnAspect;
    private ImageButton btnOptions;

    private PlayerGestureController gestureController;
    private boolean isScreenLocked = false;
    private boolean isUserSeeking = false;
    private boolean isBuffering = false;
    private String bufferingMessage = "";

    private LinearLayout drawer;
    private ImageButton btnDrawerClose;
    private ListView drawerList;
    private BaseAdapter drawerAdapter = null;

    private View sheetScrim;
    private View sheetCard;
    private TextView txtSheetTitle;
    private ImageButton btnSheetClose;
    private ListView sheetList;
    private TextView toastPill;

    private JSONArray playlist = new JSONArray();
    private JSONArray liveMatches = new JSONArray();
    private int currentIndex = 0;
    private int previousIndex = -1;
    private boolean hasPlayedOnce = false;
    private boolean isXtream = false;
    private String liveFormat = "m3u8";
    private String currentUrl = "";
    private int aspectIdx = 0;
    private boolean isLandscapeLocked = false;
    private boolean isTvDevice = false;
    private boolean currentPlayedAsHls = false;
    private boolean formatFallbackTried = false;
    private boolean supportsPip = false;
    private boolean hasFfmpegDecoder = false;
    private boolean wasPlayingBeforePause = false;
    private boolean diagVisible = false;
    private boolean isVodMode = false;
    private long pendingStartPositionMs = 0L;
    private boolean startPositionApplied = false;
    private HlsMediaSource.Factory hlsMediaSourceFactory;
    private DefaultMediaSourceFactory defaultMediaSourceFactory;

    private AudioManager audioManager;

    private int playToken = 0;
    private int reconnectAttempt = 0;
    private String streamTechInfo = "";

    private final Map<String, Boolean> toggledFavorites = new HashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());

    private final Runnable osdHideRunnable = () -> {
        if (drawer.getVisibility() != View.VISIBLE && statusBox.getVisibility() != View.VISIBLE && sheetScrim.getVisibility() != View.VISIBLE) {
            hideOsdAnimated();
        }
    };

    private final Runnable toastHideRunnable = () -> {
        if (toastPill != null && toastPill.getVisibility() == View.VISIBLE) {
            toastPill.animate().alpha(0f).setDuration(180L).withEndAction(() -> toastPill.setVisibility(View.GONE)).start();
        }
    };



    private final Runnable gestureHideRunnable = () -> {
        if (gesturePill != null) {
            gesturePill.setVisibility(View.GONE);
        }
    };

    private final Runnable unlockBtnHideRunnable = () -> {
        if (btnUnlock != null && isScreenLocked) {
            btnUnlock.animate().alpha(0f).setDuration(180L).withEndAction(() -> btnUnlock.setVisibility(View.GONE)).start();
        }
    };

    private final Runnable diagRefreshRunnable = new Runnable() {
        @Override
        public void run() {
            if (diagVisible && !isInPipModeSafe()) {
                updateDiagnosticsHud();
                handler.postDelayed(this, 2000L);
            }
        }
    };

    private final Runnable vodProgressRunnable = new Runnable() {
        @Override
        public void run() {
            if (isVodMode && player != null && osd.getVisibility() == View.VISIBLE && !isInPipModeSafe()) {
                updateVodProgressUi();
                handler.postDelayed(this, 1000L);
            }
        }
    };

    private static String formatDurationMs(long ms) {
        if (ms <= 0L) return "00:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%02d:%02d", m, s);
    }

    private void updateVodProgressUi() {
        if (!isVodMode || player == null) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long rawDur = player.getDuration();
        long dur = (rawDur > 0L && rawDur != C.TIME_UNSET) ? rawDur : 0L;
        JSONObject item = getCurrentItem();
        String subLine = item != null ? item.optString("vodMeta", "") : "";

        epgBox.setVisibility(View.VISIBLE);
        txtEpgNow.setText(formatDurationMs(pos) + (dur > 0L ? (" / " + formatDurationMs(dur)) : ""));
        if (subLine.isEmpty()) {
            txtEpgNext.setVisibility(View.GONE);
        } else {
            txtEpgNext.setText(subLine);
            txtEpgNext.setVisibility(View.VISIBLE);
        }
        epgProgress.setEnabled(dur > 0L);
        if (epgProgress.getThumb() != null) {
            epgProgress.getThumb().mutate().setAlpha(dur > 0L ? 255 : 0);
        }
        if (!isUserSeeking) {
            int permille = dur > 0L ? (int) Math.max(0, Math.min(1000, (pos * 1000L) / dur)) : 0;
            epgProgress.setProgress(permille);
        }
    }

    private void seekVodBy(long deltaMs) {
        if (!isVodMode || player == null) return;
        long cur = Math.max(0L, player.getCurrentPosition());
        long rawDur = player.getDuration();
        long target = cur + deltaMs;
        if (rawDur > 0L && rawDur != C.TIME_UNSET) {
            target = Math.max(0L, Math.min(rawDur - 1000L, target));
        } else {
            target = Math.max(0L, target);
        }
        player.seekTo(target);
        showGlassToast((deltaMs > 0 ? "+" : "") + (deltaMs / 1000L) + "s · " + formatDurationMs(target));
        updateVodProgressUi();
    }

    private Runnable pendingZapRunnable = null;
    private Runnable pendingReconnectRunnable = null;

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
        hasFfmpegDecoder = detectFfmpegDecoder();

        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);

        bindViews();
        initExoPlayer();
        bindEvents();

        if (playlist.length() == 0) {
            setResult(RESULT_CANCELED);
            finish();
            return;
        }

        playAtIndex(currentIndex);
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
        playAtIndex(currentIndex);
    }

    private boolean detectFfmpegDecoder() {
        try {
            Class.forName("androidx.media3.decoder.ffmpeg.FfmpegAudioRenderer");
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean isInPipModeSafe() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode();
    }

    private void bindViews() {
        playerView = findViewById(R.id.exo_player_view);

        diagBox = findViewById(R.id.exo_diag_box);
        txtDiag = findViewById(R.id.txt_exo_diag);

        gesturePill = findViewById(R.id.exo_gesture_pill);
        txtGestureLabel = findViewById(R.id.txt_exo_gesture_label);
        gestureProgress = findViewById(R.id.exo_gesture_progress);

        idleSpinner = findViewById(R.id.exo_idle_spinner);
        statusBox = findViewById(R.id.exo_status_box);
        statusText = findViewById(R.id.exo_status_text);
        errorActions = findViewById(R.id.exo_error_actions);
        btnRetry = findViewById(R.id.btn_exo_retry);
        btnErrFmt = findViewById(R.id.btn_exo_err_fmt);
        btnErrVlc = findViewById(R.id.btn_exo_err_vlc);

        osd = findViewById(R.id.exo_osd);
        osdTopBar = findViewById(R.id.exo_osd_top);
        osdCenterCluster = findViewById(R.id.exo_center_cluster);
        osdCenterControls = findViewById(R.id.exo_center_controls);
        osdCenterLoader = findViewById(R.id.exo_center_loader);
        txtCenterStatus = findViewById(R.id.txt_exo_center_status);
        osdBottomBar = findViewById(R.id.exo_osd_bottom);
        btnClose = findViewById(R.id.btn_exo_close);
        txtTitle = findViewById(R.id.txt_exo_title);
        txtLivePill = findViewById(R.id.txt_exo_live_pill);
        btnLiveGames = findViewById(R.id.btn_exo_live_games);
        btnPip = findViewById(R.id.btn_exo_pip);
        btnFav = findViewById(R.id.btn_exo_fav);
        btnLock = findViewById(R.id.btn_exo_lock);
        tapZone = findViewById(R.id.exo_tap_zone);

        brightRail = findViewById(R.id.exo_bright_rail);
        brightTrack = findViewById(R.id.exo_bright_track);
        brightFill = findViewById(R.id.exo_bright_fill);
        volRail = findViewById(R.id.exo_vol_rail);
        volTrack = findViewById(R.id.exo_vol_track);
        volFill = findViewById(R.id.exo_vol_fill);

        lockOverlay = findViewById(R.id.exo_lock_overlay);
        btnUnlock = findViewById(R.id.btn_exo_unlock);

        epgBox = findViewById(R.id.exo_epg_box);
        txtEpgNow = findViewById(R.id.txt_exo_epg_now);
        txtEpgNext = findViewById(R.id.txt_exo_epg_next);
        epgProgress = findViewById(R.id.exo_epg_progress);

        btnPrev = findViewById(R.id.btn_exo_prev);
        btnPlayPause = findViewById(R.id.btn_exo_playpause);
        btnNext = findViewById(R.id.btn_exo_next);
        btnLast = findViewById(R.id.btn_exo_last);
        btnList = findViewById(R.id.btn_exo_list);
        btnAspect = findViewById(R.id.btn_exo_aspect);
        btnOptions = findViewById(R.id.btn_exo_options);

        if (!isTvDevice) {
            btnLock.setVisibility(View.VISIBLE);
            brightRail.setVisibility(View.VISIBLE);
            volRail.setVisibility(View.VISIBLE);
        }
        updateAspectButtonLabel();

        drawer = findViewById(R.id.exo_drawer);
        btnDrawerClose = findViewById(R.id.btn_exo_drawer_close);
        drawerList = findViewById(R.id.exo_drawer_list);

        sheetScrim = findViewById(R.id.exo_sheet_scrim);
        sheetCard = findViewById(R.id.exo_sheet_card);
        txtSheetTitle = findViewById(R.id.txt_exo_sheet_title);
        btnSheetClose = findViewById(R.id.btn_exo_sheet_close);
        sheetList = findViewById(R.id.exo_sheet_list);
        toastPill = findViewById(R.id.exo_toast_pill);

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

    private void initExoPlayer() {
        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())
            .setUserAgent("VLC/3.0.20 (Linux; Android; VORTA)");

        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpFactory);

        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
            .setTsExtractorFlags(
                DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                    | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
            );

        defaultMediaSourceFactory =
            new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory);

        hlsMediaSourceFactory = new HlsMediaSource.Factory(dataSourceFactory)
            .setAllowChunklessPreparation(true);

        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true);

        DisplayMetrics dm = getResources().getDisplayMetrics();
        int maxW = Math.max(dm.widthPixels, dm.heightPixels);
        int maxH = Math.min(dm.widthPixels, dm.heightPixels);
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setMaxVideoSize(maxW, maxH)
                .setExceedVideoConstraintsIfNecessary(true)
        );

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(12000, 32000, 850, 2200)
            .build();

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

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    if (!isInPipModeSafe()) showLoading("A carregar buffer...");
                } else if (playbackState == Player.STATE_READY) {
                    reconnectAttempt = 0;
                    hideStatus();
                    btnPlayPause.setImageResource(player.isPlaying() ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play);
                    if (!isInPipModeSafe()) bumpOsdHide();
                } else if (playbackState == Player.STATE_ENDED) {
                    btnPlayPause.setImageResource(R.drawable.ic_vorta_play);
                    if (!isInPipModeSafe()) showOsd(false);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                btnPlayPause.setImageResource(isPlaying ? R.drawable.ic_vorta_pause : R.drawable.ic_vorta_play);
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                refreshStreamTechInfo();
            }

            @Override
            public void onTracksChanged(@NonNull Tracks tracks) {
                refreshStreamTechInfo();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                handlePlaybackError(error);
            }
        });
    }

    private void toggleOsdVisibility() {
        if (isInPipModeSafe()) return;
        if (drawer.getVisibility() == View.VISIBLE) {
            closeDrawer();
            return;
        }
        if (osd.getVisibility() == View.VISIBLE) {
            hideOsdAnimated();
            handler.removeCallbacks(osdHideRunnable);
        } else {
            showOsd(true);
        }
    }

    private void showGestureFeedback(String label, int percent) {
        int clamped = Math.max(0, Math.min(100, percent));
        txtGestureLabel.setText(label + "  " + clamped + "%");
        gestureProgress.setProgress(clamped);
        gesturePill.setVisibility(View.VISIBLE);
        handler.removeCallbacks(gestureHideRunnable);
    }

    private void updateAspectButtonLabel() {
        if (btnAspect != null) {
            btnAspect.setText("Proporção · " + RESIZE_LABELS[aspectIdx]);
        }
    }

    private void cycleAspectRatio() {
        aspectIdx = (aspectIdx + 1) % RESIZE_MODES.length;
        playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
        updateAspectButtonLabel();
        showGlassToast("Proporção: " + RESIZE_LABELS[aspectIdx]);
        bumpOsdHide();
    }

    private void updateRailFill(View trackView, View fillView, int percent) {
        if (trackView == null || fillView == null) return;
        int clamped = Math.max(0, Math.min(100, percent));
        int trackH = trackView.getHeight();
        if (trackH <= 0) {
            trackH = Math.round(112f * getResources().getDisplayMetrics().density);
        }
        int targetH = Math.max(0, Math.round((trackH * clamped) / 100f));
        ViewGroup.LayoutParams lp = fillView.getLayoutParams();
        if (lp != null && lp.height != targetH) {
            lp.height = targetH;
            fillView.setLayoutParams(lp);
        }
    }

    private void refreshSideRails() {
        if (isTvDevice || gestureController == null) return;
        updateRailFill(brightTrack, brightFill, gestureController.readBrightnessPercent());
        updateRailFill(volTrack, volFill, gestureController.readVolumePercent());
    }

    private void setScreenLocked(boolean locked) {
        if (isTvDevice) return;
        isScreenLocked = locked;
        handler.removeCallbacks(unlockBtnHideRunnable);
        if (locked) {
            hideOsdAnimated();
            closeDrawer();
            closeGlassSheet();
            lockOverlay.setVisibility(View.VISIBLE);
            revealUnlockButtonTemporarily();
        } else {
            lockOverlay.setVisibility(View.GONE);
            showOsd(true);
        }
    }

    private void revealUnlockButtonTemporarily() {
        if (!isScreenLocked || btnUnlock == null) return;
        btnUnlock.animate().cancel();
        btnUnlock.setAlpha(1f);
        btnUnlock.setVisibility(View.VISIBLE);
        handler.removeCallbacks(unlockBtnHideRunnable);
        handler.postDelayed(unlockBtnHideRunnable, 3000L);
    }

    private void bindEvents() {
        if (isTvDevice) {
            View.OnClickListener toggleOsdClick = v -> toggleOsdVisibility();
            playerView.setOnClickListener(toggleOsdClick);
            tapZone.setOnClickListener(toggleOsdClick);
        } else {
            gestureController = new PlayerGestureController(
                this,
                audioManager,
                new PlayerGestureController.Host() {
                    @Override public boolean isInPipMode() { return isInPipModeSafe(); }
                    @Override public boolean isLocked() { return isScreenLocked; }
                    @Override public void onLockedTap() { revealUnlockButtonTemporarily(); }
                    @Override public boolean isDrawerVisible() { return drawer.getVisibility() == View.VISIBLE; }
                    @Override public void closeDrawer() { ExoPlayerActivity.this.closeDrawer(); }
                    @Override public void toggleOsd() { toggleOsdVisibility(); }
                    @Override public void showGestureFeedback(String label, int percent) {
                        if (osd.getVisibility() != View.VISIBLE) {
                            ExoPlayerActivity.this.showGestureFeedback(label, percent);
                        }
                    }
                    @Override public void onBrightnessChanged(int percent) {
                        updateRailFill(brightTrack, brightFill, percent);
                    }
                    @Override public void onVolumeChanged(int percent) {
                        updateRailFill(volTrack, volFill, percent);
                    }
                    @Override public void scheduleHideGestureFeedback() {
                        handler.removeCallbacks(gestureHideRunnable);
                        handler.postDelayed(gestureHideRunnable, 750L);
                    }
                }
            );
            playerView.setOnTouchListener(gestureController);
            tapZone.setOnTouchListener(gestureController);

            View.OnTouchListener brightRailTouch = (v, ev) -> {
                if (isScreenLocked || gestureController == null) return true;
                int h = Math.max(1, v.getHeight());
                float frac = 1f - (ev.getY() / (float) h);
                gestureController.applyBrightnessFraction(frac);
                bumpOsdHide();
                return true;
            };
            brightTrack.setOnTouchListener(brightRailTouch);

            View.OnTouchListener volRailTouch = (v, ev) -> {
                if (isScreenLocked || gestureController == null) return true;
                int h = Math.max(1, v.getHeight());
                float frac = 1f - (ev.getY() / (float) h);
                gestureController.applyVolumeFraction(frac);
                bumpOsdHide();
                return true;
            };
            volTrack.setOnTouchListener(volRailTouch);

            btnLock.setOnClickListener(v -> setScreenLocked(true));
            lockOverlay.setOnClickListener(v -> revealUnlockButtonTemporarily());
            btnUnlock.setOnClickListener(v -> setScreenLocked(false));
        }

        epgProgress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                if (!fromUser || !isVodMode || player == null) return;
                long rawDur = player.getDuration();
                if (rawDur > 0L && rawDur != C.TIME_UNSET) {
                    long targetMs = (rawDur * progress) / 1000L;
                    txtEpgNow.setText(formatDurationMs(targetMs) + " / " + formatDurationMs(rawDur));
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {
                if (!isVodMode) return;
                isUserSeeking = true;
                handler.removeCallbacks(osdHideRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {
                if (!isVodMode || player == null) {
                    isUserSeeking = false;
                    return;
                }
                long rawDur = player.getDuration();
                if (rawDur > 0L && rawDur != C.TIME_UNSET) {
                    long targetMs = (rawDur * seekBar.getProgress()) / 1000L;
                    player.seekTo(targetMs);
                }
                isUserSeeking = false;
                bumpOsdHide();
            }
        });

        btnClose.setOnClickListener(v -> finishWithResult());
        btnAspect.setOnClickListener(v -> cycleAspectRatio());
        btnPrev.setOnClickListener(v -> {
            if (isVodMode) {
                seekVodBy(-10000L);
                bumpOsdHide();
            } else {
                zap(-1);
            }
        });
        btnNext.setOnClickListener(v -> {
            if (isVodMode) {
                seekVodBy(10000L);
                bumpOsdHide();
            } else {
                zap(1);
            }
        });
        btnLast.setOnClickListener(v -> switchToPreviousChannel());
        btnPip.setOnClickListener(v -> enterPipMode());
        btnLiveGames.setOnClickListener(v -> {
            handler.removeCallbacks(osdHideRunnable);
            openLiveGamesDialog();
        });

        btnPlayPause.setOnClickListener(v -> {
            if (player == null) return;
            if (player.isPlaying()) {
                player.pause();
                showOsd(false);
            } else {
                if (player.getPlaybackState() == Player.STATE_IDLE) {
                    playAtIndex(currentIndex);
                } else {
                    player.play();
                    bumpOsdHide();
                }
            }
        });

        btnList.setOnClickListener(v -> openDrawer());
        btnDrawerClose.setOnClickListener(v -> closeDrawer());
        sheetScrim.setOnClickListener(v -> closeGlassSheet());
        btnSheetClose.setOnClickListener(v -> closeGlassSheet());
        btnFav.setOnClickListener(v -> toggleCurrentFavorite());

        btnOptions.setOnClickListener(v -> {
            handler.removeCallbacks(osdHideRunnable);
            openOptionsSheet();
        });

        btnErrFmt.setOnClickListener(v -> switchXtreamFormat());
        btnErrVlc.setOnClickListener(v -> openInExternalPlayer());
        btnRetry.setOnClickListener(v -> playAtIndex(currentIndex));
    }

    private void enterPipMode() {
        if (!supportsPip || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            osd.setVisibility(View.GONE);
            drawer.setVisibility(View.GONE);
            gesturePill.setVisibility(View.GONE);
            diagBox.setVisibility(View.GONE);
            if (sheetScrim != null) sheetScrim.setVisibility(View.GONE);
            if (toastPill != null) toastPill.setVisibility(View.GONE);
            if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
            if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
            isScreenLocked = false;
            handler.removeCallbacks(osdHideRunnable);
            handler.removeCallbacks(diagRefreshRunnable);
        handler.removeCallbacks(vodProgressRunnable);
        handler.removeCallbacks(toastHideRunnable);
        handler.removeCallbacks(unlockBtnHideRunnable);

            Rational aspect = new Rational(16, 9);
            if (player != null) {
                VideoSize vs = player.getVideoSize();
                if (vs.width > 0 && vs.height > 0) {
                    float ratio = (float) vs.width / (float) vs.height;
                    if (ratio >= 0.45f && ratio <= 2.35f) {
                        aspect = new Rational(vs.width, vs.height);
                    }
                }
            }
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                .setAspectRatio(aspect)
                .build();
            enterPictureInPictureMode(params);
        } catch (Exception e) {
            showGlassToast("PiP indisponível neste dispositivo.");
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (supportsPip && player != null && player.isPlaying() && !isFinishing() && !isInPipModeSafe()) {
            enterPipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (isInPictureInPictureMode) {
            osd.setVisibility(View.GONE);
            drawer.setVisibility(View.GONE);
            gesturePill.setVisibility(View.GONE);
            diagBox.setVisibility(View.GONE);
            if (sheetScrim != null) sheetScrim.setVisibility(View.GONE);
            if (toastPill != null) toastPill.setVisibility(View.GONE);
            statusBox.setVisibility(View.GONE);
            if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
            handler.removeCallbacks(osdHideRunnable);
            handler.removeCallbacks(diagRefreshRunnable);
        handler.removeCallbacks(vodProgressRunnable);
        handler.removeCallbacks(toastHideRunnable);
        } else {
            applyImmersiveMode();
            if (diagVisible) {
                diagBox.setVisibility(View.VISIBLE);
                handler.post(diagRefreshRunnable);
            }
        }
    }

    private void switchToPreviousChannel() {
        if (previousIndex >= 0 && previousIndex < playlist.length() && previousIndex != currentIndex) {
            playAtIndex(previousIndex);
        } else {
            showGlassToast("Sem canal anterior nesta sessão.");
        }
    }

    private void openLiveGamesDialog() {
        if (liveMatches == null || liveMatches.length() == 0) {
            showGlassToast("Sem outros jogos a decorrer agora.");
            bumpOsdHide();
            return;
        }

        JSONObject curItem = getCurrentItem();
        String curId = curItem != null ? curItem.optString("id", "") : "";

        final List<PlayerAdapters.SheetItem> rows = new ArrayList<>();
        for (int i = 0; i < liveMatches.length(); i++) {
            final JSONObject gm = liveMatches.optJSONObject(i);
            if (gm == null) continue;
            String title = gm.optString("title", "Jogo");
            String score = gm.optString("score", "");
            String clock = gm.optString("clock", "");
            String chName = gm.optString("channelName", "");
            String chId = gm.optString("channelId", "");

            String badge = score.isEmpty() ? clock : (clock.isEmpty() ? score : (score + " · " + clock));
            boolean isCurrent = !curId.isEmpty() && curId.equals(chId);
            rows.add(new PlayerAdapters.SheetItem(title, chName, badge, isCurrent, () -> jumpToLiveMatch(gm)));
        }

        showGlassSheet("Jogos a Dar Agora", rows);
    }

    private void jumpToLiveMatch(@Nullable JSONObject matchObj) {
        if (matchObj == null) return;
        String targetId = matchObj.optString("channelId", "");

        // 1. Verificar se o canal do jogo já existe na playlist atual
        if (!targetId.isEmpty()) {
            for (int i = 0; i < playlist.length(); i++) {
                JSONObject item = playlist.optJSONObject(i);
                if (item != null && targetId.equals(item.optString("id", ""))) {
                    playAtIndex(i);
                    return;
                }
            }
        }

        // 2. Caso pertença a outra categoria, anexar à playlist da sessão atual (mantém ⇄ Último Canal)
        try {
            JSONObject chEntry = new JSONObject();
            chEntry.put("id", targetId);
            chEntry.put("name", matchObj.optString("channelName", matchObj.optString("title", "Jogo")));
            chEntry.put("url", matchObj.optString("url", ""));
            chEntry.put("hlsUrl", matchObj.optString("hlsUrl", ""));
            chEntry.put("tsUrl", matchObj.optString("tsUrl", ""));
            chEntry.put("isFav", matchObj.optBoolean("isFav", false));
            chEntry.put("epgNow", matchObj.optString("epgNow", matchObj.optString("title", "")));
            chEntry.put("epgNext", matchObj.optString("epgNext", ""));
            chEntry.put("epgStartMs", matchObj.optLong("epgStartMs", 0L));
            chEntry.put("epgEndMs", matchObj.optLong("epgEndMs", 0L));

            playlist.put(chEntry);
            if (drawerAdapter != null) {
                drawerAdapter.notifyDataSetChanged();
            }
            playAtIndex(playlist.length() - 1);
        } catch (Exception e) {
            showGlassToast("Não foi possível abrir o canal do jogo.");
        }
    }

    private void switchXtreamFormat() {
        if (!isXtream) return;
        liveFormat = "m3u8".equalsIgnoreCase(liveFormat) ? "ts" : "m3u8";
        PlayerSession.setLiveFormat(liveFormat);
        showGlassToast("Stream alterado para " + liveFormat.toUpperCase(Locale.ROOT));
        playAtIndex(currentIndex);
    }

    private void toggleDiagnosticsHud() {
        diagVisible = !diagVisible;
        handler.removeCallbacks(diagRefreshRunnable);
        handler.removeCallbacks(vodProgressRunnable);
        handler.removeCallbacks(toastHideRunnable);
        if (diagVisible) {
            diagBox.setVisibility(View.VISIBLE);
            handler.post(diagRefreshRunnable);
        } else {
            diagBox.setVisibility(View.GONE);
            if (sheetScrim != null) sheetScrim.setVisibility(View.GONE);
            if (toastPill != null) toastPill.setVisibility(View.GONE);
        }
        bumpOsdHide();
    }

    private void updateDiagnosticsHud() {
        if (player == null) return;
        VideoSize vs = player.getVideoSize();
        String res = (vs.width > 0 && vs.height > 0) ? (vs.width + "x" + vs.height) : "—";

        String vCodec = "—";
        String aCodec = "—";
        float fps = 0f;
        int vBitrate = -1;
        int aChannels = 0;

        Tracks tracks = player.getCurrentTracks();
        for (Tracks.Group g : tracks.getGroups()) {
            if (!g.isSelected()) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSelected(i)) continue;
                Format f = g.getTrackFormat(i);
                if (g.getType() == C.TRACK_TYPE_VIDEO) {
                    if (f.frameRate > 0) fps = f.frameRate;
                    if (f.bitrate > 0) vBitrate = f.bitrate;
                    vCodec = prettyMime(f.sampleMimeType);
                } else if (g.getType() == C.TRACK_TYPE_AUDIO) {
                    aCodec = prettyMime(f.sampleMimeType);
                    aChannels = f.channelCount;
                }
            }
        }

        String lowerUrl = currentUrl != null ? currentUrl.toLowerCase(Locale.ROOT) : "";
        String proto = (lowerUrl.contains(".m3u8") || lowerUrl.contains("output=m3u8")) ? "HLS" : "MPEG-TS";
        String bitrateStr = vBitrate > 0
            ? String.format(Locale.US, "%.1f Mbps", vBitrate / 1000000.0)
            : "Auto";
        long bufferedMs = Math.max(0L, player.getBufferedPosition() - player.getCurrentPosition());

        String text = "Vídeo:  " + res + (fps > 0 ? (" @ " + Math.round(fps) + "fps") : "") + " (" + vCodec + ")\n"
            + "Áudio:  " + aCodec + (aChannels > 0 ? (" " + aChannels + "ch") : "") + (hasFfmpegDecoder ? " · FFmpeg" : "") + "\n"
            + "Stream: " + proto + " · " + bitrateStr + " · Buf " + String.format(Locale.US, "%.1fs", bufferedMs / 1000.0);
        txtDiag.setText(text);
    }

    private void openOptionsSheet() {
        final List<PlayerAdapters.SheetItem> rows = new ArrayList<>();

        rows.add(new PlayerAdapters.SheetItem(
            "Áudio, Legendas e Qualidade",
            "Selecionar faixas disponíveis no stream",
            "",
            false,
            this::openTrackSelectorDialog
        ));

        rows.add(new PlayerAdapters.SheetItem(
            "Ajuste de Ecrã",
            "Alternar proporção da imagem",
            RESIZE_LABELS[aspectIdx],
            false,
            this::cycleAspectRatio
        ));

        if (isXtream) {
            String curFmt = "ts".equalsIgnoreCase(liveFormat) ? "MPEG-TS" : "HLS";
            String nextFmt = "ts".equalsIgnoreCase(liveFormat) ? "HLS" : "TS";
            rows.add(new PlayerAdapters.SheetItem(
                "Protocolo de Stream",
                "Alternar para " + nextFmt,
                curFmt,
                false,
                this::switchXtreamFormat
            ));
        }

        if (supportsPip) {
            rows.add(new PlayerAdapters.SheetItem(
                "Janela Flutuante (PiP)",
                "Continuar a ver noutras aplicações",
                "",
                false,
                this::enterPipMode
            ));
        }

        if (!isTvDevice) {
            rows.add(new PlayerAdapters.SheetItem(
                "Orientação do Ecrã",
                isLandscapeLocked ? "Mudar para automática" : "Bloquear em horizontal",
                isLandscapeLocked ? "Horizontal" : "Auto",
                isLandscapeLocked,
                () -> {
                    isLandscapeLocked = !isLandscapeLocked;
                    setRequestedOrientation(
                        isLandscapeLocked
                            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                            : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    );
                    bumpOsdHide();
                }
            ));
        }

        rows.add(new PlayerAdapters.SheetItem(
            "Diagnóstico de Stream",
            "Resolução, FPS, codec e buffer em tempo real",
            diagVisible ? "Ativo" : "Off",
            diagVisible,
            this::toggleDiagnosticsHud
        ));

        rows.add(new PlayerAdapters.SheetItem(
            "Abrir no VLC / Externo",
            "Enviar URL para outro leitor instalado",
            "",
            false,
            this::openInExternalPlayer
        ));

        showGlassSheet("Definições", rows);
    }

    private JSONObject getCurrentItem() {
        return playlist.optJSONObject(currentIndex);
    }

    private String resolveUrlForItem(JSONObject item) {
        if (item == null) return "";
        if (isXtream) {
            String hlsUrl = item.optString("hlsUrl", "");
            String tsUrl = item.optString("tsUrl", "");
            if ("ts".equalsIgnoreCase(liveFormat) && !tsUrl.isEmpty()) return tsUrl;
            if (!hlsUrl.isEmpty()) return hlsUrl;
        }
        return item.optString("url", "");
    }

    private void playAtIndex(int index) {
        if (playlist.length() == 0 || player == null) return;

        int bounded = ((index % playlist.length()) + playlist.length()) % playlist.length();
        if (hasPlayedOnce && bounded != currentIndex) {
            previousIndex = currentIndex;
        }
        hasPlayedOnce = true;
        currentIndex = bounded;

        JSONObject item = getCurrentItem();
        if (item == null) return;

        final int token = ++playToken;
        reconnectAttempt = 0;
        streamTechInfo = "";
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
        if (isVodMode) {
            updateVodProgressUi();
        } else {
            updateEpgUi(item);
        }
        updateFavButton(item);

        boolean multi = playlist.length() > 1;
        btnPrev.setVisibility((multi || isVodMode) ? View.VISIBLE : View.GONE);
        btnNext.setVisibility((multi || isVodMode) ? View.VISIBLE : View.GONE);
        btnList.setVisibility((!isVodMode || multi) ? View.VISIBLE : View.GONE);
        btnLast.setVisibility(!isVodMode && previousIndex >= 0 && previousIndex != currentIndex ? View.VISIBLE : View.GONE);

        // Encerrar imediatamente o socket anterior antes de abrir o novo canal
        player.stop();
        player.clearMediaItems();

        if (!isInPipModeSafe()) {
            showLoading("A sintonizar canal...");
            showOsd(true);
        }

        pendingZapRunnable = () -> {
            if (token != playToken || player == null) return;
            if (currentUrl == null || currentUrl.trim().isEmpty()) {
                showError("URL do canal vazio.");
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

    private void prepareAndPlayUrl(String url, Boolean forceHls) {
        if (player == null || url == null || url.trim().isEmpty()) return;

        MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(Uri.parse(url));
        JSONObject curItem = getCurrentItem();
        if (curItem != null) {
            JSONArray subsArr = curItem.optJSONArray("subtitles");
            if (subsArr != null && subsArr.length() > 0) {
                List<MediaItem.SubtitleConfiguration> subConfigs = new ArrayList<>();
                for (int i = 0; i < subsArr.length(); i++) {
                    JSONObject s = subsArr.optJSONObject(i);
                    if (s == null) continue;
                    String sUrl = s.optString("url", "").trim();
                    if (sUrl.isEmpty()) continue;
                    String lowerSub = sUrl.toLowerCase(Locale.ROOT);
                    String mime = lowerSub.contains(".vtt") ? MimeTypes.TEXT_VTT
                        : (lowerSub.contains(".ass") || lowerSub.contains(".ssa")) ? MimeTypes.TEXT_SSA
                        : MimeTypes.APPLICATION_SUBRIP;
                    String lang = s.optString("langCode", "pt");
                    String label = s.optString("label", "Português");

                    MediaItem.SubtitleConfiguration cfg = new MediaItem.SubtitleConfiguration.Builder(Uri.parse(sUrl))
                        .setMimeType(mime)
                        .setLanguage(lang)
                        .setLabel(label)
                        .setSelectionFlags(i == 0 ? C.SELECTION_FLAG_DEFAULT : 0)
                        .build();
                    subConfigs.add(cfg);
                }
                if (!subConfigs.isEmpty()) {
                    itemBuilder.setSubtitleConfigurations(subConfigs);
                }
            }
        }

        MediaItem mediaItem = itemBuilder.build();
        String lower = url.toLowerCase(Locale.ROOT);
        boolean isHls = forceHls != null
            ? forceHls
            : (lower.contains(".m3u8") || lower.contains("output=m3u8"));
        currentPlayedAsHls = isHls;
        if (isHls && hlsMediaSourceFactory != null) {
            MediaSource hlsSource = hlsMediaSourceFactory.createMediaSource(mediaItem);
            player.setMediaSource(hlsSource);
        } else {
            player.setMediaItem(mediaItem);
        }
        if (isVodMode && pendingStartPositionMs > 5000L && !startPositionApplied) {
            player.seekTo(pendingStartPositionMs);
            startPositionApplied = true;
        }
        player.prepare();
        player.play();
    }

    private void updateEpgUi(JSONObject item) {
        epgBox.setVisibility(View.VISIBLE);
        epgProgress.setEnabled(false);
        if (epgProgress.getThumb() != null) {
            epgProgress.getThumb().mutate().setAlpha(0);
        }

        String nowTitle = item != null ? item.optString("epgNow", "") : "";
        String nextTitle = item != null ? item.optString("epgNext", "") : "";
        long startMs = item != null ? item.optLong("epgStartMs", 0L) : 0L;
        long endMs = item != null ? item.optLong("epgEndMs", 0L) : 0L;

        if (nowTitle.isEmpty()) {
            txtEpgNow.setText("Agora: Emissão em direto");
            txtEpgNext.setVisibility(View.GONE);
            epgProgress.setProgress(1000);
            return;
        }

        txtEpgNow.setText("Agora: " + nowTitle);
        if (nextTitle.isEmpty()) {
            txtEpgNext.setVisibility(View.GONE);
        } else {
            txtEpgNext.setText("Próximo: " + nextTitle);
            txtEpgNext.setVisibility(View.VISIBLE);
        }

        int permille = 0;
        long now = System.currentTimeMillis();
        if (endMs > startMs && now >= startMs) {
            permille = (int) Math.max(0, Math.min(1000, ((now - startMs) * 1000L) / (endMs - startMs)));
        }
        epgProgress.setProgress(permille);
    }

    private void zap(int delta) {
        if (playlist.length() <= 1) return;
        playAtIndex(currentIndex + delta);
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

        if (isFormatError && !formatFallbackTried && currentUrl != null && !currentUrl.trim().isEmpty()) {
            formatFallbackTried = true;
            boolean nextHls = !currentPlayedAsHls;
            if (!isInPipModeSafe()) {
                showLoading(nextHls ? "A tentar formato HLS..." : "A tentar formato direto...");
            }
            if (player != null) {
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
            prepareAndPlayUrl(currentUrl, nextHls);
            return;
        }

        if (reconnectAttempt < RECONNECT_DELAYS_MS.length) {
            long delay = RECONNECT_DELAYS_MS[reconnectAttempt];
            reconnectAttempt++;
            if (!isInPipModeSafe()) {
                showLoading("Sinal instável. A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");
            }

            if (player != null) {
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

            pendingReconnectRunnable = () -> {
                if (token != playToken || player == null) return;
                prepareAndPlayUrl(currentUrl);
            };
            handler.postDelayed(pendingReconnectRunnable, delay);
            return;
        }

        if (!isInPipModeSafe()) {
            showError("Sem sinal (" + error.getErrorCodeName() + ").");
        }
    }

    private void refreshStreamTechInfo() {
        if (player == null) return;
        List<String> parts = new ArrayList<>();

        VideoSize vs = player.getVideoSize();
        if (vs.width > 0 && vs.height > 0) {
            parts.add(vs.height + "p");
        }

        Tracks tracks = player.getCurrentTracks();
        String videoCodec = "";
        float fps = 0f;
        String audioCodec = "";

        for (Tracks.Group g : tracks.getGroups()) {
            if (!g.isSelected()) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSelected(i)) continue;
                Format f = g.getTrackFormat(i);
                if (g.getType() == C.TRACK_TYPE_VIDEO) {
                    if (f.frameRate > 0) fps = f.frameRate;
                    videoCodec = prettyMime(f.sampleMimeType);
                } else if (g.getType() == C.TRACK_TYPE_AUDIO) {
                    audioCodec = prettyMime(f.sampleMimeType);
                }
            }
        }

        if (fps > 0) parts.add(Math.round(fps) + "fps");
        if (!videoCodec.isEmpty()) parts.add(videoCodec);
        if (!audioCodec.isEmpty()) parts.add(audioCodec);

        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.size(); i++) {
            if (i > 0) sb.append(" · ");
            sb.append(parts.get(i));
        }
        streamTechInfo = sb.toString();
        if (diagVisible && !isInPipModeSafe()) {
            updateDiagnosticsHud();
        }
    }

    private String prettyMime(@Nullable String mime) {
        if (mime == null) return "";
        String m = mime.toLowerCase(Locale.ROOT);
        if (m.contains("hevc") || m.contains("h265")) return "HEVC";
        if (m.contains("avc") || m.contains("h264")) return "H.264";
        if (m.contains("av01")) return "AV1";
        if (m.contains("eac3")) return "EAC3";
        if (m.contains("ac3")) return "AC3";
        if (m.contains("mp4a")) return "AAC";
        if (m.contains("mpeg-l2")) return "MP2";
        if (m.contains("mpeg")) return "MP3";
        if (m.contains("dts")) return "DTS";
        if (m.contains("opus")) return "Opus";
        int slash = m.indexOf('/');
        return slash >= 0 ? m.substring(slash + 1).toUpperCase(Locale.ROOT) : m.toUpperCase(Locale.ROOT);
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
        showGlassToast(next ? "Adicionado aos favoritos." : "Removido dos favoritos.");
        bumpOsdHide();
    }

    private void openTrackSelectorDialog() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();
        final List<PlayerAdapters.SheetItem> rows = new ArrayList<>();

        int audioCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                audioCount++;
                Format f = g.getTrackFormat(i);
                boolean sel = g.isTrackSelected(i);
                String lang = f.language != null ? f.language.toUpperCase(Locale.ROOT) : ("Faixa " + audioCount);
                String codec = prettyMime(f.sampleMimeType);
                String ch = f.channelCount > 0 ? (f.channelCount + "ch") : "";
                String sub = (f.label != null ? f.label + " · " : "") + codec + (ch.isEmpty() ? "" : " " + ch);
                final Tracks.Group fg = g;
                final int fi = i;
                rows.add(new PlayerAdapters.SheetItem("Áudio · " + lang, sub.trim(), sel ? "Ativo" : "", sel, () -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                }));
            }
        }

        int subCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_TEXT) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                if (subCount == 0) {
                    boolean disabled = player.getTrackSelectionParameters().disabledTrackTypes.contains(C.TRACK_TYPE_TEXT);
                    rows.add(new PlayerAdapters.SheetItem("Legendas · Desativadas", "", disabled ? "Ativo" : "", disabled, () -> {
                        TrackSelectionParameters params = player.getTrackSelectionParameters()
                            .buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                            .build();
                        player.setTrackSelectionParameters(params);
                    }));
                }
                subCount++;
                Format f = g.getTrackFormat(i);
                boolean sel = g.isTrackSelected(i);
                String lang = f.language != null ? f.language.toUpperCase(Locale.ROOT) : ("Legenda " + subCount);
                final Tracks.Group fg = g;
                final int fi = i;
                rows.add(new PlayerAdapters.SheetItem("Legendas · " + lang, f.label != null ? f.label : "", sel ? "Ativo" : "", sel, () -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                }));
            }
        }

        List<PlayerAdapters.SheetItem> videoRows = new ArrayList<>();
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                Format f = g.getTrackFormat(i);
                if (f.height <= 0) continue;
                boolean sel = g.isTrackSelected(i);
                String sub = f.frameRate > 0 ? (Math.round(f.frameRate) + " fps") : "";
                final Tracks.Group fg = g;
                final int fi = i;
                videoRows.add(new PlayerAdapters.SheetItem("Vídeo · " + f.width + "x" + f.height, sub, sel ? "Ativo" : "", sel, () -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                }));
            }
        }
        if (videoRows.size() > 1) {
            rows.add(new PlayerAdapters.SheetItem("Vídeo · Automático", "Ajuste dinâmico à rede", "", false, () -> {
                TrackSelectionParameters params = player.getTrackSelectionParameters()
                    .buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                    .build();
                player.setTrackSelectionParameters(params);
            }));
            rows.addAll(videoRows);
        }

        if (rows.isEmpty()) {
            showGlassToast("Sem faixas alternativas neste canal.");
            bumpOsdHide();
            return;
        }

        showGlassSheet("Áudio, Legendas e Qualidade", rows);
    }

    private void showGlassToast(String msg) {
        if (toastPill == null || isInPipModeSafe()) return;
        handler.removeCallbacks(toastHideRunnable);
        toastPill.animate().cancel();
        toastPill.setText(msg);
        toastPill.setAlpha(0f);
        toastPill.setVisibility(View.VISIBLE);
        toastPill.animate().alpha(1f).setDuration(160L).start();
        handler.postDelayed(toastHideRunnable, 2200L);
    }

    private void showGlassSheet(String title, final List<PlayerAdapters.SheetItem> items) {
        if (sheetScrim == null || isInPipModeSafe()) return;
        handler.removeCallbacks(osdHideRunnable);
        txtSheetTitle.setText(title);

        sheetList.setAdapter(new PlayerAdapters.SheetAdapter(this, items));
        sheetList.setOnItemClickListener((parent, view, position, id) -> {
            PlayerAdapters.SheetItem chosen = items.get(position);
            closeGlassSheet();
            if (chosen != null && chosen.action != null) {
                chosen.action.run();
            }
        });

        sheetScrim.setAlpha(0f);
        sheetScrim.setVisibility(View.VISIBLE);
        sheetScrim.animate().alpha(1f).setDuration(180L).start();
        sheetCard.setTranslationY(60f);
        sheetCard.animate().translationY(0f).setDuration(200L).start();
        sheetList.requestFocus();
    }

    private boolean closeGlassSheet() {
        if (sheetScrim == null || sheetScrim.getVisibility() != View.VISIBLE) return false;
        sheetScrim.animate().alpha(0f).setDuration(150L).withEndAction(() -> {
            sheetScrim.setVisibility(View.GONE);
            bumpOsdHide();
        }).start();
        return true;
    }

    private void openDrawer() {
        handler.removeCallbacks(osdHideRunnable);

        if (drawerAdapter == null) {
            drawerAdapter = new PlayerAdapters.DrawerAdapter(this, new PlayerAdapters.DrawerDataSource() {
                @Override public JSONArray getPlaylist() { return playlist; }
                @Override public int getCurrentIndex() { return currentIndex; }
            });
            drawerList.setAdapter(drawerAdapter);
            drawerList.setOnItemClickListener((parent, view, position, id) -> {
                closeDrawer();
                playAtIndex(position);
            });
        } else {
            drawerAdapter.notifyDataSetChanged();
        }

        drawer.setTranslationX(-80f);
        drawer.setAlpha(0f);
        drawer.setVisibility(View.VISIBLE);
        drawer.animate().translationX(0f).alpha(1f).setDuration(190L).start();
        drawerList.setSelection(Math.max(0, currentIndex - 3));
        drawerList.requestFocus();
    }

    private void closeDrawer() {
        if (drawer.getVisibility() != View.VISIBLE) return;
        drawer.animate().translationX(-60f).alpha(0f).setDuration(150L).withEndAction(() -> {
            drawer.setVisibility(View.GONE);
            drawer.setTranslationX(0f);
            drawer.setAlpha(1f);
            showOsd(true);
            btnList.requestFocus();
        }).start();
    }

    private void openInExternalPlayer() {
        if (currentUrl == null || currentUrl.isEmpty()) return;
        if (player != null) {
            player.pause();
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(currentUrl), "video/*");
            JSONObject item = getCurrentItem();
            if (item != null) {
                intent.putExtra("title", item.optString("name", ""));
            }
            startActivity(Intent.createChooser(intent, "Abrir canal com"));
        } catch (Exception e) {
            showGlassToast("Nenhum leitor externo encontrado.");
        }
    }

    private void updateLoadingUi() {
        boolean hasError = statusBox != null && statusBox.getVisibility() == View.VISIBLE;
        boolean osdVisible = osd != null && osd.getVisibility() == View.VISIBLE;

        if (hasError) {
            if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
            if (osdCenterCluster != null) osdCenterCluster.setVisibility(View.INVISIBLE);
            if (osdCenterLoader != null) osdCenterLoader.setVisibility(View.GONE);
            if (txtCenterStatus != null) txtCenterStatus.setVisibility(View.GONE);
            return;
        }

        if (osdCenterCluster != null) osdCenterCluster.setVisibility(View.VISIBLE);

        if (isBuffering && !isInPipModeSafe()) {
            if (osdVisible) {
                if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
                if (btnPlayPause != null) {
                    btnPlayPause.setVisibility(View.INVISIBLE);
                    btnPlayPause.setEnabled(false);
                }
                if (osdCenterLoader != null) osdCenterLoader.setVisibility(View.VISIBLE);
                if (txtCenterStatus != null) {
                    txtCenterStatus.setText(bufferingMessage);
                    txtCenterStatus.setVisibility(bufferingMessage.isEmpty() ? View.GONE : View.VISIBLE);
                }
            } else {
                if (osdCenterLoader != null) osdCenterLoader.setVisibility(View.GONE);
                if (txtCenterStatus != null) txtCenterStatus.setVisibility(View.GONE);
                if (btnPlayPause != null) {
                    btnPlayPause.setVisibility(View.VISIBLE);
                    btnPlayPause.setEnabled(true);
                }
                if (idleSpinner != null) idleSpinner.setVisibility(View.VISIBLE);
            }
        } else {
            if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
            if (osdCenterLoader != null) osdCenterLoader.setVisibility(View.GONE);
            if (txtCenterStatus != null) txtCenterStatus.setVisibility(View.GONE);
            if (btnPlayPause != null) {
                btnPlayPause.setVisibility(View.VISIBLE);
                btnPlayPause.setEnabled(true);
            }
        }
    }

    private void showLoading(String msg) {
        isBuffering = true;
        bufferingMessage = msg != null ? msg : "A carregar...";
        statusBox.setVisibility(View.GONE);
        updateLoadingUi();
    }

    private void showError(String msg) {
        isBuffering = false;
        bufferingMessage = "";
        statusBox.setVisibility(View.VISIBLE);
        statusText.setText(msg);
        errorActions.setVisibility(View.VISIBLE);
        btnErrFmt.setVisibility(isXtream ? View.VISIBLE : View.GONE);
        showOsd(false);
        updateLoadingUi();
        btnRetry.requestFocus();
    }

    private void hideStatus() {
        isBuffering = false;
        bufferingMessage = "";
        statusBox.setVisibility(View.GONE);
        updateLoadingUi();
    }

    private void showOsd(boolean autoHide) {
        if (isInPipModeSafe() || isScreenLocked) return;
        refreshSideRails();
        if (isVodMode) {
            updateVodProgressUi();
            handler.removeCallbacks(vodProgressRunnable);
            handler.postDelayed(vodProgressRunnable, 1000L);
        } else {
            updateEpgUi(getCurrentItem());
        }
        boolean wasHidden = osd.getVisibility() != View.VISIBLE;
        osd.animate().cancel();
        if (wasHidden) {
            osd.setAlpha(0f);
            osd.setVisibility(View.VISIBLE);
            if (osdCenterControls != null) {
                osdCenterControls.animate().cancel();
                osdCenterControls.setScaleX(0.95f);
                osdCenterControls.setScaleY(0.95f);
                osdCenterControls.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(240L)
                    .setInterpolator(new DecelerateInterpolator(1.6f))
                    .start();
            }
            if (osdBottomBar != null) {
                osdBottomBar.animate().cancel();
                osdBottomBar.setTranslationY(24f);
                osdBottomBar.animate()
                    .translationY(0f)
                    .setDuration(240L)
                    .setInterpolator(new DecelerateInterpolator(1.6f))
                    .start();
            }
            if (osdTopBar != null) {
                osdTopBar.animate().cancel();
                osdTopBar.setTranslationY(-16f);
                osdTopBar.animate()
                    .translationY(0f)
                    .setDuration(240L)
                    .setInterpolator(new DecelerateInterpolator(1.6f))
                    .start();
            }
        }
        updateLoadingUi();
        osd.animate()
            .alpha(1f)
            .setDuration(240L)
            .setInterpolator(new DecelerateInterpolator(1.5f))
            .start();
        handler.removeCallbacks(osdHideRunnable);
        if (autoHide) {
            bumpOsdHide();
        }
    }

    private void hideOsdAnimated() {
        handler.removeCallbacks(vodProgressRunnable);
        if (osd.getVisibility() != View.VISIBLE) return;
        osd.animate().cancel();
        if (osdCenterControls != null) {
            osdCenterControls.animate().cancel();
            osdCenterControls.animate()
                .scaleX(0.97f)
                .scaleY(0.97f)
                .setDuration(200L)
                .setInterpolator(new AccelerateInterpolator(1.3f))
                .start();
        }
        osd.animate()
            .alpha(0f)
            .setDuration(220L)
            .setInterpolator(new AccelerateInterpolator(1.3f))
            .withEndAction(() -> {
                osd.setVisibility(View.GONE);
                osd.setAlpha(1f);
                if (osdCenterControls != null) {
                    osdCenterControls.setScaleX(1f);
                    osdCenterControls.setScaleY(1f);
                }
                if (osdBottomBar != null) osdBottomBar.setTranslationY(0f);
                if (osdTopBar != null) osdTopBar.setTranslationY(0f);
                updateLoadingUi();
            })
            .start();
    }

    private void bumpOsdHide() {
        handler.removeCallbacks(osdHideRunnable);
        handler.postDelayed(osdHideRunnable, 4000L);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();

            if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
                handler.postDelayed(this::refreshSideRails, 60L);
                return super.dispatchKeyEvent(event);
            }

            if (isScreenLocked) {
                if (code == KeyEvent.KEYCODE_BACK) {
                    setScreenLocked(false);
                    return true;
                }
                revealUnlockButtonTemporarily();
                return true;
            }

            if (code == KeyEvent.KEYCODE_BACK) {
                if (closeGlassSheet()) {
                    return true;
                }
                if (drawer.getVisibility() == View.VISIBLE) {
                    closeDrawer();
                    return true;
                }
                finishWithResult();
                return true;
            }

            if (drawer.getVisibility() != View.VISIBLE) {
                if (isVodMode) {
                    boolean osdHiddenVod = osd.getVisibility() != View.VISIBLE;
                    if (code == KeyEvent.KEYCODE_MEDIA_REWIND || (osdHiddenVod && code == KeyEvent.KEYCODE_DPAD_LEFT)) {
                        seekVodBy(-10000L);
                        return true;
                    }
                    if (code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || (osdHiddenVod && code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                        seekVodBy(10000L);
                        return true;
                    }
                    if (osdHiddenVod && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN)) {
                        showOsd(true);
                        btnPlayPause.requestFocus();
                        return true;
                    }
                    if (osd.getVisibility() == View.VISIBLE) {
                        bumpOsdHide();
                    }
                    return super.dispatchKeyEvent(event);
                }

                // Atalho comando TV: Tecla 0 ou Last Channel alterna para o Último Canal
                if (code == KeyEvent.KEYCODE_LAST_CHANNEL || code == KeyEvent.KEYCODE_0) {
                    if (previousIndex >= 0 && previousIndex != currentIndex) {
                        switchToPreviousChannel();
                        return true;
                    }
                }

                boolean osdHidden = osd.getVisibility() != View.VISIBLE;

                if (code == KeyEvent.KEYCODE_CHANNEL_UP || code == KeyEvent.KEYCODE_PAGE_UP
                    || (osdHidden && code == KeyEvent.KEYCODE_DPAD_UP)) {
                    zap(1);
                    return true;
                }

                if (code == KeyEvent.KEYCODE_CHANNEL_DOWN || code == KeyEvent.KEYCODE_PAGE_DOWN
                    || (osdHidden && code == KeyEvent.KEYCODE_DPAD_DOWN)) {
                    zap(-1);
                    return true;
                }

                if (osdHidden && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                    showOsd(true);
                    btnPlayPause.requestFocus();
                    return true;
                }

                if (osdHidden && code == KeyEvent.KEYCODE_DPAD_LEFT) {
                    openDrawer();
                    return true;
                }

                if (osdHidden && code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                    showOsd(true);
                    btnOptions.requestFocus();
                    return true;
                }

                if (osd.getVisibility() == View.VISIBLE) {
                    bumpOsdHide();
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void applyImmersiveMode() {
        Window window = getWindow();
        if (window == null) return;
        WindowInsetsControllerCompat controller =
            new WindowInsetsControllerCompat(window, window.getDecorView());
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && !isInPipModeSafe()) {
            applyImmersiveMode();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Em modo Picture-in-Picture o vídeo DEVE continuar a reproduzir!
        if (isInPipModeSafe()) {
            return;
        }
        if (player != null) {
            wasPlayingBeforePause = player.isPlaying();
            if (wasPlayingBeforePause) {
                player.pause();
            }
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Se o utilizador fechar a janela PiP ou sair totalmente, pausar a reprodução
        if (player != null && player.isPlaying()) {
            wasPlayingBeforePause = true;
            player.pause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!isInPipModeSafe()) {
            applyImmersiveMode();
        }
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
        JSONArray favChanges = new JSONArray();
        for (Map.Entry<String, Boolean> entry : toggledFavorites.entrySet()) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", entry.getKey());
                o.put("isFav", entry.getValue());
                favChanges.put(o);
            } catch (Exception e) { Log.w(TAG, "Failed serializing favorite change", e); }
        }

        JSONObject curItem = getCurrentItem();
        Intent data = new Intent();
        data.putExtra("lastIndex", currentIndex);
        data.putExtra("lastChannelId", curItem != null ? curItem.optString("id", "") : "");
        long posMs = player != null ? Math.max(0L, player.getCurrentPosition()) : 0L;
        long rawDur = player != null ? player.getDuration() : C.TIME_UNSET;
        long durMs = (rawDur > 0L && rawDur != C.TIME_UNSET) ? rawDur : 0L;
        data.putExtra("liveFormat", liveFormat);
        data.putExtra("isVod", isVodMode);
        data.putExtra("positionMs", posMs);
        data.putExtra("durationMs", durMs);
        data.putExtra("favoriteChanges", favChanges.toString());
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        cancelPendingTimers();
        handler.removeCallbacks(osdHideRunnable);
        handler.removeCallbacks(gestureHideRunnable);
        handler.removeCallbacks(diagRefreshRunnable);
        handler.removeCallbacks(vodProgressRunnable);
        handler.removeCallbacks(toastHideRunnable);
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        PlayerSession.clear();
        super.onDestroy();
    }
}

package com.vorta.tv;

import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Rational;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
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

    private static final long[] RECONNECT_DELAYS_MS = new long[]{2000L, 4000L, 6000L};
    private static final int[] RESIZE_MODES = new int[]{
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private static final String[] RESIZE_LABELS = new String[]{"Original", "Preencher", "Esticar"};

    private static final int GESTURE_NONE = 0;
    private static final int GESTURE_BRIGHTNESS = 1;
    private static final int GESTURE_VOLUME = 2;

    private ExoPlayer player;
    private PlayerView playerView;

    private LinearLayout diagBox;
    private TextView txtDiag;

    private LinearLayout gesturePill;
    private TextView txtGestureLabel;
    private ProgressBar gestureProgress;

    private LinearLayout statusBox;
    private ProgressBar spinner;
    private TextView statusText;
    private LinearLayout errorActions;
    private Button btnRetry;
    private Button btnErrFmt;
    private Button btnErrVlc;

    private LinearLayout osd;
    private Button btnClose;
    private TextView txtTitle;
    private View txtLivePill;
    private TextView txtSubtitle;
    private Button btnLiveGames;
    private Button btnPip;
    private Button btnFav;
    private View tapZone;

    private LinearLayout epgBox;
    private TextView txtEpgNow;
    private TextView txtEpgNext;
    private ProgressBar epgProgress;

    private Button btnPrev;
    private Button btnPlayPause;
    private Button btnNext;
    private Button btnLast;
    private Button btnList;
    private Button btnOptions;

    private LinearLayout drawer;
    private Button btnDrawerClose;
    private ListView drawerList;
    private BaseAdapter drawerAdapter = null;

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
    private boolean supportsPip = false;
    private boolean hasFfmpegDecoder = false;
    private boolean wasPlayingBeforePause = false;
    private boolean diagVisible = false;
    private HlsMediaSource.Factory hlsMediaSourceFactory;
    private DefaultMediaSourceFactory defaultMediaSourceFactory;

    private AudioManager audioManager;
    private int touchSlop = 24;
    private float touchDownX = 0f;
    private float touchDownY = 0f;
    private int gestureMode = GESTURE_NONE;
    private float initialBrightness = 0.5f;
    private int initialVolume = 0;
    private int maxVolume = 15;

    private int playToken = 0;
    private int reconnectAttempt = 0;
    private String streamTechInfo = "";

    private final Map<String, Boolean> toggledFavorites = new HashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());

    private final Runnable osdHideRunnable = () -> {
        if (drawer.getVisibility() != View.VISIBLE && statusBox.getVisibility() != View.VISIBLE) {
            osd.setVisibility(View.GONE);
        }
    };

    private final Runnable gestureHideRunnable = () -> {
        if (gesturePill != null) {
            gesturePill.setVisibility(View.GONE);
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

    private Runnable pendingZapRunnable = null;
    private Runnable pendingReconnectRunnable = null;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_exo_player);
        applyImmersiveMode();

        playlist = PlayerSession.playlist != null ? PlayerSession.playlist : new JSONArray();
        liveMatches = PlayerSession.liveMatches != null ? PlayerSession.liveMatches : new JSONArray();
        currentIndex = Math.max(0, Math.min(PlayerSession.startIndex, Math.max(0, playlist.length() - 1)));
        isXtream = PlayerSession.isXtream;
        liveFormat = PlayerSession.liveFormat != null ? PlayerSession.liveFormat : "m3u8";
        isTvDevice = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        supportsPip = !isTvDevice
            && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        hasFfmpegDecoder = detectFfmpegDecoder();

        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (audioManager != null) {
            maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        }
        touchSlop = Math.max(16, ViewConfiguration.get(this).getScaledTouchSlop());

        bindViews();
        initExoPlayer();
        bindEvents();

        if (playlist.length() == 0) {
            Toast.makeText(this, "Lista vazia.", Toast.LENGTH_SHORT).show();
            finishWithResult();
            return;
        }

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

        statusBox = findViewById(R.id.exo_status_box);
        spinner = findViewById(R.id.exo_spinner);
        statusText = findViewById(R.id.exo_status_text);
        errorActions = findViewById(R.id.exo_error_actions);
        btnRetry = findViewById(R.id.btn_exo_retry);
        btnErrFmt = findViewById(R.id.btn_exo_err_fmt);
        btnErrVlc = findViewById(R.id.btn_exo_err_vlc);

        osd = findViewById(R.id.exo_osd);
        btnClose = findViewById(R.id.btn_exo_close);
        txtTitle = findViewById(R.id.txt_exo_title);
        txtLivePill = findViewById(R.id.txt_exo_live_pill);
        txtSubtitle = findViewById(R.id.txt_exo_subtitle);
        btnLiveGames = findViewById(R.id.btn_exo_live_games);
        btnPip = findViewById(R.id.btn_exo_pip);
        btnFav = findViewById(R.id.btn_exo_fav);
        tapZone = findViewById(R.id.exo_tap_zone);

        epgBox = findViewById(R.id.exo_epg_box);
        txtEpgNow = findViewById(R.id.txt_exo_epg_now);
        txtEpgNext = findViewById(R.id.txt_exo_epg_next);
        epgProgress = findViewById(R.id.exo_epg_progress);

        btnPrev = findViewById(R.id.btn_exo_prev);
        btnPlayPause = findViewById(R.id.btn_exo_playpause);
        btnNext = findViewById(R.id.btn_exo_next);
        btnLast = findViewById(R.id.btn_exo_last);
        btnList = findViewById(R.id.btn_exo_list);
        btnOptions = findViewById(R.id.btn_exo_options);

        drawer = findViewById(R.id.exo_drawer);
        btnDrawerClose = findViewById(R.id.btn_exo_drawer_close);
        drawerList = findViewById(R.id.exo_drawer_list);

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
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent("VLC/3.0.20 (Linux; Android; VORTA)")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(15000);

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
                    btnPlayPause.setText(player.isPlaying() ? "Pausa" : "Retomar");
                    if (!isInPipModeSafe()) bumpOsdHide();
                } else if (playbackState == Player.STATE_ENDED) {
                    btnPlayPause.setText("Retomar");
                    if (!isInPipModeSafe()) showOsd(false);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                btnPlayPause.setText(isPlaying ? "Pausa" : "Retomar");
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
            osd.setVisibility(View.GONE);
            handler.removeCallbacks(osdHideRunnable);
        } else {
            showOsd(true);
        }
    }

    private float readCurrentBrightness() {
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        if (lp.screenBrightness >= 0f && lp.screenBrightness <= 1f) {
            return lp.screenBrightness;
        }
        try {
            int sys = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
            return Math.max(0.05f, Math.min(1f, sys / 255f));
        } catch (Exception ignored) {
            return 0.5f;
        }
    }

    private void showGestureFeedback(String label, int percent) {
        int clamped = Math.max(0, Math.min(100, percent));
        txtGestureLabel.setText(label + "  " + clamped + "%");
        gestureProgress.setProgress(clamped);
        gesturePill.setVisibility(View.VISIBLE);
        handler.removeCallbacks(gestureHideRunnable);
    }

    private void bindEvents() {
        if (isTvDevice) {
            View.OnClickListener toggleOsdClick = v -> toggleOsdVisibility();
            playerView.setOnClickListener(toggleOsdClick);
            tapZone.setOnClickListener(toggleOsdClick);
        } else {
            // Toque simples alterna OSD; deslizar vertical à esquerda ajusta Brilho, à direita ajusta Volume
            View.OnTouchListener surfaceGestureListener = (v, event) -> {
                if (isInPipModeSafe()) return false;
                if (drawer.getVisibility() == View.VISIBLE) {
                    if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                        closeDrawer();
                    }
                    return true;
                }

                int viewW = Math.max(1, v.getWidth());
                int viewH = Math.max(1, v.getHeight());

                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        touchDownX = event.getX();
                        touchDownY = event.getY();
                        gestureMode = GESTURE_NONE;
                        initialBrightness = readCurrentBrightness();
                        if (audioManager != null) {
                            maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                            initialVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                        }
                        return true;

                    case MotionEvent.ACTION_MOVE: {
                        float dx = event.getX() - touchDownX;
                        float dy = event.getY() - touchDownY;

                        if (gestureMode == GESTURE_NONE) {
                            // Ignorar margens extremas (gestos de sistema Android)
                            float rawY = event.getRawY();
                            DisplayMetrics dm = getResources().getDisplayMetrics();
                            boolean inEdgeZone = rawY < dm.heightPixels * 0.08f || rawY > dm.heightPixels * 0.92f;
                            if (!inEdgeZone && Math.abs(dy) > touchSlop && Math.abs(dy) > Math.abs(dx) * 1.25f) {
                                if (touchDownX < viewW * 0.48f) {
                                    gestureMode = GESTURE_BRIGHTNESS;
                                } else if (touchDownX > viewW * 0.52f) {
                                    gestureMode = GESTURE_VOLUME;
                                }
                            }
                        }

                        if (gestureMode == GESTURE_BRIGHTNESS) {
                            float delta = -dy / (viewH * 0.65f);
                            float nextB = Math.max(0.02f, Math.min(1.0f, initialBrightness + delta));
                            WindowManager.LayoutParams lp = getWindow().getAttributes();
                            lp.screenBrightness = nextB;
                            getWindow().setAttributes(lp);
                            showGestureFeedback("☀ Brilho", Math.round(nextB * 100f));
                            return true;
                        }

                        if (gestureMode == GESTURE_VOLUME && audioManager != null) {
                            float delta = -dy / (viewH * 0.65f);
                            int nextVol = Math.max(0, Math.min(maxVolume, Math.round(initialVolume + delta * maxVolume)));
                            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0);
                            int pct = Math.round((nextVol * 100f) / maxVolume);
                            showGestureFeedback(nextVol == 0 ? "🔇 Sem som" : "🔊 Volume", pct);
                            return true;
                        }
                        return true;
                    }

                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (gestureMode != GESTURE_NONE) {
                            gestureMode = GESTURE_NONE;
                            handler.removeCallbacks(gestureHideRunnable);
                            handler.postDelayed(gestureHideRunnable, 750L);
                        } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                            float dx = Math.abs(event.getX() - touchDownX);
                            float dy = Math.abs(event.getY() - touchDownY);
                            if (dx < touchSlop && dy < touchSlop) {
                                toggleOsdVisibility();
                            }
                        }
                        return true;
                }
                return false;
            };

            playerView.setOnTouchListener(surfaceGestureListener);
            tapZone.setOnTouchListener(surfaceGestureListener);
        }

        btnClose.setOnClickListener(v -> finishWithResult());
        btnPrev.setOnClickListener(v -> zap(-1));
        btnNext.setOnClickListener(v -> zap(1));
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
            handler.removeCallbacks(osdHideRunnable);
            handler.removeCallbacks(diagRefreshRunnable);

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
            Toast.makeText(this, "PiP indisponível neste dispositivo.", Toast.LENGTH_SHORT).show();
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
            statusBox.setVisibility(View.GONE);
            handler.removeCallbacks(osdHideRunnable);
            handler.removeCallbacks(diagRefreshRunnable);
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
            Toast.makeText(this, "Sem canal anterior nesta sessão.", Toast.LENGTH_SHORT).show();
        }
    }

    private void openLiveGamesDialog() {
        if (liveMatches == null || liveMatches.length() == 0) {
            Toast.makeText(this, "Sem outros jogos a decorrer agora.", Toast.LENGTH_SHORT).show();
            bumpOsdHide();
            return;
        }

        JSONObject curItem = getCurrentItem();
        String curId = curItem != null ? curItem.optString("id", "") : "";

        final int count = liveMatches.length();
        final String[] labels = new String[count];
        for (int i = 0; i < count; i++) {
            JSONObject gm = liveMatches.optJSONObject(i);
            if (gm == null) {
                labels[i] = "Jogo " + (i + 1);
                continue;
            }
            String title = gm.optString("title", "Jogo");
            String score = gm.optString("score", "");
            String clock = gm.optString("clock", "");
            String chName = gm.optString("channelName", "");
            String chId = gm.optString("channelId", "");

            StringBuilder sb = new StringBuilder();
            if (!curId.isEmpty() && curId.equals(chId)) sb.append("▶ ");
            sb.append(title);
            if (!score.isEmpty()) sb.append("  (").append(score).append(")");
            if (!clock.isEmpty()) sb.append(" · ").append(clock);
            if (!chName.isEmpty()) sb.append("\n   ").append(chName);
            labels[i] = sb.toString();
        }

        new AlertDialog.Builder(this)
            .setTitle("Jogos a Dar Agora")
            .setItems(labels, (dialog, which) -> jumpToLiveMatch(liveMatches.optJSONObject(which)))
            .setOnCancelListener(d -> bumpOsdHide())
            .show();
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
            Toast.makeText(this, "Não foi possível abrir o canal do jogo.", Toast.LENGTH_SHORT).show();
        }
    }

    private void switchXtreamFormat() {
        if (!isXtream) return;
        liveFormat = "m3u8".equalsIgnoreCase(liveFormat) ? "ts" : "m3u8";
        PlayerSession.liveFormat = liveFormat;
        Toast.makeText(this, "Stream alterado para " + liveFormat.toUpperCase(Locale.ROOT), Toast.LENGTH_SHORT).show();
        playAtIndex(currentIndex);
    }

    private void toggleDiagnosticsHud() {
        diagVisible = !diagVisible;
        handler.removeCallbacks(diagRefreshRunnable);
        if (diagVisible) {
            diagBox.setVisibility(View.VISIBLE);
            handler.post(diagRefreshRunnable);
        } else {
            diagBox.setVisibility(View.GONE);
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
        final List<String> items = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();

        items.add("Áudio, Legendas e Qualidade");
        actions.add(this::openTrackSelectorDialog);

        items.add("Ajuste de Ecrã: " + RESIZE_LABELS[aspectIdx]);
        actions.add(() -> {
            aspectIdx = (aspectIdx + 1) % RESIZE_MODES.length;
            playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
            Toast.makeText(this, "Ecrã: " + RESIZE_LABELS[aspectIdx], Toast.LENGTH_SHORT).show();
            bumpOsdHide();
        });

        if (isXtream) {
            String nextFmt = "m3u8".equalsIgnoreCase(liveFormat) ? "TS" : "HLS";
            items.add("Alternar protocolo (atual: " + ("ts".equalsIgnoreCase(liveFormat) ? "TS" : "HLS") + " → " + nextFmt + ")");
            actions.add(this::switchXtreamFormat);
        }

        if (supportsPip) {
            items.add("Janela Flutuante (Picture-in-Picture)");
            actions.add(this::enterPipMode);
        }

        if (!isTvDevice) {
            items.add(isLandscapeLocked ? "Orientação: Automática" : "Orientação: Bloquear Horizontal");
            actions.add(() -> {
                isLandscapeLocked = !isLandscapeLocked;
                setRequestedOrientation(
                    isLandscapeLocked
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                );
                bumpOsdHide();
            });
        }

        items.add(diagVisible ? "Diagnóstico de Stream: Ocultar" : "Diagnóstico de Stream: Mostrar");
        actions.add(this::toggleDiagnosticsHud);

        items.add("Abrir no VLC / Leitor Externo");
        actions.add(this::openInExternalPlayer);

        new AlertDialog.Builder(this)
            .setTitle("Opções VORTA")
            .setItems(items.toArray(new String[0]), (dialog, which) -> actions.get(which).run())
            .setOnCancelListener(d -> bumpOsdHide())
            .show();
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

        txtTitle.setText(item.optString("name", "Canal"));
        txtLivePill.setVisibility(View.VISIBLE);
        updateSubtitleText();
        updateEpgUi(item);
        updateFavButton(item);

        boolean multi = playlist.length() > 1;
        btnPrev.setVisibility(multi ? View.VISIBLE : View.GONE);
        btnNext.setVisibility(multi ? View.VISIBLE : View.GONE);
        btnList.setVisibility(multi ? View.VISIBLE : View.GONE);
        btnLast.setVisibility(previousIndex >= 0 && previousIndex != currentIndex ? View.VISIBLE : View.GONE);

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
            prepareAndPlayUrl(currentUrl);
        };
        handler.postDelayed(pendingZapRunnable, 90L);
    }

    private void prepareAndPlayUrl(String url) {
        if (player == null || url == null || url.trim().isEmpty()) return;
        MediaItem mediaItem = new MediaItem.Builder().setUri(Uri.parse(url)).build();
        String lower = url.toLowerCase(Locale.ROOT);
        boolean isHls = lower.contains(".m3u8") || lower.contains("output=m3u8");
        if (isHls && hlsMediaSourceFactory != null) {
            MediaSource hlsSource = hlsMediaSourceFactory.createMediaSource(mediaItem);
            player.setMediaSource(hlsSource);
        } else {
            player.setMediaItem(mediaItem);
        }
        player.prepare();
        player.play();
    }

    private void updateEpgUi(JSONObject item) {
        if (item == null) {
            epgBox.setVisibility(View.GONE);
            return;
        }
        String nowTitle = item.optString("epgNow", "");
        String nextTitle = item.optString("epgNext", "");
        long startMs = item.optLong("epgStartMs", 0L);
        long endMs = item.optLong("epgEndMs", 0L);

        if (nowTitle.isEmpty()) {
            epgBox.setVisibility(View.GONE);
            return;
        }

        epgBox.setVisibility(View.VISIBLE);
        txtEpgNow.setText(nowTitle);
        txtEpgNext.setText(nextTitle.isEmpty() ? "" : ("A seguir: " + nextTitle));

        int pct = 0;
        long now = System.currentTimeMillis();
        if (endMs > startMs && now >= startMs) {
            pct = (int) Math.max(0, Math.min(100, ((now - startMs) * 100L) / (endMs - startMs)));
        }
        epgProgress.setProgress(pct);
    }

    private void zap(int delta) {
        if (playlist.length() <= 1) return;
        playAtIndex(currentIndex + delta);
    }

    private void handlePlaybackError(PlaybackException error) {
        final int token = playToken;
        if (reconnectAttempt < RECONNECT_DELAYS_MS.length) {
            long delay = RECONNECT_DELAYS_MS[reconnectAttempt];
            reconnectAttempt++;
            if (!isInPipModeSafe()) {
                showLoading("Sinal instável. A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");
            }

            if (player != null) {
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
        updateSubtitleText();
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

    private void updateSubtitleText() {
        String engine = hasFfmpegDecoder ? "Media3 + FFmpeg" : "Media3";
        String base = "Canal " + (currentIndex + 1) + "/" + playlist.length();
        if (!streamTechInfo.isEmpty()) {
            txtSubtitle.setText(base + "  ·  " + streamTechInfo);
        } else {
            txtSubtitle.setText(base + "  ·  " + engine);
        }
    }

    private void updateFavButton(JSONObject item) {
        if (item == null) return;
        String id = item.optString("id", "");
        boolean isFav = toggledFavorites.containsKey(id)
            ? Boolean.TRUE.equals(toggledFavorites.get(id))
            : item.optBoolean("isFav", false);
        btnFav.setText(isFav ? "★" : "☆");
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
        btnFav.setText(next ? "★" : "☆");
        Toast.makeText(this, next ? "Adicionado aos favoritos." : "Removido dos favoritos.", Toast.LENGTH_SHORT).show();
        bumpOsdHide();
    }

    private void openTrackSelectorDialog() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();

        final List<String> labels = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();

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
                String lbl = (sel ? "● " : "   ") + "[Áudio] " + lang
                    + (f.label != null ? " - " + f.label : "")
                    + (!codec.isEmpty() ? " (" + codec + (ch.isEmpty() ? "" : " " + ch) + ")" : "");
                final Tracks.Group fg = g;
                final int fi = i;
                labels.add(lbl);
                actions.add(() -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                });
            }
        }

        int subCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_TEXT) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                if (subCount == 0) {
                    boolean disabled = player.getTrackSelectionParameters().disabledTrackTypes.contains(C.TRACK_TYPE_TEXT);
                    labels.add((disabled ? "● " : "   ") + "[Legendas] Desativadas");
                    actions.add(() -> {
                        TrackSelectionParameters params = player.getTrackSelectionParameters()
                            .buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                            .build();
                        player.setTrackSelectionParameters(params);
                    });
                }
                subCount++;
                Format f = g.getTrackFormat(i);
                boolean sel = g.isTrackSelected(i);
                String lang = f.language != null ? f.language.toUpperCase(Locale.ROOT) : ("Legenda " + subCount);
                String lbl = (sel ? "● " : "   ") + "[Legendas] " + lang + (f.label != null ? " - " + f.label : "");
                final Tracks.Group fg = g;
                final int fi = i;
                labels.add(lbl);
                actions.add(() -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                });
            }
        }

        List<String> videoLabels = new ArrayList<>();
        List<Runnable> videoActions = new ArrayList<>();
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                Format f = g.getTrackFormat(i);
                if (f.height <= 0) continue;
                boolean sel = g.isTrackSelected(i);
                String lbl = (sel ? "● " : "   ") + "[Vídeo] " + f.width + "x" + f.height
                    + (f.frameRate > 0 ? " " + Math.round(f.frameRate) + "fps" : "");
                final Tracks.Group fg = g;
                final int fi = i;
                videoLabels.add(lbl);
                videoActions.add(() -> {
                    TrackSelectionParameters params = player.getTrackSelectionParameters()
                        .buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                        .addOverride(new TrackSelectionOverride(fg.getMediaTrackGroup(), fi))
                        .build();
                    player.setTrackSelectionParameters(params);
                });
            }
        }
        if (videoLabels.size() > 1) {
            labels.add("   [Vídeo] Automático");
            actions.add(() -> {
                TrackSelectionParameters params = player.getTrackSelectionParameters()
                    .buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                    .build();
                player.setTrackSelectionParameters(params);
            });
            labels.addAll(videoLabels);
            actions.addAll(videoActions);
        }

        if (labels.isEmpty()) {
            Toast.makeText(this, "Sem faixas alternativas neste canal.", Toast.LENGTH_SHORT).show();
            bumpOsdHide();
            return;
        }

        new AlertDialog.Builder(this)
            .setTitle("Áudio, Legendas e Qualidade")
            .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                actions.get(which).run();
                bumpOsdHide();
            })
            .setOnCancelListener(d -> bumpOsdHide())
            .show();
    }

    private void openDrawer() {
        handler.removeCallbacks(osdHideRunnable);

        if (drawerAdapter == null) {
            final LayoutInflater inflater = LayoutInflater.from(this);
            final int colorActive = Color.parseColor("#38BDF8");
            final int colorNormal = Color.parseColor("#F8FAFC");
            final int bgActive = Color.parseColor("#332563EB");

            drawerAdapter = new BaseAdapter() {
                @Override
                public int getCount() {
                    return playlist != null ? playlist.length() : 0;
                }

                @Override
                public Object getItem(int position) {
                    return playlist != null ? playlist.optJSONObject(position) : null;
                }

                @Override
                public long getItemId(int position) {
                    return position;
                }

                @Override
                public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
                    TextView tv;
                    if (convertView instanceof TextView) {
                        tv = (TextView) convertView;
                    } else {
                        tv = (TextView) inflater.inflate(android.R.layout.simple_list_item_1, parent, false);
                        tv.setTextSize(13.5f);
                        tv.setSingleLine(true);
                    }

                    JSONObject obj = playlist != null ? playlist.optJSONObject(position) : null;
                    String title = obj != null ? obj.optString("name", "Canal") : "Canal";
                    String epg = obj != null ? obj.optString("epgNow", "") : "";
                    tv.setText((position + 1) + ". " + title + (epg.isEmpty() ? "" : "  ·  " + epg));
                    boolean isCurrent = position == currentIndex;
                    tv.setTextColor(isCurrent ? colorActive : colorNormal);
                    tv.setBackgroundColor(isCurrent ? bgActive : Color.TRANSPARENT);
                    return tv;
                }
            };

            drawerList.setAdapter(drawerAdapter);
            drawerList.setOnItemClickListener((parent, view, position, id) -> {
                closeDrawer();
                playAtIndex(position);
            });
        } else {
            drawerAdapter.notifyDataSetChanged();
        }

        drawer.setVisibility(View.VISIBLE);
        drawerList.setSelection(Math.max(0, currentIndex - 3));
        drawerList.requestFocus();
    }

    private void closeDrawer() {
        if (drawer.getVisibility() != View.VISIBLE) return;
        drawer.setVisibility(View.GONE);
        showOsd(true);
        btnList.requestFocus();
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
            Toast.makeText(this, "Nenhum leitor externo encontrado.", Toast.LENGTH_SHORT).show();
        }
    }

    private void showLoading(String msg) {
        statusBox.setVisibility(View.VISIBLE);
        spinner.setVisibility(View.VISIBLE);
        errorActions.setVisibility(View.GONE);
        statusText.setText(msg);
    }

    private void showError(String msg) {
        statusBox.setVisibility(View.VISIBLE);
        spinner.setVisibility(View.GONE);
        statusText.setText(msg);
        errorActions.setVisibility(View.VISIBLE);
        btnErrFmt.setVisibility(isXtream ? View.VISIBLE : View.GONE);
        showOsd(false);
        btnRetry.requestFocus();
    }

    private void hideStatus() {
        statusBox.setVisibility(View.GONE);
    }

    private void showOsd(boolean autoHide) {
        if (isInPipModeSafe()) return;
        updateEpgUi(getCurrentItem());
        osd.setVisibility(View.VISIBLE);
        handler.removeCallbacks(osdHideRunnable);
        if (autoHide) {
            bumpOsdHide();
        }
    }

    private void bumpOsdHide() {
        handler.removeCallbacks(osdHideRunnable);
        handler.postDelayed(osdHideRunnable, 4000L);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();

            if (code == KeyEvent.KEYCODE_BACK) {
                if (drawer.getVisibility() == View.VISIBLE) {
                    closeDrawer();
                    return true;
                }
                finishWithResult();
                return true;
            }

            if (drawer.getVisibility() != View.VISIBLE) {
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
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        );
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
            } catch (Exception ignored) {}
        }

        JSONObject curItem = getCurrentItem();
        Intent data = new Intent();
        data.putExtra("lastIndex", currentIndex);
        data.putExtra("lastChannelId", curItem != null ? curItem.optString("id", "") : "");
        data.putExtra("liveFormat", liveFormat);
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
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        PlayerSession.playlist = new JSONArray();
        PlayerSession.liveMatches = new JSONArray();
        super.onDestroy();
    }
}

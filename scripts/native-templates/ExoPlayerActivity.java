package com.vorta.tv;

import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.util.DisplayMetrics;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.LayoutInflater;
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

    private ExoPlayer player;
    private PlayerView playerView;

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
    private Button btnFav;
    private View tapZone;

    private LinearLayout epgBox;
    private TextView txtEpgNow;
    private TextView txtEpgNext;
    private ProgressBar epgProgress;

    private Button btnPrev;
    private Button btnPlayPause;
    private Button btnNext;
    private Button btnList;
    private Button btnOptions;

    private LinearLayout drawer;
    private Button btnDrawerClose;
    private ListView drawerList;
    private BaseAdapter drawerAdapter = null;

    private JSONArray playlist = new JSONArray();
    private int currentIndex = 0;
    private boolean isXtream = false;
    private String liveFormat = "m3u8";
    private String currentUrl = "";
    private int aspectIdx = 0;
    private boolean isLandscapeLocked = false;
    private boolean isTvDevice = false;
    private boolean hasFfmpegDecoder = false;
    private boolean wasPlayingBeforePause = false;
    private HlsMediaSource.Factory hlsMediaSourceFactory;
    private DefaultMediaSourceFactory defaultMediaSourceFactory;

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

    private Runnable pendingZapRunnable = null;
    private Runnable pendingReconnectRunnable = null;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_exo_player);
        applyImmersiveMode();

        playlist = PlayerSession.playlist != null ? PlayerSession.playlist : new JSONArray();
        currentIndex = Math.max(0, Math.min(PlayerSession.startIndex, Math.max(0, playlist.length() - 1)));
        isXtream = PlayerSession.isXtream;
        liveFormat = PlayerSession.liveFormat != null ? PlayerSession.liveFormat : "m3u8";
        isTvDevice = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        hasFfmpegDecoder = detectFfmpegDecoder();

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

    private void bindViews() {
        playerView = findViewById(R.id.exo_player_view);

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
        btnFav = findViewById(R.id.btn_exo_fav);
        tapZone = findViewById(R.id.exo_tap_zone);

        epgBox = findViewById(R.id.exo_epg_box);
        txtEpgNow = findViewById(R.id.txt_exo_epg_now);
        txtEpgNext = findViewById(R.id.txt_exo_epg_next);
        epgProgress = findViewById(R.id.exo_epg_progress);

        btnPrev = findViewById(R.id.btn_exo_prev);
        btnPlayPause = findViewById(R.id.btn_exo_playpause);
        btnNext = findViewById(R.id.btn_exo_next);
        btnList = findViewById(R.id.btn_exo_list);
        btnOptions = findViewById(R.id.btn_exo_options);

        drawer = findViewById(R.id.exo_drawer);
        btnDrawerClose = findViewById(R.id.btn_exo_drawer_close);
        drawerList = findViewById(R.id.exo_drawer_list);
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
                    showLoading("A carregar buffer...");
                } else if (playbackState == Player.STATE_READY) {
                    reconnectAttempt = 0;
                    hideStatus();
                    btnPlayPause.setText(player.isPlaying() ? "Pausa" : "Retomar");
                    bumpOsdHide();
                } else if (playbackState == Player.STATE_ENDED) {
                    btnPlayPause.setText("Retomar");
                    showOsd(false);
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

    private void bindEvents() {
        View.OnClickListener toggleOsdClick = v -> {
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
        };

        playerView.setOnClickListener(toggleOsdClick);
        tapZone.setOnClickListener(toggleOsdClick);

        btnClose.setOnClickListener(v -> finishWithResult());
        btnPrev.setOnClickListener(v -> zap(-1));
        btnNext.setOnClickListener(v -> zap(1));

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

    private void switchXtreamFormat() {
        if (!isXtream) return;
        liveFormat = "m3u8".equalsIgnoreCase(liveFormat) ? "ts" : "m3u8";
        PlayerSession.liveFormat = liveFormat;
        Toast.makeText(this, "Stream alterado para " + liveFormat.toUpperCase(Locale.ROOT), Toast.LENGTH_SHORT).show();
        playAtIndex(currentIndex);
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

        // Encerrar imediatamente o socket anterior antes de abrir o novo canal
        player.stop();
        player.clearMediaItems();

        showLoading("A sintonizar canal...");
        showOsd(true);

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
            showLoading("Sinal instável. A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");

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

        showError("Sem sinal (" + error.getErrorCodeName() + ").");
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
        if (hasFocus) {
            applyImmersiveMode();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (player != null) {
            wasPlayingBeforePause = player.isPlaying();
            if (wasPlayingBeforePause) {
                player.pause();
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveMode();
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

        Intent data = new Intent();
        data.putExtra("lastIndex", currentIndex);
        data.putExtra("liveFormat", liveFormat);
        data.putExtra("favoriteChanges", favChanges.toString());
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        cancelPendingTimers();
        handler.removeCallbacks(osdHideRunnable);
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        PlayerSession.playlist = new JSONArray();
        super.onDestroy();
    }
}

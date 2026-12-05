package com.iptvplayer.app;

import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.SeekBar;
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
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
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
    private TextView txtSubtitle;
    private TextView txtBadge;
    private Button btnFav;
    private View tapZone;

    private LinearLayout seekRow;
    private TextView txtPos;
    private SeekBar seekBar;
    private TextView txtDur;

    private Button btnPrev;
    private Button btnPlayPause;
    private Button btnNext;
    private Button btnList;
    private Button btnTracks;
    private Button btnAspect;
    private Button btnFmt;
    private Button btnRotate;
    private Button btnVlc;

    private LinearLayout drawer;
    private Button btnDrawerClose;
    private ListView drawerList;

    private JSONArray playlist = new JSONArray();
    private int currentIndex = 0;
    private boolean isXtream = false;
    private String liveFormat = "m3u8";
    private String currentUrl = "";
    private String currentSection = "live";
    private int aspectIdx = 0;
    private boolean isLandscapeLocked = false;
    private boolean hasFfmpegDecoder = false;
    private boolean isSeeking = false;
    private boolean hasAppliedInitialResume = false;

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

    private final Runnable progressRunnable = new Runnable() {
        @Override
        public void run() {
            updateSeekProgress();
            handler.postDelayed(this, 1000L);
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
        txtSubtitle = findViewById(R.id.txt_exo_subtitle);
        txtBadge = findViewById(R.id.txt_exo_badge);
        btnFav = findViewById(R.id.btn_exo_fav);
        tapZone = findViewById(R.id.exo_tap_zone);

        seekRow = findViewById(R.id.exo_seek_row);
        txtPos = findViewById(R.id.txt_exo_pos);
        seekBar = findViewById(R.id.exo_seekbar);
        txtDur = findViewById(R.id.txt_exo_dur);

        btnPrev = findViewById(R.id.btn_exo_prev);
        btnPlayPause = findViewById(R.id.btn_exo_playpause);
        btnNext = findViewById(R.id.btn_exo_next);
        btnList = findViewById(R.id.btn_exo_list);
        btnTracks = findViewById(R.id.btn_exo_tracks);
        btnAspect = findViewById(R.id.btn_exo_aspect);
        btnFmt = findViewById(R.id.btn_exo_fmt);
        btnRotate = findViewById(R.id.btn_exo_rotate);
        btnVlc = findViewById(R.id.btn_exo_vlc);

        drawer = findViewById(R.id.exo_drawer);
        btnDrawerClose = findViewById(R.id.btn_exo_drawer_close);
        drawerList = findViewById(R.id.exo_drawer_list);

        txtBadge.setText(hasFfmpegDecoder ? "Media3 + FFmpeg" : "Media3");

        boolean isTv = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        if (isTv) {
            btnRotate.setVisibility(View.GONE);
        }
    }

    private void initExoPlayer() {
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent("VLC/3.0.20 (Linux; Android; Media3)")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(15000);

        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpFactory);

        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
            .setTsExtractorFlags(
                DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                    | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
            );

        DefaultMediaSourceFactory mediaSourceFactory =
            new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory);

        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true);

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(15000, 50000, 1500, 3000)
            .build();

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();

        player = new ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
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
                    btnPlayPause.setText(player.isPlaying() ? "Pausa" : "Reproduzir");
                    applyPendingResumeIfNeeded();
                    bumpOsdHide();
                } else if (playbackState == Player.STATE_ENDED) {
                    btnPlayPause.setText("Reproduzir");
                    showOsd(false);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                btnPlayPause.setText(isPlaying ? "Pausa" : "Reproduzir");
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

        btnTracks.setOnClickListener(v -> {
            handler.removeCallbacks(osdHideRunnable);
            openTrackSelectorDialog();
        });

        btnAspect.setOnClickListener(v -> {
            aspectIdx = (aspectIdx + 1) % RESIZE_MODES.length;
            playerView.setResizeMode(RESIZE_MODES[aspectIdx]);
            btnAspect.setText(RESIZE_LABELS[aspectIdx]);
            bumpOsdHide();
        });

        btnFav.setOnClickListener(v -> toggleCurrentFavorite());

        View.OnClickListener switchFormatClick = v -> {
            if (!isXtream || !"live".equals(currentSection)) return;
            liveFormat = "m3u8".equalsIgnoreCase(liveFormat) ? "ts" : "m3u8";
            PlayerSession.liveFormat = liveFormat;
            updateFormatButtons();
            Toast.makeText(this, "Formato alterado para " + liveFormat.toUpperCase(Locale.ROOT), Toast.LENGTH_SHORT).show();
            playAtIndex(currentIndex);
        };
        btnFmt.setOnClickListener(switchFormatClick);
        btnErrFmt.setOnClickListener(switchFormatClick);

        btnRotate.setOnClickListener(v -> {
            isLandscapeLocked = !isLandscapeLocked;
            setRequestedOrientation(
                isLandscapeLocked
                    ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            );
            bumpOsdHide();
        });

        View.OnClickListener openVlcClick = v -> openInExternalPlayer();
        btnVlc.setOnClickListener(openVlcClick);
        btnErrVlc.setOnClickListener(openVlcClick);

        btnRetry.setOnClickListener(v -> playAtIndex(currentIndex));

        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (fromUser) {
                    txtPos.setText(formatMs(progress * 1000L));
                    bumpOsdHide();
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar sb) {
                isSeeking = true;
                handler.removeCallbacks(osdHideRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                isSeeking = false;
                if (player != null) {
                    player.seekTo(sb.getProgress() * 1000L);
                }
                bumpOsdHide();
            }
        });
    }

    private JSONObject getCurrentItem() {
        return playlist.optJSONObject(currentIndex);
    }

    private String resolveUrlForItem(JSONObject item) {
        if (item == null) return "";
        if (isXtream && "live".equals(item.optString("section", "live"))) {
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
        hasAppliedInitialResume = false;
        cancelPendingTimers();

        currentSection = item.optString("section", "live");
        currentUrl = resolveUrlForItem(item);

        txtTitle.setText(item.optString("name", "Canal"));
        updateSubtitleText();
        updateFavButton(item);
        updateFormatButtons();

        boolean multi = playlist.length() > 1;
        btnPrev.setVisibility(multi ? View.VISIBLE : View.GONE);
        btnNext.setVisibility(multi ? View.VISIBLE : View.GONE);
        btnList.setVisibility(multi ? View.VISIBLE : View.GONE);
        seekRow.setVisibility("live".equals(currentSection) ? View.GONE : View.VISIBLE);

        // Encerrar imediatamente o socket anterior antes de abrir o novo canal (evita erro 403/458)
        player.stop();
        player.clearMediaItems();

        showLoading("A ligar ao stream...");
        showOsd(true);

        pendingZapRunnable = () -> {
            if (token != playToken || player == null) return;
            if (currentUrl == null || currentUrl.trim().isEmpty()) {
                showError("URL do stream vazio.");
                return;
            }
            MediaItem mediaItem = new MediaItem.Builder().setUri(Uri.parse(currentUrl)).build();
            player.setMediaItem(mediaItem);
            player.prepare();
            player.play();
        };
        handler.postDelayed(pendingZapRunnable, 120L);
    }

    private void applyPendingResumeIfNeeded() {
        if (hasAppliedInitialResume || player == null || "live".equals(currentSection)) return;
        hasAppliedInitialResume = true;
        JSONObject item = getCurrentItem();
        if (item == null) return;
        long resumeMs = item.optLong("resumeMs", 0L);
        long dur = player.getDuration();
        if (resumeMs > 10000L && dur > 0 && resumeMs < (dur - 15000L)) {
            player.seekTo(resumeMs);
        }
    }

    private void zap(int delta) {
        if (playlist.length() <= 1) return;
        playAtIndex(currentIndex + delta);
    }

    private void handlePlaybackError(PlaybackException error) {
        final int token = playToken;
        if ("live".equals(currentSection) && reconnectAttempt < RECONNECT_DELAYS_MS.length) {
            long delay = RECONNECT_DELAYS_MS[reconnectAttempt];
            reconnectAttempt++;
            showLoading("Ligação instável. A reconectar (" + reconnectAttempt + "/" + RECONNECT_DELAYS_MS.length + ")...");

            if (player != null) {
                player.stop();
                player.clearMediaItems();
            }

            pendingReconnectRunnable = () -> {
                if (token != playToken || player == null) return;
                MediaItem mediaItem = new MediaItem.Builder().setUri(Uri.parse(currentUrl)).build();
                player.setMediaItem(mediaItem);
                player.prepare();
                player.play();
            };
            handler.postDelayed(pendingReconnectRunnable, delay);
            return;
        }

        String code = error.getErrorCodeName();
        showError("Não foi possível reproduzir (" + code + ").");
    }

    private void refreshStreamTechInfo() {
        if (player == null) return;
        List<String> parts = new ArrayList<>();

        VideoSize vs = player.getVideoSize();
        if (vs.width > 0 && vs.height > 0) {
            parts.add(vs.width + "x" + vs.height);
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

        if (fps > 0) {
            parts.add(Math.round(fps) + "fps");
        }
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
        String base = "live".equals(currentSection)
            ? "Canal " + (currentIndex + 1) + " de " + playlist.length()
            : currentSection.toUpperCase(Locale.ROOT);
        if (!streamTechInfo.isEmpty()) {
            txtSubtitle.setText(base + "  |  " + streamTechInfo);
        } else {
            txtSubtitle.setText(base);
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

    private void updateFormatButtons() {
        boolean show = isXtream && "live".equals(currentSection);
        btnFmt.setVisibility(show ? View.VISIBLE : View.GONE);
        if (show) {
            btnFmt.setText("ts".equalsIgnoreCase(liveFormat) ? "TS" : "HLS");
        }
    }

    private void openTrackSelectorDialog() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();

        final List<String> labels = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();

        // Faixas de Áudio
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

        // Legendas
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

        // Qualidade de Vídeo (se existirem múltiplas variantes HLS)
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
            Toast.makeText(this, "Sem faixas alternativas disponíveis neste stream.", Toast.LENGTH_SHORT).show();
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
        final int total = playlist.length();
        final List<String> names = new ArrayList<>(total);
        for (int i = 0; i < total; i++) {
            JSONObject obj = playlist.optJSONObject(i);
            names.add((i + 1) + ". " + (obj != null ? obj.optString("name", "Canal") : "Canal"));
        }

        ArrayAdapter<String> adapter = new ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, names) {
            @NonNull
            @Override
            public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
                TextView tv = (TextView) super.getView(position, convertView, parent);
                tv.setTextColor(position == currentIndex ? Color.parseColor("#93C5FD") : Color.WHITE);
                tv.setBackgroundColor(position == currentIndex ? Color.parseColor("#332563EB") : Color.TRANSPARENT);
                tv.setTextSize(14f);
                tv.setSingleLine(true);
                return tv;
            }
        };

        drawerList.setAdapter(adapter);
        drawerList.setOnItemClickListener((parent, view, position, id) -> {
            closeDrawer();
            playAtIndex(position);
        });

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
            startActivity(Intent.createChooser(intent, "Abrir stream com"));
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
        btnErrFmt.setVisibility((isXtream && "live".equals(currentSection)) ? View.VISIBLE : View.GONE);
        showOsd(false);
        btnRetry.requestFocus();
    }

    private void hideStatus() {
        statusBox.setVisibility(View.GONE);
    }

    private void showOsd(boolean autoHide) {
        osd.setVisibility(View.VISIBLE);
        handler.removeCallbacks(osdHideRunnable);
        if (autoHide) {
            bumpOsdHide();
        }
    }

    private void bumpOsdHide() {
        handler.removeCallbacks(osdHideRunnable);
        handler.postDelayed(osdHideRunnable, 4500L);
    }

    private void updateSeekProgress() {
        if (player == null || isSeeking || seekRow.getVisibility() != View.VISIBLE) return;
        long dur = player.getDuration();
        long pos = player.getCurrentPosition();
        if (dur > 0 && dur != C.TIME_UNSET) {
            seekBar.setMax((int) (dur / 1000L));
            seekBar.setProgress((int) (pos / 1000L));
            txtPos.setText(formatMs(pos));
            txtDur.setText(formatMs(dur));
        }
    }

    private String formatMs(long ms) {
        if (ms <= 0) return "00:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0) {
            return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        }
        return String.format(Locale.US, "%02d:%02d", m, s);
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
                    if (!"live".equals(currentSection) && player != null) {
                        player.seekTo(Math.max(0L, player.getCurrentPosition() - 10000L));
                        showOsd(true);
                    } else {
                        openDrawer();
                    }
                    return true;
                }

                if (osdHidden && code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                    if (!"live".equals(currentSection) && player != null) {
                        player.seekTo(player.getCurrentPosition() + 10000L);
                        showOsd(true);
                    } else {
                        showOsd(true);
                        btnPlayPause.requestFocus();
                    }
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
    protected void onResume() {
        super.onResume();
        handler.post(progressRunnable);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(progressRunnable);
        if (player != null && player.isPlaying()) {
            player.pause();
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
        long posMs = 0L;
        long durMs = 0L;
        if (player != null) {
            posMs = Math.max(0L, player.getCurrentPosition());
            long d = player.getDuration();
            durMs = (d > 0 && d != C.TIME_UNSET) ? d : 0L;
        }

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
        data.putExtra("lastPositionMs", posMs);
        data.putExtra("durationMs", durMs);
        data.putExtra("liveFormat", liveFormat);
        data.putExtra("favoriteChanges", favChanges.toString());
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        cancelPendingTimers();
        handler.removeCallbacks(osdHideRunnable);
        handler.removeCallbacks(progressRunnable);
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}

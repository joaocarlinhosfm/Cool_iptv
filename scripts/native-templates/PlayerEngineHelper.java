package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import android.view.Display;
import android.view.Surface;
import android.view.SurfaceView;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.dash.DashMediaSource;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager;
import androidx.media3.exoplayer.drm.DrmSessionManager;
import androidx.media3.exoplayer.drm.FrameworkMediaDrm;
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Motor auxiliar Media3 1.9.2 do VORTA (v3.7.0):
 * - Perfis de buffer (Rápido / Equilibrado / Estável)
 * - Headers HTTP por canal + DRM ClearKey (JWK inline / remoto) e Widevine
 * - Suporte HLS, DASH (.mpd), RTSP e MPEG-TS com non-IDR fast zapping
 * - Auto Frame Rate Matching (50 Hz / 59.94 Hz / 24 Hz) para Android TV
 * - Watchdog de frames renderizados e resolução de fonte alternativa (failover de jogo)
 */
@UnstableApi
final class PlayerEngineHelper {

    private static final String TAG = "VORTA-Engine";
    static final String DEFAULT_USER_AGENT = "VLC/3.0.20 (Linux; Android; VORTA)";
    private static final String PREFS_NAME = "vorta_player_prefs";
    private static final String KEY_BUFFER_PROFILE = "buffer_profile";
    private static final String KEY_HDMI_PASSTHROUGH = "hdmi_passthrough";
    private static final String KEY_AUTO_FRAME_RATE = "auto_frame_rate";

    static final String PROFILE_FAST = "fast";
    static final String PROFILE_BALANCED = "balanced";
    static final String PROFILE_STABLE = "stable";

    static final long STALL_BUFFERING_TIMEOUT_MS = 12000L;
    static final long STALL_FROZEN_FRAMES_TIMEOUT_MS = 14000L;

    private PlayerEngineHelper() {}

    static String getBufferProfile(Context ctx) {
        if (ctx == null) return PROFILE_BALANCED;
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String val = sp.getString(KEY_BUFFER_PROFILE, PROFILE_BALANCED);
        if (PROFILE_FAST.equals(val) || PROFILE_STABLE.equals(val)) return val;
        return PROFILE_BALANCED;
    }

    static String cycleBufferProfile(Context ctx) {
        String cur = getBufferProfile(ctx);
        String next = PROFILE_FAST.equals(cur)
            ? PROFILE_BALANCED
            : (PROFILE_BALANCED.equals(cur) ? PROFILE_STABLE : PROFILE_FAST);
        if (ctx != null) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_BUFFER_PROFILE, next)
                .apply();
        }
        return next;
    }

    static String getBufferProfileLabel(String profile) {
        if (PROFILE_FAST.equals(profile)) return "Rápido";
        if (PROFILE_STABLE.equals(profile)) return "Anti-corte";
        return "Equilibrado";
    }

    static DefaultLoadControl buildLoadControl(String profile) {
        if (PROFILE_FAST.equals(profile)) {
            return new DefaultLoadControl.Builder()
                .setBufferDurationsMs(6000, 20000, 450, 1200)
                .build();
        }
        if (PROFILE_STABLE.equals(profile)) {
            return new DefaultLoadControl.Builder()
                .setBufferDurationsMs(22000, 60000, 2400, 4500)
                .build();
        }
        return new DefaultLoadControl.Builder()
            .setBufferDurationsMs(12000, 32000, 850, 2200)
            .build();
    }

    static boolean isHdmiPassthroughEnabled(Context ctx) {
        if (ctx == null) return false;
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_HDMI_PASSTHROUGH, false);
    }

    static boolean toggleHdmiPassthrough(Context ctx) {
        boolean next = !isHdmiPassthroughEnabled(ctx);
        if (ctx != null) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_HDMI_PASSTHROUGH, next)
                .apply();
        }
        return next;
    }

    static boolean isAutoFrameRateEnabled(Context ctx) {
        if (ctx == null) return true;
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_AUTO_FRAME_RATE, true);
    }

    static boolean toggleAutoFrameRate(Context ctx) {
        boolean next = !isAutoFrameRateEnabled(ctx);
        if (ctx != null) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_AUTO_FRAME_RATE, next)
                .apply();
        }
        return next;
    }

    static DefaultExtractorsFactory createExtractorsFactory() {
        return new DefaultExtractorsFactory()
            .setTsExtractorFlags(
                DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                    | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
            );
    }

    static Map<String, String> extractHeaders(@Nullable JSONObject item) {
        Map<String, String> out = new HashMap<>();
        if (item == null) return out;
        JSONObject headersObj = item.optJSONObject("headers");
        if (headersObj == null) return out;
        Iterator<String> keys = headersObj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            if (k == null || k.trim().isEmpty()) continue;
            String v = headersObj.optString(k, "").trim();
            if (!v.isEmpty() && !v.contains("\r") && !v.contains("\n")) {
                out.put(k.trim(), v);
            }
        }
        return out;
    }

    static DataSource.Factory buildDataSourceFactory(Context ctx, @Nullable JSONObject item) {
        Map<String, String> customHeaders = extractHeaders(item);
        String userAgent = DEFAULT_USER_AGENT;
        Map<String, String> reqProps = new HashMap<>();
        for (Map.Entry<String, String> e : customHeaders.entrySet()) {
            if ("user-agent".equalsIgnoreCase(e.getKey())) {
                userAgent = e.getValue();
            } else {
                reqProps.put(e.getKey(), e.getValue());
            }
        }
        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())
            .setUserAgent(userAgent);
        if (!reqProps.isEmpty()) {
            httpFactory.setDefaultRequestProperties(reqProps);
        }
        return new DefaultDataSource.Factory(ctx, httpFactory);
    }

    @Nullable
    private static DrmSessionManager buildInlineClearKeyManager(@Nullable JSONObject item) {
        if (item == null) return null;
        JSONObject drm = item.optJSONObject("drm");
        if (drm == null) return null;
        String jwk = drm.optString("clearKeyJwk", "").trim();
        if (jwk.isEmpty()) return null;
        try {
            LocalMediaDrmCallback callback = new LocalMediaDrmCallback(jwk.getBytes(StandardCharsets.UTF_8));
            return new DefaultDrmSessionManager.Builder()
                .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
                .setMultiSession(false)
                .build(callback);
        } catch (Exception e) {
            Log.w(TAG, "Failed creating inline ClearKey DrmSessionManager", e);
            return null;
        }
    }

    static void applyRemoteDrmIfPresent(MediaItem.Builder builder, @Nullable JSONObject item) {
        if (item == null) return;
        JSONObject drm = item.optJSONObject("drm");
        if (drm == null) return;
        if (!drm.optString("clearKeyJwk", "").trim().isEmpty()) {
            return; // Tratado localmente por LocalMediaDrmCallback
        }
        String licenseUrl = drm.optString("licenseUrl", "").trim();
        if (licenseUrl.isEmpty()) return;

        String scheme = drm.optString("scheme", "widevine").toLowerCase(Locale.ROOT);
        UUID uuid = scheme.contains("clearkey") ? C.CLEARKEY_UUID : C.WIDEVINE_UUID;
        MediaItem.DrmConfiguration.Builder drmBuilder = new MediaItem.DrmConfiguration.Builder(uuid)
            .setLicenseUri(Uri.parse(licenseUrl))
            .setMultiSession(true);

        JSONObject licHeaders = drm.optJSONObject("licenseHeaders");
        if (licHeaders != null) {
            Map<String, String> map = new HashMap<>();
            Iterator<String> keys = licHeaders.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = licHeaders.optString(k, "").trim();
                if (k != null && !k.isEmpty() && !v.isEmpty()) {
                    map.put(k, v);
                }
            }
            if (!map.isEmpty()) {
                drmBuilder.setLicenseRequestHeaders(map);
            }
        }
        builder.setDrmConfiguration(drmBuilder.build());
    }

    static MediaSource buildMediaSource(
        Context ctx,
        String url,
        @Nullable JSONObject item,
        @Nullable Boolean forceHls
    ) {
        MediaItem mediaItem = PlayerTrackDiagnostics.buildMediaItem(url, item);
        String lower = url != null ? url.trim().toLowerCase(Locale.ROOT) : "";

        if (lower.startsWith("rtsp://")) {
            return new RtspMediaSource.Factory().createMediaSource(mediaItem);
        }

        DataSource.Factory dsFactory = buildDataSourceFactory(ctx, item);
        final DrmSessionManager inlineClearKey = buildInlineClearKeyManager(item);

        boolean isDash = forceHls == null && PlayerTrackDiagnostics.isDashUrl(url);
        if (isDash) {
            DashMediaSource.Factory dashFactory = new DashMediaSource.Factory(dsFactory);
            if (inlineClearKey != null) {
                dashFactory.setDrmSessionManagerProvider(unused -> inlineClearKey);
            }
            return dashFactory.createMediaSource(mediaItem);
        }

        boolean isHls = PlayerTrackDiagnostics.isHlsUrl(url, forceHls);
        if (isHls) {
            HlsMediaSource.Factory hlsFactory = new HlsMediaSource.Factory(dsFactory)
                .setAllowChunklessPreparation(true);
            if (inlineClearKey != null) {
                hlsFactory.setDrmSessionManagerProvider(unused -> inlineClearKey);
            }
            return hlsFactory.createMediaSource(mediaItem);
        }

        DefaultMediaSourceFactory defFactory = new DefaultMediaSourceFactory(dsFactory, createExtractorsFactory());
        if (inlineClearKey != null) {
            defFactory.setDrmSessionManagerProvider(unused -> inlineClearKey);
        }
        return defFactory.createMediaSource(mediaItem);
    }

    static float detectActiveVideoFrameRate(@Nullable ExoPlayer player) {
        if (player == null) return 0f;
        Tracks tracks = player.getCurrentTracks();
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO || !g.isSelected()) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSelected(i)) continue;
                Format f = g.getTrackFormat(i);
                if (f.frameRate > 15f && f.frameRate <= 125f) {
                    return f.frameRate;
                }
            }
        }
        return 0f;
    }

    static int readRenderedVideoFrames(@Nullable ExoPlayer player) {
        if (player == null) return -1;
        DecoderCounters counters = player.getVideoDecoderCounters();
        return counters != null ? counters.renderedOutputBufferCount : -1;
    }

    static void applyTvFrameRate(Activity activity, @Nullable PlayerView playerView, float streamFps) {
        if (activity == null || streamFps <= 15f || !isAutoFrameRateEnabled(activity)) return;

        // 1. Android 11+ (API 30+): Surface.setFrameRate direto na SurfaceView
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && playerView != null) {
            View videoView = playerView.getVideoSurfaceView();
            if (videoView instanceof SurfaceView) {
                Surface surface = ((SurfaceView) videoView).getHolder().getSurface();
                if (surface != null && surface.isValid()) {
                    try {
                        surface.setFrameRate(streamFps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE);
                    } catch (Exception e) {
                        Log.w(TAG, "Surface.setFrameRate failed", e);
                    }
                }
            }
        }

        // 2. Android M+ TV: preferredDisplayModeId na mesma resolução física (ex.: 50 Hz para 25/50fps)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Window window = activity.getWindow();
            if (window == null) return;
            Display display = window.getWindowManager().getDefaultDisplay();
            if (display == null) return;
            Display.Mode current = display.getMode();
            Display.Mode[] modes = display.getSupportedModes();
            if (current == null || modes == null || modes.length <= 1) return;

            int bestModeId = 0;
            float bestScore = Float.MAX_VALUE;
            for (Display.Mode m : modes) {
                if (m.getPhysicalWidth() != current.getPhysicalWidth()
                    || m.getPhysicalHeight() != current.getPhysicalHeight()) {
                    continue;
                }
                float hz = m.getRefreshRate();
                float exactDiff = Math.abs(hz - streamFps);
                float doubleDiff = Math.abs(hz - (streamFps * 2f));
                if (exactDiff < 0.15f && exactDiff < bestScore) {
                    bestScore = exactDiff;
                    bestModeId = m.getModeId();
                } else if (doubleDiff < 0.25f && (0.5f + doubleDiff) < bestScore) {
                    bestScore = 0.5f + doubleDiff;
                    bestModeId = m.getModeId();
                }
            }

            if (bestModeId != 0 && bestModeId != current.getModeId()) {
                WindowManager.LayoutParams lp = window.getAttributes();
                if (lp.preferredDisplayModeId != bestModeId) {
                    lp.preferredDisplayModeId = bestModeId;
                    window.setAttributes(lp);
                }
            }
        }
    }

    static void resetTvFrameRate(Activity activity) {
        if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Window window = activity.getWindow();
        if (window == null) return;
        WindowManager.LayoutParams lp = window.getAttributes();
        if (lp.preferredDisplayModeId != 0) {
            lp.preferredDisplayModeId = 0;
            window.setAttributes(lp);
        }
    }

    private static String normalizeBaseChannelName(String raw) {
        if (raw == null) return "";
        return raw.toLowerCase(Locale.ROOT)
            .replaceAll("^(?:pt|por|portugal|br|uk|es)\\s*[:|\\-]\\s*", "")
            .replaceAll("\\b(?:4k|uhd|2160p|fhd|fh|1080p|hd|720p|sd|hevc|h265|50fps|60fps|backup|alt)\\b", "")
            .replaceAll("[^a-z0-9+]+", "")
            .trim();
    }

    /**
     * Procura uma fonte alternativa ainda não tentada:
     * 1) Em curItem.altSources (outros canais que transmitem o mesmo jogo em direto)
     * 2) Na playlist atual com o mesmo nome canónico (ex.: Sport TV 1 FHD -> Sport TV 1 HD)
     */
    @Nullable
    static JSONObject findFailoverAlternative(
        @Nullable JSONObject curItem,
        @Nullable JSONArray playlist,
        int currentIndex,
        Set<String> triedIds
    ) {
        if (curItem == null) return null;
        String curId = curItem.optString("id", "");
        if (!curId.isEmpty()) triedIds.add(curId);

        JSONArray alts = curItem.optJSONArray("altSources");
        if (alts != null) {
            for (int i = 0; i < alts.length(); i++) {
                JSONObject alt = alts.optJSONObject(i);
                if (alt == null) continue;
                String altId = alt.optString("id", "");
                String altUrl = alt.optString("url", "").trim();
                if (!altUrl.isEmpty() && (altId.isEmpty() || !triedIds.contains(altId))) {
                    return alt;
                }
            }
        }

        if (playlist == null || playlist.length() <= 1) return null;
        String targetBase = normalizeBaseChannelName(curItem.optString("name", ""));
        if (targetBase.length() < 3) return null;

        for (int i = 0; i < playlist.length(); i++) {
            if (i == currentIndex) continue;
            JSONObject cand = playlist.optJSONObject(i);
            if (cand == null) continue;
            String candId = cand.optString("id", "");
            if (!candId.isEmpty() && triedIds.contains(candId)) continue;
            if (targetBase.equals(normalizeBaseChannelName(cand.optString("name", "")))) {
                try {
                    JSONObject copy = new JSONObject(cand.toString());
                    copy.put("__playlistIndex", i);
                    return copy;
                } catch (Exception ignored) {
                    return cand;
                }
            }
        }
        return null;
    }

    static String resolveUrlForItem(@Nullable JSONObject item, boolean isXtream, String liveFormat) {
        if (item == null) return "";
        if (isXtream) {
            String hlsUrl = item.optString("hlsUrl", "");
            String tsUrl = item.optString("tsUrl", "");
            if ("ts".equalsIgnoreCase(liveFormat) && !tsUrl.isEmpty()) return tsUrl;
            if (!hlsUrl.isEmpty()) return hlsUrl;
        }
        return item.optString("url", "");
    }

    static JSONObject buildMatchPlaylistEntry(JSONObject matchObj) throws Exception {
        JSONObject chEntry = new JSONObject();
        chEntry.put("id", matchObj.optString("channelId", ""));
        chEntry.put("name", matchObj.optString("channelName", matchObj.optString("title", "Jogo")));
        chEntry.put("url", matchObj.optString("url", ""));
        chEntry.put("hlsUrl", matchObj.optString("hlsUrl", ""));
        chEntry.put("tsUrl", matchObj.optString("tsUrl", ""));
        chEntry.put("isFav", matchObj.optBoolean("isFav", false));
        chEntry.put("epgNow", matchObj.optString("epgNow", matchObj.optString("title", "")));
        chEntry.put("epgNext", matchObj.optString("epgNext", ""));
        chEntry.put("epgStartMs", matchObj.optLong("epgStartMs", 0L));
        chEntry.put("epgEndMs", matchObj.optLong("epgEndMs", 0L));
        if (matchObj.optJSONObject("headers") != null) chEntry.put("headers", matchObj.optJSONObject("headers"));
        if (matchObj.optJSONObject("drm") != null) chEntry.put("drm", matchObj.optJSONObject("drm"));
        if (matchObj.optJSONArray("altSources") != null) chEntry.put("altSources", matchObj.optJSONArray("altSources"));
        return chEntry;
    }

    static JSONObject buildFailoverPlaylistEntry(JSONObject alt, @Nullable JSONObject curItem) throws Exception {
        JSONObject entry = new JSONObject(alt.toString());
        if (curItem != null) {
            if (entry.optString("epgNow", "").isEmpty()) entry.put("epgNow", curItem.optString("epgNow", ""));
            if (entry.optString("epgNext", "").isEmpty()) entry.put("epgNext", curItem.optString("epgNext", ""));
            if (entry.optJSONArray("altSources") == null && curItem.optJSONArray("altSources") != null) {
                entry.put("altSources", curItem.optJSONArray("altSources"));
            }
        }
        return entry;
    }

    interface OptionsHost {
        void onReturnToLive();
        void onStartCatchup();
        void onSwitchAlternativeSource();
        void onOpenTrackSelector();
        void onCycleAspectRatio();
        void onBufferProfileChanged(String nextProfile);
        void onHdmiPassthroughChanged(boolean enabled);
        void onAutoFrameRateChanged(boolean enabled);
        void onSwitchXtreamFormat();
        void onEnterPip();
        void onToggleOrientation();
        void onToggleDiagnostics();
        void onOpenExternalPlayer();
    }

    static List<PlayerAdapters.SheetItem> buildLiveGamesRows(
        @Nullable JSONArray liveMatches,
        String curId,
        java.util.function.Consumer<JSONObject> onPickMatch
    ) {
        final List<PlayerAdapters.SheetItem> rows = new java.util.ArrayList<>();
        if (liveMatches == null) return rows;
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
            rows.add(new PlayerAdapters.SheetItem(title, chName, badge, isCurrent, () -> onPickMatch.accept(gm)));
        }
        return rows;
    }

    static List<PlayerAdapters.SheetItem> buildOptionsSheetRows(
        Context ctx,
        @Nullable JSONObject curItem,
        @Nullable JSONArray playlist,
        int currentIndex,
        boolean isVodMode,
        boolean isCatchupSession,
        boolean isTvDevice,
        boolean isXtream,
        String liveFormat,
        boolean supportsPip,
        boolean isLandscapeLocked,
        boolean diagVisible,
        String aspectLabel,
        int audioDelayMs,
        OptionsHost host
    ) {
        final List<PlayerAdapters.SheetItem> rows = new java.util.ArrayList<>();

        if (isCatchupSession) {
            rows.add(new PlayerAdapters.SheetItem(
                "Voltar à Emissão em Direto",
                "Sair da gravação automática e regressar ao sinal live",
                "LIVE",
                true,
                host::onReturnToLive
            ));
        } else if (!isVodMode && curItem != null && !curItem.optString("catchupUrl", "").trim().isEmpty()) {
            rows.add(new PlayerAdapters.SheetItem(
                "Ver Programa do Início",
                curItem.optString("catchupTitle", "Recuar ao arranque da transmissão"),
                "Catch-up",
                false,
                host::onStartCatchup
            ));
        }

        if (!isVodMode && findFailoverAlternative(curItem, playlist, currentIndex, new java.util.HashSet<>()) != null) {
            rows.add(new PlayerAdapters.SheetItem(
                "Fonte Alternativa",
                "Mudar para outro canal ou variante deste jogo/emissão",
                "Backup",
                false,
                host::onSwitchAlternativeSource
            ));
        }

        rows.add(new PlayerAdapters.SheetItem(
            "Áudio, Legendas e Qualidade",
            "Faixas disponíveis e atraso de áudio",
            audioDelayMs != 0 ? VortaAudioDelayProcessor.formatDelayLabel(audioDelayMs) : "",
            false,
            host::onOpenTrackSelector
        ));

        rows.add(new PlayerAdapters.SheetItem(
            "Ajuste de Ecrã", "Alternar proporção da imagem", aspectLabel, false, host::onCycleAspectRatio
        ));

        String bufProfile = getBufferProfile(ctx);
        rows.add(new PlayerAdapters.SheetItem(
            "Perfil de Buffer",
            "Zapping rápido vs. proteção anti-corte",
            getBufferProfileLabel(bufProfile),
            !PROFILE_BALANCED.equals(bufProfile),
            () -> host.onBufferProfileChanged(cycleBufferProfile(ctx))
        ));

        boolean passthrough = isHdmiPassthroughEnabled(ctx);
        rows.add(new PlayerAdapters.SheetItem(
            "Passthrough Áudio HDMI",
            passthrough ? "Bitstream direto (AC3/EAC3/Atmos/DTS)" : "Descodificação PCM interna + FFmpeg",
            passthrough ? "Bitstream" : "PCM",
            passthrough,
            () -> host.onHdmiPassthroughChanged(toggleHdmiPassthrough(ctx))
        ));

        if (isTvDevice) {
            boolean afr = isAutoFrameRateEnabled(ctx);
            rows.add(new PlayerAdapters.SheetItem(
                "Taxa de Ecrã TV (50/60 Hz)",
                "Ajustar frequência HDMI aos FPS reais do canal",
                afr ? "Auto" : "Off",
                afr,
                () -> host.onAutoFrameRateChanged(toggleAutoFrameRate(ctx))
            ));
        }

        if (isXtream) {
            String curFmt = "ts".equalsIgnoreCase(liveFormat) ? "MPEG-TS" : "HLS";
            String nextFmt = "ts".equalsIgnoreCase(liveFormat) ? "HLS" : "TS";
            rows.add(new PlayerAdapters.SheetItem(
                "Protocolo de Stream", "Alternar para " + nextFmt, curFmt, false, host::onSwitchXtreamFormat
            ));
        }

        if (supportsPip) {
            rows.add(new PlayerAdapters.SheetItem(
                "Janela Flutuante (PiP)", "Continuar a ver noutras aplicações", "", false, host::onEnterPip
            ));
        }

        if (!isTvDevice) {
            rows.add(new PlayerAdapters.SheetItem(
                "Orientação do Ecrã",
                isLandscapeLocked ? "Mudar para automática" : "Bloquear em horizontal",
                isLandscapeLocked ? "Horizontal" : "Auto",
                isLandscapeLocked,
                host::onToggleOrientation
            ));
        }

        rows.add(new PlayerAdapters.SheetItem(
            "Diagnóstico de Stream", "Resolução, FPS, codec e buffer em tempo real", diagVisible ? "Ativo" : "Off", diagVisible, host::onToggleDiagnostics
        ));

        rows.add(new PlayerAdapters.SheetItem(
            "Abrir no VLC / Externo", "Enviar URL para outro leitor instalado", "", false, host::onOpenExternalPlayer
        ));

        return rows;
    }

    static void applyImmersiveWindow(@Nullable Window window) {
        if (window == null) return;
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            if (lp.layoutInDisplayCutoutMode != WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES) {
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }
        }
        androidx.core.view.WindowInsetsControllerCompat controller =
            new androidx.core.view.WindowInsetsControllerCompat(window, window.getDecorView());
        controller.setSystemBarsBehavior(
            androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );
        controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
    }

    static String serializeFavoriteChanges(Map<String, Boolean> toggledFavorites) {
        JSONArray favChanges = new JSONArray();
        for (Map.Entry<String, Boolean> entry : toggledFavorites.entrySet()) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", entry.getKey());
                o.put("isFav", entry.getValue());
                favChanges.put(o);
            } catch (Exception e) {
                Log.w(TAG, "Failed serializing favorite change", e);
            }
        }
        return favChanges.toString();
    }
}

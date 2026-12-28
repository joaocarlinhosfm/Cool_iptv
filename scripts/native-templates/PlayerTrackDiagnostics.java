package com.vorta.tv;

import android.net.Uri;

import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Construção de MediaItem com legendas externas, seletor de faixas (áudio/legendas/vídeo)
 * e formatação do HUD de diagnóstico de stream do ExoPlayerActivity.
 */
@UnstableApi
final class PlayerTrackDiagnostics {

    private PlayerTrackDiagnostics() {}

    static boolean detectFfmpegDecoder() {
        try {
            Class.forName("androidx.media3.decoder.ffmpeg.FfmpegAudioRenderer");
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    static String formatDurationMs(long ms) {
        if (ms <= 0L) return "00:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%02d:%02d", m, s);
    }

    static String prettyMime(@Nullable String mime) {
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

    static boolean isRtspUrl(@Nullable String url) {
        String lower = url != null ? url.trim().toLowerCase(Locale.ROOT) : "";
        return lower.startsWith("rtsp://");
    }

    static boolean isDashUrl(@Nullable String url) {
        String lower = url != null ? url.toLowerCase(Locale.ROOT) : "";
        return lower.contains(".mpd") || lower.contains("format=mpd");
    }

    static boolean isHlsUrl(@Nullable String url, @Nullable Boolean forceHls) {
        if (forceHls != null) return forceHls;
        String lower = url != null ? url.toLowerCase(Locale.ROOT) : "";
        return lower.contains(".m3u8") || lower.contains("output=m3u8");
    }

    static MediaItem buildMediaItem(String url, @Nullable JSONObject curItem) {
        MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(Uri.parse(url));
        if (curItem != null) {
            PlayerEngineHelper.applyRemoteDrmIfPresent(itemBuilder, curItem);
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
        return itemBuilder.build();
    }

    static String buildDiagnosticsText(@Nullable ExoPlayer player, @Nullable String currentUrl, boolean hasFfmpegDecoder) {
        if (player == null) return "";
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

        String proto = isRtspUrl(currentUrl)
            ? "RTSP"
            : (isDashUrl(currentUrl) ? "DASH" : (isHlsUrl(currentUrl, null) ? "HLS" : "MPEG-TS"));
        String bitrateStr = vBitrate > 0
            ? String.format(Locale.US, "%.1f Mbps", vBitrate / 1000000.0)
            : "Auto";
        long bufferedMs = Math.max(0L, player.getBufferedPosition() - player.getCurrentPosition());

        return "Vídeo:  " + res + (fps > 0 ? (" @ " + Math.round(fps) + "fps") : "") + " (" + vCodec + ")\n"
            + "Áudio:  " + aCodec + (aChannels > 0 ? (" " + aChannels + "ch") : "") + (hasFfmpegDecoder ? " · FFmpeg" : "") + "\n"
            + "Stream: " + proto + " · " + bitrateStr + " · Buf " + String.format(Locale.US, "%.1fs", bufferedMs / 1000.0);
    }

    static List<PlayerAdapters.SheetItem> buildTrackSelectorItems(@Nullable final ExoPlayer player) {
        final List<PlayerAdapters.SheetItem> rows = new ArrayList<>();
        if (player == null) return rows;

        Tracks tracks = player.getCurrentTracks();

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
                String ch = f.channelCount == 2 ? "Stereo" : (f.channelCount == 6 ? "5.1" : (f.channelCount > 0 ? (f.channelCount + "ch") : ""));
                String badge = (ch.isEmpty() ? "" : ch + " · ") + codec;
                String sub = f.label != null ? f.label : "";
                final Tracks.Group fg = g;
                final int fi = i;
                rows.add(new PlayerAdapters.SheetItem("Áudio · " + lang, sub.trim(), badge.trim(), sel, () -> {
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
                    rows.add(new PlayerAdapters.SheetItem("Legendas · Desativadas", "", "", disabled, () -> {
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
                rows.add(new PlayerAdapters.SheetItem("Legendas · " + lang, f.label != null ? f.label : "", "", sel, () -> {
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
                videoRows.add(new PlayerAdapters.SheetItem("Vídeo · " + f.width + "x" + f.height, "", sub, sel, () -> {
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

        return rows;
    }
}

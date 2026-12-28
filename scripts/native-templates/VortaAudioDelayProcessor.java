package com.vorta.tv;

import android.content.Context;

import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.audio.AudioCapabilities;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;

import java.nio.ByteBuffer;

/**
 * Processador PCM de atraso/avanço de áudio em tempo real para o Media3 ExoPlayer (VORTA v3.5.0).
 * - Atraso positivo (+ms): insere silêncio para atrasar o som face à imagem.
 * - Atraso negativo (-ms): descarta amostras iniciais para adiantar o som ("lábios antes do som").
 */
@UnstableApi
final class VortaAudioDelayProcessor extends BaseAudioProcessor {

    static final int STEP_MS = 50;
    static final int MIN_DELAY_MS = -2000;
    static final int MAX_DELAY_MS = 2000;

    private volatile int delayMs = 0;
    private int appliedDelayMs = 0;
    private int pendingSilenceBytes = 0;
    private int pendingDropBytes = 0;

    static DefaultRenderersFactory createRenderersFactory(Context context, VortaAudioDelayProcessor processor) {
        return createRenderersFactory(context, processor, false);
    }

    static DefaultRenderersFactory createRenderersFactory(
        Context context,
        @Nullable VortaAudioDelayProcessor processor,
        boolean enableHdmiPassthrough
    ) {
        return new DefaultRenderersFactory(context) {
            @Nullable
            @Override
            protected AudioSink buildAudioSink(
                Context ctx,
                boolean enableFloatOutput,
                boolean enableAudioTrackPlaybackParams
            ) {
                DefaultAudioSink.Builder sinkBuilder = new DefaultAudioSink.Builder(ctx)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams);
                if (enableHdmiPassthrough && (processor == null || processor.getDelayMs() == 0)) {
                    // Bitstream HDMI direto (AC3, E-AC3, Atmos, DTS) usando capacidades reais da TV/Soundbar
                    sinkBuilder.setAudioProcessors(new AudioProcessor[0]);
                } else {
                    sinkBuilder.setAudioCapabilities(AudioCapabilities.DEFAULT_AUDIO_CAPABILITIES);
                    if (processor != null) {
                        sinkBuilder.setAudioProcessors(new AudioProcessor[] { processor });
                    }
                }
                return sinkBuilder.build();
            }
        }
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true);
    }

    int getDelayMs() {
        return delayMs;
    }

    synchronized int stepDelayMs(int deltaMs) {
        int next = Math.max(MIN_DELAY_MS, Math.min(MAX_DELAY_MS, delayMs + deltaMs));
        int diff = next - delayMs;
        delayMs = next;
        if (diff != 0 && inputAudioFormat.sampleRate > 0 && inputAudioFormat.bytesPerFrame > 0) {
            int deltaBytes = msToBytes(Math.abs(diff), inputAudioFormat);
            if (diff > 0) {
                pendingSilenceBytes += deltaBytes;
            } else {
                pendingDropBytes += deltaBytes;
            }
            appliedDelayMs = next;
        }
        return delayMs;
    }

    synchronized void resetDelay() {
        delayMs = 0;
        appliedDelayMs = 0;
        pendingSilenceBytes = 0;
        pendingDropBytes = 0;
    }

    static String formatDelayLabel(int ms) {
        if (ms == 0) return "0 ms";
        return (ms > 0 ? "+" : "") + ms + " ms";
    }

    private static int msToBytes(int ms, AudioFormat fmt) {
        if (ms <= 0 || fmt.sampleRate <= 0 || fmt.bytesPerFrame <= 0) return 0;
        long frames = ((long) fmt.sampleRate * (long) ms) / 1000L;
        long bytes = frames * (long) fmt.bytesPerFrame;
        return (int) Math.min(bytes, 4L * 1024L * 1024L);
    }

    @Override
    protected AudioFormat onConfigure(AudioFormat inputAudioFormat) throws UnhandledAudioFormatException {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioFormat.NOT_SET;
        }
        return inputAudioFormat;
    }

    @Override
    protected synchronized void onFlush() {
        appliedDelayMs = delayMs;
        pendingSilenceBytes = 0;
        pendingDropBytes = 0;
        if (appliedDelayMs > 0) {
            pendingSilenceBytes = msToBytes(appliedDelayMs, inputAudioFormat);
        } else if (appliedDelayMs < 0) {
            pendingDropBytes = msToBytes(-appliedDelayMs, inputAudioFormat);
        }
    }

    @Override
    protected synchronized void onReset() {
        pendingSilenceBytes = 0;
        pendingDropBytes = 0;
    }

    @Override
    public synchronized void queueInput(ByteBuffer inputBuffer) {
        int remaining = inputBuffer.remaining();
        if (remaining == 0) return;

        int targetDelay = delayMs;
        if (targetDelay != appliedDelayMs && inputAudioFormat.sampleRate > 0 && inputAudioFormat.bytesPerFrame > 0) {
            int diff = targetDelay - appliedDelayMs;
            int deltaBytes = msToBytes(Math.abs(diff), inputAudioFormat);
            if (diff > 0) pendingSilenceBytes += deltaBytes;
            else pendingDropBytes += deltaBytes;
            appliedDelayMs = targetDelay;
        }

        if (pendingDropBytes > 0) {
            int toDrop = Math.min(remaining, pendingDropBytes);
            int frameSize = Math.max(1, inputAudioFormat.bytesPerFrame);
            toDrop -= (toDrop % frameSize);
            if (toDrop > 0) {
                inputBuffer.position(inputBuffer.position() + toDrop);
                pendingDropBytes -= toDrop;
                remaining = inputBuffer.remaining();
            }
        }

        int silenceChunk = 0;
        if (pendingSilenceBytes > 0) {
            silenceChunk = Math.min(pendingSilenceBytes, Math.max(remaining, 4096));
            int frameSize = Math.max(1, inputAudioFormat.bytesPerFrame);
            silenceChunk -= (silenceChunk % frameSize);
            pendingSilenceBytes -= silenceChunk;
        }

        int outSize = silenceChunk + remaining;
        if (outSize <= 0) return;

        ByteBuffer out = replaceOutputBuffer(outSize);
        for (int i = 0; i < silenceChunk; i++) {
            out.put((byte) 0);
        }
        if (remaining > 0) {
            out.put(inputBuffer);
        }
        out.flip();
    }
}

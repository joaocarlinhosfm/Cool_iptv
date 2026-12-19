package com.vorta.tv;

import android.app.Activity;
import android.media.AudioManager;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.GestureDetector;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;

/**
 * Controlador de gestos táteis moderno para o leitor móvel (v2.39.0):
 * - Brilho à esquerda, Volume à direita, toque simples confirmado alterna OSD.
 * - Duplo-toque esquerda/direita (±10s em VOD) e centro (Play/Pausa).
 * - Beliscar (Pinch-to-Zoom) com 2 dedos alterna preenchimento de ecrã 20:9 vs proporção original.
 * - Deslize horizontal rápido faz zapping entre canais em direto quando o OSD está fechado.
 */
final class PlayerGestureController implements View.OnTouchListener {

    private static final String TAG = "VORTA-Gestures";
    private static final int GESTURE_NONE = 0;
    private static final int GESTURE_BRIGHTNESS = 1;
    private static final int GESTURE_VOLUME = 2;
    private static final int GESTURE_SWIPE_ZAP = 3;
    private static final int GESTURE_PINCH = 4;

    interface Host {
        boolean isInPipMode();
        boolean isLocked();
        void onLockedTap();
        boolean isDrawerVisible();
        void closeDrawer();
        boolean isOsdVisible();
        boolean isVodMode();
        void toggleOsd();
        void showGestureFeedback(String label, int percent);
        void onBrightnessChanged(int percent);
        void onVolumeChanged(int percent);
        void scheduleHideGestureFeedback();
        void onDoubleTapSeek(long deltaMs);
        void onDoubleTapCenter();
        void onPinchZoom(boolean fillScreen);
        void onHorizontalSwipeZap(int direction);
    }

    private final Activity activity;
    private final AudioManager audioManager;
    private final Host host;
    private final int touchSlop;
    private final float swipeZapThresholdPx;
    private final GestureDetector tapDetector;
    private final ScaleGestureDetector scaleDetector;

    private int maxVolume = 15;
    private int gestureMode = GESTURE_NONE;
    private int lastViewWidth = 1;
    private float touchDownX = 0f;
    private float touchDownY = 0f;
    private float initialBrightness = 0.5f;
    private int initialVolume = 0;
    private float pinchSpanRatio = 1f;
    private boolean pinchActionFired = false;

    PlayerGestureController(Activity activity, AudioManager audioManager, Host host) {
        this.activity = activity;
        this.audioManager = audioManager;
        this.host = host;
        this.touchSlop = Math.max(16, ViewConfiguration.get(activity).getScaledTouchSlop());
        float density = Math.max(1f, activity.getResources().getDisplayMetrics().density);
        this.swipeZapThresholdPx = 76f * density;
        if (audioManager != null) {
            this.maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        }

        this.tapDetector = new GestureDetector(activity, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (!host.isInPipMode() && !host.isLocked() && !host.isDrawerVisible()) {
                    host.toggleOsd();
                }
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (host.isInPipMode() || host.isLocked() || host.isDrawerVisible()) return false;
                float x = e.getX();
                float w = Math.max(1, lastViewWidth);
                performTickHaptic();
                if (host.isVodMode()) {
                    if (x < w * 0.36f) {
                        host.onDoubleTapSeek(-10000L);
                        return true;
                    } else if (x > w * 0.64f) {
                        host.onDoubleTapSeek(10000L);
                        return true;
                    }
                }
                host.onDoubleTapCenter();
                return true;
            }
        });

        this.scaleDetector = new ScaleGestureDetector(activity, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScaleBegin(ScaleGestureDetector detector) {
                gestureMode = GESTURE_PINCH;
                pinchSpanRatio = 1f;
                pinchActionFired = false;
                return true;
            }

            @Override
            public boolean onScale(ScaleGestureDetector detector) {
                pinchSpanRatio *= detector.getScaleFactor();
                if (!pinchActionFired) {
                    if (pinchSpanRatio > 1.15f) {
                        pinchActionFired = true;
                        performTickHaptic();
                        host.onPinchZoom(true);
                    } else if (pinchSpanRatio < 0.85f) {
                        pinchActionFired = true;
                        performTickHaptic();
                        host.onPinchZoom(false);
                    }
                }
                return true;
            }
        });
    }

    private void performTickHaptic() {
        if (activity.getWindow() != null && activity.getWindow().getDecorView() != null) {
            activity.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
        }
    }

    float readCurrentBrightness() {
        WindowManager.LayoutParams lp = activity.getWindow().getAttributes();
        if (lp.screenBrightness >= 0f && lp.screenBrightness <= 1f) {
            return lp.screenBrightness;
        }
        try {
            int sys = Settings.System.getInt(activity.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
            return Math.max(0.05f, Math.min(1f, sys / 255f));
        } catch (Exception e) {
            Log.w(TAG, "Failed reading system brightness", e);
            return 0.5f;
        }
    }

    int readBrightnessPercent() {
        return Math.round(readCurrentBrightness() * 100f);
    }

    int readVolumePercent() {
        if (audioManager == null) return 50;
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        return Math.round((cur * 100f) / max);
    }

    int applyBrightnessFraction(float fraction) {
        float clamped = Math.max(0.02f, Math.min(1.0f, fraction));
        WindowManager.LayoutParams lp = activity.getWindow().getAttributes();
        lp.screenBrightness = clamped;
        activity.getWindow().setAttributes(lp);
        int pct = Math.round(clamped * 100f);
        host.onBrightnessChanged(pct);
        return pct;
    }

    int applyVolumeFraction(float fraction) {
        if (audioManager == null) return 50;
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        float clamped = Math.max(0f, Math.min(1.0f, fraction));
        int nextVol = Math.round(clamped * max);
        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0);
        int pct = Math.round((nextVol * 100f) / max);
        host.onVolumeChanged(pct);
        return pct;
    }

    @Override
    public boolean onTouch(View v, MotionEvent event) {
        if (host.isInPipMode()) return false;
        if (host.isLocked()) {
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                host.onLockedTap();
            }
            return true;
        }
        if (host.isDrawerVisible()) {
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                host.closeDrawer();
            }
            return true;
        }

        int viewW = Math.max(1, v.getWidth());
        int viewH = Math.max(1, v.getHeight());
        lastViewWidth = viewW;

        scaleDetector.onTouchEvent(event);
        if (event.getPointerCount() > 1 || gestureMode == GESTURE_PINCH) {
            if (event.getActionMasked() == MotionEvent.ACTION_UP || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                gestureMode = GESTURE_NONE;
            }
            return true;
        }

        if (gestureMode == GESTURE_NONE) {
            tapDetector.onTouchEvent(event);
        }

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
                    float rawY = event.getRawY();
                    DisplayMetrics dm = activity.getResources().getDisplayMetrics();
                    boolean inEdgeZone = rawY < dm.heightPixels * 0.08f || rawY > dm.heightPixels * 0.92f;
                    if (!inEdgeZone && Math.abs(dy) > touchSlop && Math.abs(dy) > Math.abs(dx) * 1.25f) {
                        if (touchDownX < viewW * 0.48f) {
                            gestureMode = GESTURE_BRIGHTNESS;
                        } else if (touchDownX > viewW * 0.52f) {
                            gestureMode = GESTURE_VOLUME;
                        }
                    } else if (
                        !inEdgeZone
                        && !host.isVodMode()
                        && !host.isOsdVisible()
                        && touchDownX > viewW * 0.12f
                        && touchDownX < viewW * 0.88f
                        && Math.abs(dx) > swipeZapThresholdPx
                        && Math.abs(dx) > Math.abs(dy) * 1.85f
                    ) {
                        gestureMode = GESTURE_SWIPE_ZAP;
                        performTickHaptic();
                        host.onHorizontalSwipeZap(dx < 0 ? 1 : -1);
                        return true;
                    }
                }

                if (gestureMode == GESTURE_BRIGHTNESS) {
                    float delta = -dy / (viewH * 0.65f);
                    int pct = applyBrightnessFraction(initialBrightness + delta);
                    host.showGestureFeedback("Brilho", pct);
                    return true;
                }

                if (gestureMode == GESTURE_VOLUME && audioManager != null) {
                    float delta = -dy / (viewH * 0.65f);
                    float nextFrac = (initialVolume + delta * maxVolume) / (float) maxVolume;
                    int pct = applyVolumeFraction(nextFrac);
                    host.showGestureFeedback(pct == 0 ? "Sem som" : "Volume", pct);
                    return true;
                }
                return true;
            }

            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                if (gestureMode == GESTURE_BRIGHTNESS || gestureMode == GESTURE_VOLUME) {
                    host.scheduleHideGestureFeedback();
                }
                gestureMode = GESTURE_NONE;
                return true;

            default:
                return false;
        }
    }
}

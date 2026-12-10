package com.vorta.tv;

import android.app.Activity;
import android.media.AudioManager;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;

/**
 * Controlador de gestos táteis para o leitor móvel (Brilho à esquerda, Volume à direita, toque simples alterna OSD).
 */
final class PlayerGestureController implements View.OnTouchListener {

    private static final String TAG = "VORTA-Gestures";
    private static final int GESTURE_NONE = 0;
    private static final int GESTURE_BRIGHTNESS = 1;
    private static final int GESTURE_VOLUME = 2;

    interface Host {
        boolean isInPipMode();
        boolean isDrawerVisible();
        void closeDrawer();
        void toggleOsd();
        void showGestureFeedback(String label, int percent);
        void scheduleHideGestureFeedback();
    }

    private final Activity activity;
    private final AudioManager audioManager;
    private final Host host;
    private final int touchSlop;

    private int maxVolume = 15;
    private int gestureMode = GESTURE_NONE;
    private float touchDownX = 0f;
    private float touchDownY = 0f;
    private float initialBrightness = 0.5f;
    private int initialVolume = 0;

    PlayerGestureController(Activity activity, AudioManager audioManager, Host host) {
        this.activity = activity;
        this.audioManager = audioManager;
        this.host = host;
        this.touchSlop = Math.max(16, ViewConfiguration.get(activity).getScaledTouchSlop());
        if (audioManager != null) {
            this.maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        }
    }

    private float readCurrentBrightness() {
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

    @Override
    public boolean onTouch(View v, MotionEvent event) {
        if (host.isInPipMode()) return false;
        if (host.isDrawerVisible()) {
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                host.closeDrawer();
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
                    float rawY = event.getRawY();
                    DisplayMetrics dm = activity.getResources().getDisplayMetrics();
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
                    WindowManager.LayoutParams lp = activity.getWindow().getAttributes();
                    lp.screenBrightness = nextB;
                    activity.getWindow().setAttributes(lp);
                    host.showGestureFeedback("Brilho", Math.round(nextB * 100f));
                    return true;
                }

                if (gestureMode == GESTURE_VOLUME && audioManager != null) {
                    float delta = -dy / (viewH * 0.65f);
                    int nextVol = Math.max(0, Math.min(maxVolume, Math.round(initialVolume + delta * maxVolume)));
                    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0);
                    int pct = Math.round((nextVol * 100f) / maxVolume);
                    host.showGestureFeedback(nextVol == 0 ? "Sem som" : "Volume", pct);
                    return true;
                }
                return true;
            }

            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                if (gestureMode != GESTURE_NONE) {
                    gestureMode = GESTURE_NONE;
                    host.scheduleHideGestureFeedback();
                } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                    float dx = Math.abs(event.getX() - touchDownX);
                    float dy = Math.abs(event.getY() - touchDownY);
                    if (dx < touchSlop && dy < touchSlop) {
                        host.toggleOsd();
                    }
                }
                return true;

            default:
                return false;
        }
    }
}

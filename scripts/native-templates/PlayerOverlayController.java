package com.vorta.tv;

import android.app.Activity;
import android.os.Handler;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.annotation.Nullable;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.util.UnstableApi;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

/**
 * Controlador de UI do leitor nativo (OSD animado, gaveta de canais, bottom sheet,
 * toast, barras laterais de brilho/volume, bloqueio tátil e barra EPG/VOD).
 */
@UnstableApi
final class PlayerOverlayController {

    interface Host {
        boolean isInPipMode();
        boolean isTvDevice();
        boolean isVodMode();
        boolean isXtream();
        @Nullable JSONObject getCurrentItem();
        JSONArray getPlaylist();
        int getCurrentIndex();
        void onDrawerItemPicked(int position);
        void refreshMediaProgressOnShow();
        void refreshSideRails();
    }

    private final Activity activity;
    private final Handler handler;
    private final Host host;

    final LinearLayout diagBox;
    final TextView txtDiag;
    final LinearLayout gesturePill;
    final TextView txtGestureLabel;
    final ProgressBar gestureProgress;
    final View idleSpinner;
    final LinearLayout statusBox;
    final TextView statusText;
    final LinearLayout errorActions;
    final Button btnRetry;
    final Button btnErrFmt;
    final LinearLayout osd;
    final View osdTopBar;
    final View osdCenterCluster;
    final View osdCenterControls;
    final View osdCenterLoader;
    final TextView txtCenterStatus;
    final View osdBottomBar;
    final ImageButton btnPlayPause;
    final Button btnList;
    final View brightRail;
    final View brightTrack;
    final View brightFill;
    final View volRail;
    final View volTrack;
    final View volFill;
    final View lockOverlay;
    final Button btnUnlock;
    final LinearLayout epgBox;
    final View scrubPreview;
    final TextView txtScrubTime;
    final TextView txtScrubRem;
    final TextView txtEpgNow;
    final TextView txtTimeRem;
    final TextView txtEpgNext;
    final SeekBar epgProgress;
    final LinearLayout drawer;
    final ListView drawerList;
    final View sheetScrim;
    final View sheetCard;
    final TextView txtSheetTitle;
    final TextView txtSheetSection;
    final ListView sheetList;
    final View audioDelayBox;
    final Button btnAudioDelayMinus;
    final TextView txtAudioDelayVal;
    final Button btnAudioDelayPlus;
    final TextView toastPill;

    private static final long ZAPPING_BANNER_HIDE_MS = 3500L;
    private static final long NUMERIC_COMMIT_DELAY_MS = 1350L;

    private BaseAdapter drawerAdapter = null;
    private boolean isScreenLocked = false;
    private boolean isUserSeeking = false;
    private boolean isBuffering = false;
    private boolean isZappingBannerMode = false;
    private String bufferingMessage = "";
    private Runnable vodTickCallback = null;
    private final StringBuilder channelDigits = new StringBuilder();

    // Os Runnables abaixo usam campos final que so sao atribuidos no construtor.
    // Por isso sao criados no FIM do construtor (e nao como inicializadores de campo),
    // caso contrario o javac falha com "variable X might not have been initialized".
    private final Runnable osdHideRunnable;
    private final Runnable toastHideRunnable;
    private final Runnable gestureHideRunnable;
    private final Runnable unlockBtnHideRunnable;
    private final Runnable channelDigitsCommitRunnable;

    PlayerOverlayController(Activity activity, Handler handler, Host host) {
        this.activity = activity;
        this.handler = handler;
        this.host = host;

        this.diagBox = activity.findViewById(R.id.exo_diag_box);
        this.txtDiag = activity.findViewById(R.id.txt_exo_diag);
        this.gesturePill = activity.findViewById(R.id.exo_gesture_pill);
        this.txtGestureLabel = activity.findViewById(R.id.txt_exo_gesture_label);
        this.gestureProgress = activity.findViewById(R.id.exo_gesture_progress);
        this.idleSpinner = activity.findViewById(R.id.exo_idle_spinner);
        this.statusBox = activity.findViewById(R.id.exo_status_box);
        this.statusText = activity.findViewById(R.id.exo_status_text);
        this.errorActions = activity.findViewById(R.id.exo_error_actions);
        this.btnRetry = activity.findViewById(R.id.btn_exo_retry);
        this.btnErrFmt = activity.findViewById(R.id.btn_exo_err_fmt);
        this.osd = activity.findViewById(R.id.exo_osd);
        this.osdTopBar = activity.findViewById(R.id.exo_osd_top);
        this.osdCenterCluster = activity.findViewById(R.id.exo_center_cluster);
        this.osdCenterControls = activity.findViewById(R.id.exo_center_controls);
        this.osdCenterLoader = activity.findViewById(R.id.exo_center_loader);
        this.txtCenterStatus = activity.findViewById(R.id.txt_exo_center_status);
        this.osdBottomBar = activity.findViewById(R.id.exo_osd_bottom);
        this.btnPlayPause = activity.findViewById(R.id.btn_exo_playpause);
        this.btnList = activity.findViewById(R.id.btn_exo_list);
        this.brightRail = activity.findViewById(R.id.exo_bright_rail);
        this.brightTrack = activity.findViewById(R.id.exo_bright_track);
        this.brightFill = activity.findViewById(R.id.exo_bright_fill);
        this.volRail = activity.findViewById(R.id.exo_vol_rail);
        this.volTrack = activity.findViewById(R.id.exo_vol_track);
        this.volFill = activity.findViewById(R.id.exo_vol_fill);
        this.lockOverlay = activity.findViewById(R.id.exo_lock_overlay);
        this.btnUnlock = activity.findViewById(R.id.btn_exo_unlock);
        this.epgBox = activity.findViewById(R.id.exo_epg_box);
        this.scrubPreview = activity.findViewById(R.id.exo_scrub_preview);
        this.txtScrubTime = activity.findViewById(R.id.txt_exo_scrub_time);
        this.txtScrubRem = activity.findViewById(R.id.txt_exo_scrub_rem);
        this.txtEpgNow = activity.findViewById(R.id.txt_exo_epg_now);
        this.txtTimeRem = activity.findViewById(R.id.txt_exo_time_rem);
        this.txtEpgNext = activity.findViewById(R.id.txt_exo_epg_next);
        this.epgProgress = activity.findViewById(R.id.exo_epg_progress);
        this.drawer = activity.findViewById(R.id.exo_drawer);
        this.drawerList = activity.findViewById(R.id.exo_drawer_list);
        this.sheetScrim = activity.findViewById(R.id.exo_sheet_scrim);
        this.sheetCard = activity.findViewById(R.id.exo_sheet_card);
        this.txtSheetTitle = activity.findViewById(R.id.txt_exo_sheet_title);
        this.txtSheetSection = activity.findViewById(R.id.txt_exo_sheet_section);
        this.sheetList = activity.findViewById(R.id.exo_sheet_list);
        this.audioDelayBox = activity.findViewById(R.id.exo_audio_delay_box);
        this.btnAudioDelayMinus = activity.findViewById(R.id.btn_audio_delay_minus);
        this.txtAudioDelayVal = activity.findViewById(R.id.txt_audio_delay_val);
        this.btnAudioDelayPlus = activity.findViewById(R.id.btn_audio_delay_plus);
        this.toastPill = activity.findViewById(R.id.exo_toast_pill);

        this.osdHideRunnable = () -> {
            if (drawer.getVisibility() != View.VISIBLE
                && statusBox.getVisibility() != View.VISIBLE
                && sheetScrim.getVisibility() != View.VISIBLE) {
                hideOsdAnimated();
            }
        };
        this.toastHideRunnable = () -> {
            if (toastPill != null && toastPill.getVisibility() == View.VISIBLE) {
                toastPill.animate().alpha(0f).setDuration(180L).withEndAction(() -> toastPill.setVisibility(View.GONE)).start();
            }
        };
        this.gestureHideRunnable = () -> {
            if (gesturePill != null) {
                gesturePill.setVisibility(View.GONE);
            }
        };
        this.unlockBtnHideRunnable = () -> {
            if (btnUnlock != null && isScreenLocked) {
                btnUnlock.animate().alpha(0f).setDuration(180L).withEndAction(() -> btnUnlock.setVisibility(View.GONE)).start();
            }
        };
        this.channelDigitsCommitRunnable = this::commitNumericChannelIfPending;

        if (!host.isTvDevice()) {
            bindCutoutSafeInsets();
        }
    }

    private void bindCutoutSafeInsets() {
        if (osd == null) return;
        final float density = Math.max(1f, activity.getResources().getDisplayMetrics().density);
        final int basePadTopX = Math.round(20f * density);
        final int basePadTopTop = Math.round(14f * density);
        final int basePadTopBot = Math.round(16f * density);
        final int basePadBotX = Math.round(24f * density);
        final int basePadBotTop = Math.round(10f * density);
        final int basePadBotBot = Math.round(16f * density);
        final int baseRailMargin = Math.round(16f * density);
        final int extraClearance = Math.round(10f * density);

        ViewCompat.setOnApplyWindowInsetsListener(osd, (v, windowInsets) -> {
            Insets cutout = windowInsets.getInsets(WindowInsetsCompat.Type.displayCutout());
            int safeL = cutout.left > 0 ? cutout.left + extraClearance : 0;
            int safeR = cutout.right > 0 ? cutout.right + extraClearance : 0;

            if (osdTopBar != null) {
                osdTopBar.setPadding(
                    Math.max(basePadTopX, safeL),
                    basePadTopTop,
                    Math.max(basePadTopX, safeR),
                    basePadTopBot
                );
            }
            if (osdBottomBar != null) {
                osdBottomBar.setPadding(
                    Math.max(basePadBotX, safeL),
                    basePadBotTop,
                    Math.max(basePadBotX, safeR),
                    basePadBotBot
                );
            }
            if (brightRail != null && brightRail.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) brightRail.getLayoutParams();
                int targetL = Math.max(baseRailMargin, safeL);
                if (lp.leftMargin != targetL) {
                    lp.leftMargin = targetL;
                    brightRail.setLayoutParams(lp);
                }
            }
            if (volRail != null && volRail.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) volRail.getLayoutParams();
                int targetR = Math.max(baseRailMargin, safeR);
                if (lp.rightMargin != targetR) {
                    lp.rightMargin = targetR;
                    volRail.setLayoutParams(lp);
                }
            }
            return windowInsets;
        });
    }

    void setVodTickCallback(Runnable runnable) {
        this.vodTickCallback = runnable;
    }

    boolean isOsdVisible() {
        return osd != null && osd.getVisibility() == View.VISIBLE;
    }

    boolean isDrawerVisible() {
        return drawer != null && drawer.getVisibility() == View.VISIBLE;
    }

    boolean isScreenLocked() {
        return isScreenLocked;
    }

    boolean isUserSeeking() {
        return isUserSeeking;
    }

    void setUserSeeking(boolean seeking) {
        this.isUserSeeking = seeking;
    }

    void cancelAutoHide() {
        handler.removeCallbacks(osdHideRunnable);
    }

    void bumpOsdHide() {
        handler.removeCallbacks(osdHideRunnable);
        handler.postDelayed(osdHideRunnable, 4000L);
    }

    void hideAllForPip(boolean clearLock, boolean hideStatusBox) {
        osd.setVisibility(View.GONE);
        drawer.setVisibility(View.GONE);
        gesturePill.setVisibility(View.GONE);
        diagBox.setVisibility(View.GONE);
        if (sheetScrim != null) sheetScrim.setVisibility(View.GONE);
        if (toastPill != null) toastPill.setVisibility(View.GONE);
        if (clearLock && lockOverlay != null) {
            lockOverlay.setVisibility(View.GONE);
            isScreenLocked = false;
        }
        if (hideStatusBox && statusBox != null) {
            statusBox.setVisibility(View.GONE);
        }
        if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
        handler.removeCallbacks(osdHideRunnable);
        if (vodTickCallback != null) handler.removeCallbacks(vodTickCallback);
        handler.removeCallbacks(toastHideRunnable);
        handler.removeCallbacks(unlockBtnHideRunnable);
    }

    void toggleOsdVisibility() {
        if (host.isInPipMode()) return;
        if (isDrawerVisible()) {
            closeDrawer();
            return;
        }
        if (isOsdVisible()) {
            hideOsdAnimated();
            handler.removeCallbacks(osdHideRunnable);
        } else {
            showOsd(true);
        }
    }

    void showGestureFeedback(String label, int percent) {
        int clamped = Math.max(0, Math.min(100, percent));
        txtGestureLabel.setText(label + "  " + clamped + "%");
        gestureProgress.setProgress(clamped);
        gesturePill.setVisibility(View.VISIBLE);
        handler.removeCallbacks(gestureHideRunnable);
    }

    void scheduleHideGestureFeedback() {
        handler.removeCallbacks(gestureHideRunnable);
        handler.postDelayed(gestureHideRunnable, 750L);
    }

    void updateRailFill(View trackView, View fillView, int percent) {
        if (trackView == null || fillView == null) return;
        int clamped = Math.max(0, Math.min(100, percent));
        int trackH = trackView.getHeight();
        if (trackH <= 0) {
            trackH = Math.round(112f * activity.getResources().getDisplayMetrics().density);
        }
        int targetH = Math.max(0, Math.round((trackH * clamped) / 100f));
        ViewGroup.LayoutParams lp = fillView.getLayoutParams();
        if (lp != null && lp.height != targetH) {
            lp.height = targetH;
            fillView.setLayoutParams(lp);
        }
    }

    void setScreenLocked(boolean locked) {
        if (host.isTvDevice()) return;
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

    void revealUnlockButtonTemporarily() {
        if (!isScreenLocked || btnUnlock == null) return;
        btnUnlock.animate().cancel();
        btnUnlock.setAlpha(1f);
        btnUnlock.setVisibility(View.VISIBLE);
        handler.removeCallbacks(unlockBtnHideRunnable);
        handler.postDelayed(unlockBtnHideRunnable, 3000L);
    }

    void updateEpgUi(@Nullable JSONObject item) {
        epgBox.setVisibility(View.VISIBLE);
        if (txtTimeRem != null) txtTimeRem.setVisibility(View.GONE);
        hideScrubPreview();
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

    void updateVodProgressUi(long pos, long dur, @Nullable JSONObject item) {
        String subLine = item != null ? item.optString("vodMeta", "") : "";
        epgBox.setVisibility(View.VISIBLE);
        txtEpgNow.setText(PlayerTrackDiagnostics.formatDurationMs(pos));
        if (txtTimeRem != null) {
            if (dur > 0L) {
                long rem = Math.max(0L, dur - pos);
                txtTimeRem.setText("-" + PlayerTrackDiagnostics.formatDurationMs(rem));
                txtTimeRem.setVisibility(View.VISIBLE);
            } else {
                txtTimeRem.setVisibility(View.GONE);
            }
        }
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

    void showScrubPreview(long targetMs, long durMs, int progress, int max) {
        if (scrubPreview == null) return;
        String elapsed = PlayerTrackDiagnostics.formatDurationMs(targetMs);
        String rem = "-" + PlayerTrackDiagnostics.formatDurationMs(Math.max(0L, durMs - targetMs));
        if (txtScrubTime != null) txtScrubTime.setText(elapsed);
        if (txtScrubRem != null) txtScrubRem.setText(rem);
        txtEpgNow.setText(elapsed);
        if (txtTimeRem != null) {
            txtTimeRem.setText(rem);
            txtTimeRem.setVisibility(View.VISIBLE);
        }
        scrubPreview.setVisibility(View.VISIBLE);
        int barW = epgProgress != null ? epgProgress.getWidth() : 0;
        int cardW = scrubPreview.getWidth();
        if (barW > 0) {
            float frac = Math.max(0f, Math.min(1f, progress / (float) Math.max(1, max)));
            int effCardW = cardW > 0 ? cardW : Math.round(120f * activity.getResources().getDisplayMetrics().density);
            float tx = Math.max(0f, Math.min(barW - effCardW, (barW * frac) - (effCardW / 2f)));
            scrubPreview.setTranslationX(tx);
        }
    }

    void hideScrubPreview() {
        if (scrubPreview != null) {
            scrubPreview.setVisibility(View.GONE);
        }
    }

    void bindAudioDelayControls(Runnable onMinus, Runnable onPlus) {
        if (btnAudioDelayMinus != null) {
            btnAudioDelayMinus.setOnClickListener(v -> {
                if (onMinus != null) onMinus.run();
            });
        }
        if (btnAudioDelayPlus != null) {
            btnAudioDelayPlus.setOnClickListener(v -> {
                if (onPlus != null) onPlus.run();
            });
        }
    }

    void updateAudioDelayLabel(int delayMs) {
        if (txtAudioDelayVal != null) {
            txtAudioDelayVal.setText(VortaAudioDelayProcessor.formatDelayLabel(delayMs));
        }
    }

    void showGlassToast(String msg) {
        if (toastPill == null || host.isInPipMode()) return;
        handler.removeCallbacks(toastHideRunnable);
        toastPill.animate().cancel();
        toastPill.setText(msg);
        toastPill.setAlpha(0f);
        toastPill.setVisibility(View.VISIBLE);
        toastPill.animate().alpha(1f).setDuration(160L).start();
        handler.postDelayed(toastHideRunnable, 2200L);
    }

    void showGlassSheet(String title, final List<PlayerAdapters.SheetItem> items) {
        showGlassSheet(title, items, null, false);
    }

    void showGlassSheet(String title, final List<PlayerAdapters.SheetItem> items, @Nullable String sectionLabel, boolean showAudioDelay) {
        if (sheetScrim == null || host.isInPipMode()) return;
        handler.removeCallbacks(osdHideRunnable);
        txtSheetTitle.setText(title);
        if (txtSheetSection != null) {
            if (sectionLabel != null && !sectionLabel.isEmpty()) {
                txtSheetSection.setText(sectionLabel);
                txtSheetSection.setVisibility(View.VISIBLE);
            } else {
                txtSheetSection.setVisibility(View.GONE);
            }
        }
        if (audioDelayBox != null) {
            audioDelayBox.setVisibility(showAudioDelay ? View.VISIBLE : View.GONE);
        }

        sheetList.setAdapter(new PlayerAdapters.SheetAdapter(activity, items));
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
        sheetCard.setTranslationY(44f);
        sheetCard.animate().translationY(0f).setDuration(200L).start();
        sheetList.requestFocus();
    }

    boolean closeGlassSheet() {
        if (sheetScrim == null || sheetScrim.getVisibility() != View.VISIBLE) return false;
        sheetScrim.animate().alpha(0f).setDuration(150L).withEndAction(() -> {
            sheetScrim.setVisibility(View.GONE);
            bumpOsdHide();
        }).start();
        return true;
    }

    void notifyPlaylistChanged() {
        if (drawerAdapter != null) {
            drawerAdapter.notifyDataSetChanged();
        }
    }

    void openDrawer() {
        handler.removeCallbacks(osdHideRunnable);

        if (drawerAdapter == null) {
            drawerAdapter = new PlayerAdapters.DrawerAdapter(activity, new PlayerAdapters.DrawerDataSource() {
                @Override public JSONArray getPlaylist() { return host.getPlaylist(); }
                @Override public int getCurrentIndex() { return host.getCurrentIndex(); }
            });
            drawerList.setAdapter(drawerAdapter);
            drawerList.setOnItemClickListener((parent, view, position, id) -> {
                closeDrawer();
                host.onDrawerItemPicked(position);
            });
        } else {
            drawerAdapter.notifyDataSetChanged();
        }

        drawer.setTranslationX(-80f);
        drawer.setAlpha(0f);
        drawer.setVisibility(View.VISIBLE);
        drawer.animate().translationX(0f).alpha(1f).setDuration(190L).start();
        drawerList.setSelection(Math.max(0, host.getCurrentIndex() - 3));
        drawerList.requestFocus();
    }

    void closeDrawer() {
        if (!isDrawerVisible()) return;
        drawer.animate().translationX(-60f).alpha(0f).setDuration(150L).withEndAction(() -> {
            drawer.setVisibility(View.GONE);
            drawer.setTranslationX(0f);
            drawer.setAlpha(1f);
            showOsd(true);
            btnList.requestFocus();
        }).start();
    }

    void updateLoadingUi() {
        boolean hasError = statusBox != null && statusBox.getVisibility() == View.VISIBLE;
        boolean osdVisible = isOsdVisible();

        if (hasError) {
            if (idleSpinner != null) idleSpinner.setVisibility(View.GONE);
            if (osdCenterCluster != null) osdCenterCluster.setVisibility(View.INVISIBLE);
            if (osdCenterLoader != null) osdCenterLoader.setVisibility(View.GONE);
            if (txtCenterStatus != null) txtCenterStatus.setVisibility(View.GONE);
            return;
        }

        if (osdCenterCluster != null) osdCenterCluster.setVisibility(View.VISIBLE);

        if (isBuffering && !host.isInPipMode()) {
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

    void showLoading(String msg) {
        isBuffering = true;
        bufferingMessage = msg != null ? msg : "A carregar...";
        statusBox.setVisibility(View.GONE);
        updateLoadingUi();
    }

    void showError(String msg) {
        isBuffering = false;
        bufferingMessage = "";
        statusBox.setVisibility(View.VISIBLE);
        statusText.setText(msg);
        errorActions.setVisibility(View.VISIBLE);
        btnErrFmt.setVisibility(host.isXtream() ? View.VISIBLE : View.GONE);
        showOsd(false);
        updateLoadingUi();
        btnRetry.requestFocus();
    }

    void hideStatus() {
        isBuffering = false;
        bufferingMessage = "";
        statusBox.setVisibility(View.GONE);
        updateLoadingUi();
    }

    boolean isZappingBannerMode() {
        return isZappingBannerMode && isOsdVisible();
    }

    boolean hasPendingNumericChannel() {
        return channelDigits.length() > 0;
    }

    void cancelNumericChannelInput() {
        handler.removeCallbacks(channelDigitsCommitRunnable);
        channelDigits.setLength(0);
    }

    boolean handleNumericKey(int keyCode) {
        int digit = -1;
        if (keyCode >= KeyEvent.KEYCODE_0 && keyCode <= KeyEvent.KEYCODE_9) {
            digit = keyCode - KeyEvent.KEYCODE_0;
        } else if (keyCode >= KeyEvent.KEYCODE_NUMPAD_0 && keyCode <= KeyEvent.KEYCODE_NUMPAD_9) {
            digit = keyCode - KeyEvent.KEYCODE_NUMPAD_0;
        }
        if (digit < 0) return false;
        // Tecla 0 isolada (sem digitos em curso) mantém o atalho rápido de Último Canal (Recall)
        if (digit == 0 && channelDigits.length() == 0) return false;

        if (channelDigits.length() >= 4) {
            channelDigits.setLength(0);
        }
        channelDigits.append(digit);
        showGlassToast("Canal · " + channelDigits.toString() + "_");
        handler.removeCallbacks(channelDigitsCommitRunnable);
        handler.postDelayed(channelDigitsCommitRunnable, NUMERIC_COMMIT_DELAY_MS);
        return true;
    }

    boolean commitNumericChannelIfPending() {
        if (channelDigits.length() == 0) return false;
        handler.removeCallbacks(channelDigitsCommitRunnable);
        String raw = channelDigits.toString();
        channelDigits.setLength(0);
        int chNum;
        try {
            chNum = Integer.parseInt(raw);
        } catch (NumberFormatException ignored) {
            return true;
        }
        JSONArray list = host.getPlaylist();
        int total = list != null ? list.length() : 0;
        if (chNum >= 1 && chNum <= total) {
            host.onDrawerItemPicked(chNum - 1);
        } else {
            showGlassToast("Canal #" + chNum + " não encontrado");
        }
        return true;
    }

    void showZappingBanner() {
        if (host.isInPipMode() || isScreenLocked) return;
        isZappingBannerMode = true;
        if (osdCenterCluster != null) {
            osdCenterCluster.setVisibility(View.INVISIBLE);
        }
        host.refreshMediaProgressOnShow();
        boolean wasHidden = !isOsdVisible();
        osd.animate().cancel();
        if (wasHidden) {
            osd.setAlpha(0f);
            osd.setVisibility(View.VISIBLE);
            if (osdBottomBar != null) {
                osdBottomBar.animate().cancel();
                osdBottomBar.setTranslationY(20f);
                osdBottomBar.animate().translationY(0f).setDuration(200L).setInterpolator(new DecelerateInterpolator(1.5f)).start();
            }
            if (osdTopBar != null) {
                osdTopBar.animate().cancel();
                osdTopBar.setTranslationY(-12f);
                osdTopBar.animate().translationY(0f).setDuration(200L).setInterpolator(new DecelerateInterpolator(1.5f)).start();
            }
        }
        updateLoadingUi();
        osd.animate().alpha(1f).setDuration(200L).setInterpolator(new DecelerateInterpolator(1.4f)).start();
        handler.removeCallbacks(osdHideRunnable);
        handler.postDelayed(osdHideRunnable, ZAPPING_BANNER_HIDE_MS);
    }

    void showOsd(boolean autoHide) {
        if (host.isInPipMode() || isScreenLocked) return;
        isZappingBannerMode = false;
        if (osdCenterCluster != null) {
            osdCenterCluster.setVisibility(View.VISIBLE);
        }
        host.refreshSideRails();
        host.refreshMediaProgressOnShow();
        if (host.isVodMode() && vodTickCallback != null) {
            handler.removeCallbacks(vodTickCallback);
            handler.postDelayed(vodTickCallback, 1000L);
        }
        boolean wasHidden = !isOsdVisible();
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

    void hideOsdAnimated() {
        if (vodTickCallback != null) handler.removeCallbacks(vodTickCallback);
        isZappingBannerMode = false;
        if (!isOsdVisible()) return;
        hideScrubPreview();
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
                if (osdCenterCluster != null) osdCenterCluster.setVisibility(View.VISIBLE);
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

    void dismissTransientOverlaysOnDiagOff() {
        if (vodTickCallback != null) handler.removeCallbacks(vodTickCallback);
        cancelNumericChannelInput();
        handler.removeCallbacks(toastHideRunnable);
        if (sheetScrim != null) sheetScrim.setVisibility(View.GONE);
        if (toastPill != null) toastPill.setVisibility(View.GONE);
    }
}

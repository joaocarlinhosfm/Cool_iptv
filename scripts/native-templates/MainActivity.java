package com.vorta.tv;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/** Activity principal Capacitor: regista NativePlayerPlugin, edge-to-edge real mobile, fundo #0E0E10 e limpeza do Live Preview TV. */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePlayerPlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            int darkBg = Color.parseColor("#0E0E10");
            window.getDecorView().setBackgroundColor(darkBg);
            if (PlayerSession.isTvDevice(this)) {
                window.setSoftInputMode(
                    WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                        | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
                );
                if (Build.VERSION.SDK_INT < 35) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    window.setStatusBarColor(darkBg);
                    window.setNavigationBarColor(darkBg);
                }
            } else {
                WindowCompat.setDecorFitsSystemWindows(window, false);
                window.clearFlags(
                    WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                        | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION
                );
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams lp = window.getAttributes();
                    lp.layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
                    window.setAttributes(lp);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    WindowManager.LayoutParams lp = window.getAttributes();
                    lp.layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                    window.setAttributes(lp);
                }
                if (Build.VERSION.SDK_INT < 35) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    window.setStatusBarColor(Color.TRANSPARENT);
                    window.setNavigationBarColor(Color.TRANSPARENT);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.setStatusBarContrastEnforced(false);
                }
                bindMobileEdgeToEdgeInsets();
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.setNavigationBarContrastEnforced(false);
            }
            WindowInsetsControllerCompat insets =
                new WindowInsetsControllerCompat(window, window.getDecorView());
            insets.setAppearanceLightStatusBars(false);
            insets.setAppearanceLightNavigationBars(false);
        }
    }

    private void pushSafeInsetsToWebView(int topDp, int bottomDp) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String js =
            "if(document&&document.documentElement){"
            + "document.documentElement.style.setProperty('--native-safe-top','" + topDp + "px');"
            + "document.documentElement.style.setProperty('--native-safe-bottom','" + bottomDp + "px');"
            + "}";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void clearEdgeToEdgePadding(View root) {
        if (root == null) return;
        root.setFitsSystemWindows(false);
        root.setPadding(0, 0, 0, 0);
        if (root instanceof ViewGroup) {
            ViewGroup vg = (ViewGroup) root;
            for (int i = 0; i < vg.getChildCount(); i++) {
                View child = vg.getChildAt(i);
                child.setFitsSystemWindows(false);
                child.setPadding(0, 0, 0, 0);
            }
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setFitsSystemWindows(false);
        }
    }

    private void bindMobileEdgeToEdgeInsets() {
        final View contentView = findViewById(android.R.id.content);
        if (contentView == null) return;
        clearEdgeToEdgePadding(contentView);
        ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            float density = Math.max(1f, getResources().getDisplayMetrics().density);
            final int topDp = Math.round(bars.top / density);
            final int bottomDp = ime.bottom > bars.bottom ? 0 : Math.round(bars.bottom / density);
            PlayerSession.setSafeInsetsDp(topDp, Math.round(bars.bottom / density));
            v.setPadding(0, 0, 0, Math.max(0, ime.bottom));
            pushSafeInsetsToWebView(topDp, bottomDp);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(contentView);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (!PlayerSession.isTvDevice(this)) {
            pushSafeInsetsToWebView(PlayerSession.getSafeTopDp(), PlayerSession.getSafeBottomDp());
            View contentView = findViewById(android.R.id.content);
            if (contentView != null) ViewCompat.requestApplyInsets(contentView);
        }
    }

    @Override
    public void onPause() {
        TvPreviewOverlay.stopActive();
        super.onPause();
    }
}

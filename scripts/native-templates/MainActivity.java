package com.vorta.tv;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/** Activity principal Capacitor: regista NativePlayerPlugin, edge-to-edge/safe-areas mobile, fundo #0A0F18 e limpeza do Live Preview TV. */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePlayerPlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            int darkBg = Color.parseColor("#0A0F18");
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
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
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

    private void bindMobileEdgeToEdgeInsets() {
        final View contentView = findViewById(android.R.id.content);
        if (contentView == null) return;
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

            if (getBridge() != null && getBridge().getWebView() != null) {
                final WebView webView = getBridge().getWebView();
                final String js =
                    "if(document&&document.documentElement){"
                    + "document.documentElement.style.setProperty('--native-safe-top','" + topDp + "px');"
                    + "document.documentElement.style.setProperty('--native-safe-bottom','" + bottomDp + "px');"
                    + "}";
                webView.post(() -> webView.evaluateJavascript(js, null));
            }
            return WindowInsetsCompat.CONSUMED;
        });
    }

    @Override
    public void onPause() {
        TvPreviewOverlay.stopActive();
        super.onPause();
    }
}

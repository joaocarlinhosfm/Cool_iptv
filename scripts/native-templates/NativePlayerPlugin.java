package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.app.UiModeManager;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("isTv", PlayerSession.isTvDevice(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pInfo.getLongVersionCode()
                : pInfo.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionCode", vCode);
            ret.put("versionName", pInfo.versionName != null ? pInfo.versionName : "1.0.0");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao ler versão instalada: " + e.getMessage());
        }
    }

    private boolean isAllowedOtaUrl(String rawUrl) {
        try {
            URL u = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
            return "github.com".equals(host)
                || host.endsWith(".github.com")
                || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    @PluginMethod
    public void downloadAndInstallUpdate(PluginCall call) {
        final String apkUrl = call.getString("url", "");
        final String expectedSha256 = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        if (apkUrl == null || apkUrl.trim().isEmpty()) {
            call.reject("URL do APK em falta.");
            return;
        }
        if (!isAllowedOtaUrl(apkUrl.trim())) {
            call.reject("Origem OTA não autorizada (apenas HTTPS GitHub Releases).");
            return;
        }

        final Context ctx = getContext();
        final Activity activity = getActivity();
        if (ctx == null || activity == null) {
            call.reject("Contexto Android indisponível.");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            activity.runOnUiThread(() -> {
                try {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(permIntent);
                    JSObject ret = new JSObject();
                    ret.put("needsPermission", true);
                    call.resolve(ret);
                } catch (Exception ex) {
                    call.reject("Ativa a permissão de instalar apps desconhecidas nas Definições do Android.");
                }
            });
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream out = null;
            File apkFile = new File(ctx.getCacheDir(), "vorta-update.apk");
            try {
                String currentUrl = apkUrl.trim();
                int redirects = 0;
                while (redirects < 6) {
                    if (!isAllowedOtaUrl(currentUrl)) {
                        call.reject("Redirecionamento OTA bloqueado para host não autorizado.");
                        return;
                    }
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "VORTA-OTA/2.7");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) break;
                        currentUrl = loc;
                        redirects++;
                        continue;
                    }
                    break;
                }

                if (conn == null || conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                    int st = conn != null ? conn.getResponseCode() : -1;
                    call.reject("Falha ao transferir APK (HTTP " + st + ")");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                in = conn.getInputStream();
                out = new FileOutputStream(apkFile);

                byte[] buffer = new byte[16384];
                long downloaded = 0L;
                int read;
                int lastPct = -1;

                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    downloaded += read;
                    int pct = totalBytes > 0
                        ? (int) Math.min(99, (downloaded * 100L) / totalBytes)
                        : 50;
                    if (pct != lastPct && (pct % 3 == 0 || pct >= 99)) {
                        lastPct = pct;
                        JSObject prog = new JSObject();
                        prog.put("percent", pct);
                        prog.put("downloadedMb", String.format(Locale.US, "%.1f", downloaded / (1024.0 * 1024.0)));
                        if (totalBytes > 0) {
                            prog.put("totalMb", String.format(Locale.US, "%.1f", totalBytes / (1024.0 * 1024.0)));
                        }
                        notifyListeners("otaProgress", prog);
                    }
                }
                out.flush();
                out.close();
                out = null;

                if (!expectedSha256.isEmpty()) {
                    String actualSha256 = bytesToHex(digest.digest());
                    if (!expectedSha256.equals(actualSha256)) {
                        apkFile.delete();
                        call.reject("Falha na verificação de integridade (SHA-256 inválido).");
                        return;
                    }
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);

                activity.runOnUiThread(() -> {
                    try {
                        activity.startActivity(installIntent);
                        JSObject ret = new JSObject();
                        ret.put("needsPermission", false);
                        call.resolve(ret);
                    } catch (Exception ex) {
                        call.reject("Não foi possível abrir o instalador: " + ex.getMessage());
                    }
                });
            } catch (Exception e) {
                if (apkFile.exists()) apkFile.delete();
                call.reject("Erro ao descarregar atualização: " + e.getMessage());
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void play(PluginCall call) {
        JSArray playlist = call.getArray("playlist");
        JSArray liveMatches = call.getArray("liveMatches");
        int startIndex = call.getInt("startIndex", 0);
        boolean isXtream = Boolean.TRUE.equals(call.getBoolean("isXtream", false));
        String liveFormat = call.getString("liveFormat", "m3u8");

        if (playlist == null || playlist.length() == 0) {
            call.reject("Lista de canais vazia.");
            return;
        }

        PlayerSession.playlist = playlist;
        PlayerSession.liveMatches = liveMatches != null ? liveMatches : new JSONArray();
        PlayerSession.startIndex = startIndex;
        PlayerSession.isXtream = isXtream;
        PlayerSession.liveFormat = liveFormat;

        Intent intent = new Intent(getContext(), ExoPlayerActivity.class);
        startActivityForResult(call, intent, "onExoPlayerResult");
    }

    @ActivityCallback
    private void onExoPlayerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result != null ? result.getData() : null;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || data == null) {
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        ret.put("cancelled", false);
        ret.put("lastIndex", data.getIntExtra("lastIndex", 0));
        ret.put("lastChannelId", data.getStringExtra("lastChannelId"));
        ret.put("liveFormat", data.getStringExtra("liveFormat"));
        String favJson = data.getStringExtra("favoriteChanges");
        try {
            ret.put("favoriteChanges", favJson != null ? new JSONArray(favJson) : new JSONArray());
        } catch (Exception e) {
            ret.put("favoriteChanges", new JSONArray());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");

        if (url == null || url.trim().isEmpty()) {
            call.reject("URL do canal em falta.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(url), "video/*");
            if (title != null && !title.isEmpty()) {
                intent.putExtra("title", title);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Abrir canal com");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Nenhum leitor externo disponível: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final boolean landscape = Boolean.TRUE.equals(call.getBoolean("landscape", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            View decorView = activity.getWindow().getDecorView();
            if (enabled) {
                decorView.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                );
                if (landscape) {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                }
            } else {
                decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
            call.resolve();
        });
    }
}

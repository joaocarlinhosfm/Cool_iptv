package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.provider.Settings;
import android.view.View;
import android.graphics.Color;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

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
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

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

    @PluginMethod
    public void httpGet(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL em falta.");
            return;
        }
        final String targetUrl = rawUrl.trim();
        final JSObject headersObj = call.getObject("headers");
        final int connectTimeoutMs = call.getInt("connectTimeout", 15000);
        final int readTimeoutMs = call.getInt("readTimeout", 25000);

        HTTP_EXECUTOR.execute(() -> {
            try {
                Request.Builder reqBuilder = new Request.Builder()
                    .url(targetUrl)
                    .get();

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        if (k == null || k.trim().isEmpty()) continue;
                        String v = headersObj.optString(k, "");
                        if (v != null && !v.isEmpty()) {
                            reqBuilder.header(k, v);
                        }
                    }
                }

                OkHttpClient client = VortaHttpClient.getApiClient(connectTimeoutMs, readTimeoutMs);
                try (Response response = client.newCall(reqBuilder.build()).execute()) {
                    ResponseBody body = response.body();
                    String bodyStr = body != null ? body.string() : "";
                    JSObject ret = new JSObject();
                    ret.put("status", response.code());
                    ret.put("data", bodyStr);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                Log.w(TAG, "httpGet (1.1.1.1 DoH) failed for " + targetUrl, e);
                call.reject("Erro de rede: " + e.getMessage());
            }
        });
    }

    private static final String TAG = "VORTA";
    private static final String EXPECTED_OTA_REPO = "__VORTA_EXPECTED_OTA_REPO__";
    private static final String KEYSTORE_ALIAS = "vorta_cred_aes_gcm_v1";
    private static final String SECURE_PREFS_NAME = "vorta_secure_creds";
    private static final ExecutorService OTA_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final ExecutorService HTTP_EXECUTOR = Executors.newFixedThreadPool(6);
    private static final ExecutorService VPN_EXECUTOR = Executors.newSingleThreadExecutor();
    private volatile String pendingWgConfig = "";
    private volatile boolean pendingWgAppOnly = true;
    private final AtomicBoolean otaInProgress = new AtomicBoolean(false);

    private static boolean isValidSha256Hex(String s) {
        if (s == null || s.length() != 64) return false;
        for (int i = 0; i < 64; i++) {
            char c = s.charAt(i);
            boolean hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
            if (!hex) return false;
        }
        return true;
    }

    private boolean isAllowedOtaUrl(String rawUrl, boolean isInitialUrl) {
        try {
            URL u = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
            String path = u.getPath() != null ? u.getPath() : "";
            String pinnedRepo = EXPECTED_OTA_REPO.trim().toLowerCase(Locale.ROOT);
            boolean hasPinnedRepo = !pinnedRepo.isEmpty() && !pinnedRepo.contains("__vorta_expected_ota_repo__");

            if ("github.com".equals(host)) {
                if (hasPinnedRepo) {
                    return path.toLowerCase(Locale.ROOT).startsWith("/" + pinnedRepo + "/releases/download/");
                }
                return path.toLowerCase(Locale.ROOT).contains("/releases/download/");
            }

            if (isInitialUrl) {
                return false;
            }

            // Redirecionamentos assinados oficiais de assets das GitHub Releases
            return "objects.githubusercontent.com".equals(host)
                || "release-assets.githubusercontent.com".equals(host)
                || "github-releases.githubusercontent.com".equals(host);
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
        if (!isValidSha256Hex(expectedSha256)) {
            call.reject("Assinatura SHA-256 obrigatória em falta ou inválida.");
            return;
        }
        if (!isAllowedOtaUrl(apkUrl.trim(), true)) {
            call.reject("Origem OTA não autorizada (repositório GitHub não correspondente).");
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
                Intent[] candidates = new Intent[]{
                    new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    ),
                    new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES),
                    new Intent(Settings.ACTION_SECURITY_SETTINGS)
                };
                boolean opened = false;
                for (Intent candidate : candidates) {
                    try {
                        candidate.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(candidate);
                        opened = true;
                        break;
                    } catch (Exception ignored) {
                        // Tentar próximo ecrã de definições compatível com TV Box
                    }
                }
                if (opened) {
                    JSObject ret = new JSObject();
                    ret.put("needsPermission", true);
                    call.resolve(ret);
                } else {
                    call.reject("Ativa a permissão de instalar apps desconhecidas nas Definições do Android.");
                }
            });
            return;
        }

        if (!otaInProgress.compareAndSet(false, true)) {
            call.reject("Já existe uma transferência de atualização em curso.");
            return;
        }

        OTA_EXECUTOR.execute(() -> {
            Response response = null;
            InputStream in = null;
            FileOutputStream out = null;
            File apkFile = new File(ctx.getCacheDir(), "vorta-update.apk");
            try {
                OkHttpClient otaClient = VortaHttpClient.getOtaClient();
                String currentUrl = apkUrl.trim();
                int redirects = 0;
                int finalStatus = -1;
                boolean followedMaxRedirects = false;
                while (redirects < 6) {
                    if (!isAllowedOtaUrl(currentUrl, redirects == 0)) {
                        call.reject("Redirecionamento OTA bloqueado para host não autorizado.");
                        return;
                    }
                    URL url = new URL(currentUrl);
                    Request req = new Request.Builder()
                        .url(currentUrl)
                        .header("User-Agent", "VORTA-OTA/2.29")
                        .get()
                        .build();
                    response = otaClient.newCall(req).execute();
                    int code = response.code();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = response.header("Location");
                        response.close();
                        response = null;
                        if (loc == null || loc.isEmpty()) {
                            call.reject("Redirecionamento OTA sem destino.");
                            return;
                        }
                        currentUrl = new URL(url, loc).toString();
                        redirects++;
                        if (redirects >= 6) {
                            followedMaxRedirects = true;
                        }
                        continue;
                    }
                    finalStatus = code;
                    break;
                }

                if (followedMaxRedirects || response == null || finalStatus < 200 || finalStatus >= 300) {
                    call.reject(followedMaxRedirects
                        ? "Demasiados redirecionamentos ao transferir APK."
                        : "Falha ao transferir APK (HTTP " + finalStatus + ")");
                    return;
                }

                ResponseBody body = response.body();
                if (body == null) {
                    call.reject("Resposta OTA vazia.");
                    return;
                }

                long totalBytes = body.contentLength();
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                in = body.byteStream();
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

                String actualSha256 = bytesToHex(digest.digest());
                if (!expectedSha256.equals(actualSha256)) {
                    apkFile.delete();
                    call.reject("Falha na verificação de integridade (SHA-256 inválido).");
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);

                if (activity.isFinishing() || activity.isDestroyed()) {
                    call.reject("A aplicação foi fechada antes de abrir o instalador.");
                    return;
                }

                activity.runOnUiThread(() -> {
                    if (activity.isFinishing() || activity.isDestroyed()) {
                        call.reject("A aplicação foi fechada antes de abrir o instalador.");
                        return;
                    }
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
                Log.w(TAG, "OTA download failed", e);
                if (apkFile.exists()) apkFile.delete();
                call.reject("Erro ao descarregar atualização: " + e.getMessage());
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (response != null) response.close();
                otaInProgress.set(false);
            }
        });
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

        PlayerSession.setSession(playlist, liveMatches, startIndex, isXtream, liveFormat);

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
        ret.put("isVod", data.getBooleanExtra("isVod", false));
        ret.put("positionMs", data.getLongExtra("positionMs", 0L));
        ret.put("durationMs", data.getLongExtra("durationMs", 0L));
        String favJson = data.getStringExtra("favoriteChanges");
        try {
            ret.put("favoriteChanges", favJson != null ? new JSONArray(favJson) : new JSONArray());
        } catch (Exception e) {
            Log.w(TAG, "Invalid favoriteChanges JSON from ExoPlayerActivity", e);
            ret.put("favoriteChanges", new JSONArray());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");
        boolean isWeb = Boolean.TRUE.equals(call.getBoolean("isWeb", false));

        if (url == null || url.trim().isEmpty()) {
            call.reject("URL em falta.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.");
            return;
        }

        String trimmedUrl = url.trim();
        String lowerUrl = trimmedUrl.toLowerCase(Locale.ROOT);
        boolean openAsWeb = isWeb
            || lowerUrl.contains("youtube.com/")
            || lowerUrl.contains("youtu.be/");

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            if (openAsWeb) {
                intent.setData(Uri.parse(trimmedUrl));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(intent);
            } else {
                intent.setDataAndType(Uri.parse(trimmedUrl), "video/*");
                if (title != null && !title.isEmpty()) {
                    intent.putExtra("title", title);
                }
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                Intent chooser = Intent.createChooser(intent, "Abrir canal com");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(chooser);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Nenhuma aplicação externa disponível: " + e.getMessage());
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
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window != null) {
                View decorView = window.getDecorView();
                WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, decorView);
                if (enabled) {
                    controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                    if (landscape) {
                        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    }
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setSystemBarsTheme(PluginCall call) {
        final boolean isLight = Boolean.TRUE.equals(call.getBoolean("isLight", false));
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window != null) {
                int bgColor = Color.parseColor(isLight ? "#FAFAFA" : "#0A0A0B");
                window.getDecorView().setBackgroundColor(bgColor);
                if (Build.VERSION.SDK_INT < 35) {
                    window.setStatusBarColor(bgColor);
                    window.setNavigationBarColor(bgColor);
                }
                WindowInsetsControllerCompat controller =
                    new WindowInsetsControllerCompat(window, window.getDecorView());
                controller.setAppearanceLightStatusBars(isLight);
                controller.setAppearanceLightNavigationBars(isLight);
            }
            call.resolve();
        });
    }

    private SecretKey getOrCreateAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            return (SecretKey) ks.getKey(KEYSTORE_ALIAS, null);
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return null;
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        kg.init(spec);
        return kg.generateKey();
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        final String value = call.getString("value", "");
        if (key.isEmpty()) {
            call.reject("Chave de segredo em falta.");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                JSObject ret = new JSObject();
                ret.put("stored", false);
                call.resolve(ret);
                return;
            }
            SecretKey secretKey = getOrCreateAesKey();
            if (secretKey == null) {
                JSObject ret = new JSObject();
                ret.put("stored", false);
                call.resolve(ret);
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String payload = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);

            SharedPreferences prefs = getContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(key, payload).apply();

            JSObject ret = new JSObject();
            ret.put("stored", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao encriptar credencial: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        if (key.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("value", "");
            call.resolve(ret);
            return;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            String payload = prefs.getString(key, "");
            if (payload == null || payload.isEmpty() || !payload.contains(":") || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                JSObject ret = new JSObject();
                ret.put("value", "");
                call.resolve(ret);
                return;
            }
            String[] parts = payload.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(parts[1], Base64.NO_WRAP);
            SecretKey secretKey = getOrCreateAesKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
            String plain = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);

            JSObject ret = new JSObject();
            ret.put("value", plain);
            call.resolve(ret);
        } catch (Exception e) {
            Log.w(TAG, "KeyStore decrypt failed for key=" + key, e);
            JSObject ret = new JSObject();
            ret.put("value", "");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void deleteSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        if (!key.isEmpty()) {
            SharedPreferences prefs = getContext().getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(key).apply();
        }
        call.resolve();
    }

    @PluginMethod
    public void connectWireGuard(PluginCall call) {
        final String config = call.getString("config", "");
        final boolean appOnly = Boolean.TRUE.equals(call.getBoolean("appOnly", true));
        if (config == null || config.trim().isEmpty()) {
            call.reject("Configuração WireGuard (.conf) em falta.");
            return;
        }

        final Context ctx = getContext();
        if (ctx == null) {
            call.reject("Contexto Android indisponível.");
            return;
        }

        try {
            VortaWireGuardManager.sanitizeConfig(config, ctx.getPackageName(), appOnly);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Ficheiro .conf inválido.");
            return;
        }

        Intent prepIntent = VpnService.prepare(ctx);
        if (prepIntent != null) {
            pendingWgConfig = config;
            pendingWgAppOnly = appOnly;
            startActivityForResult(call, prepIntent, "onVpnPermissionResult");
            return;
        }

        startWireGuardTunnelAsync(call, ctx, config, appOnly);
    }

    @ActivityCallback
    private void onVpnPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            JSObject ret = new JSObject();
            ret.put("connected", false);
            ret.put("permissionDenied", true);
            ret.put("state", "DOWN");
            call.resolve(ret);
            return;
        }
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Contexto Android indisponível.");
            return;
        }
        startWireGuardTunnelAsync(call, ctx, pendingWgConfig, pendingWgAppOnly);
    }

    private void startWireGuardTunnelAsync(PluginCall call, Context ctx, String config, boolean appOnly) {
        VPN_EXECUTOR.execute(() -> {
            try {
                String endpoint = VortaWireGuardManager.connect(ctx, config, appOnly);
                JSObject ret = new JSObject();
                ret.put("connected", true);
                ret.put("permissionDenied", false);
                ret.put("state", "UP");
                ret.put("endpoint", endpoint);
                call.resolve(ret);
            } catch (Exception e) {
                Log.w(TAG, "WireGuard connect failed", e);
                call.reject("Falha ao ligar WireGuard: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void disconnectWireGuard(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            JSObject ret = new JSObject();
            ret.put("connected", false);
            ret.put("state", "DOWN");
            call.resolve(ret);
            return;
        }
        VPN_EXECUTOR.execute(() -> {
            try {
                VortaWireGuardManager.disconnect(ctx);
                JSObject ret = new JSObject();
                ret.put("connected", false);
                ret.put("state", "DOWN");
                call.resolve(ret);
            } catch (Exception e) {
                Log.w(TAG, "WireGuard disconnect failed", e);
                call.reject("Erro ao desligar WireGuard: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getWireGuardStatus(PluginCall call) {
        Context ctx = getContext();
        boolean up = ctx != null && VortaWireGuardManager.isConnected(ctx);
        JSObject ret = new JSObject();
        ret.put("connected", up);
        ret.put("state", up ? "UP" : "DOWN");
        ret.put("endpoint", up ? VortaWireGuardManager.getActiveEndpoint() : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void setProxyConfig(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        String type = call.getString("type", "socks5");
        String host = call.getString("host", "");
        int port = call.getInt("port", 1080);
        String username = call.getString("username", "");
        String password = call.getString("password", "");

        if (enabled && (host == null || host.trim().isEmpty() || port < 1 || port > 65535)) {
            call.reject("Indica um servidor e uma porta válidos (1–65535) para o proxy.");
            return;
        }

        VortaHttpClient.configureProxy(enabled, type, host, port, username, password);
        VortaHttpClient.ProxyConfig active = VortaHttpClient.getProxyConfig();
        JSObject ret = new JSObject();
        ret.put("enabled", active.isActive());
        ret.put("type", active.type);
        ret.put("host", active.host);
        ret.put("port", active.port);
        call.resolve(ret);
    }

    @PluginMethod
    public void testNetworkConnection(PluginCall call) {
        HTTP_EXECUTOR.execute(() -> {
            long t0 = System.currentTimeMillis();
            try {
                Request req = new Request.Builder()
                    .url("https://1.1.1.1/cdn-cgi/trace")
                    .header("User-Agent", "VORTA-NetTest/2.27")
                    .get()
                    .build();
                OkHttpClient client = VortaHttpClient.getApiClient(8000, 10000);
                try (Response res = client.newCall(req).execute()) {
                    long latencyMs = Math.max(1L, System.currentTimeMillis() - t0);
                    ResponseBody body = res.body();
                    String txt = body != null ? body.string() : "";
                    String ip = "";
                    String loc = "";
                    for (String line : txt.split("\\r?\\n")) {
                        if (line.startsWith("ip=")) ip = line.substring(3).trim();
                        else if (line.startsWith("loc=")) loc = line.substring(4).trim();
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", res.isSuccessful());
                    ret.put("status", res.code());
                    ret.put("latencyMs", latencyMs);
                    ret.put("ip", ip);
                    ret.put("loc", loc);
                    ret.put("wireguard", getContext() != null && VortaWireGuardManager.isConnected(getContext()));
                    ret.put("proxyActive", VortaHttpClient.getProxyConfig().isActive());
                    call.resolve(ret);
                }
            } catch (Exception e) {
                Log.w(TAG, "testNetworkConnection failed", e);
                call.reject("Falha na ligação: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void showKeyboard(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                View target = getBridge() != null ? getBridge().getWebView() : activity.getCurrentFocus();
                if (target != null) {
                    target.requestFocus();
                    InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(target, InputMethodManager.SHOW_FORCED);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "showKeyboard failed", e);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void hideKeyboard(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                View target = activity.getCurrentFocus();
                if (target == null && getBridge() != null) {
                    target = getBridge().getWebView();
                }
                if (target != null) {
                    InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.hideSoftInputFromWindow(target.getWindowToken(), 0);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "hideKeyboard failed", e);
            }
            call.resolve();
        });
    }
}

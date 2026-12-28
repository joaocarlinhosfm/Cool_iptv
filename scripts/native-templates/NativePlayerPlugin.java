package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;

import androidx.activity.result.ActivityResult;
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

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Ponte Capacitor nativa VORTA: Media3, Live Preview TV, OkHttp DoH, WireGuard, KeyStore AES-256-GCM, OTA, IME e haptics. */
@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final String TAG = "VORTA";
    private static final int MAX_HTTP_GET_BYTES = 16 * 1024 * 1024;
    private static final long MAX_DOWNLOAD_CACHE_BYTES = 128L * 1024L * 1024L;
    private static final String CACHE_DL_PREFIX = "vorta-dl-";
    private static final ExecutorService HTTP_EXECUTOR = Executors.newFixedThreadPool(8);
    private static final ExecutorService PUBLIC_API_EXECUTOR = Executors.newFixedThreadPool(12);
    private static final ExecutorService VPN_EXECUTOR = Executors.newSingleThreadExecutor();
    private volatile String pendingWgConfig = "";
    private volatile boolean pendingWgAppOnly = true;

    private static boolean isAllowedHttpUrl(String url) {
        if (url == null) return false;
        String lower = url.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    private static void applyHeaders(Request.Builder builder, JSObject headersObj) {
        if (headersObj == null) return;
        Iterator<String> keys = headersObj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            if (k == null || k.trim().isEmpty()) continue;
            String v = headersObj.optString(k, "");
            if (v != null && !v.isEmpty()) {
                builder.header(k, v);
            }
        }
    }

    private static String readBoundedUtf8(ResponseBody body, int maxBytes) throws IOException {
        if (body == null) return "";
        long declaredLen = body.contentLength();
        if (declaredLen > maxBytes) {
            throw new IOException("Resposta excede o limite de memória (" + (maxBytes / (1024 * 1024)) + " MB).");
        }
        try (InputStream in = body.byteStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int total = 0;
            int read;
            while ((read = in.read(buf)) != -1) {
                total += read;
                if (total > maxBytes) {
                    throw new IOException("Resposta excede o limite de memória (" + (maxBytes / (1024 * 1024)) + " MB).");
                }
                out.write(buf, 0, read);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("isTv", PlayerSession.isTvDevice(getContext()));
        ret.put("safeTop", PlayerSession.getSafeTopDp());
        ret.put("safeBottom", PlayerSession.getSafeBottomDp());
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Contexto Android indisponível.");
                return;
            }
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
        if (!isAllowedHttpUrl(rawUrl)) {
            call.reject("URL inválido: apenas http:// ou https:// são permitidos.");
            return;
        }
        final String targetUrl = rawUrl.trim();
        final JSObject headersObj = call.getObject("headers");
        final int connectTimeoutMs = call.getInt("connectTimeout", 15000);
        final int readTimeoutMs = call.getInt("readTimeout", 25000);
        final boolean publicApi = Boolean.TRUE.equals(call.getBoolean("publicApi", false));
        final ExecutorService targetPool = publicApi ? PUBLIC_API_EXECUTOR : HTTP_EXECUTOR;

        targetPool.execute(() -> {
            try {
                Request.Builder reqBuilder = new Request.Builder()
                    .url(targetUrl)
                    .get();
                applyHeaders(reqBuilder, headersObj);

                OkHttpClient client = publicApi
                    ? VortaHttpClient.getPublicApiClient(connectTimeoutMs, readTimeoutMs)
                    : VortaHttpClient.getApiClient(connectTimeoutMs, readTimeoutMs);
                try (Response response = client.newCall(reqBuilder.build()).execute()) {
                    String bodyStr = readBoundedUtf8(response.body(), MAX_HTTP_GET_BYTES);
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

    @PluginMethod
    public void downloadToCache(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        if (!isAllowedHttpUrl(rawUrl)) {
            call.reject("URL inválido: apenas http:// ou https:// são permitidos.");
            return;
        }
        final Context ctx = getContext();
        if (ctx == null) {
            call.reject("Contexto Android indisponível.");
            return;
        }
        final String targetUrl = rawUrl.trim();
        final JSObject headersObj = call.getObject("headers");
        final int connectTimeoutMs = call.getInt("connectTimeout", 20000);
        final int readTimeoutMs = call.getInt("readTimeout", 85000);

        HTTP_EXECUTOR.execute(() -> {
            File outFile = new File(ctx.getCacheDir(), CACHE_DL_PREFIX + UUID.randomUUID() + ".tmp");
            try {
                Request.Builder reqBuilder = new Request.Builder()
                    .url(targetUrl)
                    .get();
                applyHeaders(reqBuilder, headersObj);

                OkHttpClient client = VortaHttpClient.getApiClient(connectTimeoutMs, readTimeoutMs);
                try (Response response = client.newCall(reqBuilder.build()).execute()) {
                    int code = response.code();
                    if (code < 200 || code >= 300) {
                        JSObject ret = new JSObject();
                        ret.put("status", code);
                        ret.put("filePath", "");
                        ret.put("sizeBytes", 0);
                        call.resolve(ret);
                        return;
                    }
                    ResponseBody body = response.body();
                    if (body == null) {
                        call.reject("Resposta vazia ao transferir ficheiro.");
                        return;
                    }
                    long declaredLen = body.contentLength();
                    if (declaredLen > MAX_DOWNLOAD_CACHE_BYTES) {
                        call.reject("Ficheiro demasiado grande (> 128 MB).");
                        return;
                    }

                    long written = 0L;
                    try (InputStream in = body.byteStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            written += read;
                            if (written > MAX_DOWNLOAD_CACHE_BYTES) {
                                throw new IOException("Ficheiro excede o limite de 128 MB.");
                            }
                            out.write(buf, 0, read);
                        }
                        out.flush();
                    }

                    JSObject ret = new JSObject();
                    ret.put("status", code);
                    ret.put("filePath", outFile.getCanonicalPath());
                    ret.put("sizeBytes", written);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                if (outFile.exists()) outFile.delete();
                Log.w(TAG, "downloadToCache failed for " + targetUrl, e);
                call.reject("Erro ao descarregar ficheiro: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteCacheFile(PluginCall call) {
        final String filePath = call.getString("filePath", "");
        final Context ctx = getContext();
        if (ctx != null && filePath != null && !filePath.trim().isEmpty()) {
            try {
                File cacheDir = ctx.getCacheDir().getCanonicalFile();
                File target = new File(filePath.trim()).getCanonicalFile();
                String cachePrefix = cacheDir.getPath() + File.separator;
                if (target.getPath().startsWith(cachePrefix) && target.getName().startsWith(CACHE_DL_PREFIX)) {
                    target.delete();
                }
            } catch (Exception e) {
                Log.w(TAG, "deleteCacheFile failed", e);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstallUpdate(PluginCall call) {
        VortaOtaManager.downloadAndInstall(
            getActivity(),
            getContext(),
            call,
            payload -> notifyListeners("otaProgress", payload)
        );
    }

    @PluginMethod
    public void startChannelPreview(PluginCall call) {
        String url = call.getString("url", "");
        double left = call.getDouble("left", 0.0);
        double top = call.getDouble("top", 0.0);
        double width = call.getDouble("width", 0.0);
        double height = call.getDouble("height", 0.0);
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        JSObject headersObj = call.getObject("headers");
        JSObject drmObj = call.getObject("drm");

        if (url == null || url.trim().isEmpty() || width < 40 || height < 24) {
            TvPreviewOverlay.stopActive();
            call.resolve();
            return;
        }
        org.json.JSONObject meta = null;
        if (headersObj != null || drmObj != null) {
            meta = new org.json.JSONObject();
            try {
                if (headersObj != null) meta.put("headers", new org.json.JSONObject(headersObj.toString()));
                if (drmObj != null) meta.put("drm", new org.json.JSONObject(drmObj.toString()));
            } catch (Exception ignored) {
                // Manter meta parcial se serialização falhar
            }
        }
        TvPreviewOverlay.start(
            getActivity(),
            url,
            (float) left,
            (float) top,
            (float) width,
            (float) height,
            muted,
            meta
        );
        call.resolve();
    }

    @PluginMethod
    public void stopChannelPreview(PluginCall call) {
        TvPreviewOverlay.stopActive();
        call.resolve();
    }

    private static String resolveInitialTargetUrl(JSONArray playlist, int startIndex, boolean isXtream, String liveFormat) {
        if (playlist == null || playlist.length() == 0) return "";
        int bounded = Math.max(0, Math.min(startIndex, playlist.length() - 1));
        org.json.JSONObject item = playlist.optJSONObject(bounded);
        if (item == null) return "";
        if (isXtream) {
            String hlsUrl = item.optString("hlsUrl", "");
            String tsUrl = item.optString("tsUrl", "");
            if ("ts".equalsIgnoreCase(liveFormat) && !tsUrl.isEmpty()) return tsUrl;
            if (!hlsUrl.isEmpty()) return hlsUrl;
        }
        return item.optString("url", "");
    }

    @PluginMethod
    public void play(PluginCall call) {
        JSArray playlist = call.getArray("playlist");
        JSArray liveMatches = call.getArray("liveMatches");
        int startIndex = call.getInt("startIndex", 0);
        boolean isXtream = Boolean.TRUE.equals(call.getBoolean("isXtream", false));
        String liveFormat = call.getString("liveFormat", "m3u8");

        if (playlist == null || playlist.length() == 0) {
            TvPreviewOverlay.stopActive();
            call.reject("Lista de canais vazia.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            TvPreviewOverlay.stopActive();
            call.reject("Atividade Android indisponível.");
            return;
        }

        try {
            JSONArray copy = new JSONArray(playlist.toString());
            JSONArray liveCopy = liveMatches != null ? new JSONArray(liveMatches.toString()) : new JSONArray();
            String startUrl = resolveInitialTargetUrl(copy, startIndex, isXtream, liveFormat);

            // Handoff 0-conexões extra se o canal selecionado já está ativo no Live Preview;
            // caso contrário liberta imediatamente o preview para nunca abrir 2 ligações IPTV simultâneas
            TvPreviewOverlay.handoffIfMatchingUrl(startUrl);
            TvPreviewOverlay.stopActive();

            PlayerSession.setSession(copy, liveCopy, startIndex, isXtream, liveFormat);

            Intent intent = new Intent(activity, ExoPlayerActivity.class);
            startActivityForResult(call, intent, "onPlayerFinished");
        } catch (Exception e) {
            TvPreviewOverlay.stopActive();
            call.reject("Erro ao abrir leitor Media3: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void onPlayerFinished(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result != null && result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Intent data = result.getData();
            ret.put("lastIndex", data.getIntExtra("lastIndex", 0));
            ret.put("lastChannelId", data.getStringExtra("lastChannelId"));
            ret.put("liveFormat", data.getStringExtra("liveFormat"));
            ret.put("isVod", data.getBooleanExtra("isVod", false));
            ret.put("positionMs", data.getLongExtra("positionMs", 0L));
            ret.put("durationMs", data.getLongExtra("durationMs", 0L));
            ret.put("favoriteChanges", data.getStringExtra("favoriteChanges"));
            ret.put("cancelled", false);
        } else {
            ret.put("cancelled", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "VORTA");
        boolean isWeb = Boolean.TRUE.equals(call.getBoolean("isWeb", false));

        if (!isAllowedHttpUrl(url)) {
            call.reject("URL em falta ou inválido.");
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
        final boolean isOled = Boolean.TRUE.equals(call.getBoolean("isOled", false));
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window != null) {
                String bgHex = isLight ? "#EEF2F6" : (isOled ? "#000000" : "#0E0E10");
                int bgColor = Color.parseColor(bgHex);
                window.getDecorView().setBackgroundColor(bgColor);
                if (Build.VERSION.SDK_INT < 35) {
                    boolean isTv = PlayerSession.isTvDevice(activity);
                    window.setStatusBarColor(isTv ? bgColor : Color.TRANSPARENT);
                    window.setNavigationBarColor(isTv ? bgColor : Color.TRANSPARENT);
                }
                WindowInsetsControllerCompat controller =
                    new WindowInsetsControllerCompat(window, window.getDecorView());
                controller.setAppearanceLightStatusBars(isLight);
                controller.setAppearanceLightNavigationBars(isLight);
            }
            JSObject ret = new JSObject();
            ret.put("safeTop", PlayerSession.getSafeTopDp());
            ret.put("safeBottom", PlayerSession.getSafeBottomDp());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void hapticTap(PluginCall call) {
        final Activity activity = getActivity();
        if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
            activity.runOnUiThread(() -> {
                Window w = activity.getWindow();
                View decor = w != null ? w.getDecorView() : null;
                if (decor != null) {
                    decor.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                }
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        final String value = call.getString("value", "");
        if (key.isEmpty()) {
            call.reject("Chave de segredo em falta.");
            return;
        }
        final Context ctx = getContext();
        if (ctx == null) {
            JSObject ret = new JSObject();
            ret.put("stored", false);
            call.resolve(ret);
            return;
        }
        try {
            boolean stored = VortaKeyStore.setSecret(ctx, key, value);
            JSObject ret = new JSObject();
            ret.put("stored", stored);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Erro ao encriptar credencial: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        VortaKeyStore.ReadResult res = VortaKeyStore.readSecret(getContext(), key);
        JSObject ret = new JSObject();
        ret.put("value", res.value);
        ret.put("found", res.found);
        ret.put("failed", res.failed);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteSecret(PluginCall call) {
        final String key = call.getString("key", "").trim();
        VortaKeyStore.deleteSecret(getContext(), key);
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
        final String cfg = pendingWgConfig;
        final boolean appOnly = pendingWgAppOnly;
        pendingWgConfig = "";
        pendingWgAppOnly = true;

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
        startWireGuardTunnelAsync(call, ctx, cfg, appOnly);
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
    public void testNetworkConnection(PluginCall call) {
        PUBLIC_API_EXECUTOR.execute(() -> {
            long t0 = System.currentTimeMillis();
            try {
                Request req = new Request.Builder()
                    .url("https://1.1.1.1/cdn-cgi/trace")
                    .header("User-Agent", "VORTA-NetTest/2.35")
                    .get()
                    .build();
                OkHttpClient client = VortaHttpClient.getPublicApiClient(8000, 10000);
                try (Response res = client.newCall(req).execute()) {
                    long latencyMs = Math.max(1L, System.currentTimeMillis() - t0);
                    String txt = readBoundedUtf8(res.body(), 65536);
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
                    if (!target.hasFocus()) {
                        target.requestFocus();
                    }
                    Window window = activity.getWindow();
                    if (window != null) {
                        WindowInsetsControllerCompat controller =
                            new WindowInsetsControllerCompat(window, target);
                        controller.show(WindowInsetsCompat.Type.ime());
                    }
                    InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(target, InputMethodManager.SHOW_IMPLICIT);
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
                    Window window = activity.getWindow();
                    if (window != null) {
                        WindowInsetsControllerCompat controller =
                            new WindowInsetsControllerCompat(window, target);
                        controller.hide(WindowInsetsCompat.Type.ime());
                    }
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

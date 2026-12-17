package com.vorta.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Gestor de atualizações OTA (Over-the-Air) da VORTA (v2.30.0).
 * - Allowlist de repositório GitHub + redirecionamentos oficiais de assets
 * - Verificação obrigatória SHA-256 antes de abrir o instalador FileProvider
 * - Fallback em cadeia de permissões de fontes desconhecidas para Android TV Boxes
 */
final class VortaOtaManager {

    interface ProgressListener {
        void onProgress(JSObject payload);
    }

    private static final String TAG = "VORTA-OTA";
    private static final String EXPECTED_OTA_REPO = "__VORTA_EXPECTED_OTA_REPO__";
    private static final long MAX_OTA_APK_BYTES = 150L * 1024L * 1024L;
    private static final ExecutorService OTA_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean otaInProgress = new AtomicBoolean(false);

    private VortaOtaManager() {}

    private static boolean isValidSha256Hex(String s) {
        if (s == null || s.length() != 64) return false;
        for (int i = 0; i < 64; i++) {
            char c = s.charAt(i);
            boolean hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
            if (!hex) return false;
        }
        return true;
    }

    private static boolean isAllowedOtaUrl(String rawUrl, boolean isInitialUrl) {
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

    static void downloadAndInstall(
        final Activity activity,
        final Context ctx,
        final PluginCall call,
        final ProgressListener progressListener
    ) {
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
                        .header("User-Agent", "VORTA-OTA/2.35")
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
                if (totalBytes > MAX_OTA_APK_BYTES) {
                    call.reject("Ficheiro OTA excede o tamanho máximo permitido (150 MB).");
                    return;
                }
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
                    downloaded += read;
                    if (downloaded > MAX_OTA_APK_BYTES) {
                        throw new IllegalStateException("Transferência OTA excedeu o limite máximo (150 MB).");
                    }
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    int pct = totalBytes > 0
                        ? (int) Math.min(99, (downloaded * 100L) / totalBytes)
                        : 50;
                    if (pct != lastPct && (pct % 3 == 0 || pct >= 99)) {
                        lastPct = pct;
                        if (progressListener != null) {
                            JSObject prog = new JSObject();
                            prog.put("percent", pct);
                            prog.put("downloadedMb", String.format(Locale.US, "%.1f", downloaded / (1024.0 * 1024.0)));
                            if (totalBytes > 0) {
                                prog.put("totalMb", String.format(Locale.US, "%.1f", totalBytes / (1024.0 * 1024.0)));
                            }
                            progressListener.onProgress(prog);
                        }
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
}

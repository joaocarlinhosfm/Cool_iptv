package com.vorta.tv;

import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import javax.net.SocketFactory;

import okhttp3.ConnectionPool;
import okhttp3.Dns;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.dnsoverhttps.DnsOverHttps;

/**
 * Cliente HTTP nativo unificado da VORTA com:
 * - Pool único partilhado (ROOT_CLIENT + ConnectionPool + Dispatcher)
 * - DNS Cloudflare 1.1.1.1 (DoH) para IPTV/streams e SYSTEM_FIRST_DNS (DNS do sistema com fallback DoH) para APIs públicas
 * - Anti-DPI TCP/SNI apenas em streams/IPTV (Android 10+, desativado em APIs públicas HTTPS e OTA)
 */
final class VortaHttpClient {

    private static final String TAG = "VORTA-NET";
    private static final String CLOUDFLARE_DOH_URL = "https://cloudflare-dns.com/dns-query";
    private static final long DNS_CACHE_TTL_MS = 5L * 60L * 1000L;
    private static final int DNS_CACHE_MAX_ENTRIES = 256;

    private static volatile OkHttpClient rootClient;
    private static volatile OkHttpClient baseClient;
    private static volatile OkHttpClient streamClient;
    private static volatile OkHttpClient otaClient;
    private static final SocketFactory ANTI_DPI_SOCKET_FACTORY = new AntiDpiSocketFactory();

    private VortaHttpClient() {}

    private static OkHttpClient getRootClient() {
        OkHttpClient local = rootClient;
        if (local != null) return local;
        synchronized (VortaHttpClient.class) {
            if (rootClient == null) {
                ConnectionPool sharedPool = new ConnectionPool(8, 2, TimeUnit.MINUTES);
                OkHttpClient bootstrap = new OkHttpClient.Builder()
                    .connectionPool(sharedPool)
                    .connectTimeout(6, TimeUnit.SECONDS)
                    .readTimeout(6, TimeUnit.SECONDS)
                    .writeTimeout(6, TimeUnit.SECONDS)
                    .retryOnConnectionFailure(true)
                    .build();

                Dns cfDns = new CloudflareDoHDns(bootstrap);

                rootClient = bootstrap.newBuilder()
                    .dns(cfDns)
                    .followRedirects(true)
                    .followSslRedirects(true)
                    .retryOnConnectionFailure(true)
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(25, TimeUnit.SECONDS)
                    .build();
            }
            return rootClient;
        }
    }

    private static final class DnsCacheEntry {
        final List<InetAddress> addresses;
        final long expiresAt;

        DnsCacheEntry(List<InetAddress> addresses, long expiresAt) {
            this.addresses = addresses;
            this.expiresAt = expiresAt;
        }
    }

    private static final class CloudflareDoHDns implements Dns {
        private final Dns dohDelegate;
        private final ConcurrentHashMap<String, DnsCacheEntry> cache = new ConcurrentHashMap<>();

        CloudflareDoHDns(OkHttpClient bootstrapClient) {
            Dns built = null;
            try {
                built = new DnsOverHttps.Builder()
                    .client(bootstrapClient)
                    .url(HttpUrl.get(CLOUDFLARE_DOH_URL))
                    .bootstrapDnsHosts(
                        InetAddress.getByName("1.1.1.1"),
                        InetAddress.getByName("1.0.0.1")
                    )
                    .includeIPv6(false)
                    .build();
            } catch (Exception e) {
                Log.w(TAG, "Cloudflare DoH init failed, falling back to system DNS", e);
            }
            this.dohDelegate = built;
        }

        private static boolean isLocalOrIpHost(String host) {
            if (host == null || host.isEmpty()) return true;
            String lower = host.toLowerCase(Locale.ROOT);
            if ("localhost".equals(lower) || lower.endsWith(".local") || lower.endsWith(".lan") || lower.endsWith(".internal")) {
                return true;
            }
            if (lower.indexOf(':') >= 0) return true;
            boolean allIpChars = true;
            for (int i = 0; i < lower.length(); i++) {
                char c = lower.charAt(i);
                if (!((c >= '0' && c <= '9') || c == '.')) {
                    allIpChars = false;
                    break;
                }
            }
            return allIpChars;
        }

        @NonNull
        @Override
        public List<InetAddress> lookup(@NonNull String hostname) throws UnknownHostException {
            if (dohDelegate == null || isLocalOrIpHost(hostname)) {
                return Dns.SYSTEM.lookup(hostname);
            }

            String key = hostname.toLowerCase(Locale.ROOT);
            long now = System.currentTimeMillis();
            DnsCacheEntry cached = cache.get(key);
            if (cached != null && now < cached.expiresAt && !cached.addresses.isEmpty()) {
                return cached.addresses;
            }

            try {
                List<InetAddress> resolved = dohDelegate.lookup(hostname);
                if (resolved != null && !resolved.isEmpty()) {
                    if (cache.size() >= DNS_CACHE_MAX_ENTRIES) {
                        cache.clear();
                    }
                    cache.put(key, new DnsCacheEntry(resolved, now + DNS_CACHE_TTL_MS));
                    return resolved;
                }
            } catch (Exception e) {
                Log.w(TAG, "Cloudflare 1.1.1.1 DoH lookup failed for " + hostname + ", using system DNS", e);
            }

            return Dns.SYSTEM.lookup(hostname);
        }
    }

    private static OkHttpClient getBaseClient() {
        OkHttpClient local = baseClient;
        if (local != null) return local;
        synchronized (VortaHttpClient.class) {
            if (baseClient == null) {
                OkHttpClient.Builder baseBuilder = getRootClient().newBuilder();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    baseBuilder.socketFactory(ANTI_DPI_SOCKET_FACTORY);
                }
                baseClient = baseBuilder.build();
            }
            return baseClient;
        }
    }

    static OkHttpClient getStreamClient() {
        OkHttpClient local = streamClient;
        if (local != null) return local;
        synchronized (VortaHttpClient.class) {
            if (streamClient == null) {
                streamClient = getBaseClient().newBuilder()
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(15, TimeUnit.SECONDS)
                    .followRedirects(true)
                    .followSslRedirects(true)
                    .build();
            }
            return streamClient;
        }
    }

    static OkHttpClient getApiClient(int connectTimeoutMs, int readTimeoutMs) {
        int safeConnect = Math.max(4000, Math.min(60000, connectTimeoutMs));
        int safeRead = Math.max(5000, Math.min(120000, readTimeoutMs));
        return getBaseClient().newBuilder()
            .connectTimeout(safeConnect, TimeUnit.MILLISECONDS)
            .readTimeout(safeRead, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build();
    }

    /**
     * Cliente dedicado para APIs públicas HTTPS (ESPN, TMDB, Wikipedia, TheSportsDB, version.json):
     * usa SYSTEM_FIRST_DNS (DNS da rede com fallback DoH 1.1.1.1),
     * mas SEM fragmentação Anti-DPI que causa rejeição/timeout de handshake TLS em CDNs públicas.
     */
    private static final Dns SYSTEM_FIRST_DNS = hostname -> {
        try {
            List<InetAddress> sys = Dns.SYSTEM.lookup(hostname);
            if (sys != null && !sys.isEmpty()) return sys;
        } catch (UnknownHostException ignored) {
            // Fallback imediato para Cloudflare DoH caso o DNS da rede falhe
        }
        return getRootClient().dns().lookup(hostname);
    };

    static OkHttpClient getPublicApiClient(int connectTimeoutMs, int readTimeoutMs) {
        int safeConnect = Math.max(4000, Math.min(30000, connectTimeoutMs));
        int safeRead = Math.max(5000, Math.min(60000, readTimeoutMs));
        return getBaseClient().newBuilder()
            .dns(SYSTEM_FIRST_DNS)
            .socketFactory(SocketFactory.getDefault())
            .connectTimeout(safeConnect, TimeUnit.MILLISECONDS)
            .readTimeout(safeRead, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build();
    }

    static OkHttpClient getOtaClient() {
        OkHttpClient local = otaClient;
        if (local != null) return local;
        synchronized (VortaHttpClient.class) {
            if (otaClient == null) {
                otaClient = getBaseClient().newBuilder()
                    .socketFactory(SocketFactory.getDefault())
                    .followRedirects(false)
                    .followSslRedirects(false)
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(30, TimeUnit.SECONDS)
                    .build();
            }
            return otaClient;
        }
    }
}

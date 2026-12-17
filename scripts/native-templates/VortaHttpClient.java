package com.vorta.tv;

import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;

import java.net.Authenticator;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.PasswordAuthentication;
import java.net.Proxy;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import javax.net.SocketFactory;

import okhttp3.ConnectionPool;
import okhttp3.Credentials;
import okhttp3.Dns;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Response;
import okhttp3.dnsoverhttps.DnsOverHttps;

/**
 * Cliente HTTP nativo unificado da VORTA (v2.36.2) com:
 * - Pool único partilhado (ROOT_CLIENT + ConnectionPool + Dispatcher) sem vazamento de threads ao trocar proxy
 * - DNS Cloudflare 1.1.1.1 (DoH) para IPTV/streams e SYSTEM_FIRST_DNS (DNS do sistema com fallback DoH) para APIs públicas
 * - Anti-DPI TCP/SNI apenas em streams/IPTV (Android 10+, desativado em APIs públicas HTTPS, OTA e sob Proxy)
 * - Suporte opcional a Proxy SOCKS5 e HTTP (com autenticação isolada) sem evictAll redundante
 */
final class VortaHttpClient {

    private static final String TAG = "VORTA-NET";
    private static final String CLOUDFLARE_DOH_URL = "https://cloudflare-dns.com/dns-query";
    private static final long DNS_CACHE_TTL_MS = 5L * 60L * 1000L;
    private static final int DNS_CACHE_MAX_ENTRIES = 256;

    static final class ProxyConfig {
        final boolean enabled;
        final String type; // "socks5" | "http"
        final String host;
        final int port;
        final String username;
        final String password;

        ProxyConfig(boolean enabled, String type, String host, int port, String username, String password) {
            this.enabled = enabled;
            this.type = "http".equalsIgnoreCase(type) ? "http" : "socks5";
            this.host = host != null ? host.trim() : "";
            this.port = port;
            this.username = username != null ? username.trim() : "";
            this.password = password != null ? password : "";
        }

        boolean isActive() {
            return enabled && !host.isEmpty() && port >= 1 && port <= 65535;
        }

        boolean sameAs(ProxyConfig other) {
            if (other == null) return false;
            boolean thisOn = isActive();
            boolean otherOn = other.isActive();
            if (!thisOn && !otherOn) return true;
            return thisOn == otherOn
                && port == other.port
                && type.equals(other.type)
                && host.equalsIgnoreCase(other.host)
                && username.equals(other.username)
                && password.equals(other.password);
        }
    }

    private static volatile ProxyConfig proxyConfig = new ProxyConfig(false, "socks5", "", 0, "", "");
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

    static synchronized void configureProxy(
        boolean enabled,
        String type,
        String host,
        int port,
        String username,
        String password
    ) {
        ProxyConfig next = new ProxyConfig(enabled, type, host, port, username, password);
        if (next.sameAs(proxyConfig)) {
            return;
        }
        proxyConfig = next;

        if (next.isActive() && "socks5".equals(next.type) && !next.username.isEmpty()) {
            final String expectedHost = next.host.toLowerCase(Locale.ROOT);
            final int expectedPort = next.port;
            final String user = next.username;
            final char[] passChars = next.password.toCharArray();
            Authenticator.setDefault(new Authenticator() {
                @Override
                protected PasswordAuthentication getPasswordAuthentication() {
                    String reqHost = getRequestingHost() != null ? getRequestingHost().toLowerCase(Locale.ROOT) : "";
                    String reqProto = getRequestingProtocol() != null ? getRequestingProtocol().toUpperCase(Locale.ROOT) : "";
                    int reqPort = getRequestingPort();
                    boolean isSocks = reqProto.startsWith("SOCKS") || getRequestorType() == RequestorType.PROXY;
                    boolean hostOk = reqHost.isEmpty() || reqHost.equals(expectedHost);
                    boolean portOk = reqPort <= 0 || reqPort == expectedPort;
                    if (isSocks && hostOk && portOk) {
                        return new PasswordAuthentication(user, passChars);
                    }
                    return null;
                }
            });
        } else {
            Authenticator.setDefault(null);
        }

        OkHttpClient root = rootClient;
        if (root != null) {
            root.connectionPool().evictAll();
        }
        baseClient = null;
        streamClient = null;
        otaClient = null;
        Log.i(TAG, next.isActive()
            ? ("Proxy " + next.type.toUpperCase(Locale.ROOT) + " ativado: " + next.host + ":" + next.port)
            : "Proxy desativado (ligação direta 1.1.1.1 + Anti-DPI)");
    }

    static ProxyConfig getProxyConfig() {
        return proxyConfig;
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

    private static int responseCount(Response response) {
        int count = 1;
        Response prior = response.priorResponse();
        while (prior != null) {
            count++;
            prior = prior.priorResponse();
        }
        return count;
    }

    private static OkHttpClient getBaseClient() {
        OkHttpClient local = baseClient;
        if (local != null) return local;
        synchronized (VortaHttpClient.class) {
            if (baseClient == null) {
                OkHttpClient.Builder baseBuilder = getRootClient().newBuilder();

                ProxyConfig cfg = proxyConfig;
                if (cfg.isActive()) {
                    Proxy.Type pType = "http".equals(cfg.type) ? Proxy.Type.HTTP : Proxy.Type.SOCKS;
                    Proxy proxy = new Proxy(pType, new InetSocketAddress(cfg.host, cfg.port));
                    baseBuilder.proxy(proxy);
                    if ("http".equals(cfg.type) && !cfg.username.isEmpty()) {
                        final String credential = Credentials.basic(cfg.username, cfg.password);
                        baseBuilder.proxyAuthenticator((route, response) -> {
                            if (responseCount(response) >= 3) return null;
                            if (credential.equals(response.request().header("Proxy-Authorization"))) {
                                return null;
                            }
                            return response.request().newBuilder()
                                .header("Proxy-Authorization", credential)
                                .build();
                        });
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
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
     * usa SYSTEM_FIRST_DNS (DNS da rede com fallback DoH 1.1.1.1) + proxy (se ativo),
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

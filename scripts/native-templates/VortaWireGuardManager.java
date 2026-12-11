package com.vorta.tv;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;

import com.wireguard.android.backend.GoBackend;
import com.wireguard.android.backend.Tunnel;
import com.wireguard.config.Config;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Gestor nativo WireGuard (userspace GoBackend) integrado na VORTA (v2.27.0).
 * - Importa ficheiros .conf (ex.: Proton VPN Free, Mullvad ou VPS próprio).
 * - Sanitiza chaves desktop wg-quick incompatíveis com Android e aplica split-tunnel
 *   exclusivo para o pacote da VORTA (IncludedApplications = com.vorta.tv) por defeito.
 */
final class VortaWireGuardManager {

    private static final String TAG = "VORTA-WG";
    private static final String TUNNEL_NAME = "vorta_wg";

    private static final Set<String> INTERFACE_KEYS = new HashSet<>(Arrays.asList(
        "privatekey", "address", "dns", "mtu", "listenport",
        "includedapplications", "excludedapplications"
    ));

    private static final Set<String> PEER_KEYS = new HashSet<>(Arrays.asList(
        "publickey", "presharedkey", "allowedips", "endpoint", "persistentkeepalive"
    ));

    private static volatile GoBackend backend;
    private static volatile String activeEndpoint = "";

    private static final Tunnel TUNNEL = new Tunnel() {
        @NonNull
        @Override
        public String getName() {
            return TUNNEL_NAME;
        }

        @Override
        public void onStateChange(@NonNull State newState) {
            Log.i(TAG, "WireGuard tunnel state -> " + newState.name());
            if (newState == State.DOWN) {
                activeEndpoint = "";
            }
        }
    };

    private VortaWireGuardManager() {}

    private static GoBackend getBackend(Context context) {
        GoBackend local = backend;
        if (local != null) return local;
        synchronized (VortaWireGuardManager.class) {
            if (backend == null) {
                backend = new GoBackend(context.getApplicationContext());
            }
            return backend;
        }
    }

    static String extractEndpoint(String rawConf) {
        if (rawConf == null || rawConf.isEmpty()) return "";
        String[] lines = rawConf.split("\\r?\\n");
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
            int eq = trimmed.indexOf('=');
            if (eq <= 0) continue;
            String key = trimmed.substring(0, eq).trim().toLowerCase(Locale.ROOT);
            if ("endpoint".equals(key)) {
                return trimmed.substring(eq + 1).trim();
            }
        }
        return "";
    }

    static String sanitizeConfig(String rawConf, String packageName, boolean appOnly) {
        StringBuilder out = new StringBuilder();
        String section = "";
        boolean hasAppFilter = false;
        boolean hasInterface = false;
        boolean hasPeer = false;

        String[] lines = String.valueOf(rawConf != null ? rawConf : "").split("\\r?\\n");
        StringBuilder ifaceBody = new StringBuilder();
        StringBuilder peerBody = new StringBuilder();

        for (String rawLine : lines) {
            String trimmed = rawLine.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith(";")) {
                continue;
            }
            if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
                String sec = trimmed.substring(1, trimmed.length() - 1).trim().toLowerCase(Locale.ROOT);
                if ("interface".equals(sec)) {
                    section = "interface";
                    hasInterface = true;
                } else if ("peer".equals(sec)) {
                    section = "peer";
                    hasPeer = true;
                    if (peerBody.length() > 0) {
                        peerBody.append("\n");
                    }
                    peerBody.append("[Peer]\n");
                } else {
                    section = "";
                }
                continue;
            }

            int eq = trimmed.indexOf('=');
            if (eq <= 0) continue;
            String key = trimmed.substring(0, eq).trim();
            String keyLower = key.toLowerCase(Locale.ROOT);
            String val = trimmed.substring(eq + 1).trim();
            if (val.isEmpty()) continue;

            if ("interface".equals(section) && INTERFACE_KEYS.contains(keyLower)) {
                if ("includedapplications".equals(keyLower) || "excludedapplications".equals(keyLower)) {
                    hasAppFilter = true;
                }
                ifaceBody.append(key).append(" = ").append(val).append("\n");
            } else if ("peer".equals(section) && PEER_KEYS.contains(keyLower)) {
                peerBody.append(key).append(" = ").append(val).append("\n");
            }
        }

        if (!hasInterface || !hasPeer) {
            throw new IllegalArgumentException("Ficheiro .conf inválido: faltam as secções [Interface] ou [Peer].");
        }

        out.append("[Interface]\n");
        out.append(ifaceBody);
        if (appOnly && !hasAppFilter && packageName != null && !packageName.trim().isEmpty()) {
            out.append("IncludedApplications = ").append(packageName.trim()).append("\n");
        }
        out.append("\n").append(peerBody);
        return out.toString();
    }

    static synchronized String connect(Context context, String rawConf, boolean appOnly) throws Exception {
        String cleanConf = sanitizeConfig(rawConf, context.getPackageName(), appOnly);
        Config parsed = Config.parse(new ByteArrayInputStream(cleanConf.getBytes(StandardCharsets.UTF_8)));
        GoBackend go = getBackend(context);
        if (go.getState(TUNNEL) == Tunnel.State.UP) {
            go.setState(TUNNEL, Tunnel.State.DOWN, null);
        }
        go.setState(TUNNEL, Tunnel.State.UP, parsed);
        activeEndpoint = extractEndpoint(cleanConf);
        return activeEndpoint;
    }

    static synchronized void disconnect(Context context) throws Exception {
        GoBackend go = getBackend(context);
        if (go.getState(TUNNEL) != Tunnel.State.DOWN) {
            go.setState(TUNNEL, Tunnel.State.DOWN, null);
        }
        activeEndpoint = "";
    }

    static synchronized boolean isConnected(Context context) {
        if (backend == null) return false;
        try {
            return backend.getState(TUNNEL) == Tunnel.State.UP;
        } catch (Exception e) {
            Log.w(TAG, "Error checking WireGuard state", e);
            return false;
        }
    }

    static String getActiveEndpoint() {
        return activeEndpoint != null ? activeEndpoint : "";
    }
}

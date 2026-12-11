/**
 * Ponte de Rede Avançada VORTA (v2.27.0)
 * - Gestão de Túnel WireGuard (.conf da Proton VPN / VPS) com split-tunnel na VORTA
 * - Gestão de Proxy SOCKS5 / HTTP aplicado ao VortaHttpClient (Media3 + APIs + OTA)
 * - Teste de ligação integrado (IP de saída, país e latência)
 */

import { logWarn } from './logger.js';

function getNativePlugin() {
  return typeof window !== 'undefined' ? (window.Capacitor?.Plugins?.NativePlayer || null) : null;
}

export function normalizeNetworkConfig(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const modeRaw = String(src.proxyMode || (src.proxyEnabled ? src.proxyType || 'socks5' : 'off')).trim().toLowerCase();
  const proxyMode = modeRaw === 'socks5' || modeRaw === 'http' ? modeRaw : 'off';
  const parsedPort = Number.parseInt(String(src.proxyPort ?? ''), 10);
  const proxyPort = Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 1080;

  return {
    wgConfig: String(src.wgConfig || '').trim(),
    wgFileName: String(src.wgFileName || '').trim(),
    wgAppOnly: src.wgAppOnly !== false,
    proxyMode,
    proxyHost: String(src.proxyHost || '').trim(),
    proxyPort,
    proxyUser: String(src.proxyUser || '').trim(),
    proxyPass: String(src.proxyPass || '')
  };
}

export function extractWireGuardEndpoint(confText) {
  const lines = String(confText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq).trim().toLowerCase() === 'endpoint') {
      return trimmed.slice(eq + 1).trim();
    }
  }
  return '';
}

export async function applyNativeProxy(rawNetwork) {
  const np = getNativePlugin();
  if (!np || typeof np.setProxyConfig !== 'function') {
    return { supported: false, enabled: false };
  }
  const cfg = normalizeNetworkConfig(rawNetwork);
  const enabled = cfg.proxyMode !== 'off' && Boolean(cfg.proxyHost) && cfg.proxyPort >= 1 && cfg.proxyPort <= 65535;
  try {
    const res = await np.setProxyConfig({
      enabled,
      type: cfg.proxyMode === 'http' ? 'http' : 'socks5',
      host: cfg.proxyHost,
      port: cfg.proxyPort,
      username: cfg.proxyUser,
      password: cfg.proxyPass
    });
    return { supported: true, ...res };
  } catch (err) {
    logWarn('network.applyProxy', err);
    throw err;
  }
}

export async function getNativeWireGuardStatus() {
  const np = getNativePlugin();
  if (!np || typeof np.getWireGuardStatus !== 'function') {
    return { supported: false, connected: false, state: 'DOWN', endpoint: '' };
  }
  try {
    const res = await np.getWireGuardStatus();
    return {
      supported: true,
      connected: Boolean(res?.connected),
      state: String(res?.state || 'DOWN'),
      endpoint: String(res?.endpoint || '')
    };
  } catch (err) {
    logWarn('network.wgStatus', err);
    return { supported: true, connected: false, state: 'DOWN', endpoint: '' };
  }
}

export async function connectNativeWireGuard(confText, appOnly = true) {
  const np = getNativePlugin();
  if (!np || typeof np.connectWireGuard !== 'function') {
    throw new Error('WireGuard nativo disponível apenas na aplicação Android.');
  }
  return np.connectWireGuard({ config: String(confText || '').trim(), appOnly: Boolean(appOnly) });
}

export async function disconnectNativeWireGuard() {
  const np = getNativePlugin();
  if (!np || typeof np.disconnectWireGuard !== 'function') {
    return { connected: false, state: 'DOWN' };
  }
  return np.disconnectWireGuard();
}

export async function testNativeNetwork() {
  const np = getNativePlugin();
  if (!np || typeof np.testNetworkConnection !== 'function') {
    throw new Error('Teste nativo disponível apenas na aplicação Android.');
  }
  return np.testNetworkConnection();
}

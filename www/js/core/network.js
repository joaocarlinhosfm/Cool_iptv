/**
 * Ponte de Rede VORTA
 * - Gestão de Túnel WireGuard (.conf da Proton VPN / VPS) com split-tunnel na VORTA
 * - Teste de ligação integrado (IP de saída, país e latência)
 */

import { logWarn } from './logger.js';

function getNativePlugin() {
  return typeof window !== 'undefined' ? (window.Capacitor?.Plugins?.NativePlayer || null) : null;
}

export function normalizeNetworkConfig(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    wgConfig: String(src.wgConfig || '').trim(),
    wgFileName: String(src.wgFileName || '').trim(),
    wgAppOnly: src.wgAppOnly !== false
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

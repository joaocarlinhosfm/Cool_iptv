/**
 * Cliente HTTP unificado VORTA:
 * - httpGetJson / httpGetText: usa CapacitorHttp no APK (ignora CORS e permite http:// sem SSL para IPTV).
 * - httpGetPublicJson: usa fetch() nativo da WebView primeiro (evita bloqueios Cloudflare/CDN de User-Agent
 *   e problemas de gzip em APIs HTTPS públicas como ESPN e TheSportsDB), com fallback para CapacitorHttp.
 */

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export function isNativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

export function getPlatformName() {
  const cap = window.Capacitor;
  return cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web';
}

function getCapacitorHttp() {
  return window.Capacitor?.Plugins?.CapacitorHttp || null;
}

export function normalizeServerUrl(rawUrl) {
  let url = String(rawUrl || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`;
  }
  return url.replace(/\/+$/, '');
}

function appendParams(url, params) {
  if (!params || Object.keys(params).length === 0) return url;
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
}

async function fetchJsonDirect(fullUrl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Resposta recebida não é JSON válido.');
    }
  } finally {
    clearTimeout(timer);
  }
}

async function capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, userAgent) {
  const res = await capHttp.get({
    url: fullUrl,
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': userAgent
    }
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Servidor respondeu com HTTP ${res.status}`);
  }

  if (typeof res.data === 'string') {
    try {
      return JSON.parse(res.data);
    } catch {
      throw new Error('Resposta recebida não é JSON válido.');
    }
  }
  return res.data;
}

export async function httpGetJson(url, { params = null, timeoutMs = 25000 } = {}) {
  const capHttp = getCapacitorHttp();
  const fullUrl = appendParams(url, params);

  if (capHttp) {
    return capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, 'VORTA/1.0');
  }
  return fetchJsonDirect(fullUrl, timeoutMs);
}

export async function httpGetPublicJson(url, { params = null, timeoutMs = 14000 } = {}) {
  const fullUrl = appendParams(url, params);
  try {
    return await fetchJsonDirect(fullUrl, timeoutMs);
  } catch (fetchErr) {
    const capHttp = getCapacitorHttp();
    if (!capHttp) throw fetchErr;
    return capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, BROWSER_UA);
  }
}

export async function httpGetText(url, { timeoutMs = 65000 } = {}) {
  const capHttp = getCapacitorHttp();

  if (capHttp) {
    const res = await capHttp.get({
      url,
      responseType: 'text',
      connectTimeout: 20000,
      readTimeout: timeoutMs,
      headers: {
        Accept: 'text/plain, application/xml, text/xml, application/x-mpegURL, */*',
        'User-Agent': 'VORTA/1.0'
      }
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Falha ao descarregar dados (HTTP ${res.status})`);
    }

    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Falha ao descarregar dados (HTTP ${res.status})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

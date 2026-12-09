/**
 * Cliente HTTP unificado VORTA (v2.3.1):
 * - httpGetJson / httpGetText: usa CapacitorHttp no APK com User-Agent VLC padrão
 *   e fallback automático para Chrome Android em caso de HTTP 401/403 (evita bloqueios de servidores IPTV).
 * - httpGetPublicJson: usa fetch() nativo da WebView primeiro para APIs HTTPS públicas (ESPN / TMDB / Real-Debrid / OpenSubtitles).
 */

const VLC_UA = 'VLC/3.0.20 LibVLC/3.0.20';
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export function isNativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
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

async function fetchJsonDirect(fullUrl, timeoutMs, extraHeaders = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        ...(extraHeaders || {})
      },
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

async function capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, userAgent, extraHeaders = null) {
  const res = await capHttp.get({
    url: fullUrl,
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': userAgent,
      ...(extraHeaders || {})
    }
  });

  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`Servidor respondeu com HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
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

async function capHttpGetTextDirect(capHttp, url, timeoutMs, userAgent) {
  const res = await capHttp.get({
    url,
    responseType: 'text',
    connectTimeout: 20000,
    readTimeout: timeoutMs,
    headers: {
      Accept: 'text/plain, application/xml, text/xml, application/x-mpegURL, */*',
      'User-Agent': userAgent
    }
  });

  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`Falha ao descarregar dados (HTTP ${res.status})`);
    err.httpStatus = res.status;
    throw err;
  }

  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

export async function httpGetJson(url, { params = null, timeoutMs = 25000 } = {}) {
  const capHttp = getCapacitorHttp();
  const fullUrl = appendParams(url, params);

  if (capHttp) {
    try {
      return await capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, VLC_UA);
    } catch (err) {
      if (err?.httpStatus === 401 || err?.httpStatus === 403) {
        return capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, BROWSER_UA);
      }
      throw err;
    }
  }
  return fetchJsonDirect(fullUrl, timeoutMs);
}

export async function httpGetPublicJson(url, { params = null, headers = null, timeoutMs = 14000 } = {}) {
  const fullUrl = appendParams(url, params);
  try {
    return await fetchJsonDirect(fullUrl, timeoutMs, headers);
  } catch (fetchErr) {
    const capHttp = getCapacitorHttp();
    if (!capHttp) throw fetchErr;
    return capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, BROWSER_UA, headers);
  }
}

export async function httpGetText(url, { timeoutMs = 65000 } = {}) {
  const capHttp = getCapacitorHttp();

  if (capHttp) {
    try {
      return await capHttpGetTextDirect(capHttp, url, timeoutMs, VLC_UA);
    } catch (err) {
      if (err?.httpStatus === 401 || err?.httpStatus === 403) {
        return capHttpGetTextDirect(capHttp, url, timeoutMs, BROWSER_UA);
      }
      throw err;
    }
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

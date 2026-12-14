/**
 * Cliente HTTP unificado VORTA (v2.30.0):
 * - No Android APK, TODAS as chamadas (Xtream, M3U, EPG, ESPN, TMDB, Real-Debrid, OpenSubtitles, OTA)
 *   passam automaticamente por NativePlayer.httpGet com DNS Cloudflare 1.1.1.1 (DNS-over-HTTPS) sempre ativo.
 * - Mantém User-Agent VLC padrão com retry automático Chrome Android em HTTP 401/403 para listas IPTV.
 * - Em ambiente browser (desenvolvimento web), faz fallback transparente para CapacitorHttp / fetch().
 */

const VLC_UA = 'VLC/3.0.20 LibVLC/3.0.20';
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export function isNativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

function getNativeDohHttp() {
  const np = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativePlayer : null;
  if (np && typeof np.httpGet === 'function') return np;
  return null;
}

function getCapacitorHttp() {
  return typeof window !== 'undefined' ? (window.Capacitor?.Plugins?.CapacitorHttp || null) : null;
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

async function nativeHttpGetJsonDirect(nativeHttp, fullUrl, timeoutMs, userAgent, extraHeaders = null) {
  const res = await nativeHttp.httpGet({
    url: fullUrl,
    connectTimeout: Math.min(20000, timeoutMs),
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

async function nativeHttpGetTextDirect(nativeHttp, url, timeoutMs, userAgent) {
  const res = await nativeHttp.httpGet({
    url,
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
  const fullUrl = appendParams(url, params);
  const nativeHttp = getNativeDohHttp();

  if (nativeHttp) {
    try {
      return await nativeHttpGetJsonDirect(nativeHttp, fullUrl, timeoutMs, VLC_UA);
    } catch (err) {
      if (err?.httpStatus === 401 || err?.httpStatus === 403) {
        return nativeHttpGetJsonDirect(nativeHttp, fullUrl, timeoutMs, BROWSER_UA);
      }
      throw err;
    }
  }

  const capHttp = getCapacitorHttp();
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
  const nativeHttp = getNativeDohHttp();

  if (nativeHttp) {
    try {
      return await nativeHttpGetJsonDirect(nativeHttp, fullUrl, timeoutMs, BROWSER_UA, headers);
    } catch {
      // Fallback transparente para WebView fetch() caso o cliente nativo falhe (ex.: Android TV 8/9 ou proxy)
    }
  }

  try {
    return await fetchJsonDirect(fullUrl, timeoutMs, headers);
  } catch (fetchErr) {
    const capHttp = getCapacitorHttp();
    if (!capHttp) throw fetchErr;
    return capHttpGetJsonDirect(capHttp, fullUrl, timeoutMs, BROWSER_UA, headers);
  }
}

export async function httpGetText(url, { timeoutMs = 65000 } = {}) {
  const nativeHttp = getNativeDohHttp();

  if (nativeHttp) {
    try {
      return await nativeHttpGetTextDirect(nativeHttp, url, timeoutMs, VLC_UA);
    } catch (err) {
      if (err?.httpStatus === 401 || err?.httpStatus === 403) {
        return nativeHttpGetTextDirect(nativeHttp, url, timeoutMs, BROWSER_UA);
      }
      throw err;
    }
  }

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

async function nativeDownloadToCacheDirect(nativeHttp, url, timeoutMs, userAgent) {
  const res = await nativeHttp.downloadToCache({
    url,
    connectTimeout: 20000,
    readTimeout: timeoutMs,
    headers: {
      Accept: 'text/plain, application/xml, text/xml, application/x-mpegURL, */*',
      'User-Agent': userAgent
    }
  });
  if (res.status < 200 || res.status >= 300 || !res.filePath) {
    const err = new Error(`Falha ao transferir ficheiro (HTTP ${res.status})`);
    err.httpStatus = res.status;
    throw err;
  }
  return res;
}

/**
 * Descarrega ficheiros grandes (M3U / EPG XMLTV) diretamente para disco em streaming nativo
 * (OkHttp + 1.1.1.1 DoH + Proxy) sem materializar a string inteira na heap nem no bridge JSON.
 * Devolve { url, sizeBytes, cleanup() } para consumo em streaming nos Web Workers, ou null fora do APK.
 */
export async function httpDownloadToLocalUrl(url, { timeoutMs = 85000 } = {}) {
  const nativeHttp = getNativeDohHttp();
  const convertFileSrc = typeof window !== 'undefined' ? window.Capacitor?.convertFileSrc : null;
  if (!nativeHttp || typeof nativeHttp.downloadToCache !== 'function' || typeof convertFileSrc !== 'function') {
    return null;
  }

  let res;
  try {
    res = await nativeDownloadToCacheDirect(nativeHttp, url, timeoutMs, VLC_UA);
  } catch (err) {
    if (err?.httpStatus === 401 || err?.httpStatus === 403) {
      res = await nativeDownloadToCacheDirect(nativeHttp, url, timeoutMs, BROWSER_UA);
    } else {
      throw err;
    }
  }

  const filePath = res.filePath;
  const localUrl = convertFileSrc(filePath);
  return {
    url: localUrl,
    sizeBytes: Number(res.sizeBytes) || 0,
    cleanup: async () => {
      if (typeof nativeHttp.deleteCacheFile === 'function') {
        try {
          await nativeHttp.deleteCacheFile({ filePath });
        } catch {
          // Ficheiro temporário já removido
        }
      }
    }
  };
}

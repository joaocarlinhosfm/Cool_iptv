/**
 * Cliente HTTP unificado:
 * - No APK Android/TV usa CapacitorHttp (ignora CORS e permite http:// sem SSL).
 * - No browser usa fetch() padrão para desenvolvimento rápido.
 */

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

export async function httpGetJson(url, { params = null, timeoutMs = 25000 } = {}) {
  const capHttp = getCapacitorHttp();
  const fullUrl = appendParams(url, params);

  if (capHttp) {
    const res = await capHttp.get({
      url: fullUrl,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'IPTVPlayer/1.0'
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(fullUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Servidor respondeu com HTTP ${res.status}`);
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

export async function httpGetText(url, { timeoutMs = 60000 } = {}) {
  const capHttp = getCapacitorHttp();

  if (capHttp) {
    const res = await capHttp.get({
      url,
      responseType: 'text',
      connectTimeout: 20000,
      readTimeout: timeoutMs,
      headers: {
        Accept: 'text/plain, application/x-mpegURL, */*',
        'User-Agent': 'IPTVPlayer/1.0'
      }
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Falha ao descarregar lista (HTTP ${res.status})`);
    }

    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Falha ao descarregar lista (HTTP ${res.status})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

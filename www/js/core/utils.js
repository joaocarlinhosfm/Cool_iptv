/**
 * Utilitários e ícones partilhados VORTA (v2.59.2)
 */

export const APP_VERSION = '2.59.2';
export const MATCH_OBS_TTL_MS = 7 * 24 * 3600 * 1000;

export const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="8 4.8 20 12 8 19.2 8 4.8"/></svg>`;
export const BACK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`;
export const REFRESH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;
export const SEARCH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><line x1="16" y1="16" x2="20.5" y2="20.5"/></svg>`;
export const STAR_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
export const STAR_OUTLINE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_LOCAL_ASSET_RX = /^assets\/[a-zA-Z0-9._/-]+$/;
const SAFE_RASTER_DATA_URI_RX = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i;
const SAFE_HEX_COLOR_RX = /^#[0-9a-fA-F]{3,8}$/;
const SAFE_RGB_COLOR_RX = /^(?:rgb|rgba)\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i;

export function sanitizeMediaUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return '';
  if (SAFE_LOCAL_ASSET_RX.test(trimmed) && !trimmed.includes('..')) {
    return trimmed;
  }
  if (SAFE_RASTER_DATA_URI_RX.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    // URL inválido ou esquema não permitido
  }
  return '';
}

export function escapeMediaUrl(rawUrl) {
  return escapeHtml(sanitizeMediaUrl(rawUrl));
}

export function sanitizeCssColor(rawColor, fallback = '#1D2633') {
  const trimmed = String(rawColor ?? '').trim();
  if (SAFE_HEX_COLOR_RX.test(trimmed) || SAFE_RGB_COLOR_RX.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export function clampPct(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

export function teamInitials(name, fallback = 'TV') {
  const words = String(name || '')
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !/^(fc|sc|sl|cd|cf|ac|as|de|do|da)$/i.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  const cleanName = String(name || '').replace(/[^a-zA-ZÀ-ÿ0-9]/g, '');
  const cleanFallback = String(fallback || 'TV').replace(/[^a-zA-ZÀ-ÿ0-9]/g, '') || 'TV';
  return (cleanName || cleanFallback).slice(0, 2).toUpperCase();
}

export async function runWithConcurrency(items, maxConcurrency, workerFn, { settle = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const results = new Array(list.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < list.length) {
      const idx = nextIdx++;
      if (settle) {
        try {
          results[idx] = { status: 'fulfilled', value: await workerFn(list[idx], idx) };
        } catch (reason) {
          results[idx] = { status: 'rejected', reason };
        }
      } else {
        results[idx] = await workerFn(list[idx], idx);
      }
    }
  }

  const workers = [];
  const count = Math.min(Math.max(1, maxConcurrency || 1), list.length);
  for (let i = 0; i < count; i++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}

/**
 * Utilitários e ícones partilhados VORTA (v3.5.1)
 */

export const APP_VERSION = '3.5.1';
export const MATCH_OBS_TTL_MS = 7 * 24 * 3600 * 1000;

export function renderIcon(symbolId, cls = 'icon') {
  const safeId = String(symbolId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeCls = String(cls || 'icon').replace(/[^a-zA-Z0-9_\-\s]/g, '');
  return `<svg class="${safeCls}" aria-hidden="true"><use href="#${safeId}"/></svg>`;
}

export const PLAY_SVG = renderIcon('i-play');
export const BACK_SVG = renderIcon('i-back');
export const REFRESH_SVG = renderIcon('i-sync');
export const SEARCH_SVG = renderIcon('i-search');
export const STAR_SVG = renderIcon('i-star-filled');
export const STAR_OUTLINE_SVG = renderIcon('i-star');
export const INFO_SVG = renderIcon('i-info');
export const PLUS_SVG = renderIcon('i-plus');
export const CHECK_SVG = renderIcon('i-check');
export const CLOCK_SVG = renderIcon('i-clock');
export const FILTER_SVG = renderIcon('i-filter');
export const TUNE_SVG = renderIcon('i-tune');
export const CHEV_UP_SVG = renderIcon('i-chev-up');
export const TROPHY_SVG = renderIcon('i-trophy');
export const ARROW_RIGHT_SVG = renderIcon('i-arrow-right');
export const MORE_SVG = renderIcon('i-more');
export const CLOSE_SVG = renderIcon('i-close');
export const CALENDAR_SVG = renderIcon('i-calendar');
export const HEART_SVG = renderIcon('i-heart');
export const HEART_FILLED_SVG = renderIcon('i-heart-filled');
export const CHECK_CIRCLE_SVG = renderIcon('i-check-circle');
export const CHECK_CIRCLE_FILLED_SVG = renderIcon('i-check-circle-filled');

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

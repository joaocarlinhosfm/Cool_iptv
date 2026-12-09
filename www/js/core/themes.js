/**
 * Motor de Tema Unificado VORTA (v2.23.0 — Sistema Minimalista)
 * 3 modos: Automático (segue o Android; na Android TV assume Escuro), Claro e Escuro.
 * Sincroniza automaticamente as barras de sistema nativas do Android via NativePlayer.setSystemBarsTheme.
 */

const THEME_STORAGE_KEY = 'vorta-theme';
const LEGACY_STORAGE_KEY = 'vorta_theme_id';

export const DEFAULT_THEME_ID = 'auto';

export const VORTA_THEMES = [
  { id: 'auto', name: 'Automático' },
  { id: 'light', name: 'Claro' },
  { id: 'dark', name: 'Escuro' }
];

const LEGACY_DARK_THEMES = new Set(['obsidian', 'emerald', 'cinema', 'amethyst', 'graphite', 'minimal']);
const VALID_THEME_IDS = new Set(['auto', 'light', 'dark']);

export function normalizeThemeId(rawId) {
  const id = String(rawId || '').trim().toLowerCase();
  if (VALID_THEME_IDS.has(id)) return id;
  if (LEGACY_DARK_THEMES.has(id)) return 'dark';
  return DEFAULT_THEME_ID;
}

export function getSavedThemeId() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(THEME_STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      return normalizeThemeId(raw);
    }
  } catch {
    return DEFAULT_THEME_ID;
  }
  return DEFAULT_THEME_ID;
}

export function resolveEffectiveIsLight(themeId) {
  const normalized = normalizeThemeId(themeId);
  if (normalized === 'light') return true;
  if (normalized === 'dark') return false;
  if (typeof document !== 'undefined' && document.body?.classList?.contains('tv-layout')) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  }
  return false;
}

export function syncNativeSystemBars(themeId = getSavedThemeId()) {
  if (typeof window === 'undefined') return;
  const np = window.Capacitor?.Plugins?.NativePlayer;
  if (!np || typeof np.setSystemBarsTheme !== 'function') return;
  try {
    const isLight = resolveEffectiveIsLight(themeId);
    np.setSystemBarsTheme({ isLight }).catch(() => {});
  } catch {
    // Ignore on non-native environments
  }
}

export function applyTheme(themeId, { persist = true } = {}) {
  const normalized = normalizeThemeId(themeId);
  if (typeof document !== 'undefined') {
    if (normalized === 'light' || normalized === 'dark') {
      document.documentElement.dataset.theme = normalized;
    } else {
      delete document.documentElement.dataset.theme;
    }
  }
  if (persist) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota / private mode failures
    }
  }
  syncNativeSystemBars(normalized);
  return normalized;
}

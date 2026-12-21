/**
 * Motor de Tema Unificado VORTA (v2.33.0 — Sistema Minimalista)
 * 3 modos: Automático (segue o Android; na Android TV assume Escuro), Claro e Escuro.
 * Sincroniza automaticamente as barras de sistema nativas do Android via NativePlayer.setSystemBarsTheme.
 */

const THEME_STORAGE_KEY = 'vorta-theme';

export const DEFAULT_THEME_ID = 'auto';

export const VORTA_THEMES = [
  { id: 'auto', name: 'Automático' },
  { id: 'light', name: 'Claro' },
  { id: 'dark', name: 'Escuro' },
  { id: 'oled', name: 'OLED' }
];

const VALID_THEME_IDS = new Set(['auto', 'light', 'dark', 'oled']);

export function normalizeThemeId(rawId) {
  const id = String(rawId || '').trim().toLowerCase();
  if (id === 'minimal') return 'dark';
  return VALID_THEME_IDS.has(id) ? id : DEFAULT_THEME_ID;
}

export function getSavedThemeId() {
  try {
    if (typeof localStorage !== 'undefined') {
      return normalizeThemeId(localStorage.getItem(THEME_STORAGE_KEY));
    }
  } catch {
    return DEFAULT_THEME_ID;
  }
  return DEFAULT_THEME_ID;
}

export function resolveEffectiveIsLight(themeId) {
  const normalized = normalizeThemeId(themeId);
  if (normalized === 'light') return true;
  if (normalized === 'dark' || normalized === 'oled') return false;
  if (typeof document !== 'undefined' && document.body?.classList?.contains('tv-layout')) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  }
  return false;
}

export function applyNativeSafeInsets(insets) {
  if (typeof document === 'undefined' || !insets) return;
  const root = document.documentElement;
  const top = Math.max(0, Math.round(Number(insets.safeTop) || 0));
  const bottom = Math.max(0, Math.round(Number(insets.safeBottom) || 0));
  root.style.setProperty('--native-safe-top', `${top}px`);
  root.style.setProperty('--native-safe-bottom', `${bottom}px`);
}

export function syncNativeSystemBars(themeId = getSavedThemeId()) {
  if (typeof window === 'undefined') return;
  const np = window.Capacitor?.Plugins?.NativePlayer;
  if (!np || typeof np.setSystemBarsTheme !== 'function') return;
  try {
    const normalized = normalizeThemeId(themeId);
    const isLight = resolveEffectiveIsLight(normalized);
    const isOled = normalized === 'oled' && !isLight;
    np.setSystemBarsTheme({ isLight, isOled })
      .then((res) => {
        if (res && (typeof res.safeTop === 'number' || typeof res.safeBottom === 'number')) {
          applyNativeSafeInsets(res);
        }
      })
      .catch(() => {});
  } catch {
    // Ignore on non-native environments
  }
}

export function triggerHapticTap() {
  if (typeof window === 'undefined') return;
  if (typeof document !== 'undefined' && document.body?.classList?.contains('tv-layout')) return;
  const np = window.Capacitor?.Plugins?.NativePlayer;
  if (np && typeof np.hapticTap === 'function') {
    try {
      np.hapticTap().catch(() => {});
    } catch {
      // Ignore on web
    }
  }
}

export function applyTheme(themeId, { persist = true } = {}) {
  const normalized = normalizeThemeId(themeId);
  if (typeof document !== 'undefined') {
    if (normalized === 'light' || normalized === 'dark' || normalized === 'oled') {
      document.documentElement.dataset.theme = normalized;
    } else {
      delete document.documentElement.dataset.theme;
    }
    const csMeta = document.querySelector('meta[name="color-scheme"]');
    if (csMeta) {
      csMeta.content = normalized === 'light' ? 'light' : normalized === 'dark' || normalized === 'oled' ? 'dark' : 'dark light';
    }
  }
  if (persist) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage quota / private mode failures
    }
  }
  syncNativeSystemBars(normalized);
  return normalized;
}

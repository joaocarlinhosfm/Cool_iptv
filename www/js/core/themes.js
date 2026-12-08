/**
 * Motor de Temas VORTA (v2.12.0)
 * Cada tema altera não só a paleta de cores OLED, mas também a geometria,
 * acabamento de superfície, barra de navegação, tipografia e estilo de foco D-Pad.
 */

const THEME_STORAGE_KEY = 'vorta_theme_id';

export const DEFAULT_THEME_ID = 'obsidian';

export const VORTA_THEMES = [
  {
    id: 'obsidian',
    name: 'Liquid Obsidian',
    badge: 'Vidro Líquido',
    traits: 'Curvas fluidas · Dock em cápsula · Vidro especular',
    swatches: ['#04060A', '#2563EB', '#38BDF8'],
    previewRadius: '12px'
  },
  {
    id: 'emerald',
    name: 'Emerald Pitch',
    badge: 'Broadcast',
    traits: 'Cantos técnicos · Faixa lateral · Títulos desportivos',
    swatches: ['#030806', '#059669', '#34D399'],
    previewRadius: '7px'
  },
  {
    id: 'cinema',
    name: 'Crimson Cinema',
    badge: 'Widescreen',
    traits: 'Botões retos · Dock ancorado · Contraste de sala escura',
    swatches: ['#090406', '#E11D48', '#FB7185'],
    previewRadius: '4px'
  },
  {
    id: 'amethyst',
    name: 'Royal Amethyst',
    badge: 'Neo-Glass',
    traits: 'Curvas orgânicas · Dupla aurora · Barras EPG luminosas',
    swatches: ['#06040C', '#7C3AED', '#A78BFA'],
    previewRadius: '16px'
  },
  {
    id: 'graphite',
    name: 'Graphite Gold',
    badge: 'Editorial',
    traits: 'Cantos afiados · Sem blur (Turbo) · Acento dourado',
    swatches: ['#08080A', '#D97706', '#FBBF24'],
    previewRadius: '2px'
  },
  {
    id: 'minimal',
    name: 'VORTA Minimal',
    badge: 'Híbrido',
    traits: 'OLED #0A0A0B · Menta #3DDC97 · Zero blur · Foco TV 3px',
    swatches: ['#0A0A0B', '#0A7A4B', '#3DDC97'],
    previewRadius: '14px'
  }
];

const VALID_THEME_IDS = new Set(VORTA_THEMES.map((t) => t.id));

export function normalizeThemeId(rawId) {
  const id = String(rawId || '').trim().toLowerCase();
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

export function applyTheme(themeId, { persist = true } = {}) {
  const normalized = normalizeThemeId(themeId);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = normalized;
    if (document.body) {
      document.body.dataset.theme = normalized;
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
  return normalized;
}

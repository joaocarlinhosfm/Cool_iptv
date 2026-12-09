/* Aplica o tema antes da pintura inicial (sem flash, CSP-safe) */
(function () {
  var LEGACY = { obsidian: 1, emerald: 1, cinema: 1, amethyst: 1, graphite: 1, minimal: 1 };
  try {
    var saved = localStorage.getItem('vorta-theme') || localStorage.getItem('vorta_theme_id') || 'auto';
    var mode = String(saved).trim().toLowerCase();
    if (LEGACY[mode]) mode = 'dark';
    if (mode === 'light' || mode === 'dark') {
      document.documentElement.dataset.theme = mode;
    } else {
      delete document.documentElement.dataset.theme;
    }
  } catch (e) {}
})();

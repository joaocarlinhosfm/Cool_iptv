/* Aplica o tema e sincroniza <meta name="color-scheme"> antes da pintura inicial (sem flash, CSP-safe) */
(function () {
  try {
    var mode = String(localStorage.getItem('vorta-theme') || 'auto').trim().toLowerCase();
    if (mode === 'minimal') mode = 'dark';
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === 'light' || mode === 'dark' || mode === 'oled') {
      document.documentElement.dataset.theme = mode;
      if (meta) meta.content = mode === 'light' ? 'light' : 'dark';
    } else {
      delete document.documentElement.dataset.theme;
      if (meta) meta.content = 'dark light';
    }
  } catch (e) {}
})();

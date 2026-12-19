/* Aplica o tema antes da pintura inicial (sem flash, CSP-safe) */
(function () {
  try {
    var mode = String(localStorage.getItem('vorta-theme') || 'auto').trim().toLowerCase();
    if (mode === 'minimal') mode = 'dark';
    if (mode === 'light' || mode === 'dark' || mode === 'oled') {
      document.documentElement.dataset.theme = mode;
    } else {
      delete document.documentElement.dataset.theme;
    }
  } catch (e) {}
})();

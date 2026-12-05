/**
 * Motor de navegação espacial por comando D-Pad e teclado.
 * Suporta zonas (topbar, sections, categories, channels, player, player-drawer)
 * e integração limpa com a lista virtualizada.
 */

class FocusManager {
  constructor() {
    this.handlers = new Set();
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    window.addEventListener('keydown', (event) => this.handleKeyDown(event));
    window.addEventListener(
      'pointerdown',
      () => {
        document.body.classList.remove('tv-mode');
      },
      { passive: true }
    );
  }

  registerHandler(fn) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  handleKeyDown(event) {
    const key = event.key;
    const isNavKey = [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
      'Escape',
      'Backspace',
      'PageUp',
      'PageDown',
      'ChannelUp',
      'ChannelDown'
    ].includes(key);

    if (!isNavKey) return;

    // Deixar inputs de texto receberem teclas normais
    const active = document.activeElement;
    const isTypingInput =
      active &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

    if (isTypingInput && ['ArrowLeft', 'ArrowRight', 'Backspace'].includes(key)) {
      return;
    }

    document.body.classList.add('tv-mode');

    // Dar prioridade a handlers registados (ex.: player fullscreen ou lista virtualizada)
    for (const handler of this.handlers) {
      if (handler(event) === true) {
        return;
      }
    }

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      this.moveSpatially(event, key);
    }
  }

  getVisibleFocusables(root = document) {
    const nodes = Array.from(
      root.querySelectorAll('[data-focusable="true"], button:not([disabled]), input:not([disabled]), select:not([disabled])')
    );
    return nodes.filter((el) => {
      if (el.closest('.hidden')) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  moveSpatially(event, direction) {
    const active = document.activeElement;
    const modalRoot = document.querySelector('#player-overlay:not(.hidden)') || document;
    const candidates = this.getVisibleFocusables(modalRoot);
    if (candidates.length === 0) return;

    if (!active || !candidates.includes(active)) {
      event.preventDefault();
      candidates[0].focus();
      return;
    }

    const from = active.getBoundingClientRect();
    const fromCx = from.left + from.width / 2;
    const fromCy = from.top + from.height / 2;

    let bestEl = null;
    let bestScore = Infinity;

    for (const el of candidates) {
      if (el === active) continue;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      const dx = cx - fromCx;
      const dy = cy - fromCy;

      let valid = false;
      let primary = 0;
      let secondary = 0;

      if (direction === 'ArrowRight' && dx > 6) {
        valid = true;
        primary = dx;
        secondary = Math.abs(dy);
      } else if (direction === 'ArrowLeft' && dx < -6) {
        valid = true;
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (direction === 'ArrowDown' && dy > 6) {
        valid = true;
        primary = dy;
        secondary = Math.abs(dx);
      } else if (direction === 'ArrowUp' && dy < -6) {
        valid = true;
        primary = -dy;
        secondary = Math.abs(dx);
      }

      if (!valid) continue;

      const score = primary + secondary * 2.4;
      if (score < bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }

    if (bestEl) {
      event.preventDefault();
      bestEl.focus();
      bestEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}

export const focusManager = new FocusManager();

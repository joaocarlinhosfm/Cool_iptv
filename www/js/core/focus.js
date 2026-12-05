/**
 * Motor de navegação espacial por comando D-Pad e teclado (VORTA v1.6)
 * Otimizado: 1 única medição getBoundingClientRect() por elemento visível + culling de elementos fora do ecrã.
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

    const active = document.activeElement;
    const isTypingInput =
      active &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

    if (isTypingInput && ['ArrowLeft', 'ArrowRight', 'Backspace'].includes(key)) {
      return;
    }

    document.body.classList.add('tv-mode');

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
    const nodes = root.querySelectorAll(
      '[data-focusable="true"], button:not([disabled]), input:not([disabled]), select:not([disabled])'
    );
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const result = [];

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.closest('.hidden')) continue;
      if (el.closest('.sidebar-collapsed .tv-sidebar')) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < -40 || rect.top > vh + 40 || rect.right < -40 || rect.left > vw + 40) {
        continue;
      }
      result.push({ el, rect });
    }

    return result;
  }

  moveSpatially(event, direction) {
    const active = document.activeElement;
    const modalRoot =
      document.querySelector('#confirm-modal:not(.hidden)') ||
      document.querySelector('#sports-modal:not(.hidden)') ||
      document.querySelector('#add-source-modal:not(.hidden)') ||
      document.querySelector('#settings-modal:not(.hidden)') ||
      document.querySelector('#player-overlay:not(.hidden)') ||
      document;

    const candidates = this.getVisibleFocusables(modalRoot);
    if (candidates.length === 0) return;

    let activeEntry = null;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].el === active) {
        activeEntry = candidates[i];
        break;
      }
    }

    if (!activeEntry) {
      event.preventDefault();
      candidates[0].el.focus();
      return;
    }

    const from = activeEntry.rect;
    const fromCx = from.left + from.width / 2;
    const fromCy = from.top + from.height / 2;

    let bestEl = null;
    let bestScore = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const { el, rect } = candidates[i];
      if (el === active) continue;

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

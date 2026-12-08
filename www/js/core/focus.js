/**
 * Motor de navegação espacial por comando D-Pad e teclado (VORTA v2.5)
 * - Preserva modo TV em dispositivos Android TV (body.tv-layout)
 * - Transição natural para o Navigation Rail ao carregar Esquerda na margem esquerda
 * - Memória de foco por separador
 */

class FocusManager {
  constructor() {
    this.handlers = new Set();
    this.initialized = false;
    this.lastFocusedByTab = new Map();
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    window.addEventListener('keydown', (event) => this.handleKeyDown(event));
    window.addEventListener(
      'pointerdown',
      () => {
        if (!document.body.classList.contains('tv-layout')) {
          document.body.classList.remove('tv-mode');
        }
      },
      { passive: true }
    );
  }

  saveTabFocus(tabKey, el) {
    if (tabKey && el && el.isConnected) {
      this.lastFocusedByTab.set(tabKey, el);
    }
  }

  restoreTabFocus(tabKey, fallbackSelector = null) {
    const saved = this.lastFocusedByTab.get(tabKey);
    if (saved && saved.isConnected && !saved.closest('.hidden')) {
      saved.focus({ preventScroll: true });
      return true;
    }
    if (fallbackSelector) {
      const el = document.querySelector(fallbackSelector);
      if (el && !el.closest('.hidden')) {
        el.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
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
      '[data-focusable="true"], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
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
      document.querySelector('#player-overlay:not(.hidden)') ||
      document.querySelector('#ws-match-detail:not(.hidden)') ||
      document.querySelector('#ws-cinema-detail:not(.hidden)') ||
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

    // No modo TV, se o foco estiver no Rail lateral e carregar Direita, ir para o conteúdo principal
    const inRail = Boolean(active && active.closest('#tv-nav-rail'));
    const from = activeEntry.rect;
    const fromCx = from.left + from.width / 2;
    const fromCy = from.top + from.height / 2;

    let bestEl = null;
    let bestScore = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const { el, rect } = candidates[i];
      if (el === active) continue;

      // Ao sair do rail para a direita, ignorar elementos dentro do próprio rail
      if (inRail && direction === 'ArrowRight' && el.closest('#tv-nav-rail')) continue;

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

    // Se carregar Esquerda no modo TV e não houver nada mais à esquerda, entrar no item ativo do Rail
    if (!bestEl && direction === 'ArrowLeft' && modalRoot === document && document.body.classList.contains('tv-layout')) {
      const railActive = document.querySelector('#tv-nav-rail:not(.hidden) .rail-item.active') ||
        document.querySelector('#tv-nav-rail:not(.hidden) .rail-item');
      if (railActive && railActive !== active) {
        bestEl = railActive;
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

/**
 * Motor de navegação espacial por comando D-Pad e teclado (VORTA v2.17.0)
 * - Grupos de Foco (data-focus-group="true"): permite percorrer quadros inteiros
 *   com 1 toque por cartão, entrar com OK/Enter e sair com Voltar/Escape/Backspace
 * - Preserva modo TV em dispositivos Android TV (body.tv-layout)
 * - Transição natural para o Navigation Rail ao carregar Esquerda na margem esquerda
 * - Lookahead vertical/horizontal para alcançar cartões altos logo fora do viewport
 * - Memória de foco por separador
 */

const FOCUSABLE_SELECTOR =
  '[data-focus-group="true"], [data-focusable="true"], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])';

const INNER_FOCUSABLE_SELECTOR =
  '[data-focusable="true"], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])';

export function isElementInsideOtherFocusGroup(el, activeGroup = null) {
  if (!el) return false;
  const parentGroup = el.parentElement ? el.parentElement.closest('[data-focus-group="true"]') : null;
  if (!parentGroup) return false;
  if (activeGroup && parentGroup === activeGroup) return false;
  return true;
}

export function resolveSpatialCandidate(candidates, activeEntry, direction, { inTopNav = false } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0 || !activeEntry) return null;

  const from = activeEntry.rect;
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;

  let bestEl = null;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    const { el, rect } = entry;
    if (el === activeEntry.el) continue;

    // Ao sair da barra superior para baixo, ignorar elementos dentro da própria barra
    if (inTopNav && direction === 'ArrowDown' && entry.inTopNav) continue;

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

  return bestEl;
}

class FocusManager {
  constructor() {
    this.handlers = new Set();
    this.initialized = false;
    this.lastFocusedByTab = new Map();
    this.activeFocusGroup = null;
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    window.addEventListener('keydown', (event) => this.handleKeyDown(event));
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (this.activeFocusGroup && !this.activeFocusGroup.contains(event.target)) {
          this.exitFocusGroup({ restoreFocus: false });
        }
        if (!document.body.classList.contains('tv-layout')) {
          document.body.classList.remove('tv-mode');
          this.exitFocusGroup({ restoreFocus: false });
        }
      },
      { passive: true }
    );

    window.addEventListener('focusin', (event) => {
      if (this.activeFocusGroup && event.target && !this.activeFocusGroup.contains(event.target)) {
        this.activeFocusGroup.classList.remove('is-focus-group-active');
        this.activeFocusGroup = null;
      }
    });
  }

  getActiveModalRoot() {
    return (
      document.querySelector('#confirm-modal:not(.hidden)') ||
      document.querySelector('#match-channel-modal:not(.hidden)') ||
      document.querySelector('#sports-modal:not(.hidden)') ||
      document.querySelector('#player-overlay:not(.hidden)') ||
      document.querySelector('#ws-match-detail:not(.hidden)') ||
      document.querySelector('#ws-cinema-detail:not(.hidden)') ||
      document
    );
  }

  validateActiveGroup(modalRoot = null) {
    if (!this.activeFocusGroup) return null;
    const root = modalRoot || this.getActiveModalRoot();
    const stillValid =
      this.activeFocusGroup.isConnected &&
      !this.activeFocusGroup.closest('.hidden') &&
      (root === document || root.contains(this.activeFocusGroup));

    if (!stillValid) {
      this.activeFocusGroup.classList.remove('is-focus-group-active');
      this.activeFocusGroup = null;
      return null;
    }
    return this.activeFocusGroup;
  }

  hasActiveFocusGroup() {
    return Boolean(this.validateActiveGroup());
  }

  clearFocusGroup() {
    this.exitFocusGroup({ restoreFocus: false });
  }

  syncGroupForElement(el) {
    if (!el || !el.isConnected) return;
    const parentGroup = el.parentElement ? el.parentElement.closest('[data-focus-group="true"]') : null;
    if (parentGroup) {
      if (this.activeFocusGroup && this.activeFocusGroup !== parentGroup) {
        this.activeFocusGroup.classList.remove('is-focus-group-active');
      }
      this.activeFocusGroup = parentGroup;
      parentGroup.classList.add('is-focus-group-active');
    } else if (this.activeFocusGroup && !this.activeFocusGroup.contains(el)) {
      this.activeFocusGroup.classList.remove('is-focus-group-active');
      this.activeFocusGroup = null;
    }
  }

  getInnerGroupFocusables(groupEl) {
    if (!groupEl) return [];
    const nodes = groupEl.querySelectorAll(INNER_FOCUSABLE_SELECTOR);
    const result = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el === groupEl) continue;
      if (el.closest('.hidden')) continue;
      if (el.dataset.tvSkip === 'true') continue;
      if (el.matches('[data-focus-group="true"]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      result.push({ el, rect, inTopNav: false });
    }
    return result;
  }

  enterFocusGroup(groupEl) {
    if (!groupEl || !groupEl.isConnected || groupEl.closest('.hidden')) return false;

    const inner = this.getInnerGroupFocusables(groupEl);
    if (inner.length === 0) return false;

    // Cartões com ação única marcados com data-focus-direct acionam diretamente o botão principal
    if (groupEl.dataset.focusDirect === 'true') {
      const directTarget =
        groupEl.querySelector('[data-group-default="true"]') || inner[0].el;
      if (directTarget && typeof directTarget.click === 'function') {
        directTarget.click();
        return true;
      }
    }

    if (this.activeFocusGroup && this.activeFocusGroup !== groupEl) {
      this.activeFocusGroup.classList.remove('is-focus-group-active');
    }

    this.activeFocusGroup = groupEl;
    groupEl.classList.add('is-focus-group-active');

    const preferred = groupEl.querySelector('[data-group-default="true"]');
    const target =
      (preferred && inner.some((entry) => entry.el === preferred) ? preferred : null) ||
      inner[0].el;

    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  exitFocusGroup({ restoreFocus = true } = {}) {
    const prev = this.activeFocusGroup;
    if (!prev) return false;
    prev.classList.remove('is-focus-group-active');
    this.activeFocusGroup = null;

    if (restoreFocus && prev.isConnected && !prev.closest('.hidden')) {
      prev.focus({ preventScroll: true });
      prev.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return true;
  }

  saveTabFocus(tabKey, el) {
    if (!tabKey || !el || !el.isConnected) return;
    // Guardar o quadro externo se o foco estivesse dentro de um grupo
    const outerGroup = el.parentElement ? el.parentElement.closest('[data-focus-group="true"]') : null;
    this.lastFocusedByTab.set(tabKey, outerGroup || el);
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
    const isOkKey = key === 'Enter' || key === 'Select' || key === 'Accept' || event.keyCode === 23;
    const isBackKey = key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'BrowserBack';
    const isNavKey =
      isOkKey ||
      isBackKey ||
      [
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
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

    this.validateActiveGroup();

    // OK / Enter sobre um quadro de grupo -> entrar no grupo
    if (isOkKey && active && active.classList.contains('dropzone')) {
      event.preventDefault();
      active.querySelector('input[type="file"]')?.click();
      return;
    }

    if (isOkKey && active && active.matches('[data-focus-group="true"]')) {
      event.preventDefault();
      event.stopPropagation();
      this.enterFocusGroup(active);
      return;
    }

    // Voltar / Escape / Backspace dentro de um grupo -> sair do grupo e devolver foco ao quadro
    if (isBackKey && this.hasActiveFocusGroup()) {
      event.preventDefault();
      event.stopPropagation();
      this.exitFocusGroup({ restoreFocus: true });
      return;
    }

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      this.moveSpatially(event, key);
    }
  }

  getVisibleFocusables(root = document, { groupScope = null, direction = null } = {}) {
    const selector = groupScope ? INNER_FOCUSABLE_SELECTOR : FOCUSABLE_SELECTOR;
    const nodes = root.querySelectorAll(selector);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padTop = direction === 'ArrowUp' ? 480 : 60;
    const padBottom = direction === 'ArrowDown' ? 480 : 60;
    const padLeft = direction === 'ArrowLeft' ? 360 : 60;
    const padRight = direction === 'ArrowRight' ? 360 : 60;
    const result = [];

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (groupScope && el === groupScope) continue;
      if (el.closest('.hidden')) continue;
      if (el.closest('.sidebar-collapsed .tv-sidebar')) continue;
      if (el.dataset.tvSkip === 'true') continue;

      if (groupScope) {
        if (!groupScope.contains(el)) continue;
        if (el.matches('[data-focus-group="true"]')) continue;
      } else if (isElementInsideOtherFocusGroup(el, null)) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (
        rect.bottom < -padTop ||
        rect.top > vh + padBottom ||
        rect.right < -padLeft ||
        rect.left > vw + padRight
      ) {
        continue;
      }
      result.push({
        el,
        rect,
        inTopNav: Boolean(el.closest('#app-nav'))
      });
    }

    return result;
  }

  moveSpatially(event, direction) {
    const active = document.activeElement;
    const modalRoot = this.getActiveModalRoot();
    let activeGroup = this.validateActiveGroup(modalRoot);

    // Se o foco já estava num elemento interno de um grupo (ex.: foco programático), adotar esse grupo
    if (!activeGroup && active && active !== document.body && modalRoot.contains(active)) {
      const enclosing = active.parentElement ? active.parentElement.closest('[data-focus-group="true"]') : null;
      if (enclosing && !enclosing.closest('.hidden') && (modalRoot === document || modalRoot.contains(enclosing))) {
        this.activeFocusGroup = enclosing;
        enclosing.classList.add('is-focus-group-active');
        activeGroup = enclosing;
      }
    }

    const scopeRoot = activeGroup || modalRoot;
    const candidates = this.getVisibleFocusables(scopeRoot, { groupScope: activeGroup, direction });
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
      candidates[0].el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }

    const inTopNav = Boolean(active && active.closest('#app-nav'));
    let bestEl = resolveSpatialCandidate(candidates, activeEntry, direction, { inTopNav });

    // Se carregar Cima no modo TV (fora de grupos e modais) e não houver nada acima, entrar no separador ativo da barra superior
    if (
      !bestEl &&
      !activeGroup &&
      direction === 'ArrowUp' &&
      modalRoot === document &&
      (document.body.classList.contains('tv-layout') || window.innerWidth >= 900)
    ) {
      const navActive =
        document.querySelector('#app-nav:not(.hidden) [data-nav-tab][aria-current="page"]') ||
        document.querySelector('#app-nav:not(.hidden) [data-nav-tab]');
      if (navActive && navActive !== active) {
        bestEl = navActive;
      }
    }

    if (bestEl) {
      event.preventDefault();
      bestEl.focus();
      bestEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (activeGroup) {
      // Manter o foco contido dentro do grupo ativo até premir Voltar
      event.preventDefault();
    }
  }
}

export const focusManager = new FocusManager();

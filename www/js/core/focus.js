/**
 * Motor de navegação espacial D-Pad e guarda de teclado Android TV (VORTA v2.29.0)
 * - Guarda de teclado TV: mantém <input>/<textarea> em modo navegação (readOnly + inputMode=none)
 *   para o teclado virtual NUNCA abrir sozinho ao passar com o comando; só abre ao premir OK/Enter
 *   e fecha imediatamente com Voltar/Escape ou Enter (em campos de 1 linha), preservando o foco.
 * - Algoritmo espacial por sobreposição de bordas (muito mais previsível em grelhas, listas e formulários).
 * - Zero armadilhas de foco: grupos de foco libertam automaticamente ao chegar ao limite vertical/horizontal.
 */

const FOCUSABLE_SELECTOR =
  '[data-focus-group="true"], [data-focusable="true"], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([type="file"]), textarea:not([disabled]), select:not([disabled])';

const INNER_FOCUSABLE_SELECTOR =
  '[data-focusable="true"], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([type="file"]), textarea:not([disabled]), select:not([disabled])';

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'password', 'email', 'number', 'tel']);

export function isTextEditableInput(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = String(el.type || el.getAttribute?.('type') || 'text').toLowerCase();
  return TEXT_INPUT_TYPES.has(type);
}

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
  const fromLeft = from.left;
  const fromRight = from.left + from.width;
  const fromTop = from.top;
  const fromBottom = from.top + from.height;
  const fromCx = fromLeft + from.width / 2;
  const fromCy = fromTop + from.height / 2;

  let bestEl = null;
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    const { el, rect } = entry;
    if (el === activeEntry.el) continue;

    // Ao sair da barra superior para baixo, ignorar elementos dentro da própria barra
    if (inTopNav && direction === 'ArrowDown' && entry.inTopNav) continue;

    const rLeft = rect.left;
    const rRight = rect.left + rect.width;
    const rTop = rect.top;
    const rBottom = rect.top + rect.height;
    const cx = rLeft + rect.width / 2;
    const cy = rTop + rect.height / 2;

    const dx = cx - fromCx;
    const dy = cy - fromCy;

    let valid = false;
    let primary = 0;
    let secondary = 0;
    let centerTie = 0;

    if (direction === 'ArrowRight' && dx > 6 && rRight > fromRight - 4) {
      valid = true;
      primary = Math.max(0, rLeft - fromRight) + Math.max(0, dx) * 0.25;
      const overlap = Math.min(fromBottom, rBottom) - Math.max(fromTop, rTop);
      secondary = overlap > 2 ? 0 : Math.min(Math.abs(rTop - fromBottom), Math.abs(fromTop - rBottom));
      centerTie = Math.abs(dy);
    } else if (direction === 'ArrowLeft' && dx < -6 && rLeft < fromLeft + 4) {
      valid = true;
      primary = Math.max(0, fromLeft - rRight) + Math.max(0, -dx) * 0.25;
      const overlap = Math.min(fromBottom, rBottom) - Math.max(fromTop, rTop);
      secondary = overlap > 2 ? 0 : Math.min(Math.abs(rTop - fromBottom), Math.abs(fromTop - rBottom));
      centerTie = Math.abs(dy);
    } else if (direction === 'ArrowDown' && dy > 6 && rBottom > fromBottom - 4) {
      valid = true;
      primary = Math.max(0, rTop - fromBottom) + Math.max(0, dy) * 0.25;
      const overlap = Math.min(fromRight, rRight) - Math.max(fromLeft, rLeft);
      secondary = overlap > 2 ? 0 : Math.min(Math.abs(rLeft - fromRight), Math.abs(fromLeft - rRight));
      centerTie = Math.abs(dx);
    } else if (direction === 'ArrowUp' && dy < -6 && rTop < fromTop + 4) {
      valid = true;
      primary = Math.max(0, fromTop - rBottom) + Math.max(0, -dy) * 0.25;
      const overlap = Math.min(fromRight, rRight) - Math.max(fromLeft, rLeft);
      secondary = overlap > 2 ? 0 : Math.min(Math.abs(rLeft - fromRight), Math.abs(fromLeft - rRight));
      centerTie = Math.abs(dx);
    }

    if (!valid) continue;

    const score = primary + secondary * 2.2 + centerTie * 0.08;
    if (score < bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  return bestEl;
}

function callNativeKeyboard(action) {
  try {
    const np = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativePlayer : null;
    if (np && typeof np[action] === 'function') {
      np[action]().catch(() => {});
    }
  } catch {
    // Ignorar fora do APK nativo
  }
}

class FocusManager {
  constructor() {
    this.handlers = new Set();
    this.initialized = false;
    this.lastFocusedByTab = new Map();
    this.activeFocusGroup = null;
    this.editingInputEl = null;
    this.inputObserver = null;
  }

  isTvNavigationActive() {
    return (
      typeof document !== 'undefined' &&
      (document.body.classList.contains('tv-layout') || document.body.classList.contains('tv-mode'))
    );
  }

  lockInputForTv(el) {
    if (!isTextEditableInput(el)) return;
    if (this.editingInputEl === el) return;
    if (el.dataset.tvInputGuard !== 'locked') {
      if (el.dataset.tvOrigInputmode === undefined) {
        el.dataset.tvOrigInputmode = el.getAttribute('inputmode') || '';
      }
      el.dataset.tvInputGuard = 'locked';
    }
    el.readOnly = true;
    el.setAttribute('inputmode', 'none');
    delete el.dataset.tvEditing;
    el.closest('.field-box, .cin-search-box, .tv-search-input-wrap, .glass-search')?.classList.remove('is-tv-editing');
  }

  lockAllTvInputs(root = document) {
    if (!this.isTvNavigationActive() || !root?.querySelectorAll) return;
    const inputs = root.querySelectorAll('input, textarea');
    for (let i = 0; i < inputs.length; i++) {
      this.lockInputForTv(inputs[i]);
    }
  }

  syncTvInputGuard() {
    if (!this.isTvNavigationActive()) return;
    this.lockAllTvInputs(document);
  }

  isEditingInput() {
    if (!this.editingInputEl) return false;
    if (!this.editingInputEl.isConnected || this.editingInputEl.closest('.hidden')) {
      this.editingInputEl = null;
      return false;
    }
    return this.editingInputEl.dataset.tvEditing === 'true';
  }

  beginInputEdit(el) {
    if (!isTextEditableInput(el) || !el.isConnected) return false;
    if (this.editingInputEl && this.editingInputEl !== el) {
      this.endInputEdit(this.editingInputEl, { keepFocus: false });
    }
    this.editingInputEl = el;
    el.readOnly = false;
    const origMode = el.dataset.tvOrigInputmode || '';
    if (origMode) el.setAttribute('inputmode', origMode);
    else el.removeAttribute('inputmode');
    el.dataset.tvInputGuard = 'editing';
    el.dataset.tvEditing = 'true';
    el.closest('.field-box, .cin-search-box, .tv-search-input-wrap, .glass-search')?.classList.add('is-tv-editing');

    el.focus({ preventScroll: true });
    try {
      const endPos = String(el.value || '').length;
      if (typeof el.setSelectionRange === 'function' && el.type !== 'number') {
        el.setSelectionRange(endPos, endPos);
      }
    } catch {
      // Alguns tipos de input não suportam setSelectionRange
    }
    callNativeKeyboard('showKeyboard');
    return true;
  }

  endInputEdit(el = null, { keepFocus = true } = {}) {
    const target = el || this.editingInputEl;
    if (!target) return false;
    const wasEditing = target === this.editingInputEl || target.dataset.tvEditing === 'true';
    if (this.editingInputEl === target) {
      this.editingInputEl = null;
    }
    if (this.isTvNavigationActive()) {
      this.lockInputForTv(target);
    } else {
      delete target.dataset.tvEditing;
      target.closest('.field-box, .cin-search-box, .tv-search-input-wrap, .glass-search')?.classList.remove('is-tv-editing');
    }
    callNativeKeyboard('hideKeyboard');
    if (keepFocus && target.isConnected && !target.closest('.hidden')) {
      target.focus({ preventScroll: true });
    }
    return wasEditing;
  }

  endActiveInputEdit() {
    if (!this.isEditingInput()) return false;
    return this.endInputEdit(this.editingInputEl, { keepFocus: true });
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
        if (this.isTvNavigationActive() && isTextEditableInput(event.target)) {
          this.beginInputEdit(event.target);
          return;
        }
        if (this.editingInputEl && !this.editingInputEl.contains(event.target)) {
          this.endInputEdit(this.editingInputEl, { keepFocus: false });
        }
        if (!document.body.classList.contains('tv-layout')) {
          document.body.classList.remove('tv-mode');
          this.exitFocusGroup({ restoreFocus: false });
        }
      },
      { passive: true }
    );

    window.addEventListener('focusin', (event) => {
      const target = event.target;
      if (this.activeFocusGroup && target && !this.activeFocusGroup.contains(target)) {
        this.activeFocusGroup.classList.remove('is-focus-group-active');
        this.activeFocusGroup = null;
      }
      if (this.isTvNavigationActive() && isTextEditableInput(target) && target !== this.editingInputEl) {
        this.lockInputForTv(target);
      }
    });

    window.addEventListener('focusout', (event) => {
      const target = event.target;
      if (target && target === this.editingInputEl) {
        this.endInputEdit(target, { keepFocus: false });
      }
    });

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.inputObserver = new MutationObserver((mutations) => {
        if (!this.isTvNavigationActive()) return;
        for (let i = 0; i < mutations.length; i++) {
          const added = mutations[i].addedNodes;
          for (let j = 0; j < added.length; j++) {
            const node = added[j];
            if (node.nodeType !== 1) continue;
            if (isTextEditableInput(node)) {
              this.lockInputForTv(node);
            } else if (typeof node.querySelectorAll === 'function') {
              this.lockAllTvInputs(node);
            }
          }
        }
      });
      this.inputObserver.observe(document.body, { childList: true, subtree: true });
    }

    this.syncTvInputGuard();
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

    if (this.isTvNavigationActive() && isTextEditableInput(target)) {
      this.lockInputForTv(target);
    }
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
    const outerGroup = el.parentElement ? el.parentElement.closest('[data-focus-group="true"]') : null;
    this.lastFocusedByTab.set(tabKey, outerGroup || el);
  }

  restoreTabFocus(tabKey, fallbackSelector = null) {
    const saved = this.lastFocusedByTab.get(tabKey);
    if (saved && saved.isConnected && !saved.closest('.hidden')) {
      if (this.isTvNavigationActive() && isTextEditableInput(saved)) {
        this.lockInputForTv(saved);
      }
      saved.focus({ preventScroll: true });
      return true;
    }
    if (fallbackSelector) {
      const el = document.querySelector(fallbackSelector);
      if (el && !el.closest('.hidden')) {
        if (this.isTvNavigationActive() && isTextEditableInput(el)) {
          this.lockInputForTv(el);
        }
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
    const isArrowKey = key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight';
    const isNavKey =
      isOkKey ||
      isBackKey ||
      isArrowKey ||
      ['PageUp', 'PageDown', 'ChannelUp', 'ChannelDown'].includes(key);

    if (!isNavKey) return;

    const active = document.activeElement;
    const isTextField = isTextEditableInput(active);

    // Se o utilizador está em modo de edição explícita num campo de texto na TV:
    if (isTextField && this.isEditingInput() && active === this.editingInputEl) {
      if (key === 'Escape' || key === 'GoBack' || key === 'BrowserBack') {
        event.preventDefault();
        event.stopPropagation();
        this.endInputEdit(active, { keepFocus: true });
        return;
      }
      if (isOkKey && active.tagName !== 'TEXTAREA') {
        // Enter num campo de 1 linha confirma e fecha o teclado mantendo o foco para avançar com D-Pad
        event.preventDefault();
        this.endInputEdit(active, { keepFocus: true });
        return;
      }
      // Permitir setas e Backspace normais enquanto o utilizador edita o texto
      if (['ArrowLeft', 'ArrowRight', 'Backspace'].includes(key)) {
        return;
      }
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        // Sair do modo edição e continuar a navegar com D-Pad
        this.endInputEdit(active, { keepFocus: true });
      }
    } else if (isTextField && !this.isTvNavigationActive()) {
      // No telemóvel / desktop normal sem modo TV, deixar edição nativa intacta
      if (['ArrowLeft', 'ArrowRight', 'Backspace'].includes(key)) {
        return;
      }
    }

    if (!document.body.classList.contains('tv-mode')) {
      document.body.classList.add('tv-mode');
      this.syncTvInputGuard();
    }

    // Campo de texto em modo navegação (bloqueado na TV): OK/Enter abre edição explícita!
    if (isTextField && this.isTvNavigationActive() && !this.isEditingInput()) {
      if (isOkKey) {
        event.preventDefault();
        event.stopPropagation();
        this.beginInputEdit(active);
        return;
      }
    }

    for (const handler of this.handlers) {
      if (handler(event) === true) {
        return;
      }
    }

    this.validateActiveGroup();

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

    // Em vários comandos Android TV, a tecla OK envia Select/Accept/keyCode 23 (DPAD_CENTER)
    // em vez de Enter e a WebView não dispara click() automático em <button>.
    if (isOkKey && key !== 'Enter' && active && typeof active.click === 'function') {
      const tag = active.tagName ? active.tagName.toUpperCase() : '';
      const role = active.getAttribute ? active.getAttribute('role') : '';
      if (tag === 'BUTTON' || tag === 'A' || role === 'button' || role === 'radio' || role === 'tab') {
        event.preventDefault();
        active.click();
        return;
      }
    }

    if (isBackKey && this.hasActiveFocusGroup()) {
      event.preventDefault();
      event.stopPropagation();
      this.exitFocusGroup({ restoreFocus: true });
      return;
    }

    if (isArrowKey) {
      this.moveSpatially(event, key);
    }
  }

  getVisibleFocusables(root = document, { groupScope = null, direction = null } = {}) {
    const selector = groupScope ? INNER_FOCUSABLE_SELECTOR : FOCUSABLE_SELECTOR;
    const nodes = root.querySelectorAll(selector);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padTop = direction === 'ArrowUp' ? 640 : 80;
    const padBottom = direction === 'ArrowDown' ? 640 : 80;
    const padLeft = direction === 'ArrowLeft' ? 480 : 80;
    const padRight = direction === 'ArrowRight' ? 480 : 80;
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

  focusElementSafely(el) {
    if (!el || !el.isConnected) return;
    if (this.isTvNavigationActive() && isTextEditableInput(el)) {
      this.lockInputForTv(el);
    }
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }

  moveSpatially(event, direction) {
    const active = document.activeElement;
    const modalRoot = this.getActiveModalRoot();
    let activeGroup = this.validateActiveGroup(modalRoot);

    if (!activeGroup && active && active !== document.body && modalRoot.contains(active)) {
      const enclosing = active.parentElement ? active.parentElement.closest('[data-focus-group="true"]') : null;
      if (enclosing && !enclosing.closest('.hidden') && (modalRoot === document || modalRoot.contains(enclosing))) {
        this.activeFocusGroup = enclosing;
        enclosing.classList.add('is-focus-group-active');
        activeGroup = enclosing;
      }
    }

    const scopeRoot = activeGroup || modalRoot;
    let candidates = this.getVisibleFocusables(scopeRoot, { groupScope: activeGroup, direction });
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
      this.focusElementSafely(candidates[0].el);
      return;
    }

    const inTopNav = Boolean(active && active.closest('#app-nav'));
    let bestEl = resolveSpatialCandidate(candidates, activeEntry, direction, { inTopNav });

    // Sem armadilhas: se estiver num grupo e não houver candidato nessa direção, sair do grupo e procurar no ecrã exterior
    if (!bestEl && activeGroup) {
      const exitedGroup = activeGroup;
      this.exitFocusGroup({ restoreFocus: false });
      const outerCandidates = this.getVisibleFocusables(modalRoot, { groupScope: null, direction });
      const outerEntry = outerCandidates.find((c) => c.el === exitedGroup) || {
        el: exitedGroup,
        rect: exitedGroup.getBoundingClientRect(),
        inTopNav: false
      };
      bestEl = resolveSpatialCandidate(outerCandidates, outerEntry, direction, { inTopNav: false });
      activeGroup = null;
    }

    // Se carregar Cima no topo do ecrã (fora de modais), entrar no separador ativo da barra superior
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

    // Se carregar Baixo na barra superior e o painel abaixo não foi apanhado pelo raio espacial, focar o primeiro elemento visível do conteúdo
    if (!bestEl && inTopNav && direction === 'ArrowDown' && modalRoot === document) {
      const firstContent = candidates.find((c) => !c.inTopNav);
      if (firstContent) {
        bestEl = firstContent.el;
      }
    }

    if (bestEl) {
      event.preventDefault();
      this.focusElementSafely(bestEl);
    }
  }
}

export const focusManager = new FocusManager();

/**
 * Motor de navegação espacial D-Pad, confinamento horizontal, Focus Restorer, Pivot Scroll e guarda de teclado Android TV (VORTA)
 * - Normalização de keyCodes Android DPAD (19–23, 66, 4) e prevenção de fuga de foco para a WebView nos limites.
 * - Confinamento linear horizontal em barras/prateleiras (#app-nav, rails, tabs, segmented, CTAs do hero) por ordem DOM.
 * - Isolamento de #app-nav fixo durante scroll vertical (ArrowUp sobe pelo conteúdo antes de entrar na barra de topo).
 * - Guarda de teclado TV (readOnly + inputmode=none) e isolamento nativo de modais via inert.
 */

const FOCUSABLE_SELECTOR =
  '[data-focus-group="true"], [data-focusable="true"], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([type="file"]), textarea:not([disabled]), select:not([disabled])';

const INNER_FOCUSABLE_SELECTOR =
  '[data-focusable="true"], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([type="file"]), textarea:not([disabled]), select:not([disabled])';

export const HORIZONTAL_RAIL_SELECTOR =
  '.home-rail-track, .cin-rail-track, .cin-seasons-bar, .cin-episodes-row, .cin-cast-row, .tabs-strip, .segmented, [data-focus-rail="true"]';

const HORIZONTAL_CONTAINER_SELECTOR =
  '#app-nav, .home-rail-track, .cin-rail-track, .cin-seasons-bar, .cin-episodes-row, .cin-cast-row, .tabs-strip, .segmented, .tv-hero-cta-row, .a1-hero-actions, .cin-hero-actions, .cin-detail-actions, [data-focus-rail="true"]';

const SCROLL_PANEL_SELECTOR =
  '.home-panel, .matches-panel, .cinema-panel, .profile-tab-panel, .tv-search-panel, .tv-sidebar-list, .match-center-overlay, .cinema-detail-overlay, .ob-overlay';

export function normalizeRemoteKey(event) {
  if (!event) return '';
  const raw = String(event.key || '');
  const code = Number(event.keyCode || 0);
  if (raw === 'ArrowUp' || raw === 'Up' || raw === 'DPadUp' || code === 19) return 'ArrowUp';
  if (raw === 'ArrowDown' || raw === 'Down' || raw === 'DPadDown' || code === 20) return 'ArrowDown';
  if (raw === 'ArrowLeft' || raw === 'Left' || raw === 'DPadLeft' || code === 21) return 'ArrowLeft';
  if (raw === 'ArrowRight' || raw === 'Right' || raw === 'DPadRight' || code === 22) return 'ArrowRight';
  if (raw === 'Enter' || raw === 'Select' || raw === 'Accept' || raw === 'DPadCenter' || code === 23 || code === 66) return 'Enter';
  if (raw === 'Escape' || raw === 'GoBack' || raw === 'BrowserBack' || code === 4) return 'Escape';
  return raw;
}

export function resolveLinearHorizontalCandidate(items, activeEl, direction) {
  if (!Array.isArray(items) || items.length === 0 || !activeEl) return null;
  if (direction !== 'ArrowLeft' && direction !== 'ArrowRight') return null;
  const idx = items.indexOf(activeEl);
  if (idx < 0) return null;
  const nextIdx = direction === 'ArrowRight' ? idx + 1 : idx - 1;
  if (nextIdx < 0 || nextIdx >= items.length) return null;
  return items[nextIdx];
}

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'password', 'email', 'number', 'tel']);

const MODAL_OVERLAY_SELECTOR =
  '#confirm-modal, #match-channel-modal, #sports-modal, #loading-overlay, #ws-sports-wizard, #player-settings-scrim, #player-overlay, #mobile-cat-sheet, #ws-match-detail, #ws-cinema-detail';

const INERT_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'SVG', 'LINK', 'META']);

/**
 * Calcula o conjunto exato de elementos irmãos ao longo da cadeia de ancestrais
 * entre o modal ativo e rootBody que devem receber o atributo nativo `inert`.
 * Garante que o próprio modal (mesmo quando montado dentro de #app-view) nunca fica inert
 * e preserva regiões aria-live (toasts).
 */
export function computeInertTargets(activeModal, rootBody) {
  const targets = new Set();
  if (!activeModal || !rootBody || activeModal === rootBody || activeModal.nodeType !== 1) {
    return targets;
  }

  let current = activeModal;
  while (current && current !== rootBody) {
    const parent = current.parentElement;
    if (!parent) break;
    const children = parent.children || [];
    for (let i = 0; i < children.length; i++) {
      const sibling = children[i];
      if (sibling === current) continue;
      const tag = String(sibling.tagName || '').toUpperCase();
      if (INERT_SKIP_TAGS.has(tag)) continue;
      if (typeof sibling.getAttribute === 'function' && sibling.getAttribute('aria-live')) continue;
      targets.add(sibling);
    }
    current = parent;
  }

  return targets;
}

export function computePivotScrollLeft({
  currentScrollLeft = 0,
  railClientWidth = 0,
  railScrollWidth = 0,
  itemLeftRelToViewport = 0,
  railLeftRelToViewport = 0,
  keylinePx = 24
} = {}) {
  const maxScroll = Math.max(0, Number(railScrollWidth) - Number(railClientWidth));
  if (maxScroll <= 2) return 0;
  const itemContentLeft =
    Number(currentScrollLeft) + (Number(itemLeftRelToViewport) - Number(railLeftRelToViewport));
  if (itemContentLeft <= keylinePx + 8) return 0;
  const rawTarget = itemContentLeft - keylinePx;
  return Math.max(0, Math.min(maxScroll, Math.round(rawTarget)));
}

export function resolveRailRestoredCandidate({
  direction,
  sourceRail = null,
  targetRail = null,
  spatialCandidate = null,
  rememberedEl = null,
  isRememberedValid = false
} = {}) {
  if (direction !== 'ArrowUp' && direction !== 'ArrowDown') {
    return spatialCandidate;
  }
  if (!targetRail || sourceRail === targetRail) {
    return spatialCandidate;
  }
  if (rememberedEl && isRememberedValid) {
    return rememberedEl;
  }
  return spatialCandidate;
}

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

export function resolveSpatialCandidate(candidates, activeEntry, direction, { inTopNav = false, excludeTopNav = false } = {}) {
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
    // Ao navegar dentro do conteúdo, ignorar #app-nav fixo para não sequestrar ArrowUp durante scroll
    if (excludeTopNav && entry.inTopNav) continue;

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
    this.lastFocusedByRail = new WeakMap();
    this.lastFocusedIndexByRailKey = new Map();
    this.activeFocusGroup = null;
    this.editingInputEl = null;
    this.editStartedAt = 0;
    this.isReenteringEdit = false;
    this.reenterTimer = null;
    this.showKbTimer = null;
    this.inputObserver = null;
    this.modalObserver = null;
    this.inertElements = new Set();
    this.inertSyncQueued = false;
  }

  getRailKey(railEl) {
    if (!railEl) return '';
    return String(railEl.dataset?.scrollId || railEl.dataset?.railId || railEl.id || '').trim();
  }

  getRailTopLevelItems(railEl) {
    if (!railEl?.querySelectorAll) return [];
    const nodes = railEl.querySelectorAll(FOCUSABLE_SELECTOR);
    const items = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node === railEl) continue;
      if (node.closest('.hidden') || node.dataset?.tvSkip === 'true') continue;
      const parentGroup = node.parentElement ? node.parentElement.closest('[data-focus-group="true"]') : null;
      if (parentGroup && railEl.contains(parentGroup)) continue;
      items.push(node);
    }
    return items;
  }

  recordRailFocus(el) {
    if (!el || !el.isConnected || typeof el.closest !== 'function') return;
    const rail = el.closest(HORIZONTAL_RAIL_SELECTOR);
    if (!rail) return;
    const parentGroup = el.parentElement ? el.parentElement.closest('[data-focus-group="true"]') : null;
    const tracked = parentGroup && rail.contains(parentGroup) ? parentGroup : el;
    this.lastFocusedByRail.set(rail, tracked);

    const railKey = this.getRailKey(rail);
    if (railKey) {
      const items = this.getRailTopLevelItems(rail);
      const idx = items.indexOf(tracked);
      if (idx >= 0) {
        if (this.lastFocusedIndexByRailKey.size >= 64 && !this.lastFocusedIndexByRailKey.has(railKey)) {
          const oldest = this.lastFocusedIndexByRailKey.keys().next().value;
          this.lastFocusedIndexByRailKey.delete(oldest);
        }
        this.lastFocusedIndexByRailKey.set(railKey, idx);
      }
    }
  }

  getRememberedForRail(targetRail) {
    if (!targetRail) return { el: null, valid: false };
    const isValid = (node) =>
      Boolean(
        node &&
          node.isConnected &&
          targetRail.contains(node) &&
          !node.disabled &&
          !node.closest('.hidden') &&
          node.dataset?.tvSkip !== 'true'
      );

    const saved = this.lastFocusedByRail.get(targetRail);
    if (isValid(saved)) {
      return { el: saved, valid: true };
    }

    const railKey = this.getRailKey(targetRail);
    if (railKey && this.lastFocusedIndexByRailKey.has(railKey)) {
      const idx = this.lastFocusedIndexByRailKey.get(railKey);
      const items = this.getRailTopLevelItems(targetRail);
      const candidate = items[Math.min(idx, items.length - 1)] || null;
      if (isValid(candidate)) {
        this.lastFocusedByRail.set(targetRail, candidate);
        return { el: candidate, valid: true };
      }
    }

    return { el: null, valid: false };
  }

  /**
   * O guarda de teclado virtual só corre em Android TV real (body.tv-layout).
   * Em telemóvel tátil os campos ficam sempre editáveis de forma nativa.
   */
  isTvInputGuardEnabled() {
    return typeof document !== 'undefined' && Boolean(document.body?.classList?.contains('tv-layout'));
  }

  isTvNavigationActive() {
    return (
      this.isTvInputGuardEnabled() ||
      (typeof document !== 'undefined' && Boolean(document.body?.classList?.contains('tv-mode')))
    );
  }

  unlockInputFromTv(el) {
    if (!isTextEditableInput(el)) return;
    if (el.dataset.tvInputGuard === 'locked' || el.dataset.tvInputGuard === 'editing') {
      el.readOnly = false;
      const origMode = el.dataset.tvOrigInputmode || '';
      if (origMode) el.setAttribute('inputmode', origMode);
      else el.removeAttribute('inputmode');
      delete el.dataset.tvInputGuard;
    }
    delete el.dataset.tvEditing;
    el.closest('.field-box, .cin-search-box, .tv-search-input-wrap, .glass-search')?.classList.remove('is-tv-editing');
  }

  unlockAllTvInputs(root = document) {
    if (!root?.querySelectorAll) return;
    const inputs = root.querySelectorAll('input, textarea');
    for (let i = 0; i < inputs.length; i++) {
      this.unlockInputFromTv(inputs[i]);
    }
  }

  lockInputForTv(el) {
    if (!this.isTvInputGuardEnabled() || !isTextEditableInput(el)) return;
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
    if (!this.isTvInputGuardEnabled() || !root?.querySelectorAll) return;
    const inputs = root.querySelectorAll('input, textarea');
    for (let i = 0; i < inputs.length; i++) {
      this.lockInputForTv(inputs[i]);
    }
  }

  syncTvInputGuard() {
    if (!this.isTvInputGuardEnabled()) {
      this.unlockAllTvInputs(document);
      return;
    }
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
    if (this.editingInputEl === el && this.isEditingInput()) {
      return true;
    }
    if (this.editingInputEl && this.editingInputEl !== el) {
      this.endInputEdit(this.editingInputEl, { keepFocus: false });
    }

    clearTimeout(this.reenterTimer);
    clearTimeout(this.showKbTimer);
    this.isReenteringEdit = true;
    this.editStartedAt = Date.now();
    this.editingInputEl = el;

    el.readOnly = false;
    const origMode = el.dataset.tvOrigInputmode || '';
    if (origMode) el.setAttribute('inputmode', origMode);
    else el.removeAttribute('inputmode');
    el.dataset.tvInputGuard = 'editing';
    el.dataset.tvEditing = 'true';
    el.closest('.field-box, .cin-search-box, .tv-search-input-wrap, .glass-search')?.classList.add('is-tv-editing');

    // Forçar o Chromium WebView a recriar uma InputConnection editável (de TYPE_NULL para TYPE_CLASS_TEXT)
    if (document.activeElement === el) {
      el.blur();
    }
    el.focus({ preventScroll: true });

    try {
      const endPos = String(el.value || '').length;
      if (typeof el.setSelectionRange === 'function' && el.type !== 'number') {
        el.setSelectionRange(endPos, endPos);
      }
    } catch {
      // Alguns tipos de input não suportam setSelectionRange
    }

    this.showKbTimer = setTimeout(() => {
      if (this.editingInputEl === el && el.isConnected) {
        if (document.activeElement !== el) {
          el.focus({ preventScroll: true });
        }
        callNativeKeyboard('showKeyboard');
      }
    }, 45);

    this.reenterTimer = setTimeout(() => {
      this.isReenteringEdit = false;
    }, 350);

    return true;
  }

  endInputEdit(el = null, { keepFocus = true } = {}) {
    const target = el || this.editingInputEl;
    if (!target) return false;
    clearTimeout(this.reenterTimer);
    clearTimeout(this.showKbTimer);
    this.isReenteringEdit = false;

    const wasEditing = target === this.editingInputEl || target.dataset.tvEditing === 'true';
    if (this.editingInputEl === target) {
      this.editingInputEl = null;
    }
    if (this.isTvInputGuardEnabled()) {
      this.lockInputForTv(target);
    } else {
      this.unlockInputFromTv(target);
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
        if (this.isTvInputGuardEnabled()) {
          if (isTextEditableInput(event.target)) {
            this.beginInputEdit(event.target);
            return;
          }
          if (this.editingInputEl && !this.editingInputEl.contains(event.target)) {
            this.endInputEdit(this.editingInputEl, { keepFocus: false });
          }
        } else {
          if (document.body.classList.contains('tv-mode')) {
            document.body.classList.remove('tv-mode');
            this.unlockAllTvInputs(document);
          }
          this.exitFocusGroup({ restoreFocus: false });
        }
      },
      { passive: true }
    );

    // Alguns comandos TV / air-mouse disparam click() diretamente no input ao premir OK
    window.addEventListener('click', (event) => {
      if (!this.isTvInputGuardEnabled()) return;
      if (isTextEditableInput(event.target) && !this.isEditingInput()) {
        this.beginInputEdit(event.target);
      }
    });

    window.addEventListener('focusin', (event) => {
      const target = event.target;
      if (this.activeFocusGroup && target && !this.activeFocusGroup.contains(target)) {
        this.activeFocusGroup.classList.remove('is-focus-group-active');
        this.activeFocusGroup = null;
      }
      if (this.isTvInputGuardEnabled() && isTextEditableInput(target) && target !== this.editingInputEl) {
        this.lockInputForTv(target);
      }
      this.recordRailFocus(target);
    });

    window.addEventListener('focusout', (event) => {
      const target = event.target;
      if (!target || target !== this.editingInputEl) return;
      // Ignorar perdas transitórias durante blur->focus ou quando o teclado virtual (IME) abre sobre a WebView (relatedTarget == null)
      if (this.isReenteringEdit || !event.relatedTarget) {
        return;
      }
      if (event.relatedTarget !== target) {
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

      this.modalObserver = new MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.type === 'attributes') {
            if (m.target?.matches?.(MODAL_OVERLAY_SELECTOR)) {
              this.scheduleModalInertSync();
              return;
            }
          } else if (m.type === 'childList') {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const n = m.addedNodes[j];
              if (n.nodeType === 1 && (n.matches?.(MODAL_OVERLAY_SELECTOR) || n.querySelector?.(MODAL_OVERLAY_SELECTOR))) {
                this.scheduleModalInertSync();
                return;
              }
            }
            for (let j = 0; j < m.removedNodes.length; j++) {
              const n = m.removedNodes[j];
              if (n.nodeType === 1 && (n.matches?.(MODAL_OVERLAY_SELECTOR) || n.querySelector?.(MODAL_OVERLAY_SELECTOR))) {
                this.scheduleModalInertSync();
                return;
              }
            }
          }
        }
      });
      this.modalObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });
    }

    this.syncTvInputGuard();
    this.syncModalInert();
  }

  scheduleModalInertSync() {
    if (this.inertSyncQueued) return;
    this.inertSyncQueued = true;
    queueMicrotask(() => {
      this.inertSyncQueued = false;
      this.syncModalInert();
    });
  }

  syncModalInert() {
    if (typeof document === 'undefined' || !document.body) return;
    const activeModal = this.getActiveModalRoot();
    const nextInert =
      activeModal && activeModal !== document
        ? computeInertTargets(activeModal, document.body)
        : new Set();

    for (const el of this.inertElements) {
      if (!nextInert.has(el)) {
        el.inert = false;
        el.removeAttribute?.('data-vorta-inert');
      }
    }

    for (const el of nextInert) {
      if (!this.inertElements.has(el)) {
        el.inert = true;
        el.setAttribute?.('data-vorta-inert', 'true');
      }
    }

    this.inertElements = nextInert;

    if (activeModal && activeModal !== document) {
      const focused = document.activeElement;
      if (focused && focused !== document.body && !activeModal.contains(focused)) {
        focused.blur?.();
      }
    }
  }

  getActiveModalRoot() {
    return (
      document.querySelector('#confirm-modal:not(.hidden)') ||
      document.querySelector('#match-channel-modal:not(.hidden)') ||
      document.querySelector('#sports-modal:not(.hidden)') ||
      document.querySelector('#loading-overlay:not(.hidden)') ||
      document.querySelector('#ws-sports-wizard:not(.hidden)') ||
      document.querySelector('#player-settings-scrim:not(.hidden)') ||
      document.querySelector('#player-overlay:not(.hidden)') ||
      document.querySelector('#mobile-cat-sheet:not(.hidden)') ||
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
      if (el.closest('.hidden') || el.closest('[inert]')) continue;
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

  isNodeFocusableNow(el) {
    return Boolean(
      el &&
        el.isConnected &&
        !el.disabled &&
        !el.closest('.hidden') &&
        !el.closest('[inert]') &&
        el.dataset?.tvSkip !== 'true' &&
        el.tabIndex !== -1
    );
  }

  restoreTabFocus(tabKey, fallbackSelector = null) {
    const saved = this.lastFocusedByTab.get(tabKey);
    if (this.isNodeFocusableNow(saved)) {
      if (this.isTvNavigationActive() && isTextEditableInput(saved)) {
        this.lockInputForTv(saved);
      }
      saved.focus({ preventScroll: true });
      return true;
    }
    if (fallbackSelector) {
      const list = document.querySelectorAll(fallbackSelector);
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!this.isNodeFocusableNow(el)) continue;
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
    const normKey = normalizeRemoteKey(event);
    const isOkKey = normKey === 'Enter';
    const isBackKey = normKey === 'Escape' || key === 'Backspace';
    const isArrowKey =
      normKey === 'ArrowUp' || normKey === 'ArrowDown' || normKey === 'ArrowLeft' || normKey === 'ArrowRight';
    const isNavKey =
      isOkKey ||
      isBackKey ||
      isArrowKey ||
      ['PageUp', 'PageDown', 'ChannelUp', 'ChannelDown'].includes(normKey);

    if (!isNavKey) return;

    const active = document.activeElement;
    const isTextField = isTextEditableInput(active);

    // No telemóvel (sem tv-layout), nunca interferir com a edição nativa nos campos de texto
    if (isTextField && !this.isTvInputGuardEnabled()) {
      return;
    }

    // Se o utilizador está em modo de edição explícita num campo de texto na Android TV:
    if (isTextField && this.isEditingInput() && active === this.editingInputEl) {
      const elapsedMs = Date.now() - this.editStartedAt;

      if (normKey === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.endInputEdit(active, { keepFocus: true });
        return;
      }

      // Ignorar eventos OK/Enter duplicados, repetidos ou logo após abrir o campo (janela de 450ms)
      if (isOkKey) {
        if (event.repeat || elapsedMs < 450 || key !== 'Enter') {
          event.preventDefault();
          return;
        }
        if (active.tagName !== 'TEXTAREA') {
          // Enter explícito do teclado virtual (Concluído/Pesquisar) fecha a edição e mantém foco
          event.preventDefault();
          this.endInputEdit(active, { keepFocus: true });
          return;
        }
        return;
      }

      // Permitir edição livre (Backspace, setas laterais e setas verticais em textarea)
      if (['ArrowLeft', 'ArrowRight', 'Backspace'].includes(normKey) || active.tagName === 'TEXTAREA') {
        return;
      }

      if (normKey === 'ArrowUp' || normKey === 'ArrowDown') {
        if (elapsedMs < 450) {
          event.preventDefault();
          return;
        }
        this.endInputEdit(active, { keepFocus: true });
      }
    }

    if (!document.body.classList.contains('tv-mode')) {
      document.body.classList.add('tv-mode');
      this.syncTvInputGuard();
    }

    // Campo de texto em modo navegação (bloqueado na TV): OK/Enter abre edição explícita
    if (isTextField && this.isTvInputGuardEnabled() && !this.isEditingInput()) {
      if (isOkKey) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          this.beginInputEdit(active);
        }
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
      this.moveSpatially(event, normKey);
    }
  }

  getVisibleFocusables(root = document, { groupScope = null, direction = null, ignoreViewportClip = false } = {}) {
    const selector = groupScope ? INNER_FOCUSABLE_SELECTOR : FOCUSABLE_SELECTOR;
    const nodes = root.querySelectorAll(selector);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padTop = direction === 'ArrowUp' ? 960 : 80;
    const padBottom = direction === 'ArrowDown' ? 960 : 80;
    const padLeft = direction === 'ArrowLeft' ? 480 : 80;
    const padRight = direction === 'ArrowRight' ? 480 : 80;
    const result = [];

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (groupScope && el === groupScope) continue;
      if (el.closest('.hidden') || el.closest('[inert]')) continue;
      if (el.closest('.sidebar-collapsed .tv-sidebar')) continue;
      if (el.dataset.tvSkip === 'true' || el.tabIndex === -1) continue;

      if (groupScope) {
        if (!groupScope.contains(el)) continue;
        if (el.matches('[data-focus-group="true"]')) continue;
      } else if (isElementInsideOtherFocusGroup(el, null)) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (
        !ignoreViewportClip &&
        (rect.bottom < -padTop ||
          rect.top > vh + padBottom ||
          rect.right < -padLeft ||
          rect.left > vw + padRight)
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

  getHorizontalContainerItems(containerEl) {
    if (!containerEl?.querySelectorAll) return [];
    const nodes = containerEl.querySelectorAll(FOCUSABLE_SELECTOR);
    const items = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el === containerEl) continue;
      if (!this.isNodeFocusableNow(el)) continue;
      if (isElementInsideOtherFocusGroup(el, this.activeFocusGroup)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      items.push(el);
    }
    return items;
  }

  focusElementSafely(el) {
    if (!el || !el.isConnected) return;
    if (this.isTvNavigationActive() && isTextEditableInput(el)) {
      this.lockInputForTv(el);
    }
    el.focus({ preventScroll: true });
    this.recordRailFocus(el);

    const rail = typeof el.closest === 'function' ? el.closest(HORIZONTAL_RAIL_SELECTOR) : null;
    if (rail && this.isTvNavigationActive() && rail.scrollWidth > rail.clientWidth + 4) {
      const railRect = rail.getBoundingClientRect();
      const itemRect = el.getBoundingClientRect();
      const nextLeft = computePivotScrollLeft({
        currentScrollLeft: rail.scrollLeft,
        railClientWidth: rail.clientWidth,
        railScrollWidth: rail.scrollWidth,
        itemLeftRelToViewport: itemRect.left,
        railLeftRelToViewport: railRect.left,
        keylinePx: 24
      });
      if (Math.abs(rail.scrollLeft - nextLeft) > 2) {
        rail.scrollLeft = nextLeft;
      }
      const verticalSection = rail.closest('.home-rail-section, .cin-rail') || rail;
      verticalSection.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      return;
    }

    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }

  moveSpatially(event, direction) {
    if (this.isTvNavigationActive()) {
      event.preventDefault();
    }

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

    // Confinamento linear em contentores horizontais (#app-nav, rails, tabs, segmented, CTAs do hero)
    if (
      !activeGroup &&
      (direction === 'ArrowLeft' || direction === 'ArrowRight') &&
      active &&
      active !== document.body &&
      modalRoot.contains(active)
    ) {
      const hContainer = typeof active.closest === 'function' ? active.closest(HORIZONTAL_CONTAINER_SELECTOR) : null;
      if (hContainer && (modalRoot === document || modalRoot.contains(hContainer))) {
        const items = this.getHorizontalContainerItems(hContainer);
        if (items.length > 0 && items.includes(active)) {
          event.preventDefault();
          const linearNext = resolveLinearHorizontalCandidate(items, active, direction);
          if (linearNext) {
            this.focusElementSafely(linearNext);
          }
          return;
        }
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
      const firstPreferred = candidates.find((c) => !c.inTopNav) || candidates[0];
      this.focusElementSafely(firstPreferred.el);
      return;
    }

    const inTopNav = Boolean(active && active.closest('#app-nav'));
    let bestEl = resolveSpatialCandidate(candidates, activeEntry, direction, {
      inTopNav,
      excludeTopNav: !inTopNav
    });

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
      bestEl = resolveSpatialCandidate(outerCandidates, outerEntry, direction, {
        inTopNav: false,
        excludeTopNav: true
      });
      activeGroup = null;
    }

    // Ao subir no conteúdo com scroll ativo, procurar primeiro elementos acima fora do viewport antes de saltar para #app-nav
    if (!bestEl && !activeGroup && !inTopNav && direction === 'ArrowUp' && modalRoot === document) {
      const scrollPanel = typeof active.closest === 'function' ? active.closest(SCROLL_PANEL_SELECTOR) : null;
      if (scrollPanel && scrollPanel.scrollTop > 16) {
        const panelCandidates = this.getVisibleFocusables(scrollPanel, {
          groupScope: null,
          direction,
          ignoreViewportClip: true
        });
        bestEl = resolveSpatialCandidate(panelCandidates, activeEntry, 'ArrowUp', {
          inTopNav: false,
          excludeTopNav: true
        });
      }
    }

    // Se carregar Cima no topo do ecrã (fora de modais e sem conteúdo acima), entrar no separador ativo da barra superior
    if (
      !bestEl &&
      !activeGroup &&
      !inTopNav &&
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

    // Focus Restorer (10-Foot UI): ao entrar verticalmente numa prateleira horizontal, restaurar o último cartão visitado nessa linha
    if (bestEl && !activeGroup && (direction === 'ArrowUp' || direction === 'ArrowDown')) {
      const sourceRail =
        active && typeof active.closest === 'function' ? active.closest(HORIZONTAL_RAIL_SELECTOR) : null;
      const targetRail =
        typeof bestEl.closest === 'function' ? bestEl.closest(HORIZONTAL_RAIL_SELECTOR) : null;
      if (targetRail && sourceRail !== targetRail) {
        const remembered = this.getRememberedForRail(targetRail);
        bestEl = resolveRailRestoredCandidate({
          direction,
          sourceRail,
          targetRail,
          spatialCandidate: bestEl,
          rememberedEl: remembered.el,
          isRememberedValid: remembered.valid
        });
      }
    }

    if (bestEl) {
      event.preventDefault();
      this.focusElementSafely(bestEl);
    }
  }
}

export const focusManager = new FocusManager();

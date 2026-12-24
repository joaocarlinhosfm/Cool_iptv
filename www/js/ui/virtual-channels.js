/**
 * Motor Virtualizado Adaptativo VORTA (60 FPS em Lista Compacta e Grelha de Cartões)
 * - Telemóvel (< 860px): Lista compacta (1 coluna, 86px por linha)
 * - Android TV (body.tv-layout): Lista dedicada na coluna central do layout 3 colunas (74px por linha)
 * - Tablet / Ecrã Largo não-TV (>= 860px): Grelha de cartões (2 a 5 colunas consoante largura, 142px por linha)
 */

export class VirtualChannelView {
  constructor(viewportEl, { renderListItem, renderGridCard, onEmpty = null }) {
    this.viewport = viewportEl;
    this.renderListItem = renderListItem;
    this.renderGridCard = renderGridCard;
    this.onEmpty = onEmpty;

    this.items = [];
    this.renderedRows = new Map();
    this.mode = 'list';
    this.columns = 1;
    this.rowHeight = 74;
    this.overscan = 4;
    this.rafId = null;
    this.resizeRafId = null;

    this.viewport.replaceChildren();
    this.spacer = document.createElement('div');
    this.spacer.className = 'vview-spacer';
    this.viewport.appendChild(this.spacer);

    this.onScrollBound = () => this.scheduleRender();
    this.onResizeBound = () => {
      if (this.resizeRafId !== null) return;
      this.resizeRafId = requestAnimationFrame(() => {
        this.resizeRafId = null;
        this.recomputeLayout(false);
      });
    };

    this.viewport.addEventListener('scroll', this.onScrollBound, { passive: true });
    window.addEventListener('resize', this.onResizeBound, { passive: true });

    this.recomputeLayout(false);
  }

  recomputeLayout(forceRender = true) {
    const vw = window.innerWidth;
    const cw = this.viewport.clientWidth || vw;
    const isTv3Col = document.body.classList.contains('tv-layout');
    const nextMode = isTv3Col ? 'list' : vw >= 860 ? 'grid' : 'list';
    let nextCols = 1;
    let nextRowHeight = isTv3Col ? 74 : nextMode === 'list' ? 92 : 74;

    if (nextMode === 'grid') {
      if (cw >= 1260) nextCols = 5;
      else if (cw >= 980) nextCols = 4;
      else if (cw >= 700) nextCols = 3;
      else nextCols = 2;
      nextRowHeight = 142;
    }

    const changed = nextMode !== this.mode || nextCols !== this.columns || nextRowHeight !== this.rowHeight;
    this.mode = nextMode;
    this.columns = nextCols;
    this.rowHeight = nextRowHeight;

    if (changed || forceRender) {
      this.clearNodes();
      this.updateSpacerHeight();
      this.renderNow();
    }
  }

  getRowCount() {
    return Math.ceil(this.items.length / this.columns);
  }

  updateSpacerHeight() {
    if (this.items.length === 0) {
      this.spacer.style.height = 'auto';
      return;
    }
    this.spacer.style.height = `${this.getRowCount() * this.rowHeight}px`;
  }

  setItems(items, { resetScroll = true } = {}) {
    this.items = Array.isArray(items) ? items : [];
    this.clearNodes();

    if (this.items.length === 0) {
      this.spacer.style.height = 'auto';
      this.spacer.innerHTML = this.onEmpty
        ? this.onEmpty()
        : '<div class="empty-state" style="margin:12px;">Sem canais nesta categoria.</div>';
      return;
    }

    this.spacer.replaceChildren();
    this.recomputeLayout(false);
    this.updateSpacerHeight();

    if (resetScroll) {
      this.viewport.scrollTop = 0;
    }
    this.renderNow();
  }

  /**
   * Atualiza os nós já montados no DOM sem destruir imagens/logótipos (zero flicker).
   */
  updateVisible(updaterFn) {
    if (typeof updaterFn !== 'function' || this.renderedRows.size === 0) return;
    for (const wrap of this.renderedRows.values()) {
      const els = wrap.querySelectorAll('[data-ch-index]');
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        const idx = Number(el.dataset.chIndex);
        if (!Number.isNaN(idx) && idx >= 0 && idx < this.items.length) {
          updaterFn(el, this.items[idx], idx);
        }
      }
    }
  }

  scrollToItemIndex(itemIndex, { focus = false } = {}) {
    if (itemIndex < 0 || itemIndex >= this.items.length) return;
    const rowIdx = Math.floor(itemIndex / this.columns);
    const top = rowIdx * this.rowHeight;
    const bottom = top + this.rowHeight;
    const viewTop = this.viewport.scrollTop;
    const viewBottom = viewTop + this.viewport.clientHeight;

    if (top < viewTop) {
      this.viewport.scrollTop = top;
    } else if (bottom > viewBottom) {
      this.viewport.scrollTop = Math.max(0, bottom - this.viewport.clientHeight);
    }

    this.renderNow();

    if (focus) {
      const target = this.spacer.querySelector(`[data-ch-index="${itemIndex}"]`);
      const focusTarget = target?.querySelector('[data-ch-main="true"]') || target;
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    }
  }

  scheduleRender() {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.renderNow();
    });
  }

  renderNow() {
    if (this.items.length === 0) return;

    const totalRows = this.getRowCount();
    const scrollTop = this.viewport.scrollTop;
    const viewHeight = this.viewport.clientHeight || 520;

    const startRow = Math.max(0, Math.floor(scrollTop / this.rowHeight) - this.overscan);
    const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + viewHeight) / this.rowHeight) + this.overscan);

    for (const [r, node] of this.renderedRows.entries()) {
      if (r < startRow || r > endRow) {
        node.remove();
        this.renderedRows.delete(r);
      }
    }

    const fragment = document.createDocumentFragment();
    for (let r = startRow; r <= endRow; r++) {
      if (this.renderedRows.has(r)) continue;

      const wrap = document.createElement('div');
      wrap.className = 'vview-row-wrap';
      wrap.style.top = `${r * this.rowHeight}px`;
      wrap.style.height = `${this.rowHeight}px`;

      if (this.mode === 'list') {
        wrap.style.padding = '4px 0';
        const el = this.renderListItem(this.items[r], r);
        wrap.appendChild(el);
      } else {
        const gridRow = document.createElement('div');
        gridRow.className = 'vview-grid-row';
        gridRow.style.gridTemplateColumns = `repeat(${this.columns}, minmax(0, 1fr))`;

        const startIdx = r * this.columns;
        const endIdx = Math.min(this.items.length, startIdx + this.columns);
        for (let i = startIdx; i < endIdx; i++) {
          gridRow.appendChild(this.renderGridCard(this.items[i], i));
        }
        wrap.appendChild(gridRow);
      }

      this.renderedRows.set(r, wrap);
      fragment.appendChild(wrap);
    }

    if (fragment.childNodes.length > 0) {
      this.spacer.appendChild(fragment);
    }
  }

  clearNodes() {
    for (const node of this.renderedRows.values()) {
      node.remove();
    }
    this.renderedRows.clear();
  }

  destroy() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.resizeRafId !== null) cancelAnimationFrame(this.resizeRafId);
    this.viewport.removeEventListener('scroll', this.onScrollBound);
    window.removeEventListener('resize', this.onResizeBound);
    this.clearNodes();
  }
}

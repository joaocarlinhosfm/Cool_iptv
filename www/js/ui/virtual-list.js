/**
 * Componente de Virtual Scrolling para listas de canais/filmes com milhares de entradas.
 * Renderiza apenas as linhas visíveis + margem (overscan) para manter 60 FPS no telemóvel e TV.
 */

export class VirtualList {
  constructor(viewportEl, { rowHeight = 64, overscan = 6, renderRow, onEmpty = null }) {
    this.viewport = viewportEl;
    this.rowHeight = rowHeight;
    this.overscan = overscan;
    this.renderRow = renderRow;
    this.onEmpty = onEmpty;

    this.items = [];
    this.rendered = new Map();
    this.rafId = null;

    this.viewport.innerHTML = '';
    this.spacer = document.createElement('div');
    this.spacer.className = 'vlist-spacer';
    this.viewport.appendChild(this.spacer);

    this.onScrollBound = () => this.scheduleRender();
    this.onResizeBound = () => this.scheduleRender();

    this.viewport.addEventListener('scroll', this.onScrollBound, { passive: true });
    window.addEventListener('resize', this.onResizeBound, { passive: true });
  }

  setItems(items, { resetScroll = true } = {}) {
    this.items = Array.isArray(items) ? items : [];
    this.clearNodes();

    if (this.items.length === 0) {
      this.spacer.style.height = 'auto';
      if (this.onEmpty) {
        this.spacer.innerHTML = this.onEmpty();
      } else {
        this.spacer.innerHTML = '<div class="empty-state" style="margin:10px;">Sem itens para apresentar.</div>';
      }
      return;
    }

    this.spacer.innerHTML = '';
    this.spacer.style.height = `${this.items.length * this.rowHeight}px`;

    if (resetScroll) {
      this.viewport.scrollTop = 0;
    }
    this.renderNow();
  }

  refreshVisible() {
    this.clearNodes();
    if (this.items.length > 0) {
      this.renderNow();
    }
  }

  scrollToIndex(index, { focus = false } = {}) {
    if (index < 0 || index >= this.items.length) return;

    const top = index * this.rowHeight;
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
      const wrap = this.rendered.get(index);
      const focusTarget = wrap?.querySelector('[data-focusable="true"]') || wrap?.firstElementChild;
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

    const scrollTop = this.viewport.scrollTop;
    const viewHeight = this.viewport.clientHeight || 480;

    const startIdx = Math.max(0, Math.floor(scrollTop / this.rowHeight) - this.overscan);
    const endIdx = Math.min(
      this.items.length - 1,
      Math.ceil((scrollTop + viewHeight) / this.rowHeight) + this.overscan
    );

    // Remover nós fora da janela visível
    for (const [idx, node] of this.rendered.entries()) {
      if (idx < startIdx || idx > endIdx) {
        node.remove();
        this.rendered.delete(idx);
      }
    }

    // Adicionar nós que entraram na janela
    const fragment = document.createDocumentFragment();
    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (this.rendered.has(idx)) continue;
      const wrap = document.createElement('div');
      wrap.className = 'vlist-row-wrap';
      wrap.style.top = `${idx * this.rowHeight}px`;
      wrap.style.height = `${this.rowHeight}px`;
      wrap.dataset.vindex = String(idx);

      const content = this.renderRow(this.items[idx], idx);
      if (typeof content === 'string') {
        wrap.innerHTML = content;
      } else if (content instanceof Node) {
        wrap.appendChild(content);
      }

      this.rendered.set(idx, wrap);
      fragment.appendChild(wrap);
    }

    if (fragment.childNodes.length > 0) {
      this.spacer.appendChild(fragment);
    }
  }

  clearNodes() {
    for (const node of this.rendered.values()) {
      node.remove();
    }
    this.rendered.clear();
  }

  destroy() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.viewport.removeEventListener('scroll', this.onScrollBound);
    window.removeEventListener('resize', this.onResizeBound);
    this.clearNodes();
  }
}

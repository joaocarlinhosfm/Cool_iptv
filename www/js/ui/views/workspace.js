/**
 * Área de Trabalho Principal (Etapa 3)
 * - Secções TV em Direto, Filmes e Séries
 * - Categorias especiais (Favoritos, Recentes) + Categorias do fornecedor
 * - Lista Virtualizada (VirtualList) com suporte a toque e comando D-Pad
 * - Abertura direta do PlayerOverlay com zapping fluido
 */

import {
  getCategories,
  getFavoriteItems,
  getFavoritesSet,
  getItemsByCategory,
  getRecentItems,
  saveProfile,
  searchItems,
  toggleFavorite
} from '../../core/db.js';
import { loadXtreamCategoryItems } from '../../providers/xtream-adapter.js';
import { VirtualList } from '../virtual-list.js';
import { focusManager } from '../../core/focus.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function renderWorkspaceView(container, profile, ctx) {
  let activeSection = 'live';
  let activeCategoryKey = null;
  let activeCategoryObj = null;
  let currentItems = [];
  let playingItemId = null;
  let favoritesSet = await getFavoritesSet(profile.id);
  let vlist = null;

  container.innerHTML = `
    <div class="workspace">
      <div class="workspace-bar">
        <nav class="section-nav" data-focus-zone="sections" aria-label="Secções">
          <button type="button" class="active" data-section="live" data-focusable="true">TV em Direto</button>
          <button type="button" data-section="movie" data-focusable="true">Filmes</button>
          <button type="button" data-section="series" data-focusable="true">Séries</button>
        </nav>

        <div class="workspace-tools">
          <input id="ws-search" type="search" placeholder="Pesquisar canais / títulos..." />
          ${
            profile.type === 'xtream'
              ? `<button id="btn-ws-format" type="button" class="btn-secondary" data-focusable="true" title="Alternar formato de stream em direto"></button>`
              : ''
          }
        </div>
      </div>

      <div class="workspace-grid">
        <section class="pane" data-focus-zone="categories">
          <div class="pane-head">
            <h2>Categorias</h2>
            <span id="ws-cat-count" class="badge">0</span>
          </div>
          <div id="ws-cat-list" class="pane-scroll"></div>
        </section>

        <section class="pane" data-focus-zone="channels">
          <div class="pane-head">
            <h2 id="ws-items-title">Seleciona uma categoria</h2>
            <span id="ws-items-count" class="badge">0</span>
          </div>
          <div id="ws-vlist-viewport" class="vlist-viewport"></div>
        </section>
      </div>
    </div>
  `;

  const catListEl = container.querySelector('#ws-cat-list');
  const catCountEl = container.querySelector('#ws-cat-count');
  const itemsTitleEl = container.querySelector('#ws-items-title');
  const itemsCountEl = container.querySelector('#ws-items-count');
  const viewportEl = container.querySelector('#ws-vlist-viewport');
  const searchInput = container.querySelector('#ws-search');
  const fmtBtn = container.querySelector('#btn-ws-format');

  function updateFmtButton() {
    if (!fmtBtn) return;
    const fmt = (profile.preferences?.liveFormat || 'm3u8').toUpperCase();
    fmtBtn.textContent = fmt === 'M3U8' ? 'Stream: HLS' : 'Stream: TS';
  }

  if (fmtBtn) {
    updateFmtButton();
    fmtBtn.addEventListener('click', async () => {
      const cur = profile.preferences?.liveFormat || 'm3u8';
      const next = cur === 'm3u8' ? 'ts' : 'm3u8';
      profile.preferences = { ...(profile.preferences || {}), liveFormat: next };
      await saveProfile(profile);
      updateFmtButton();
      ctx.toast(`Formato Xtream em direto definido para ${next.toUpperCase()}.`);
    });
  }

  // Inicializar VirtualList (64px por linha)
  vlist = new VirtualList(viewportEl, {
    rowHeight: 64,
    overscan: 6,
    renderRow: (item, idx) => {
      const isFav = favoritesSet.has(item.id);
      const isPlaying = item.id === playingItemId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `channel-row${isPlaying ? ' is-playing' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.index = String(idx);

      const initials = (item.name || '?').slice(0, 2).toUpperCase();
      btn.innerHTML = `
        <span class="channel-num mono">${idx + 1}</span>
        ${
          item.logo
            ? `<img class="channel-logo" src="${escapeHtml(item.logo)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
            : `<div class="channel-logo-placeholder">${escapeHtml(initials)}</div>`
        }
        <div class="channel-info">
          <div class="channel-name">${escapeHtml(item.name)}</div>
          <div class="channel-meta">${escapeHtml(item.tvgId || item.containerExt || activeSection)}</div>
        </div>
        <span class="channel-fav ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
          ${isFav ? '&#9733;' : '&#9734;'}
        </span>
      `;

      btn.addEventListener('click', async (event) => {
        if (event.target.closest('[data-fav-btn="true"]')) {
          event.stopPropagation();
          const nextFav = await toggleFavorite(profile.id, item);
          if (nextFav) favoritesSet.add(item.id);
          else favoritesSet.delete(item.id);
          vlist.refreshVisible();
          ctx.toast(nextFav ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
          return;
        }
        openItemInPlayer(idx);
      });

      return btn;
    }
  });

  function openItemInPlayer(index) {
    const item = currentItems[index];
    if (!item) return;

    if (item.section === 'series' && profile.type === 'xtream') {
      ctx.toast('O ecrã de temporadas e episódios de Séries Xtream entra na Etapa 4.');
      return;
    }

    ctx.player.open({
      profile,
      playlist: currentItems,
      startIndex: index,
      favoritesSet,
      onStateChange: (ev) => {
        if (ev.type === 'playing') {
          playingItemId = ev.item?.id || null;
          vlist.refreshVisible();
        } else if (ev.type === 'favorite') {
          if (ev.isFav) favoritesSet.add(ev.itemId);
          else favoritesSet.delete(ev.itemId);
          vlist.refreshVisible();
        } else if (ev.type === 'closed') {
          updateFmtButton();
        }
      }
    });
  }

  // Navegação D-Pad suave dentro da lista virtualizada
  const unregisterFocus = focusManager.registerHandler((event) => {
    if (ctx.player.isOpen) return false;
    const active = document.activeElement;
    if (!active || !active.classList.contains('channel-row')) return false;

    const idx = Number(active.dataset.index);
    if (Number.isNaN(idx)) return false;

    if (event.key === 'ArrowDown' && idx < currentItems.length - 1) {
      event.preventDefault();
      vlist.scrollToIndex(idx + 1, { focus: true });
      return true;
    }
    if (event.key === 'ArrowUp' && idx > 0) {
      event.preventDefault();
      vlist.scrollToIndex(idx - 1, { focus: true });
      return true;
    }
    if (event.key === 'PageDown') {
      event.preventDefault();
      vlist.scrollToIndex(Math.min(currentItems.length - 1, idx + 10), { focus: true });
      return true;
    }
    if (event.key === 'PageUp') {
      event.preventDefault();
      vlist.scrollToIndex(Math.max(0, idx - 10), { focus: true });
      return true;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const activeCatBtn = catListEl.querySelector('.cat-btn.active') || catListEl.querySelector('.cat-btn');
      if (activeCatBtn) activeCatBtn.focus();
      return true;
    }

    return false;
  });

  // Alternar secções (TV / Filmes / Séries)
  container.querySelectorAll('[data-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('[data-section]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeSection = btn.dataset.section;
      activeCategoryKey = null;
      activeCategoryObj = null;
      searchInput.value = '';
      loadCategories();
    });
  });

  // Pesquisa com debounce
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = searchInput.value.trim();
      if (!q) {
        if (activeCategoryKey === '__favs__') {
          await openSpecialCategory('__favs__');
        } else if (activeCategoryKey === '__recent__') {
          await openSpecialCategory('__recent__');
        } else if (activeCategoryObj) {
          await openCategory(activeCategoryObj);
        } else {
          setItems([], 'Seleciona uma categoria');
        }
        return;
      }

      const found = await searchItems(profile.id, activeSection, q, 300);
      setItems(found, `Pesquisa: "${q}"`);
    }, 220);
  });

  function setItems(items, heading) {
    currentItems = items || [];
    itemsTitleEl.textContent = heading;
    itemsCountEl.textContent = String(currentItems.length);
    vlist.setItems(currentItems, { resetScroll: true });
  }

  function highlightCat(key) {
    catListEl.querySelectorAll('.cat-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.catKey === key);
    });
  }

  async function openSpecialCategory(key) {
    activeCategoryKey = key;
    activeCategoryObj = null;
    highlightCat(key);

    if (key === '__favs__') {
      const favs = await getFavoriteItems(profile.id, activeSection);
      setItems(favs, 'Favoritos');
    } else if (key === '__recent__') {
      const recents = await getRecentItems(profile.id, activeSection, 50);
      setItems(recents, 'Vistos Recentemente');
    }
  }

  async function openCategory(category) {
    activeCategoryKey = category.id;
    activeCategoryObj = category;
    highlightCat(category.id);

    try {
      if (profile.type === 'xtream') {
        itemsTitleEl.textContent = `${category.name} (a carregar...)`;
        const { items, fromCache } = await loadXtreamCategoryItems(profile, activeSection, category);
        setItems(items, category.name);
        if (!fromCache && items.length > 0) {
          ctx.toast(`${items.length} itens carregados em cache local.`);
        }
      } else {
        const items = await getItemsByCategory(profile.id, activeSection, category.id, 10000);
        setItems(items, category.name);
      }
    } catch (err) {
      setItems([], category.name);
      ctx.toast(`Erro ao carregar categoria: ${err.message || err}`);
    }
  }

  async function loadCategories() {
    const categories = await getCategories(profile.id, activeSection);
    catCountEl.textContent = String(categories.length);

    const specialHtml = `
      <button type="button" class="cat-btn special" data-cat-key="__favs__" data-focusable="true">
        <span>&#9733; Favoritos</span>
      </button>
      <button type="button" class="cat-btn special" data-cat-key="__recent__" data-focusable="true">
        <span>&#9201; Recentes</span>
      </button>
    `;

    const catsHtml = categories
      .map(
        (cat) => `
          <button type="button" class="cat-btn" data-cat-key="${escapeHtml(cat.id)}" data-focusable="true">
            <span>${escapeHtml(cat.name)}</span>
          </button>
        `
      )
      .join('');

    catListEl.innerHTML = specialHtml + (catsHtml || '<div class="empty-state">Sem categorias nesta secção.</div>');

    catListEl.querySelector('[data-cat-key="__favs__"]').addEventListener('click', () => {
      openSpecialCategory('__favs__');
    });

    catListEl.querySelector('[data-cat-key="__recent__"]').addEventListener('click', () => {
      openSpecialCategory('__recent__');
    });

    catListEl.querySelectorAll('.cat-btn:not(.special)').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = categories.find((c) => c.id === btn.dataset.catKey);
        if (cat) openCategory(cat);
      });
    });

    // Abrir automaticamente a primeira categoria disponível
    if (categories.length > 0) {
      await openCategory(categories[0]);
    } else {
      setItems([], 'Sem categorias');
    }
  }

  await loadCategories();

  // Função de limpeza chamada quando o utilizador sai do Workspace para Perfis
  return () => {
    unregisterFocus();
    if (vlist) vlist.destroy();
  };
}

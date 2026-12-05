/**
 * Área de Trabalho VORTA — 100% TV em Direto
 * - Barra lateral translúcida recolhível (recolhida em mobile por defeito, alternável na TV)
 * - Lista compacta no telemóvel (< 860px) e Grelha de cartões na TV (>= 860px)
 * - Guia EPG XMLTV com barra de progresso em tempo real e ajuste de fuso horário
 */

import {
  getCategories,
  getChannelsByCategory,
  getFavoriteChannels,
  getFavoritesSet,
  getRecentChannels,
  loadProfileEpgMap,
  saveProfile,
  searchChannels,
  toggleFavorite
} from '../../core/db.js';
import { loadXtreamLiveChannels } from '../../providers/xtream-adapter.js';
import { getEpgNowNext, syncProfileEpg } from '../../providers/epg-importer.js';
import { VirtualChannelView } from '../virtual-channels.js';
import { focusManager } from '../../core/focus.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function renderWorkspaceView(container, profile, ctx) {
  let activeProfile = profile;
  let activeCategoryKey = null;
  let activeCategoryObj = null;
  let currentChannels = [];
  let playingChannelId = null;
  let favoritesSet = await getFavoritesSet(activeProfile.id);
  let epgMap = await loadProfileEpgMap(activeProfile.id);
  let sidebarCollapsed = window.innerWidth < 860;
  let vview = null;

  container.innerHTML = `
    <div id="tv-workspace" class="tv-workspace ${sidebarCollapsed ? 'sidebar-collapsed' : ''}">
      <div id="sidebar-backdrop" class="sidebar-backdrop ${sidebarCollapsed ? 'hidden' : ''}"></div>

      <aside id="tv-sidebar" class="tv-sidebar" data-focus-zone="categories" aria-label="Categorias de TV">
        <div class="tv-sidebar-head">
          <h2>Categorias</h2>
          <span id="ws-cat-count" class="pill">0</span>
        </div>
        <div id="ws-cat-list" class="tv-sidebar-list"></div>
      </aside>

      <section class="tv-stage" data-focus-zone="channels">
        <div class="stage-toolbar">
          <div class="stage-title-group">
            <h2 id="ws-items-title" class="stage-title">TV em Direto</h2>
            <span id="ws-items-count" class="pill pill-live">0</span>
          </div>

          <div class="stage-actions">
            <input id="ws-search" class="stage-search" type="search" placeholder="Pesquisar canal..." />
            <button id="btn-epg-sync" type="button" class="btn-ghost" data-focusable="true" title="Atualizar Guia EPG">
              EPG
            </button>
            <button id="btn-ws-settings" type="button" class="btn-ghost" data-focusable="true" title="Definições de EPG e Stream">
              &#9881;
            </button>
          </div>
        </div>

        <div id="ws-vview-viewport" class="vview-viewport"></div>
      </section>
    </div>
  `;

  const workspaceEl = container.querySelector('#tv-workspace');
  const backdropEl = container.querySelector('#sidebar-backdrop');
  const catListEl = container.querySelector('#ws-cat-list');
  const catCountEl = container.querySelector('#ws-cat-count');
  const itemsTitleEl = container.querySelector('#ws-items-title');
  const itemsCountEl = container.querySelector('#ws-items-count');
  const viewportEl = container.querySelector('#ws-vview-viewport');
  const searchInput = container.querySelector('#ws-search');
  const btnEpgSync = container.querySelector('#btn-epg-sync');
  const btnSettings = container.querySelector('#btn-ws-settings');

  function setSidebarCollapsed(collapsed) {
    sidebarCollapsed = collapsed;
    workspaceEl.classList.toggle('sidebar-collapsed', collapsed);
    backdropEl.classList.toggle('hidden', collapsed || window.innerWidth >= 860);
    // Recalcular colunas da grelha após transição de largura na TV
    setTimeout(() => vview?.recomputeLayout(true), 240);
  }

  ctx.setSidebarToggleHandler(() => {
    setSidebarCollapsed(!sidebarCollapsed);
    if (!sidebarCollapsed) {
      const activeBtn = catListEl.querySelector('.cat-btn.active') || catListEl.querySelector('.cat-btn');
      if (activeBtn) activeBtn.focus();
    }
  });

  backdropEl.addEventListener('click', () => setSidebarCollapsed(true));

  function updateEpgPill() {
    const count = epgMap ? epgMap.size : 0;
    ctx.setEpgPill(count > 0 ? `EPG · ${count} canais` : 'EPG inativo', count > 0);
  }
  updateEpgPill();

  function buildEpgSummary(channel) {
    const shift = activeProfile.preferences?.epgShiftHours || 0;
    return getEpgNowNext(epgMap, channel.tvgKey, shift);
  }

  function makeChannelClickHandler(channel, idx) {
    return async (event) => {
      if (event.target.closest('[data-fav-btn="true"]')) {
        event.stopPropagation();
        const nextFav = await toggleFavorite(activeProfile.id, channel);
        if (nextFav) favoritesSet.add(channel.id);
        else favoritesSet.delete(channel.id);
        vview.refreshVisible();
        ctx.toast(nextFav ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
        return;
      }
      openChannelInPlayer(idx);
    };
  }

  // Inicializar VirtualChannelView (Lista compacta no telemóvel / Grelha de cartões na TV)
  vview = new VirtualChannelView(viewportEl, {
    renderListItem: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const epg = buildEpgSummary(ch);
      const initials = (ch.name || '?').slice(0, 2).toUpperCase();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ch-list-row${isPlaying ? ' is-playing' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.chIndex = String(idx);

      const epgText = epg?.current
        ? `${epg.current.timeRange} · ${epg.current.title}`
        : epg?.next
        ? `A seguir (${epg.next.time}): ${epg.next.title}`
        : 'Emissão em direto';

      btn.innerHTML = `
        <div class="ch-logo-box">
          ${
            ch.logo
              ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" onerror="this.remove()" />`
              : escapeHtml(initials)
          }
        </div>
        <div class="ch-list-body">
          <div class="ch-list-top">
            <span class="ch-name">${escapeHtml(ch.name)}</span>
            <span class="live-badge">DIRETO</span>
          </div>
          <div class="ch-epg-line">${escapeHtml(epgText)}</div>
          ${
            epg?.current
              ? `<div class="epg-track"><div class="epg-fill" style="width:${epg.current.progressPct}%"></div></div>`
              : ''
          }
        </div>
        <span class="ch-fav-star ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
          ${isFav ? '&#9733;' : '&#9734;'}
        </span>
      `;

      btn.addEventListener('click', makeChannelClickHandler(ch, idx));
      return btn;
    },

    renderGridCard: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const epg = buildEpgSummary(ch);
      const initials = (ch.name || '?').slice(0, 2).toUpperCase();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ch-card${isPlaying ? ' is-playing' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.chIndex = String(idx);

      const epgNowText = epg?.current
        ? `${epg.current.timeRange} · ${epg.current.title}`
        : 'Emissão em direto';
      const epgNextText = epg?.next ? `A seguir ${epg.next.time} · ${epg.next.title}` : '';

      btn.innerHTML = `
        <div class="ch-card-top">
          <div class="ch-card-logo">
            ${
              ch.logo
                ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" onerror="this.remove()" />`
                : escapeHtml(initials)
            }
          </div>
          <div class="ch-card-right-badges">
            <span class="live-badge">DIRETO</span>
            <span class="ch-fav-star ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
              ${isFav ? '&#9733;' : '&#9734;'}
            </span>
          </div>
        </div>

        <div class="ch-card-mid">
          <div class="ch-name">${escapeHtml(ch.name)}</div>
          <div class="ch-epg-line">${escapeHtml(epgNowText)}</div>
          ${epgNextText ? `<div class="ch-card-epg-next">${escapeHtml(epgNextText)}</div>` : ''}
        </div>

        <div class="epg-track">
          <div class="epg-fill" style="width:${epg?.current ? epg.current.progressPct : 100}%"></div>
        </div>
      `;

      btn.addEventListener('click', makeChannelClickHandler(ch, idx));
      return btn;
    }
  });

  function openChannelInPlayer(index) {
    const ch = currentChannels[index];
    if (!ch) return;

    ctx.player.open({
      profile: activeProfile,
      playlist: currentChannels,
      startIndex: index,
      favoritesSet,
      epgMap,
      onStateChange: (ev) => {
        if (ev.type === 'playing') {
          playingChannelId = ev.channel?.id || null;
          vview.refreshVisible();
        } else if (ev.type === 'favorite') {
          if (ev.isFav) favoritesSet.add(ev.channelId);
          else favoritesSet.delete(ev.channelId);
          vview.refreshVisible();
        }
      }
    });
  }

  // Atualizar barras de progresso do EPG automaticamente a cada 60 segundos
  const epgTickInterval = setInterval(() => {
    if (epgMap && epgMap.size > 0 && currentChannels.length > 0) {
      vview.refreshVisible();
    }
  }, 60000);

  // Navegação D-Pad inteligente para Lista e Grelha Virtualizada + Barra Lateral Recolhível
  const unregisterFocus = focusManager.registerHandler((event) => {
    if (ctx.player.isOpen || ctx.isModalOpen()) return false;
    const active = document.activeElement;

    // Sair da barra lateral para os canais com Seta Direita
    if (active && active.classList.contains('cat-btn') && event.key === 'ArrowRight') {
      if (currentChannels.length > 0) {
        event.preventDefault();
        vview.scrollToItemIndex(0, { focus: true });
        return true;
      }
    }

    if (!active || active.dataset.chIndex === undefined) return false;
    const idx = Number(active.dataset.chIndex);
    if (Number.isNaN(idx)) return false;

    const cols = vview.columns;
    const total = currentChannels.length;

    if (event.key === 'ArrowRight' && cols > 1) {
      if (idx + 1 < total && (idx + 1) % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx + 1, { focus: true });
        return true;
      }
    }

    if (event.key === 'ArrowLeft') {
      if (cols > 1 && idx % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx - 1, { focus: true });
        return true;
      }
      // Na coluna mais à esquerda, expandir e focar a barra lateral de categorias
      event.preventDefault();
      if (sidebarCollapsed) setSidebarCollapsed(false);
      setTimeout(() => {
        const activeCatBtn = catListEl.querySelector('.cat-btn.active') || catListEl.querySelector('.cat-btn');
        if (activeCatBtn) activeCatBtn.focus();
      }, 40);
      return true;
    }

    if (event.key === 'ArrowDown') {
      const next = idx + cols;
      if (next < total) {
        event.preventDefault();
        vview.scrollToItemIndex(next, { focus: true });
        return true;
      }
    }

    if (event.key === 'ArrowUp') {
      const prev = idx - cols;
      if (prev >= 0) {
        event.preventDefault();
        vview.scrollToItemIndex(prev, { focus: true });
        return true;
      }
    }

    if (event.key === 'PageDown') {
      event.preventDefault();
      vview.scrollToItemIndex(Math.min(total - 1, idx + cols * 4), { focus: true });
      return true;
    }

    if (event.key === 'PageUp') {
      event.preventDefault();
      vview.scrollToItemIndex(Math.max(0, idx - cols * 4), { focus: true });
      return true;
    }

    return false;
  });

  // Botão rápido de atualização de EPG
  async function runEpgSync() {
    if (!activeProfile.epgUrl) {
      openSettings();
      ctx.toast('Adiciona primeiro o URL EPG XMLTV nas definições.');
      return;
    }
    try {
      const res = await syncProfileEpg(activeProfile, (p) => ctx.setLoading(true, p));
      activeProfile = res.profile;
      epgMap = await loadProfileEpgMap(activeProfile.id);
      updateEpgPill();
      vview.refreshVisible();
      ctx.toast(`Guia EPG atualizado (${res.count.toLocaleString('pt-PT')} programas).`);
    } catch (err) {
      ctx.toast(`Erro EPG: ${err.message || err}`);
    } finally {
      ctx.setLoading(false);
    }
  }

  btnEpgSync.addEventListener('click', runEpgSync);

  function openSettings() {
    ctx.openProfileSettings(activeProfile, {
      onSave: async (updated) => {
        activeProfile = updated;
        await saveProfile(activeProfile);
        vview.refreshVisible();
        ctx.toast('Definições guardadas.');
      },
      onSyncEpg: async (updated) => {
        activeProfile = updated;
        await saveProfile(activeProfile);
        await runEpgSync();
      }
    });
  }

  btnSettings.addEventListener('click', openSettings);

  // Pesquisa de canais
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = searchInput.value.trim();
      if (!q) {
        if (activeCategoryKey === '__favs__') await openSpecialCategory('__favs__');
        else if (activeCategoryKey === '__recent__') await openSpecialCategory('__recent__');
        else if (activeCategoryObj) await openCategory(activeCategoryObj);
        else setChannels([], 'TV em Direto');
        return;
      }

      const found = await searchChannels(activeProfile.id, q, 300);
      setChannels(found, `Pesquisa: "${q}"`);
    }, 200);
  });

  function setChannels(channels, heading) {
    currentChannels = channels || [];
    itemsTitleEl.textContent = heading;
    itemsCountEl.textContent = String(currentChannels.length);
    vview.setItems(currentChannels, { resetScroll: true });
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
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    if (key === '__favs__') {
      const favs = await getFavoriteChannels(activeProfile.id);
      setChannels(favs, 'Favoritos');
    } else if (key === '__recent__') {
      const recents = await getRecentChannels(activeProfile.id, 50);
      setChannels(recents, 'Vistos Recentemente');
    }
  }

  async function openCategory(category) {
    activeCategoryKey = category.id;
    activeCategoryObj = category;
    highlightCat(category.id);
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    try {
      if (activeProfile.type === 'xtream') {
        itemsTitleEl.textContent = `${category.name} · a carregar...`;
        const { channels, fromCache } = await loadXtreamLiveChannels(activeProfile, category);
        setChannels(channels, category.name);
        if (!fromCache && channels.length > 0) {
          ctx.toast(`${channels.length} canais em cache local.`);
        }
      } else {
        const channels = await getChannelsByCategory(activeProfile.id, category.id, 10000);
        setChannels(channels, category.name);
      }
    } catch (err) {
      setChannels([], category.name);
      ctx.toast(`Erro ao carregar categoria: ${err.message || err}`);
    }
  }

  async function loadCategories() {
    const categories = await getCategories(activeProfile.id);
    catCountEl.textContent = String(categories.length);

    const specialHtml = `
      <button type="button" class="cat-btn special" data-cat-key="__favs__" data-focusable="true">
        <span>&#9733; Favoritos</span>
      </button>
      <button type="button" class="cat-btn special" data-cat-key="__recent__" data-focusable="true">
        <span>&#9201; Recentes</span>
      </button>
      <div class="cat-divider"></div>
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

    catListEl.innerHTML = specialHtml + (catsHtml || '<div class="empty-state">Sem categorias de TV.</div>');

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

    if (categories.length > 0) {
      await openCategory(categories[0]);
    } else {
      setChannels([], 'Sem categorias');
    }
  }

  await loadCategories();

  return () => {
    clearInterval(epgTickInterval);
    unregisterFocus();
    ctx.setSidebarToggleHandler(null);
    ctx.setEpgPill('', false, true);
    if (vview) vview.destroy();
  };
}

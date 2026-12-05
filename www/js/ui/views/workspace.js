/**
 * Área de Canais & Hub de Jogos VORTA — Liquid Obsidian Glass
 * - Sincronização EPG automática e silenciosa em background (quando vazio ou > 6h)
 * - Indexação silenciosa global de canais Xtream para o botão "Ver Jogo" funcionar de imediato
 * - Secção "Jogos" no topo da barra lateral + faixa compacta "Os Teus Jogos" em dias de jogo
 * - Lista compacta no telemóvel (< 860px) e Grelha de cartões na TV (>= 860px)
 */

import {
  getAllChannels,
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
import { loadXtreamLiveChannels, syncAllXtreamLiveChannels } from '../../providers/xtream-adapter.js';
import { getEpgNowNext, shouldAutoSyncEpg, syncProfileEpg } from '../../providers/epg-importer.js';
import { getSportsPrefs, matchGamesFromEpg } from '../../providers/sports-matcher.js';
import { attachCachedArtworkSync, enrichMatchesWithArtwork } from '../../providers/sports-artwork.js';
import { renderMatchesSection, renderMatchesStrip } from './matches.js';
import { VirtualChannelView } from '../virtual-channels.js';
import { focusManager } from '../../core/focus.js';

const BALL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="12 7.5 15.8 10.3 14.3 14.8 9.7 14.8 8.2 10.3 12 7.5"/></svg>`;
const STAR_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const STAR_OUTLINE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const CLOCK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLastCatKey(profileId) {
  try {
    return localStorage.getItem(`vorta_last_cat_${profileId}`) || '';
  } catch {
    return '';
  }
}

function setLastCatKey(profileId, key) {
  try {
    if (key) localStorage.setItem(`vorta_last_cat_${profileId}`, key);
  } catch {}
}

export async function renderWorkspaceView(container, profile, ctx) {
  let activeProfile = profile;
  let activeCategoryKey = null;
  let activeCategoryObj = null;
  let currentChannels = [];
  let allProfileChannels = [];
  let matchedGames = [];
  let matchesFilter = 'all';
  let playingChannelId = null;
  let favoritesSet = await getFavoritesSet(activeProfile.id);
  let epgMap = await loadProfileEpgMap(activeProfile.id);
  let sidebarCollapsed = window.innerWidth < 860;
  let isBackgroundSyncing = false;
  let destroyed = false;
  let vview = null;

  container.innerHTML = `
    <div id="tv-workspace" class="tv-workspace ${sidebarCollapsed ? 'sidebar-collapsed' : ''}">
      <div id="sidebar-backdrop" class="sidebar-backdrop ${sidebarCollapsed ? 'hidden' : ''}"></div>

      <aside id="tv-sidebar" class="tv-sidebar" data-focus-zone="categories" aria-label="Categorias">
        <div id="ws-cat-list" class="tv-sidebar-list"></div>
      </aside>

      <section class="tv-stage" data-focus-zone="channels">
        <div id="ws-matches-strip" class="matches-strip hidden"></div>
        <div id="ws-matches-panel" class="matches-panel hidden"></div>
        <div id="ws-vview-viewport" class="vview-viewport"></div>
      </section>
    </div>
  `;

  const workspaceEl = container.querySelector('#tv-workspace');
  const backdropEl = container.querySelector('#sidebar-backdrop');
  const catListEl = container.querySelector('#ws-cat-list');
  const matchesStripEl = container.querySelector('#ws-matches-strip');
  const matchesPanelEl = container.querySelector('#ws-matches-panel');
  const viewportEl = container.querySelector('#ws-vview-viewport');

  function setSidebarCollapsed(collapsed) {
    sidebarCollapsed = collapsed;
    workspaceEl.classList.toggle('sidebar-collapsed', collapsed);
    backdropEl.classList.toggle('hidden', collapsed || window.innerWidth >= 860);
    setTimeout(() => vview?.recomputeLayout(true), 240);
  }

  backdropEl.addEventListener('click', () => setSidebarCollapsed(true));

  function buildEpg(channel) {
    const shift = activeProfile.preferences?.epgShiftHours || 0;
    return getEpgNowNext(epgMap, channel.tvgKey, shift);
  }

  function openChannelDirect(channel, playlist = null) {
    if (!channel) return;
    const list = playlist && playlist.length > 0 ? playlist : [channel];
    const startIdx = Math.max(0, list.findIndex((c) => c.id === channel.id));

    ctx.player.open({
      profile: activeProfile,
      playlist: list,
      startIndex: startIdx,
      favoritesSet,
      epgMap,
      onStateChange: (ev) => {
        if (ev.type === 'playing') {
          playingChannelId = ev.channel?.id || null;
          vview?.refreshVisible();
        } else if (ev.type === 'favorite') {
          if (ev.isFav) favoritesSet.add(ev.channelId);
          else favoritesSet.delete(ev.channelId);
          vview?.refreshVisible();
          recomputeMatches();
        }
      }
    });
  }

  function openSportsPrefsModal() {
    const currentPrefs = getSportsPrefs(activeProfile);
    ctx.openSportsPrefs(currentPrefs, async (newSportsPrefs) => {
      activeProfile = {
        ...activeProfile,
        preferences: {
          ...(activeProfile.preferences || {}),
          sports: newSportsPrefs
        }
      };
      await saveProfile(activeProfile);
      await recomputeMatches();
      ctx.toast('Preferências de futebol guardadas');
    });
  }

  let artworkPassToken = 0;

  function paintMatchesSurfaces() {
    if (destroyed) return;
    const gamesCountBadge = catListEl.querySelector('#sidebar-games-badge');
    if (gamesCountBadge) {
      const liveNow = matchedGames.filter((g) => g.isNow || g.artwork?.liveScore?.state === 'in').length;
      if (liveNow > 0) {
        gamesCountBadge.textContent = String(liveNow);
        gamesCountBadge.classList.remove('hidden');
        gamesCountBadge.classList.add('is-live');
      } else if (matchedGames.length > 0) {
        gamesCountBadge.textContent = String(matchedGames.length);
        gamesCountBadge.classList.remove('hidden', 'is-live');
      } else {
        gamesCountBadge.classList.add('hidden');
      }
    }

    if (activeCategoryKey === '__games__') {
      matchesStripEl.classList.add('hidden');
      paintMatchesView();
    } else {
      renderMatchesStrip(matchesStripEl, matchedGames, {
        onWatchChannel: (ch, sources) => openChannelDirect(ch, sources),
        onOpenAllMatches: () => openSpecialCategory('__games__'),
        onOpenPrefs: openSportsPrefsModal
      });
    }
  }

  async function recomputeMatches({ forceScoreboard = false } = {}) {
    if (destroyed) return;
    const passToken = ++artworkPassToken;
    allProfileChannels = await getAllChannels(activeProfile.id);

    const rawMatches = matchGamesFromEpg({
      epgMap,
      channels: allProfileChannels,
      favoritesSet,
      sportsPrefs: getSportsPrefs(activeProfile),
      shiftHours: activeProfile.preferences?.epgShiftHours || 0
    });

    // 1. Pintar de imediato com emblemas e cores já em cache (zero atraso)
    matchedGames = attachCachedArtworkSync(rawMatches);
    paintMatchesSurfaces();

    // 2. Enriquecer em background com ESPN (emblemas + resultados em direto) e TheSportsDB
    if (rawMatches.length > 0) {
      try {
        const enriched = await enrichMatchesWithArtwork(rawMatches, { forceScoreboard });
        if (!destroyed && passToken === artworkPassToken) {
          matchedGames = enriched;
          paintMatchesSurfaces();
        }
      } catch {}
    }
  }

  function paintMatchesView() {
    renderMatchesSection(matchesPanelEl, {
      matches: matchedGames,
      profile: activeProfile,
      hasEpg: Boolean(epgMap && epgMap.size > 0),
      isSyncing: isBackgroundSyncing,
      filter: matchesFilter,
      onFilterChange: (nextFilter) => {
        matchesFilter = nextFilter;
        paintMatchesView();
      },
      onWatchChannel: (ch, sources) => openChannelDirect(ch, sources),
      onOpenPrefs: openSportsPrefsModal,
      onSyncEpg: () => runEpgSync({ silent: false })
    });
  }

  function makeChannelClickHandler(channel, idx) {
    return async (event) => {
      if (event.target.closest('[data-fav-btn="true"]')) {
        event.stopPropagation();
        const nextFav = await toggleFavorite(activeProfile.id, channel);
        if (nextFav) favoritesSet.add(channel.id);
        else favoritesSet.delete(channel.id);
        vview.refreshVisible();
        ctx.toast(nextFav ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
        return;
      }
      openChannelDirect(currentChannels[idx], currentChannels);
    };
  }

  vview = new VirtualChannelView(viewportEl, {
    renderListItem: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const epg = buildEpg(ch);
      const initials = (ch.name || '?').slice(0, 2).toUpperCase();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ch-list-row${isPlaying ? ' is-playing' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.chIndex = String(idx);

      const epgLine = epg?.current
        ? `${epg.current.timeRange} · ${epg.current.title}`
        : epg?.next
        ? `${epg.next.time} · ${epg.next.title}`
        : '';

      btn.innerHTML = `
        <div class="ch-logo-disc">
          ${
            ch.logo
              ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" onerror="this.remove()" />`
              : escapeHtml(initials)
          }
        </div>
        <div class="ch-list-body">
          <div class="ch-title-line">
            ${isPlaying ? '<span class="live-dot"></span>' : ''}
            <span class="ch-name">${escapeHtml(ch.name)}</span>
          </div>
          ${epgLine ? `<div class="ch-epg-text">${escapeHtml(epgLine)}</div>` : ''}
        </div>
        <span class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
          ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
        </span>
        ${
          epg?.current
            ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${epg.current.progressPct}%"></div></div>`
            : ''
        }
      `;

      btn.addEventListener('click', makeChannelClickHandler(ch, idx));
      return btn;
    },

    renderGridCard: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const epg = buildEpg(ch);
      const initials = (ch.name || '?').slice(0, 2).toUpperCase();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ch-card${isPlaying ? ' is-playing' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.chIndex = String(idx);

      const epgLine = epg?.current
        ? `${epg.current.timeRange} · ${epg.current.title}`
        : epg?.next
        ? `${epg.next.time} · ${epg.next.title}`
        : '';

      btn.innerHTML = `
        <div class="ch-card-top">
          <div class="ch-card-logo">
            ${
              ch.logo
                ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" onerror="this.remove()" />`
                : escapeHtml(initials)
            }
          </div>
          <div class="ch-card-corner">
            ${isPlaying ? '<span class="live-dot"></span>' : ''}
            <span class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
              ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
            </span>
          </div>
        </div>

        <div class="ch-card-bottom">
          <div class="ch-name">${escapeHtml(ch.name)}</div>
          ${epgLine ? `<div class="ch-epg-text">${escapeHtml(epgLine)}</div>` : ''}
        </div>

        ${
          epg?.current
            ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${epg.current.progressPct}%"></div></div>`
            : ''
        }
      `;

      btn.addEventListener('click', makeChannelClickHandler(ch, idx));
      return btn;
    }
  });

  // Atualizar barras EPG e resultados em direto a cada 60 segundos
  const epgTickInterval = setInterval(() => {
    if (epgMap && epgMap.size > 0) {
      const hasLiveGames = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
      if (activeCategoryKey !== '__games__') {
        vview.refreshVisible();
      }
      recomputeMatches({ forceScoreboard: hasLiveGames });
    }
  }, 60000);

  // Navegação D-Pad para Lista, Grelha e Barra Recolhível
  const unregisterFocus = focusManager.registerHandler((event) => {
    if (ctx.player.isOpen || ctx.isModalOpen()) return false;
    const active = document.activeElement;

    if (active && active.classList.contains('cat-btn') && event.key === 'ArrowRight') {
      if (activeCategoryKey === '__games__') {
        const firstBtn = matchesPanelEl.querySelector('[data-focusable="true"]');
        if (firstBtn) {
          event.preventDefault();
          firstBtn.focus();
          return true;
        }
      } else if (currentChannels.length > 0) {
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

  async function runEpgSync({ silent = false } = {}) {
    if (!activeProfile.epgUrl) {
      if (!silent) {
        openSettings();
        ctx.toast('Adiciona o URL EPG XMLTV nas definições.');
      }
      return;
    }
    if (isBackgroundSyncing) return;
    isBackgroundSyncing = true;
    ctx.setEpgSyncing(true);
    if (activeCategoryKey === '__games__') paintMatchesView();

    try {
      const res = await syncProfileEpg(activeProfile, (p) => {
        if (!silent) ctx.setLoading(true, p);
      });
      if (destroyed) return;
      activeProfile = res.profile;
      epgMap = await loadProfileEpgMap(activeProfile.id);
      ctx.setEpgActive(epgMap.size > 0);
      vview.refreshVisible();
      await recomputeMatches();
      if (!silent) {
        ctx.toast(`Guia EPG atualizado (${res.count.toLocaleString('pt-PT')} programas)`);
      }
    } catch (err) {
      if (!silent && !destroyed) {
        ctx.toast(`Erro EPG: ${err.message || err}`);
      }
    } finally {
      isBackgroundSyncing = false;
      if (!destroyed) {
        ctx.setEpgSyncing(false);
        if (!silent) ctx.setLoading(false);
        if (activeCategoryKey === '__games__') paintMatchesView();
      }
    }
  }

  /**
   * Arranque automático invisível:
   * 1) Indexa todos os canais Xtream em background (se ainda não indexados há 24h)
   * 2) Sincroniza o guia EPG automaticamente em background (se vazio ou > 6h)
   */
  async function runBackgroundBootstrap() {
    try {
      const needsXtreamIndex =
        activeProfile.type === 'xtream' &&
        (!activeProfile.allStreamsIndexedAt || Date.now() - activeProfile.allStreamsIndexedAt > 24 * 3600 * 1000);

      if (needsXtreamIndex) {
        const idxRes = await syncAllXtreamLiveChannels(activeProfile);
        if (!destroyed && idxRes.count > 0) {
          activeProfile = idxRes.profile;
          await recomputeMatches();
        }
      }

      if (!destroyed && shouldAutoSyncEpg(activeProfile, epgMap)) {
        await runEpgSync({ silent: true });
      }
    } catch {
      // Falhas em background são silenciosas para não interromper a visualização
    }
  }

  function openSettings() {
    ctx.openProfileSettings(activeProfile, {
      onSave: async (updated) => {
        activeProfile = updated;
        await saveProfile(activeProfile);
        vview.refreshVisible();
        await recomputeMatches();
        ctx.toast('Definições guardadas');
      },
      onSyncEpg: async (updated) => {
        activeProfile = updated;
        await saveProfile(activeProfile);
        await runEpgSync({ silent: false });
      }
    });
  }

  ctx.bindWorkspaceHeader({
    epgActive: epgMap.size > 0,
    onToggleSidebar: () => {
      setSidebarCollapsed(!sidebarCollapsed);
      if (!sidebarCollapsed) {
        const activeBtn = catListEl.querySelector('.cat-btn.active') || catListEl.querySelector('.cat-btn');
        if (activeBtn) activeBtn.focus();
      }
    },
    onSyncEpg: () => runEpgSync({ silent: false }),
    onOpenSettings: openSettings,
    onSearch: async (query) => {
      const q = query.trim();
      if (!q) {
        if (activeCategoryKey === '__games__') await openSpecialCategory('__games__');
        else if (activeCategoryKey === '__favs__') await openSpecialCategory('__favs__');
        else if (activeCategoryKey === '__recent__') await openSpecialCategory('__recent__');
        else if (activeCategoryObj) await openCategory(activeCategoryObj);
        else setChannels([], activeProfile.name);
        return;
      }
      showChannelsMode();
      const found = await searchChannels(activeProfile.id, q, 300);
      setChannels(found, `"${q}"`);
    }
  });

  function showChannelsMode() {
    matchesPanelEl.classList.add('hidden');
    viewportEl.classList.remove('hidden');
    renderMatchesStrip(matchesStripEl, matchedGames, {
      onWatchChannel: (ch, sources) => openChannelDirect(ch, sources),
      onOpenAllMatches: () => openSpecialCategory('__games__'),
      onOpenPrefs: openSportsPrefsModal
    });
  }

  function showMatchesMode() {
    matchesStripEl.classList.add('hidden');
    viewportEl.classList.add('hidden');
    matchesPanelEl.classList.remove('hidden');
    paintMatchesView();
  }

  function setChannels(channels, heading) {
    currentChannels = channels || [];
    ctx.setHeaderContext(heading);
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
    setLastCatKey(activeProfile.id, key);
    highlightCat(key);
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    if (key === '__games__') {
      ctx.setHeaderContext('Jogos');
      showMatchesMode();
      await recomputeMatches();
      return;
    }

    showChannelsMode();
    if (key === '__favs__') {
      const favs = await getFavoriteChannels(activeProfile.id);
      setChannels(favs, 'Favoritos');
    } else if (key === '__recent__') {
      const recents = await getRecentChannels(activeProfile.id, 50);
      setChannels(recents, 'Recentes');
    }
  }

  async function openCategory(category) {
    activeCategoryKey = category.id;
    activeCategoryObj = category;
    setLastCatKey(activeProfile.id, category.id);
    highlightCat(category.id);
    showChannelsMode();
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    try {
      if (activeProfile.type === 'xtream') {
        ctx.setHeaderContext(category.name);
        const { channels } = await loadXtreamLiveChannels(activeProfile, category);
        setChannels(channels, category.name);
      } else {
        const channels = await getChannelsByCategory(activeProfile.id, category.id, 10000);
        setChannels(channels, category.name);
      }
    } catch (err) {
      setChannels([], category.name);
      ctx.toast(`Erro: ${err.message || err}`);
    }
  }

  async function loadCategories() {
    const categories = await getCategories(activeProfile.id);

    const specialHtml = `
      <button type="button" class="cat-btn" data-cat-key="__games__" data-focusable="true">
        ${BALL_SVG}<span>Jogos</span>
        <span id="sidebar-games-badge" class="cat-mini-badge hidden">0</span>
      </button>
      <button type="button" class="cat-btn" data-cat-key="__favs__" data-focusable="true">
        ${STAR_OUTLINE_SVG}<span>Favoritos</span>
      </button>
      <button type="button" class="cat-btn" data-cat-key="__recent__" data-focusable="true">
        ${CLOCK_SVG}<span>Recentes</span>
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

    catListEl.innerHTML = specialHtml + (catsHtml || '<div class="empty-state">Sem categorias</div>');

    catListEl.querySelector('[data-cat-key="__games__"]').addEventListener('click', () => {
      openSpecialCategory('__games__');
    });

    catListEl.querySelector('[data-cat-key="__favs__"]').addEventListener('click', () => {
      openSpecialCategory('__favs__');
    });

    catListEl.querySelector('[data-cat-key="__recent__"]').addEventListener('click', () => {
      openSpecialCategory('__recent__');
    });

    catListEl.querySelectorAll('.cat-btn[data-cat-key]').forEach((btn) => {
      const key = btn.dataset.catKey;
      if (key === '__games__' || key === '__favs__' || key === '__recent__') return;
      btn.addEventListener('click', () => {
        const cat = categories.find((c) => c.id === key);
        if (cat) openCategory(cat);
      });
    });

    const savedCat = getLastCatKey(activeProfile.id);
    if (savedCat === '__games__') {
      await openSpecialCategory('__games__');
    } else if (savedCat === '__favs__') {
      await openSpecialCategory('__favs__');
    } else if (savedCat === '__recent__') {
      await openSpecialCategory('__recent__');
    } else {
      const matched = categories.find((c) => c.id === savedCat) || categories[0];
      if (matched) await openCategory(matched);
      else setChannels([], activeProfile.name);
    }
  }

  await loadCategories();
  if (activeCategoryKey !== '__games__') {
    recomputeMatches();
  }
  // Disparar indexação e EPG silenciosos em segundo plano sem bloquear a abertura
  runBackgroundBootstrap();

  return {
    isSidebarOpenMobile: () => window.innerWidth < 860 && !sidebarCollapsed,
    closeSidebar: () => setSidebarCollapsed(true),
    cleanup: () => {
      destroyed = true;
      clearInterval(epgTickInterval);
      unregisterFocus();
      ctx.setEpgSyncing(false);
      ctx.unbindWorkspaceHeader();
      if (vview) vview.destroy();
    }
  };
}

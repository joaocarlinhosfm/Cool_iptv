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
import { buildMatchesFromEspn, getRequiredEspnSlugs, getSportsPrefs } from '../../providers/sports-matcher.js';
import { didLastScheduleFetchFail, fetchEspnSchedule, getCachedEspnSchedule } from '../../providers/sports-artwork.js';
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
  let channelsCacheDirty = true;
  let matchedGames = [];
  let matchesFilter = 'all';
  let playingChannelId = null;
  let favoritesSet = new Set();
  let epgMap = new Map();
  let epgLoadedFromDb = false;
  let activeCatBtnEl = null;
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

  async function ensureAllChannelsLoaded(force = false) {
    if (force || channelsCacheDirty || allProfileChannels.length === 0) {
      allProfileChannels = await getAllChannels(activeProfile.id);
      channelsCacheDirty = false;
    }
    return allProfileChannels;
  }

  function collectAllowedTvgKeys() {
    if (!allProfileChannels || allProfileChannels.length === 0) return null;
    const set = new Set();
    for (let i = 0; i < allProfileChannels.length; i++) {
      const k = allProfileChannels[i].tvgKey;
      if (k) set.add(k);
    }
    return set.size > 0 ? Array.from(set) : null;
  }

  function patchChannelElement(btn, ch) {
    const isFav = favoritesSet.has(ch.id);
    const isPlaying = ch.id === playingChannelId;
    const epg = buildEpg(ch);

    btn.classList.toggle('is-playing', isPlaying);

    const liveDot = btn.querySelector('.live-dot');
    if (liveDot) {
      liveDot.classList.toggle('hidden', !isPlaying);
    }

    const favEl = btn.querySelector('[data-fav-btn="true"]');
    if (favEl) {
      const wasActive = favEl.classList.contains('active');
      if (wasActive !== isFav) {
        favEl.classList.toggle('active', isFav);
        favEl.innerHTML = isFav ? STAR_SVG : STAR_OUTLINE_SVG;
      }
    }

    const epgLine = epg?.current
      ? `${epg.current.timeRange} · ${epg.current.title}`
      : epg?.next
      ? `${epg.next.time} · ${epg.next.title}`
      : '';

    const epgEl = btn.querySelector('.ch-epg-text');
    if (epgEl) {
      epgEl.textContent = epgLine;
      epgEl.classList.toggle('hidden', !epgLine);
    }

    const progressWrap = btn.querySelector('.ch-edge-progress');
    const progressFill = btn.querySelector('.ch-edge-progress-fill');
    if (progressWrap && progressFill) {
      if (epg?.current) {
        progressWrap.classList.remove('hidden');
        progressFill.style.width = `${epg.current.progressPct}%`;
      } else {
        progressWrap.classList.add('hidden');
      }
    }
  }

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
          vview?.updateVisible(patchChannelElement);
        } else if (ev.type === 'favorite') {
          if (ev.isFav) favoritesSet.add(ev.channelId);
          else favoritesSet.delete(ev.channelId);
          vview?.updateVisible(patchChannelElement);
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
      await recomputeMatches({ forceScoreboard: true });
      ctx.toast('Preferências de futebol guardadas');
    });
  }

  let gamesLoadToken = 0;
  let isLoadingGames = false;
  let latestEspnEvents = [];

  function paintMatchesSurfaces() {
    if (destroyed) return;
    const gamesCountBadge = catListEl.querySelector('#sidebar-games-badge');
    if (gamesCountBadge) {
      const liveNow = matchedGames.filter((g) => g.isNow || g.artwork?.liveScore?.state === 'in').length;
      const upcoming = matchedGames.filter((g) => !g.isFinished).length;
      if (liveNow > 0) {
        gamesCountBadge.textContent = String(liveNow);
        gamesCountBadge.classList.remove('hidden');
        gamesCountBadge.classList.add('is-live');
      } else if (upcoming > 0) {
        gamesCountBadge.textContent = String(upcoming);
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

  function rebuildMatchesSync() {
    matchedGames = buildMatchesFromEspn({
      espnEvents: latestEspnEvents,
      epgMap,
      channels: allProfileChannels,
      favoritesSet,
      sportsPrefs: getSportsPrefs(activeProfile),
      shiftHours: activeProfile.preferences?.epgShiftHours || 0
    });
    paintMatchesSurfaces();
  }

  async function recomputeMatches({ forceScoreboard = false } = {}) {
    if (destroyed) return;
    const passToken = ++gamesLoadToken;
    await ensureAllChannelsLoaded();

    const sportsPrefs = getSportsPrefs(activeProfile);
    const slugs = getRequiredEspnSlugs(sportsPrefs);

    // 1. Mostrar imediatamente a última agenda ESPN em cache (zero espera)
    if (latestEspnEvents.length === 0) {
      latestEspnEvents = await getCachedEspnSchedule();
    }
    if (latestEspnEvents.length > 0) {
      rebuildMatchesSync();
    }

    // 2. Atualizar calendário oficial + placares ao vivo da ESPN
    if (slugs.length > 0) {
      isLoadingGames = true;
      if (activeCategoryKey === '__games__' && matchedGames.length === 0) {
        paintMatchesView();
      }
      try {
        const freshEvents = await fetchEspnSchedule(slugs, {
          force: forceScoreboard,
          onPartialUpdate: (partialEvents) => {
            if (!destroyed && passToken === gamesLoadToken && partialEvents.length > 0) {
              latestEspnEvents = partialEvents;
              rebuildMatchesSync();
            }
          }
        });
        if (!destroyed && passToken === gamesLoadToken) {
          latestEspnEvents = freshEvents;
          isLoadingGames = false;
          rebuildMatchesSync();
        }
      } catch {
        if (!destroyed && passToken === gamesLoadToken) {
          isLoadingGames = false;
          rebuildMatchesSync();
        }
      }
    } else {
      isLoadingGames = false;
      rebuildMatchesSync();
    }
  }

  function paintMatchesView() {
    renderMatchesSection(matchesPanelEl, {
      matches: matchedGames,
      profile: activeProfile,
      isLoadingGames,
      fetchFailed: didLastScheduleFetchFail(),
      filter: matchesFilter,
      onFilterChange: (nextFilter) => {
        matchesFilter = nextFilter;
        paintMatchesView();
      },
      onWatchChannel: (ch, sources) => openChannelDirect(ch, sources),
      onOpenPrefs: openSportsPrefsModal,
      onRefreshGames: async () => {
        await recomputeMatches({ forceScoreboard: true });
        ctx.toast('Jogos e resultados atualizados');
      }
    });
  }

  // Event Delegation única no viewport (zero closures/listeners anexados durante o scroll)
  viewportEl.addEventListener('click', async (event) => {
    const rowEl = event.target.closest('[data-ch-index]');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.chIndex);
    const channel = currentChannels[idx];
    if (!channel) return;

    if (event.target.closest('[data-fav-btn="true"]')) {
      event.stopPropagation();
      const nextFav = await toggleFavorite(activeProfile.id, channel);
      if (nextFav) favoritesSet.add(channel.id);
      else favoritesSet.delete(channel.id);
      vview.updateVisible(patchChannelElement);
      ctx.toast(nextFav ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
      return;
    }
    openChannelDirect(channel, currentChannels);
  });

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
              ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
              : escapeHtml(initials)
          }
        </div>
        <div class="ch-list-body">
          <div class="ch-title-line">
            <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
            <span class="ch-name">${escapeHtml(ch.name)}</span>
          </div>
          <div class="ch-epg-text${epgLine ? '' : ' hidden'}">${escapeHtml(epgLine)}</div>
        </div>
        <span class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
          ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
        </span>
        <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}"><div class="ch-edge-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div></div>
      `;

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
                ? `<img src="${escapeHtml(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                : escapeHtml(initials)
            }
          </div>
          <div class="ch-card-corner">
            <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
            <span class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
              ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
            </span>
          </div>
        </div>

        <div class="ch-card-bottom">
          <div class="ch-name">${escapeHtml(ch.name)}</div>
          <div class="ch-epg-text${epgLine ? '' : ' hidden'}">${escapeHtml(epgLine)}</div>
        </div>

        <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}"><div class="ch-edge-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div></div>
      `;

      return btn;
    }
  });

  // Atualizar barras EPG e resultados em direto da ESPN a cada 60 segundos
  const epgTickInterval = setInterval(() => {
    const hasLiveGames = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
    if (epgMap && epgMap.size > 0 && activeCategoryKey !== '__games__') {
      vview.updateVisible(patchChannelElement);
    }
    if (hasLiveGames || activeCategoryKey === '__games__') {
      recomputeMatches({ forceScoreboard: true });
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
      await ensureAllChannelsLoaded();
      const allowedTvgKeys = collectAllowedTvgKeys();
      const res = await syncProfileEpg(
        activeProfile,
        (p) => {
          if (!silent) ctx.setLoading(true, p);
        },
        { allowedTvgKeys }
      );
      if (destroyed) return;
      activeProfile = res.profile;
      epgMap = await loadProfileEpgMap(activeProfile.id);
      ctx.setEpgActive(epgMap.size > 0);
      vview.updateVisible(patchChannelElement);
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
          channelsCacheDirty = true;
          await ensureAllChannelsLoaded(true);
          await recomputeMatches();
        }
      }

      if (!destroyed && epgLoadedFromDb && shouldAutoSyncEpg(activeProfile, epgMap)) {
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
        vview.updateVisible(patchChannelElement);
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
      await ensureAllChannelsLoaded();
      let found;
      if (allProfileChannels.length > 0) {
        const needle = q.toLowerCase();
        found = [];
        for (let i = 0; i < allProfileChannels.length && found.length < 300; i++) {
          const ch = allProfileChannels[i];
          if (ch.nameLower && ch.nameLower.includes(needle)) found.push(ch);
        }
      } else {
        found = await searchChannels(activeProfile.id, q, 300);
      }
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
    if (activeCatBtnEl) {
      activeCatBtnEl.classList.remove('active');
      activeCatBtnEl = null;
    }
    const safeKey =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(key)
        : String(key).replace(/["\\]/g, '\\$&');
    const target = catListEl.querySelector(`.cat-btn[data-cat-key="${safeKey}"]`);
    if (target) {
      target.classList.add('active');
      activeCatBtnEl = target;
    }
  }

  async function openSpecialCategory(key) {
    activeCategoryKey = key;
    activeCategoryObj = null;
    setLastCatKey(activeProfile.id, key);
    highlightCat(key);
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    if (key === '__games__') {
      ctx.setHeaderContext('Jogos');
      if (matchedGames.length === 0) isLoadingGames = true;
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
        const { channels, fromCache } = await loadXtreamLiveChannels(activeProfile, category);
        if (!fromCache && channels.length > 0) channelsCacheDirty = true;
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

    const catById = new Map(categories.map((c) => [c.id, c]));
    catListEl.onclick = (event) => {
      const btn = event.target.closest('.cat-btn[data-cat-key]');
      if (!btn) return;
      const key = btn.dataset.catKey;
      if (key === '__games__' || key === '__favs__' || key === '__recent__') {
        openSpecialCategory(key);
        return;
      }
      const cat = catById.get(key);
      if (cat) openCategory(cat);
    };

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

  // Arranque rápido não-bloqueante: favoritos + categorias em paralelo (sem esperar pelo EPG)
  const [loadedFavs] = await Promise.all([
    getFavoritesSet(activeProfile.id),
    loadCategories()
  ]);
  if (destroyed) return { isSidebarOpenMobile: () => false, closeSidebar: () => {}, cleanup: () => {} };

  favoritesSet = loadedFavs;
  vview.updateVisible(patchChannelElement);

  if (activeCategoryKey !== '__games__') {
    recomputeMatches();
  }

  // Carregar EPG do IndexedDB em segundo plano (descarta expirados) e só depois verificar auto-sync
  (async () => {
    try {
      const loadedEpg = await loadProfileEpgMap(activeProfile.id);
      if (destroyed) return;
      epgMap = loadedEpg;
      epgLoadedFromDb = true;
      ctx.setEpgActive(epgMap.size > 0);
      vview.updateVisible(patchChannelElement);
      if (latestEspnEvents.length > 0) {
        rebuildMatchesSync();
      }
    } catch {}
    if (!destroyed) {
      runBackgroundBootstrap();
    }
  })();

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

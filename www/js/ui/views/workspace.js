import { escapeHtml } from '../../core/utils.js';
/**
 * Workspace Unificado VORTA (v1.7 — Liquid Obsidian Glass)
 * 3 separadores principais:
 *  - Início: Hero dinâmico + Continuar a Ver + Jogos Hoje + Favoritos + Categorias Rápidas
 *  - Jogos: Hub completo de jogos oficiais ESPN + ligação automática aos canais IPTV
 *  - Canais: Barra lateral recolhível + lista compacta (telemóvel) / grelha virtualizada (TV)
 */

import {
  getAllChannels,
  getCategories,
  getChannelsByCategory,
  getFavoriteChannels,
  getFavoritesSet,
  getRecentChannels,
  loadProfileEpgMap,
  patchProfile,
  searchChannels,
  toggleFavorite
} from '../../core/db.js';
import { loadXtreamLiveChannels, syncAllXtreamLiveChannels } from '../../providers/xtream-adapter.js';
import { getEpgNowNext, shouldAutoSyncEpg, syncProfileEpg } from '../../providers/epg-importer.js';
import { buildMatchesFromEspn, getRequiredEspnSlugs, getSportsPrefs } from '../../providers/sports-matcher.js';
import { didLastScheduleFetchFail, fetchEspnSchedule, fetchStadiumPhotosForMatches, getCachedEspnSchedule } from '../../providers/sports-artwork.js';
import { renderHomeView } from './home.js';
import { renderProfileTab } from './profile-tab.js';
import { renderSearchTab } from './search-tab.js';
import { renderMatchesSection } from './matches.js';
import { VirtualChannelView } from '../virtual-channels.js';
import { focusManager } from '../../core/focus.js';
import { logWarn } from '../../core/logger.js';

const STAR_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const STAR_OUTLINE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const CLOCK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`;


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
  } catch (err) { logWarn('workspace', err); }
}

export async function renderWorkspaceView(container, profile, ctx) {
  let activeProfile = profile;
  let activeTab = 'home'; // 'home' | 'games' | 'channels'
  let tabBeforeSearch = 'home';
  let isSearching = false;

  let allCategories = [];
  let activeCategoryKey = null;
  let activeCategoryObj = null;
  let channelsLoadedOnce = false;

  let currentChannels = [];
  let allProfileChannels = [];
  let channelsCacheDirty = true;

  let recentChannels = [];
  let favoriteChannels = [];
  let favoritesSet = new Set();

  let matchedGames = [];
  let matchesFilter = 'all';
  let playingChannelId = null;
  let epgMap = new Map();
  let epgLoadedFromDb = false;
  let activeCatBtnEl = null;

  let sidebarCollapsed = !document.body.classList.contains('tv-layout') && window.innerWidth < 860;
  let isBackgroundSyncing = false;
  let destroyed = false;
  let vview = null;

  let gamesLoadToken = 0;
  let isLoadingGames = false;
  let latestEspnEvents = [];

  container.innerHTML = `
    <div id="tv-workspace" class="tv-workspace workspace-full-width ${sidebarCollapsed ? 'sidebar-collapsed' : ''}">
      <div id="sidebar-backdrop" class="sidebar-backdrop hidden"></div>

      <aside id="tv-sidebar" class="tv-sidebar hidden" data-focus-zone="categories" aria-label="Categorias">
        <div id="ws-cat-list" class="tv-sidebar-list"></div>
      </aside>

      <section class="tv-stage" data-focus-zone="channels">
        <div id="ws-home-panel" class="home-panel"></div>
        <div id="ws-matches-panel" class="matches-panel hidden"></div>
        <div id="ws-vview-viewport" class="vview-viewport hidden"></div>
        <aside id="tv-channel-detail" class="tv-channel-detail hidden" aria-label="Detalhes do canal"></aside>
        <div id="ws-search-panel" class="tv-search-panel hidden"></div>
        <div id="ws-profile-panel" class="profile-tab-panel hidden"></div>
      </section>
    </div>
  `;

  const workspaceEl = container.querySelector('#tv-workspace');
  const backdropEl = container.querySelector('#sidebar-backdrop');
  const sidebarEl = container.querySelector('#tv-sidebar');
  const catListEl = container.querySelector('#ws-cat-list');
  const homePanelEl = container.querySelector('#ws-home-panel');
  const matchesPanelEl = container.querySelector('#ws-matches-panel');
  const viewportEl = container.querySelector('#ws-vview-viewport');
  const tvDetailEl = container.querySelector('#tv-channel-detail');
  const searchPanelEl = container.querySelector('#ws-search-panel');
  const profilePanelEl = container.querySelector('#ws-profile-panel');
  let focusedChannelForDetail = null;

  function setSidebarCollapsed(collapsed) {
    sidebarCollapsed = collapsed;
    workspaceEl.classList.toggle('sidebar-collapsed', collapsed);
    backdropEl.classList.toggle('hidden', activeTab !== 'channels' || collapsed || window.innerWidth >= 860);
    if (activeTab === 'channels') {
      setTimeout(() => vview?.recomputeLayout(true), 240);
    }
  }

  backdropEl.addEventListener('click', () => setSidebarCollapsed(true));

  async function ensureAllChannelsLoaded(force = false) {
    if (force || channelsCacheDirty || allProfileChannels.length === 0) {
      allProfileChannels = await getAllChannels(activeProfile.id);
      channelsCacheDirty = false;
    }
    return allProfileChannels;
  }

  async function refreshUserLists() {
    const [favsSet, favList, recList] = await Promise.all([
      getFavoritesSet(activeProfile.id),
      getFavoriteChannels(activeProfile.id),
      getRecentChannels(activeProfile.id, 30)
    ]);
    if (destroyed) return;
    favoritesSet = favsSet;
    favoriteChannels = favList;
    recentChannels = recList;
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

  function buildEpg(channel) {
    const shift = activeProfile.preferences?.epgShiftHours || 0;
    return getEpgNowNext(epgMap, channel.tvgKey, shift);
  }

  function patchChannelElement(btn, ch) {
    const isFav = favoritesSet.has(ch.id);
    const isPlaying = ch.id === playingChannelId;
    const epg = buildEpg(ch);

    btn.classList.toggle('is-playing', isPlaying);

    const liveDot = btn.querySelector('.live-dot');
    if (liveDot) liveDot.classList.toggle('hidden', !isPlaying);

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


  function paintTvChannelDetail(ch) {
    if (!document.body.classList.contains('tv-layout') || !tvDetailEl) return;
    focusedChannelForDetail = ch || currentChannels[0] || null;
    if (!focusedChannelForDetail) {
      tvDetailEl.innerHTML = '<div class="tv-detail-empty">Seleciona um canal para ver o guia EPG.</div>';
      return;
    }

    const item = focusedChannelForDetail;
    const shiftHours = activeProfile.preferences?.epgShiftHours || 0;
    const epg = getEpgNowNext(epgMap, item.tvgKey, shiftHours, Date.now());
    const isFav = favoritesSet.has(item.id);
    const initials = escapeHtml((item.name || 'TV').slice(0, 3).toUpperCase());

    tvDetailEl.innerHTML = `
      <div class="tv-detail-card">
        <div class="tv-detail-logo-wrap">
          ${
            item.logo
              ? `<img src="${escapeHtml(item.logo)}" alt="${escapeHtml(item.name)}" referrerpolicy="no-referrer"
                      onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
                 <span class="tv-detail-fallback" style="display:none">${initials}</span>`
              : `<span class="tv-detail-fallback">${initials}</span>`
          }
        </div>

        <div class="tv-detail-head">
          <span class="match-live-chip"><span class="live-dot"></span>EM DIRETO</span>
          ${isFav ? '<span class="subtle-tag">★ Favorito</span>' : ''}
        </div>

        <h2 class="tv-detail-title">${escapeHtml(item.name)}</h2>

        <div class="tv-detail-epg-block">
          <div class="tv-detail-epg-label">A DAR AGORA</div>
          <div class="tv-detail-epg-now">${escapeHtml(epg?.current?.title || 'Emissão em direto')}</div>
          ${
            epg?.current
              ? `<div class="tv-detail-epg-time">${escapeHtml(epg.current.timeRange)}</div>
                 <div class="epg-track" style="margin-top:10px;"><div class="epg-fill" style="width:${epg.current.progressPct}%"></div></div>`
              : ''
          }
        </div>

        ${
          epg?.next
            ? `<div class="tv-detail-epg-next-block">
                 <div class="tv-detail-epg-label">A SEGUIR · ${escapeHtml(epg.next.time)}</div>
                 <div class="tv-detail-epg-next">${escapeHtml(epg.next.title)}</div>
               </div>`
            : ''
        }

        <div class="tv-detail-hints">
          <span><strong>OK</strong> Abrir canal</span>
          <span><strong>◀</strong> Categorias</span>
        </div>
      </div>
    `;
  }

  viewportEl.addEventListener('focusin', (event) => {
    const row = event.target.closest('[data-ch-index]');
    if (!row) return;
    const ch = currentChannels[Number(row.dataset.chIndex)];
    if (ch) paintTvChannelDetail(ch);
  });

  function paintProfileTab() {
    if (destroyed || activeTab !== 'profile') return;
    renderProfileTab(profilePanelEl, {
      profile: activeProfile,
      epgCount: epgMap ? epgMap.size : 0,
      isSyncingEpg: isBackgroundSyncing,
      onManageLists: () => ctx.openProfiles(),
      onOpenSportsPrefs: openSportsPrefsModal,
      onSaveSettings: async (updated) => {
        activeProfile = await patchProfile(activeProfile.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, activeProfile);
        await recomputeMatches();
        paintProfileTab();
        ctx.toast('Definições guardadas');
      },
      onSyncEpg: async (updated) => {
        activeProfile = await patchProfile(activeProfile.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, activeProfile);
        await runEpgSync({ silent: false });
        paintProfileTab();
      },
      onCheckUpdates: () => ctx.checkForUpdates?.(),
      onOpenDiagnostics: () => ctx.openDiagnostics?.()
    });
  }

  function paintHome() {
    if (destroyed || activeTab !== 'home') return;
    renderHomeView(homePanelEl, {
      matches: matchedGames,
      allChannels: allProfileChannels,
      recentChannels,
      favoriteChannels,
      favoritesSet,
      epgMap,
      profile: activeProfile,
      playingChannelId,
      onWatchChannel: (ch, list) => openChannelDirect(ch, list),
      onToggleFavorite: async (ch) => {
        if (!ch) return;
        const isFav = await toggleFavorite(activeProfile.id, ch);
        await refreshUserLists();
        paintHome();
        ctx.toast(isFav ? `${ch.name} adicionado aos favoritos` : `${ch.name} removido dos favoritos`);
      },
      onOpenTab: (tab) => selectTab(tab),
      onOpenCategory: async (cat) => {
        await selectTab('channels');
        await openCategory(cat);
      },
      onOpenSpecial: async (specialKey) => {
        await selectTab('channels');
        await openSpecialCategory(specialKey);
      },
      onOpenSportsPrefs: openSportsPrefsModal
    });
  }

  function paintMatchesView() {
    if (destroyed || activeTab !== 'games') return;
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

  function paintMatchesSurfaces() {
    if (destroyed) return;
    const hasLive = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
    ctx.setLiveGamesIndicator(hasLive);

    if (activeTab === 'home') {
      paintHome();
      if (matchedGames.length > 0) {
        fetchStadiumPhotosForMatches(matchedGames, () => {
          if (!destroyed && activeTab === 'home') paintHome();
        });
      }
    } else if (activeTab === 'games') {
      paintMatchesView();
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

    if (latestEspnEvents.length === 0) {
      latestEspnEvents = await getCachedEspnSchedule();
    }
    if (latestEspnEvents.length > 0) {
      rebuildMatchesSync();
    }

    if (slugs.length > 0) {
      isLoadingGames = true;
      if (activeTab === 'games' && matchedGames.length === 0) {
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

  function openChannelDirect(channel, playlist = null) {
    if (!channel) return;
    const list = playlist && playlist.length > 0 ? playlist : [channel];
    const startIdx = Math.max(0, list.findIndex((c) => c.id === channel.id));

    const liveMatchesNow = (matchedGames || []).filter(
      (m) => !m.isFinished && (m.isNow || m.artwork?.liveScore?.state === 'in') && m.sources && m.sources.length > 0
    );

    ctx.player.open({
      profile: activeProfile,
      playlist: list,
      startIndex: startIdx,
      favoritesSet,
      epgMap,
      liveMatches: liveMatchesNow,
      onStateChange: async (ev) => {
        if (ev.type === 'playing') {
          playingChannelId = ev.channel?.id || null;
          vview?.updateVisible(patchChannelElement);
          // Atualizar lista de recentes em memória imediatamente
          if (ev.channel) {
            recentChannels = [ev.channel, ...recentChannels.filter((c) => c.id !== ev.channel.id)].slice(0, 30);
            if (activeTab === 'home') paintHome();
          }
        } else if (ev.type === 'favorite') {
          await refreshUserLists();
          vview?.updateVisible(patchChannelElement);
          if (activeTab === 'home') paintHome();
          rebuildMatchesSync();
        } else if (ev.type === 'profileUpdated' && ev.profile) {
          activeProfile = ev.profile;
          if (activeTab === 'profile') paintProfileTab();
        } else if (ev.type === 'closed') {
          await refreshUserLists();
          if (activeTab === 'home') paintHome();
        }
      }
    });
  }

  function openSportsPrefsModal() {
    const currentPrefs = getSportsPrefs(activeProfile);
    ctx.openSportsPrefs(currentPrefs, async (newSportsPrefs) => {
      activeProfile = await patchProfile(
        activeProfile.id,
        { preferences: { sports: newSportsPrefs } },
        activeProfile
      );
      await recomputeMatches({ forceScoreboard: true });
      if (activeTab === 'profile') paintProfileTab();
      ctx.toast('Preferências de futebol guardadas');
    });
  }

  // Event Delegation única para a lista/grelha de canais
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
      favoriteChannels = await getFavoriteChannels(activeProfile.id);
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

  // Atualização periódica de 60 s (EPG + placares ao vivo sem flicker)
  const epgTickInterval = setInterval(() => {
    const hasLiveGames = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
    if (epgMap && epgMap.size > 0) {
      if (activeTab === 'channels') vview.updateVisible(patchChannelElement);
      else if (activeTab === 'home') paintHome();
    }
    if (hasLiveGames || activeTab === 'games' || activeTab === 'home') {
      recomputeMatches({ forceScoreboard: hasLiveGames });
    }
  }, 60000);

  // Navegação D-Pad para Lista, Grelha e Barra Recolhível em Canais
  const unregisterFocus = focusManager.registerHandler((event) => {
    if (ctx.player.isOpen || ctx.isModalOpen()) return false;
    if (activeTab !== 'channels') return false;

    const active = document.activeElement;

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
        selectTab('profile');
        ctx.toast('Adiciona o URL EPG XMLTV no separador Perfil.');
      }
      return;
    }
    if (isBackgroundSyncing) return;
    isBackgroundSyncing = true;
    ctx.setEpgSyncing(true);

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
      if (activeTab === 'channels') vview.updateVisible(patchChannelElement);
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
      }
    }
  }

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
    } catch (err) { logWarn('workspace', err); }
  }

  function openSettings() {
    ctx.openProfileSettings(activeProfile, {
      onSave: async (updated) => {
        activeProfile = await patchProfile(activeProfile.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, activeProfile);
        if (activeTab === 'channels') vview.updateVisible(patchChannelElement);
        else if (activeTab === 'home') paintHome();
        await recomputeMatches();
        ctx.toast('Definições guardadas');
      },
      onSyncEpg: async (updated) => {
        activeProfile = await patchProfile(activeProfile.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, activeProfile);
        await runEpgSync({ silent: false });
      }
    });
  }

  function setChannels(channels, heading) {
    currentChannels = channels || [];
    if (activeTab === 'channels') {
      ctx.setHeaderContext(heading);
    }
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

    if (key === '__favs__') {
      const favs = await getFavoriteChannels(activeProfile.id);
      favoriteChannels = favs;
      setChannels(favs, 'Favoritos');
    } else if (key === '__recent__') {
      const recents = await getRecentChannels(activeProfile.id, 50);
      recentChannels = recents;
      setChannels(recents, 'Recentes');
    }
  }

  async function openCategory(category) {
    activeCategoryKey = category.id;
    activeCategoryObj = category;
    setLastCatKey(activeProfile.id, category.id);
    highlightCat(category.id);
    if (window.innerWidth < 860) setSidebarCollapsed(true);

    try {
      if (activeProfile.type === 'xtream') {
        if (activeTab === 'channels') ctx.setHeaderContext(category.name);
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

  async function ensureChannelsTabInitialized() {
    if (channelsLoadedOnce) {
      vview.recomputeLayout(true);
      return;
    }
    channelsLoadedOnce = true;

    const savedCat = getLastCatKey(activeProfile.id);
    if (savedCat === '__favs__') {
      await openSpecialCategory('__favs__');
    } else if (savedCat === '__recent__') {
      await openSpecialCategory('__recent__');
    } else {
      const matched = allCategories.find((c) => c.id === savedCat) || allCategories[0];
      if (matched) await openCategory(matched);
      else setChannels([], activeProfile.name);
    }
  }

  async function selectTab(tab) {
    if (!['home', 'games', 'channels', 'search', 'profile'].includes(tab)) return;
    if (document.activeElement && !document.activeElement.closest('#tv-nav-rail')) {
      focusManager.saveTabFocus(activeTab, document.activeElement);
    }

    isSearching = false;
    activeTab = tab;
    ctx.setActiveNavTab(tab);

    const isChannels = tab === 'channels';
    const isTvLayout = document.body.classList.contains('tv-layout');
    workspaceEl.classList.toggle('workspace-full-width', !isChannels);
    sidebarEl.classList.toggle('hidden', !isChannels);
    if (isChannels && isTvLayout && sidebarCollapsed) {
      setSidebarCollapsed(false);
    }
    backdropEl.classList.toggle('hidden', !isChannels || sidebarCollapsed || window.innerWidth >= 860 || isTvLayout);

    homePanelEl.classList.toggle('hidden', tab !== 'home');
    matchesPanelEl.classList.toggle('hidden', tab !== 'games');
    viewportEl.classList.toggle('hidden', !isChannels);
    tvDetailEl.classList.toggle('hidden', !(isChannels && isTvLayout));
    searchPanelEl.classList.toggle('hidden', tab !== 'search');
    profilePanelEl.classList.toggle('hidden', tab !== 'profile');

    if (tab === 'home') {
      ctx.setHeaderContext('');
      paintHome();
      recomputeMatches();
    } else if (tab === 'games') {
      ctx.setHeaderContext('');
      if (matchedGames.length === 0) isLoadingGames = true;
      paintMatchesView();
      await recomputeMatches();
    } else if (tab === 'search') {
      ctx.setHeaderContext('');
      await ensureAllChannelsLoaded();
      const searchCtrl = renderSearchTab(searchPanelEl, {
        allChannels: allProfileChannels,
        epgMap,
        profile: activeProfile,
        onWatchChannel: (ch, list) => openChannelDirect(ch, list)
      });
      if (isTvLayout) setTimeout(() => searchCtrl.focusInput(), 40);
    } else if (tab === 'profile') {
      ctx.setHeaderContext('');
      paintProfileTab();
    } else {
      ctx.setHeaderContext(activeCategoryObj?.name || (activeCategoryKey === '__favs__' ? 'Favoritos' : activeCategoryKey === '__recent__' ? 'Recentes' : 'Canais'));
      await ensureChannelsTabInitialized();
      if (isTvLayout) paintTvChannelDetail(focusedChannelForDetail || currentChannels[0] || null);
    }
  }

  function renderCategoriesSidebar() {
    const specialHtml = `
      <button type="button" class="cat-btn" data-cat-key="__favs__" data-focusable="true">
        ${STAR_OUTLINE_SVG}<span>Favoritos</span>
      </button>
      <button type="button" class="cat-btn" data-cat-key="__recent__" data-focusable="true">
        ${CLOCK_SVG}<span>Recentes</span>
      </button>
      <div class="cat-divider"></div>
    `;

    const catsHtml = allCategories
      .map(
        (cat) => `
          <button type="button" class="cat-btn" data-cat-key="${escapeHtml(cat.id)}" data-focusable="true">
            <span>${escapeHtml(cat.name)}</span>
          </button>
        `
      )
      .join('');

    catListEl.innerHTML = specialHtml + (catsHtml || '<div class="empty-state">Sem categorias</div>');

    const catById = new Map(allCategories.map((c) => [c.id, c]));
    catListEl.onclick = (event) => {
      const btn = event.target.closest('.cat-btn[data-cat-key]');
      if (!btn) return;
      const key = btn.dataset.catKey;
      if (key === '__favs__' || key === '__recent__') {
        openSpecialCategory(key);
        return;
      }
      const cat = catById.get(key);
      if (cat) openCategory(cat);
    };
  }

  ctx.bindWorkspaceHeader({
    initialTab: 'home',
    epgActive: epgMap.size > 0,
    onSelectTab: (tab) => selectTab(tab),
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
        if (isSearching) {
          isSearching = false;
          if (tabBeforeSearch !== 'channels') {
            await selectTab(tabBeforeSearch);
          } else if (activeCategoryKey === '__favs__') {
            await openSpecialCategory('__favs__');
          } else if (activeCategoryKey === '__recent__') {
            await openSpecialCategory('__recent__');
          } else if (activeCategoryObj) {
            await openCategory(activeCategoryObj);
          }
        }
        return;
      }

      if (!isSearching) {
        tabBeforeSearch = activeTab;
        isSearching = true;
      }

      if (activeTab !== 'channels') {
        activeTab = 'channels';
        ctx.setActiveNavTab('channels');
        workspaceEl.classList.remove('workspace-full-width');
        sidebarEl.classList.remove('hidden');
        homePanelEl.classList.add('hidden');
        matchesPanelEl.classList.add('hidden');
        profilePanelEl.classList.add('hidden');
        searchPanelEl.classList.add('hidden');
        viewportEl.classList.remove('hidden');
      }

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

  // Arranque rápido não-bloqueante: categorias + recentes/favoritos + canais em paralelo (sem esperar pelo EPG)
  const [loadedCats] = await Promise.all([
    getCategories(activeProfile.id),
    refreshUserLists(),
    ensureAllChannelsLoaded()
  ]);
  if (destroyed) {
    return {
      getActiveTab: () => 'home',
      selectTab: () => {},
      isSidebarOpenMobile: () => false,
      closeSidebar: () => {},
      cleanup: () => {}
    };
  }

  allCategories = loadedCats;
  renderCategoriesSidebar();

  // Abrir imediatamente no ecrã principal "Início"
  ctx.setHeaderContext('');
  paintHome();
  recomputeMatches();

  // Carregar EPG do IndexedDB em segundo plano (descarta expirados) e só depois verificar auto-sync
  (async () => {
    try {
      const loadedEpg = await loadProfileEpgMap(activeProfile.id);
      if (destroyed) return;
      epgMap = loadedEpg;
      epgLoadedFromDb = true;
      ctx.setEpgActive(epgMap.size > 0);
      if (activeTab === 'channels') vview.updateVisible(patchChannelElement);
      else if (activeTab === 'home') paintHome();
      if (latestEspnEvents.length > 0) {
        rebuildMatchesSync();
      }
    } catch (err) { logWarn('workspace', err); }
    if (!destroyed) {
      runBackgroundBootstrap();
    }
  })();

  return {
    getActiveTab: () => activeTab,
    selectTab,
    isSidebarOpenMobile: () => activeTab === 'channels' && window.innerWidth < 860 && !sidebarCollapsed,
    closeSidebar: () => setSidebarCollapsed(true),
    cleanup: () => {
      destroyed = true;
      clearInterval(epgTickInterval);
      unregisterFocus();
      ctx.setEpgSyncing(false);
      ctx.setLiveGamesIndicator(false);
      ctx.unbindWorkspaceHeader();
      if (vview) vview.destroy();
    }
  };
}

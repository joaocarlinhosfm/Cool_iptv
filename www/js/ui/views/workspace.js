import { PLAY_SVG, SEARCH_SVG, STAR_OUTLINE_SVG, STAR_SVG, escapeHtml } from '../../core/utils.js';
/**
 * Workspace Unificado VORTA (v2.33.0 — Sistema Minimalista)
 * 5 separadores principais:
 *  - Início: Hero dinâmico + Continuar a Ver + Jogos Hoje + Favoritos + Categorias Rápidas
 *  - Jogos: Calendário oficial ESPN + Centro de Jogo + ligação rigorosa aos canais IPTV
 *  - Cinema: Catálogo TMDB + fontes Real-Debrid + retoma VOD
 *  - Canais: Menu lateral de categorias + lista virtualizada + EPG XMLTV + pesquisa rápida TV
 *  - Perfil: Conta, Tema (Automático/Claro/Escuro) e sub-ecrãs de definições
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
import { didLastScheduleFetchFail, fetchEspnSchedule, fetchStadiumPhotosForMatches, getCachedEspnSchedule, getLastScheduleError } from '../../providers/sports-artwork.js';
import { renderHomeView } from './home.js';
import { cleanChTitle, buildMobileChannelHeroHtml, buildTvChannelHeaderHtml, buildTvChannelDetailHtml, patchChannelRowNode } from './channels-panel.js';
import { renderProfileTab } from './profile-tab.js';
import { renderSearchTab } from './search-tab.js';
import { renderMatchesSection } from './matches.js';
import { createMatchDetailController } from './match-detail.js';
import { createSportsWizardOverlay } from './onboarding.js';
import { createCinemaController } from './cinema.js';
import { createCinemaDetailController } from './cinema-detail.js';
import { VirtualChannelView } from '../virtual-channels.js';
import { focusManager } from '../../core/focus.js';
import { logWarn } from '../../core/logger.js';
import { VORTA_THEMES, applyTheme } from '../../core/themes.js';
import {
  applyNativeProxy,
  connectNativeWireGuard,
  disconnectNativeWireGuard,
  getNativeWireGuardStatus,
  normalizeNetworkConfig,
  testNativeNetwork
} from '../../core/network.js';

const CLOCK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`;
const FILTER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 5 21 5 14 13 14 19 10 21 10 13 3 5"/></svg>`;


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
  let activeTab = 'home';
  let profileTabCtrl = null;
  let wgStatus = { connected: false, endpoint: '' }; // 'home' | 'games' | 'channels'
  let tabBeforeSearch = 'home';
  let isSearching = false;

  let allCategories = [];
  let activeCategoryKey = null;
  let activeCategoryObj = null;
  let channelsLoadedOnce = false;

  let currentChannels = [];
  let baseCategoryChannels = [];
  let mobileChannelQuery = '';
  let selectedMobileChannelId = null;
  let allProfileChannels = [];
  let channelsCacheDirty = true;

  let recentChannels = [];
  let favoriteChannels = [];
  let favoritesSet = new Set();

  let matchedGames = [];
  let matchesFilter = 'all';
  let matchesDayFilter = 'today';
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
  let extraDaysLoaded = false;
  let userPickedDayManually = false;

  container.innerHTML = `
    <div id="tv-workspace" class="tv-workspace workspace-full-width ${sidebarCollapsed ? 'sidebar-collapsed' : ''}">
      <div id="sidebar-backdrop" class="sidebar-backdrop hidden"></div>

      <aside id="tv-sidebar" class="tv-sidebar hidden" aria-label="Categorias">
        <div id="ws-cat-list" class="menu-list tv-sidebar-list"></div>
      </aside>

      <section class="tv-stage">
        <div id="ws-home-panel" class="home-panel"></div>
        <div id="ws-matches-panel" class="matches-panel hidden"></div>
        <div id="ws-cinema-panel" class="cinema-panel hidden"></div>
        <div id="tv-ch-header" class="tv-ch-header hidden"></div>
        <div id="mobile-ch-hero" class="mobile-ch-hero hidden"></div>
        <div id="mobile-ch-toolbar" class="mobile-ch-toolbar hidden">
          <div class="mobile-ch-toolbar-row">
            <div class="field-box mobile-ch-search-box">
              ${SEARCH_SVG}
              <input id="mobile-ch-search-input" type="search" placeholder="Canal ou programa" autocomplete="off" />
              <button id="mobile-ch-search-clear" type="button" class="icon-btn hidden" aria-label="Limpar">
                <svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>
              </button>
            </div>
            <button id="mobile-ch-filter-btn" type="button" class="btn btn-secondary btn-compact">
              ${FILTER_SVG}
              <span id="mobile-ch-filter-label">Categorias</span>
            </button>
          </div>
          <div id="mobile-ch-scope" class="segmented segmented-full" role="radiogroup" aria-label="Vista de canais">
            <button type="button" class="segmented-btn active" role="radio" aria-checked="true" data-ch-scope="cat">Categoria</button>
            <button type="button" class="segmented-btn" role="radio" aria-checked="false" data-ch-scope="__favs__">Favoritos</button>
            <button type="button" class="segmented-btn" role="radio" aria-checked="false" data-ch-scope="__recent__">Recentes</button>
          </div>
        </div>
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
  const cinemaPanelEl = container.querySelector('#ws-cinema-panel');
  const matchDetailCtrl = createMatchDetailController(container, { onWatchMatch: (match) => openMatchWatch(match) });
  const sportsWizardCtrl = createSportsWizardOverlay(container, {
    onOpenLegacyCustom: (snapshot, onSave) => ctx.openSportsPrefs(snapshot, onSave)
  });
  const cinemaDetailCtrl = createCinemaDetailController(container, {
    onPlayVod: (payload) => ctx.player.openVod(payload),
    onStatesChanged: () => cinemaCtrl.refreshUserStates(),
    toast: ctx.toast
  });
  const cinemaCtrl = createCinemaController(cinemaPanelEl, {
    onOpenDetail: (item, savedState) => cinemaDetailCtrl.open(activeProfile, item, savedState),
    onOpenProfileSettings: () => selectTab('profile'),
    toast: ctx.toast
  });
  const tvChHeaderEl = container.querySelector('#tv-ch-header');
  tvChHeaderEl.addEventListener('click', (ev) => {
    if (ev.target.closest('#btn-tv-open-search')) selectTab('search');
  });
  const mobileHeroEl = container.querySelector('#mobile-ch-hero');
  const mobileToolbarEl = container.querySelector('#mobile-ch-toolbar');
  const mobileSearchInput = container.querySelector('#mobile-ch-search-input');
  const mobileSearchClear = container.querySelector('#mobile-ch-search-clear');
  const mobileFilterBtn = container.querySelector('#mobile-ch-filter-btn');
  const mobileFilterLabel = container.querySelector('#mobile-ch-filter-label');
  const mobileScopeSeg = container.querySelector('#mobile-ch-scope');

  const bindHeroNavScroll = (panelEl, tabKey) => {
    panelEl.addEventListener('scroll', () => {
      if (activeTab === tabKey) ctx.setNavScrolled?.(panelEl.scrollTop > 16);
    }, { passive: true });
  };
  bindHeroNavScroll(homePanelEl, 'home');
  bindHeroNavScroll(cinemaPanelEl, 'cinema');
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

  function isMobileChannelsMode() {
    return !document.body.classList.contains('tv-layout') && window.innerWidth < 860;
  }

  function paintMobileChannelHero(ch = null) {
    if (!mobileHeroEl) return;
    const target =
      ch ||
      currentChannels.find((c) => c.id === selectedMobileChannelId) ||
      currentChannels.find((c) => c.id === playingChannelId) ||
      currentChannels[0] ||
      null;

    selectedMobileChannelId = target ? target.id : null;
    mobileHeroEl.innerHTML = buildMobileChannelHeroHtml({
      target,
      epg: target ? buildEpg(target) : null,
      isFav: target ? favoritesSet.has(target.id) : false,
      starSvg: STAR_SVG,
      starOutlineSvg: STAR_OUTLINE_SVG,
      playSvg: PLAY_SVG
    });
  }

  function applyMobileInlineFilter() {
    const q = mobileChannelQuery.trim().toLowerCase();
    mobileSearchClear.classList.toggle('hidden', !q);
    if (!q) {
      currentChannels = baseCategoryChannels;
    } else {
      const filtered = [];
      for (let i = 0; i < baseCategoryChannels.length; i++) {
        const ch = baseCategoryChannels[i];
        if (ch.nameLower && ch.nameLower.includes(q)) {
          filtered.push(ch);
          continue;
        }
        const epg = buildEpg(ch);
        if (epg?.current?.title && epg.current.title.toLowerCase().includes(q)) {
          filtered.push(ch);
        }
      }
      currentChannels = filtered;
    }
    vview.setItems(currentChannels, { resetScroll: true });
    paintMobileChannelHero();
  }

  let mobileSearchTimer = null;
  mobileSearchInput.addEventListener('input', () => {
    clearTimeout(mobileSearchTimer);
    mobileSearchTimer = setTimeout(() => {
      mobileChannelQuery = mobileSearchInput.value || '';
      applyMobileInlineFilter();
    }, 140);
  });

  mobileSearchClear.addEventListener('click', () => {
    mobileSearchInput.value = '';
    mobileChannelQuery = '';
    applyMobileInlineFilter();
    mobileSearchInput.focus();
  });

  mobileFilterBtn.addEventListener('click', () => {
    setSidebarCollapsed(!sidebarCollapsed);
  });

  mobileScopeSeg?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-ch-scope]');
    if (!btn) return;
    const scope = btn.dataset.chScope;
    if (scope === '__favs__' || scope === '__recent__') {
      openSpecialCategory(scope);
    } else if (activeCategoryObj) {
      openCategory(activeCategoryObj);
    } else if (allCategories[0]) {
      openCategory(allCategories[0]);
    }
  });

  mobileHeroEl.addEventListener('click', async (event) => {
    const target = currentChannels.find((c) => c.id === selectedMobileChannelId) || currentChannels[0];
    if (!target) return;

    if (event.target.closest('[data-mch-fav="true"]')) {
      event.stopPropagation();
      const nextFav = await toggleFavorite(activeProfile.id, target);
      if (nextFav) favoritesSet.add(target.id);
      else favoritesSet.delete(target.id);
      favoriteChannels = await getFavoriteChannels(activeProfile.id);
      paintMobileChannelHero(target);
      vview.updateVisible(patchChannelElement);
      ctx.toast(nextFav ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
      return;
    }

    openChannelDirect(target, currentChannels);
  });



  function patchChannelElement(btn, ch) {
    patchChannelRowNode(btn, ch, {
      isFav: favoritesSet.has(ch.id),
      isPlaying: ch.id === playingChannelId,
      isSelected: isMobileChannelsMode() && ch.id === selectedMobileChannelId,
      epg: buildEpg(ch),
      starSvg: STAR_SVG,
      starOutlineSvg: STAR_OUTLINE_SVG
    });
  }

  function paintTvChannelHeader(heading, count) {
    if (!document.body.classList.contains('tv-layout') || !tvChHeaderEl) return;
    tvChHeaderEl.innerHTML = buildTvChannelHeaderHtml(heading, count);
  }

  function paintTvChannelDetail(ch) {
    if (!document.body.classList.contains('tv-layout') || !tvDetailEl) return;
    focusedChannelForDetail = ch || currentChannels[0] || null;
    const item = focusedChannelForDetail;
    const shiftHours = activeProfile.preferences?.epgShiftHours || 0;
    tvDetailEl.innerHTML = buildTvChannelDetailHtml({
      channel: item,
      epg: item ? getEpgNowNext(epgMap, item.tvgKey, shiftHours, Date.now()) : null,
      isFav: item ? favoritesSet.has(item.id) : false
    });
  }

  viewportEl.addEventListener('focusin', (event) => {
    const row = event.target.closest('[data-ch-index]');
    if (!row) return;
    const ch = currentChannels[Number(row.dataset.chIndex)];
    if (ch) paintTvChannelDetail(ch);
  });

  function paintProfileTab() {
    if (destroyed || activeTab !== 'profile') return;
    profileTabCtrl = renderProfileTab(profilePanelEl, {
      profile: activeProfile,
      epgCount: epgMap ? epgMap.size : 0,
      isSyncingEpg: isBackgroundSyncing,
      wgStatus,
      onManageLists: () => ctx.openProfiles(),
      onOpenSportsPrefs: openSportsPrefsModal,
      onChangeTheme: async (themeId) => {
        const applied = applyTheme(themeId);
        activeProfile = await patchProfile(activeProfile.id, { preferences: { theme: applied } }, activeProfile);
        const themeMeta = VORTA_THEMES.find((t) => t.id === applied);
        ctx.toast(`Tema: ${themeMeta?.name || applied}`);
      },
      onSaveSettings: async (updated) => {
        activeProfile = await patchProfile(
          activeProfile.id,
          {
            epgUrl: updated.epgUrl,
            tmdbToken: updated.tmdbToken,
            rdAddons: updated.rdAddons,
            preferences: updated.preferences
          },
          activeProfile
        );
        await recomputeMatches();
        focusManager.clearFocusGroup();
        paintProfileTab();
        ctx.toast('Definições guardadas');
      },
      onSyncEpg: async (updated) => {
        activeProfile = await patchProfile(activeProfile.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, activeProfile);
        await runEpgSync({ silent: false });
        paintProfileTab();
      },
      onSaveNetwork: async (nextNet, { silent = false } = {}) => {
        const cleanNet = normalizeNetworkConfig(nextNet);
        if (cleanNet.proxyMode !== 'off' && !cleanNet.proxyHost) {
          ctx.toast('Indica o servidor do proxy.');
          return;
        }
        try {
          await applyNativeProxy(cleanNet);
          activeProfile = await patchProfile(activeProfile.id, { network: cleanNet }, activeProfile);
          if (!silent) {
            ctx.toast(
              cleanNet.proxyMode === 'off'
                ? 'Proxy desativado'
                : `Proxy ${cleanNet.proxyMode.toUpperCase()} guardado (${cleanNet.proxyHost}:${cleanNet.proxyPort})`
            );
          }
        } catch (err) {
          ctx.toast(`Erro no proxy: ${err?.message || err}`);
        }
      },
      onToggleWireGuard: async ({ connect, network }) => {
        const cleanNet = normalizeNetworkConfig(network);
        try {
          if (connect) {
            if (!cleanNet.wgConfig) {
              ctx.toast('Importa ou cola primeiro o ficheiro .conf do WireGuard.');
              return wgStatus;
            }
            activeProfile = await patchProfile(activeProfile.id, { network: cleanNet }, activeProfile);
            const res = await connectNativeWireGuard(cleanNet.wgConfig, cleanNet.wgAppOnly);
            if (res?.permissionDenied) {
              ctx.toast('Permissão VPN recusada pelo Android.');
              wgStatus = { connected: false, endpoint: '' };
              return wgStatus;
            }
            wgStatus = { connected: Boolean(res?.connected), endpoint: String(res?.endpoint || '') };
            ctx.toast(wgStatus.connected ? 'WireGuard ligado' : 'WireGuard desligado');
            return wgStatus;
          }
          await disconnectNativeWireGuard();
          wgStatus = { connected: false, endpoint: '' };
          ctx.toast('WireGuard desligado');
          return wgStatus;
        } catch (err) {
          ctx.toast(`Erro WireGuard: ${err?.message || err}`);
          return wgStatus;
        }
      },
      onTestNetwork: async () => {
        try {
          const res = await testNativeNetwork();
          const via = res.wireguard && res.proxyActive
            ? 'WireGuard + Proxy'
            : res.wireguard
            ? 'WireGuard'
            : res.proxyActive
            ? 'Proxy'
            : 'Direto (1.1.1.1)';
          const ipPart = res.ip ? `${res.ip}${res.loc ? ` (${res.loc})` : ''}` : `HTTP ${res.status}`;
          ctx.toast(`${via} · ${ipPart} · ${res.latencyMs}ms`, 4500);
        } catch (err) {
          ctx.toast(`Teste falhou: ${err?.message || err}`, 4000);
        }
      },
      onCheckUpdates: () => ctx.checkForUpdates?.(),
      onOpenDiagnostics: () => ctx.openDiagnostics?.()
    });
  }

  function paintHome() {
    if (destroyed || activeTab !== 'home') return;
    renderHomeView(homePanelEl, {
      matches: matchedGames,
      categories: allCategories,
      allChannels: allProfileChannels,
      recentChannels,
      favoriteChannels,
      favoritesSet,
      epgMap,
      profile: activeProfile,
      playingChannelId,
      onWatchChannel: (ch, list) => openChannelDirect(ch, list),
      onWatchMatch: (match) => openMatchWatch(match),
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
      fetchError: getLastScheduleError(),
      filter: matchesFilter,
      dayFilter: matchesDayFilter,
      onFilterChange: (nextFilter) => {
        matchesFilter = nextFilter;
        paintMatchesView();
      },
      onDayFilterChange: (nextDay) => {
        userPickedDayManually = true;
        matchesDayFilter = nextDay;
        if (matchesFilter === 'live') matchesFilter = 'all';
        const needsExtra = ['yesterday', 'day2', 'day3', 'all'].includes(nextDay);
        if (needsExtra && !extraDaysLoaded) {
          isLoadingGames = true;
        }
        paintMatchesView();
        if (needsExtra) {
          recomputeMatches({ includeExtraDays: true });
        }
      },
      onWatchMatch: (match) => openMatchWatch(match),
      onOpenMatchDetail: (match) => matchDetailCtrl.open(match),
      onOpenPrefs: openSportsPrefsModal,
      onRefreshGames: async () => {
        await recomputeMatches({ forceScoreboard: true, includeExtraDays: ['yesterday', 'day2', 'day3', 'all'].includes(matchesDayFilter) });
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

    if (!userPickedDayManually && matchesDayFilter === 'today' && matchedGames.length > 0) {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const t0 = todayStart.getTime();
      const dayMs = 24 * 3600 * 1000;
      const hasOnOffset = (off) => matchedGames.some((m) => m.startTs >= t0 + off * dayMs && m.startTs < t0 + (off + 1) * dayMs);
      if (!hasOnOffset(0)) {
        if (hasOnOffset(1)) matchesDayFilter = 'tomorrow';
        else if (hasOnOffset(2)) matchesDayFilter = 'day2';
        else if (hasOnOffset(3)) matchesDayFilter = 'day3';
        else matchesDayFilter = 'all';
      }
    }

    paintMatchesSurfaces();
  }

  async function recomputeMatches({ forceScoreboard = false, includeExtraDays = false } = {}) {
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
      if (activeTab === 'games' && (matchedGames.length === 0 || (includeExtraDays && !extraDaysLoaded))) {
        paintMatchesView();
      }
      try {
        const freshEvents = await fetchEspnSchedule(slugs, {
          force: forceScoreboard,
          includeExtraDays,
          onPartialUpdate: (partialEvents) => {
            if (!destroyed && passToken === gamesLoadToken && partialEvents.length > 0) {
              latestEspnEvents = partialEvents;
              rebuildMatchesSync();
            }
          }
        });
        if (!destroyed && passToken === gamesLoadToken) {
          latestEspnEvents = freshEvents;
          if (includeExtraDays) extraDaysLoaded = true;
        }
      } catch (err) {
        logWarn('workspace.recomputeMatches', err);
      } finally {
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

  async function openMatchWatch(match) {
    if (!match) return;
    const options =
      Array.isArray(match.channelOptions) && match.channelOptions.length > 0
        ? match.channelOptions
        : groupMatchSourcesByChannel(match.sources || []);
    if (options.length === 0) return;

    let chosenOption = options[0];
    if (options.length > 1) {
      const matchTitle =
        match.artwork?.homeName && match.artwork?.awayName
          ? `${match.artwork.homeName} vs ${match.artwork.awayName}`
          : match.title || 'Escolher Canal';
      chosenOption = await ctx.pickMatchChannel({
        title: matchTitle,
        subtitle: 'Este jogo dá em mais do que um canal. Escolhe o canal:',
        options
      });
      if (!chosenOption) return;
    }

    const playlist = [];
    const seen = new Set();
    const pushUnique = (ch) => {
      if (ch && !seen.has(ch.id)) {
        seen.add(ch.id);
        playlist.push(ch);
      }
    };
    pushUnique(chosenOption.best);
    (chosenOption.variants || []).forEach(pushUnique);
    options.forEach((opt) => pushUnique(opt.best));
    openChannelDirect(chosenOption.best, playlist);
  }

  function buildEnrichedChannelPlaylist(channel, incomingList) {
    const base = Array.isArray(incomingList) && incomingList.length > 0 ? incomingList : [channel];
    if (base.length > 3) return base;

    // Quando o canal é aberto a partir de Jogos ou Hero (1–3 fontes), junta os canais da mesma categoria
    // para que "Lista de canais" e o zapping ◀/▶ funcionem sempre dentro do leitor.
    const pool =
      allProfileChannels && allProfileChannels.length > 0
        ? allProfileChannels
        : currentChannels && currentChannels.length > 0
        ? currentChannels
        : [];
    if (pool.length <= 1) return base;

    const sameCategory = channel.categoryId
      ? pool.filter((c) => c && c.categoryId === channel.categoryId)
      : [];
    const extraSource = sameCategory.length > 1 ? sameCategory : pool;

    const merged = [];
    const seen = new Set();
    const pushIfNew = (c) => {
      if (c && c.id && !seen.has(c.id)) {
        seen.add(c.id);
        merged.push(c);
      }
    };
    base.forEach(pushIfNew);
    for (let i = 0; i < extraSource.length && merged.length < 240; i++) {
      pushIfNew(extraSource[i]);
    }
    return merged.length > 0 ? merged : base;
  }

  function openChannelDirect(channel, playlist = null) {
    if (!channel) return;
    const list = buildEnrichedChannelPlaylist(channel, playlist);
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
    sportsWizardCtrl.open(currentPrefs, async (newSportsPrefs) => {
      activeProfile = await patchProfile(
        activeProfile.id,
        { preferences: { sports: newSportsPrefs } },
        activeProfile
      );
      await recomputeMatches({ forceScoreboard: true });
      if (activeTab === 'profile') paintProfileTab();
      ctx.toast('Clubes e competições guardados');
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
      if (isMobileChannelsMode() && channel.id === selectedMobileChannelId) {
        paintMobileChannelHero(channel);
      } else if (document.body.classList.contains('tv-layout') && focusedChannelForDetail?.id === channel.id) {
        paintTvChannelDetail(channel);
      }
      ctx.toast(nextFav ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
      return;
    }

    if (isMobileChannelsMode() && selectedMobileChannelId !== channel.id) {
      selectedMobileChannelId = channel.id;
      paintMobileChannelHero(channel);
      vview.updateVisible(patchChannelElement);
      return;
    }

    openChannelDirect(channel, currentChannels);
  });

  vview = new VirtualChannelView(viewportEl, {
    renderListItem: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const isSelected = isMobileChannelsMode() && ch.id === selectedMobileChannelId;
      const epg = buildEpg(ch);
      const cleanName = cleanChTitle(ch.name);
      const initials = cleanName.slice(0, 3).toUpperCase();

      const row = document.createElement('div');
      row.className = `ch-list-row${isPlaying ? ' is-playing' : ''}${isSelected ? ' is-selected' : ''}`;
      row.dataset.chIndex = String(idx);

      const primaryTitle = epg?.current?.title || epg?.next?.title || cleanName;
      const subText = epg?.current
        ? `${cleanName} · ${epg.current.timeRange}`
        : epg?.next
        ? `${cleanName} · ${epg.next.time}`
        : 'Emissão em direto';

      row.innerHTML = `
        <button type="button" class="ch-row-main" data-ch-main="true" data-focusable="true">
          <div class="ch-logo-tile">
            <span class="ch-row-num">${idx + 1}</span>
            ${
              ch.logo
                ? `<img decoding="async" src="${escapeHtml(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer"
                        data-img-fallback="next" />
                   <span class="ch-tile-fallback" style="display:none">${escapeHtml(initials)}</span>`
                : `<span class="ch-tile-fallback">${escapeHtml(initials)}</span>`
            }
          </div>
          <div class="ch-list-body">
            <div class="ch-title-line">
              <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
              <span class="ch-prog-title">${escapeHtml(primaryTitle)}</span>
            </div>
            <div class="ch-sub-meta">${escapeHtml(subText)}</div>
            <div class="ch-inline-epg-track${epg?.current ? '' : ' hidden'}">
              <div class="ch-inline-epg-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div>
            </div>
          </div>
        </button>
        <button type="button" class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" data-focusable="true" aria-label="Favorito" aria-pressed="${isFav ? 'true' : 'false'}" title="Favorito">
          ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
        </button>
      `;

      return row;
    },

    renderGridCard: (ch, idx) => {
      const isFav = favoritesSet.has(ch.id);
      const isPlaying = ch.id === playingChannelId;
      const epg = buildEpg(ch);
      const initials = (ch.name || '?').slice(0, 2).toUpperCase();

      const card = document.createElement('div');
      card.className = `ch-card${isPlaying ? ' is-playing' : ''}`;
      card.dataset.chIndex = String(idx);

      const epgLine = epg?.current
        ? `${epg.current.timeRange} · ${epg.current.title}`
        : epg?.next
        ? `${epg.next.time} · ${epg.next.title}`
        : '';

      card.innerHTML = `
        <button type="button" class="ch-card-main" data-ch-main="true" data-focusable="true">
          <div class="ch-card-top">
            <div class="ch-card-logo">
              ${
                ch.logo
                  ? `<img decoding="async" src="${escapeHtml(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
                  : escapeHtml(initials)
              }
            </div>
            <div class="ch-card-corner">
              <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
            </div>
          </div>

          <div class="ch-card-bottom">
            <div class="ch-name">${escapeHtml(ch.name)}</div>
            <div class="ch-epg-text${epgLine ? '' : ' hidden'}">${escapeHtml(epgLine)}</div>
          </div>
        </button>

        <button type="button" class="ch-fav-btn ch-card-fav ${isFav ? 'active' : ''}" data-fav-btn="true" data-focusable="true" aria-label="Favorito" aria-pressed="${isFav ? 'true' : 'false'}" title="Favorito">
          ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
        </button>

        <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}"><div class="ch-edge-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div></div>
      `;

      return card;
    }
  });

  // Atualização periódica de 60 s (EPG + placares ao vivo sem flicker)
  const epgTickInterval = setInterval(() => {
    const hasLiveGames = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
    if (epgMap && epgMap.size > 0) {
      if (activeTab === 'channels') { vview.updateVisible(patchChannelElement); if (isMobileChannelsMode()) paintMobileChannelHero(); }
      else if (activeTab === 'home') paintHome();
    }
    if (hasLiveGames || activeTab === 'games' || activeTab === 'home') {
      const needExtra = activeTab === 'games' && ['yesterday', 'day2', 'day3', 'all'].includes(matchesDayFilter);
      recomputeMatches({ forceScoreboard: hasLiveGames, includeExtraDays: needExtra });
    }
  }, 60000);

  // Navegação D-Pad para Lista, Grelha e Barra Recolhível em Canais
  const unregisterFocus = focusManager.registerHandler((event) => {
    if (ctx.player.isOpen || ctx.isModalOpen()) return false;
    if (activeTab !== 'channels') return false;

    const active = document.activeElement;

    if (active && active.classList.contains('menu-item') && event.key === 'ArrowRight') {
      if (currentChannels.length > 0) {
        event.preventDefault();
        vview.scrollToItemIndex(0, { focus: true });
        return true;
      }
    }

    const rowEl = active ? active.closest('[data-ch-index]') : null;
    if (!rowEl) return false;
    const idx = Number(rowEl.dataset.chIndex);
    if (Number.isNaN(idx)) return false;

    const cols = vview.columns;
    const total = currentChannels.length;
    const isFavFocus = active.dataset.favBtn === 'true';

    if (event.key === 'ArrowRight') {
      if (!isFavFocus) {
        const favBtn = rowEl.querySelector('[data-fav-btn="true"]');
        if (favBtn && cols === 1) {
          event.preventDefault();
          favBtn.focus({ preventScroll: true });
          return true;
        }
      }
      if (cols > 1 && idx + 1 < total && (idx + 1) % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx + 1, { focus: true });
        return true;
      }
    }

    if (event.key === 'ArrowLeft') {
      if (isFavFocus) {
        const mainBtn = rowEl.querySelector('[data-ch-main="true"]');
        if (mainBtn) {
          event.preventDefault();
          mainBtn.focus({ preventScroll: true });
          return true;
        }
      }
      if (cols > 1 && idx % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx - 1, { focus: true });
        return true;
      }
      event.preventDefault();
      if (sidebarCollapsed) setSidebarCollapsed(false);
      setTimeout(() => {
        const activeCatBtn = catListEl.querySelector('.menu-item.active') || catListEl.querySelector('.menu-item');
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
      if (activeTab === 'channels') { vview.updateVisible(patchChannelElement); if (isMobileChannelsMode()) paintMobileChannelHero(); }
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

  function setChannels(channels, heading) {
    baseCategoryChannels = channels || [];
    currentChannels = baseCategoryChannels;
    mobileChannelQuery = '';
    if (mobileSearchInput) mobileSearchInput.value = '';
    if (mobileSearchClear) mobileSearchClear.classList.add('hidden');
    if (mobileFilterLabel) {
      mobileFilterLabel.textContent = heading || 'Todos';
    }
    if (activeTab === 'channels') {
      ctx.setHeaderContext(heading);
    }
    if (currentChannels.length > 0 && !currentChannels.some((c) => c.id === selectedMobileChannelId)) {
      selectedMobileChannelId = currentChannels[0].id;
    }
    vview.setItems(currentChannels, { resetScroll: true });
    if (activeTab === 'channels') {
      paintTvChannelHeader(heading, currentChannels.length);
      paintTvChannelDetail(currentChannels[0] || null);
      if (isMobileChannelsMode()) paintMobileChannelHero();
    }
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
    const target = catListEl.querySelector(`.menu-item[data-cat-key="${safeKey}"]`);
    if (target) {
      target.classList.add('active');
      activeCatBtnEl = target;
    }
    if (mobileScopeSeg) {
      const scopeVal = key === '__favs__' || key === '__recent__' ? key : 'cat';
      mobileScopeSeg.querySelectorAll('[data-ch-scope]').forEach((b) => {
        const on = b.dataset.chScope === scopeVal;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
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
    if (!['home', 'games', 'cinema', 'channels', 'search', 'profile'].includes(tab)) return;
    focusManager.clearFocusGroup();
    matchDetailCtrl.close();
    cinemaDetailCtrl.close();
    if (document.activeElement && !document.activeElement.closest('#app-nav')) {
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
    cinemaPanelEl.classList.toggle('hidden', tab !== 'cinema');
    mobileHeroEl.classList.toggle('hidden', !(isChannels && !isTvLayout));
    mobileToolbarEl.classList.toggle('hidden', !(isChannels && !isTvLayout));
    viewportEl.classList.toggle('hidden', !isChannels);
    tvChHeaderEl.classList.toggle('hidden', !(isChannels && isTvLayout));
    tvDetailEl.classList.toggle('hidden', !(isChannels && isTvLayout));
    searchPanelEl.classList.toggle('hidden', tab !== 'search');
    profilePanelEl.classList.toggle('hidden', tab !== 'profile');

    if (tab === 'home') {
      ctx.setHeaderContext('');
      paintHome();
      ctx.setNavScrolled?.(homePanelEl.scrollTop > 16);
      recomputeMatches();
      if (isTvLayout && !destroyed && activeTab === 'home') {
        focusManager.restoreTabFocus('home', '#ws-home-panel [data-focusable="true"], #ws-home-panel [data-focus-group="true"]');
      }
    } else if (tab === 'games') {
      ctx.setHeaderContext('');
      if (matchedGames.length === 0) isLoadingGames = true;
      paintMatchesView();
      await recomputeMatches();
      if (isTvLayout && !destroyed && activeTab === 'games') {
        focusManager.restoreTabFocus('games', '#ws-matches-panel .match-row-main[data-focusable="true"], #ws-matches-panel .match-comp-head[data-focusable="true"], #ws-matches-panel [data-focusable="true"]');
      }
    } else if (tab === 'cinema') {
      ctx.setHeaderContext('');
      await cinemaCtrl.load(activeProfile);
      ctx.setNavScrolled?.(cinemaPanelEl.scrollTop > 16);
      if (isTvLayout && !destroyed && activeTab === 'cinema') {
        focusManager.restoreTabFocus('cinema', '#ws-cinema-panel [data-focus-group="true"], #ws-cinema-panel [data-focusable="true"]');
      }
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
      if (isTvLayout && !destroyed && activeTab === 'profile') {
        focusManager.restoreTabFocus('profile', '#ws-profile-panel .row[data-focusable="true"], #ws-profile-panel [data-focusable="true"]');
      }
    } else {
      ctx.setHeaderContext(activeCategoryObj?.name || (activeCategoryKey === '__favs__' ? 'Favoritos' : activeCategoryKey === '__recent__' ? 'Recentes' : 'Canais'));
      await ensureChannelsTabInitialized();
      if (isTvLayout) {
        const heading = activeCategoryObj?.name || (activeCategoryKey === '__favs__' ? 'Favoritos' : activeCategoryKey === '__recent__' ? 'Recentes' : 'Canais');
        paintTvChannelHeader(heading, currentChannels.length);
        paintTvChannelDetail(focusedChannelForDetail || currentChannels[0] || null);
      }
      else paintMobileChannelHero();
    }
  }

  function renderCategoriesSidebar() {
    const specialHtml = `
      <button type="button" class="menu-item" data-cat-key="__favs__" data-focusable="true">
        ${STAR_OUTLINE_SVG}<span>Favoritos</span>
      </button>
      <button type="button" class="menu-item" data-cat-key="__recent__" data-focusable="true">
        ${CLOCK_SVG}<span>Recentes</span>
      </button>
      <div class="menu-divider"></div>
    `;

    const catsHtml = allCategories
      .map(
        (cat) => `
          <button type="button" class="menu-item" data-cat-key="${escapeHtml(cat.id)}" data-focusable="true">
            <span>${escapeHtml(cat.name)}</span>
          </button>
        `
      )
      .join('');

    catListEl.innerHTML = specialHtml + (catsHtml || '<div class="empty-state">Sem categorias</div>');

    const catById = new Map(allCategories.map((c) => [c.id, c]));
    catListEl.onclick = (event) => {
      const btn = event.target.closest('.menu-item[data-cat-key]');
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
    onSelectTab: (tab) => selectTab(tab),
    onToggleSidebar: () => {
      setSidebarCollapsed(!sidebarCollapsed);
      if (!sidebarCollapsed) {
        const activeBtn = catListEl.querySelector('.menu-item.active') || catListEl.querySelector('.menu-item');
        if (activeBtn) activeBtn.focus();
      }
    },
    onSearch: async (query) => {
      const q = query.trim();
      if (activeTab === 'cinema') {
        cinemaCtrl.search(q);
        return;
      }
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
  if (document.body.classList.contains('tv-layout')) {
    focusManager.restoreTabFocus('home', '#ws-home-panel [data-focusable="true"], #ws-home-panel [data-focus-group="true"]');
  }
  await applyNativeProxy(activeProfile.network).catch((err) => logWarn('workspace.initProxy', err));
  getNativeWireGuardStatus().then((st) => { wgStatus = st; }).catch((err) => logWarn('workspace.wgStatus', err));
  recomputeMatches();

  // Carregar EPG do IndexedDB em segundo plano (descarta expirados) e só depois verificar auto-sync
  (async () => {
    try {
      const loadedEpg = await loadProfileEpgMap(activeProfile.id);
      if (destroyed) return;
      epgMap = loadedEpg;
      epgLoadedFromDb = true;
      if (activeTab === 'channels') { vview.updateVisible(patchChannelElement); if (isMobileChannelsMode()) paintMobileChannelHero(); }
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
    isMatchDetailOpen: () => matchDetailCtrl.isOpen(),
    closeMatchDetail: () => matchDetailCtrl.close(),
    isSportsWizardOpen: () => sportsWizardCtrl.isOpen(),
    handleSportsWizardBack: () => sportsWizardCtrl.handleBack(),
    isCinemaDetailOpen: () => cinemaDetailCtrl.isOpen(),
    closeProfileSubView: () => Boolean(activeTab === 'profile' && profileTabCtrl?.closeSubView?.()),
    closeCinemaDetail: () => cinemaDetailCtrl.close(),
    isSidebarOpenMobile: () => activeTab === 'channels' && window.innerWidth < 860 && !sidebarCollapsed,
    closeSidebar: () => setSidebarCollapsed(true),
    cleanup: () => {
      destroyed = true;
      clearInterval(epgTickInterval);
      clearTimeout(mobileSearchTimer);
      unregisterFocus();
      matchDetailCtrl.destroy();
      sportsWizardCtrl.destroy();
      cinemaDetailCtrl.destroy();
      cinemaCtrl.destroy();
      ctx.setLiveGamesIndicator(false);
      ctx.unbindWorkspaceHeader();
      if (vview) vview.destroy();
    }
  };
}

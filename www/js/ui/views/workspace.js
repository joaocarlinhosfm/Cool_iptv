import { BACK_SVG, CLOCK_SVG, FILTER_SVG, SEARCH_SVG, STAR_OUTLINE_SVG, STAR_SVG } from '../../core/utils.js';
/**
 * Workspace Unificado VORTA (Broadcast Nórdico)
 * 5 separadores principais + Pesquisa Global:
 *  - Início: Hero dinâmico (84vh TV/Tablet) + Jogos Hoje + Continuar a Ver + Favoritos + Faixas Curadas
 *  - Jogos: Calendário oficial ESPN + Centro de Jogo (11 Inicial + Golos/Resumo) + ligação aos canais IPTV
 *  - Cinema: Catálogo TMDB + fontes Real-Debrid + retoma VOD
 *  - Canais: Layout 1-mão mobile / 3 colunas Android TV com EPG Spotlight + Live Preview Media3
 *  - Perfil: Conta, Tema (Automático/Claro/Escuro/OLED) e sub-ecrãs de definições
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
  toggleFavorite
} from '../../core/db.js';
import { loadXtreamLiveChannels, syncAllXtreamLiveChannels } from '../../providers/xtream-adapter.js';
import { getEpgNowNext, shouldAutoSyncEpg, syncProfileEpg } from '../../providers/epg-importer.js';
import { buildMatchesFromEspn, getRequiredEspnSlugs, getSportsPrefs } from '../../providers/sports-matcher.js';
import {
  didLastScheduleFetchFail,
  fetchEspnSchedule,
  fetchStadiumPhotosForMatches,
  getCachedEspnSchedule,
  getLastScheduleError
} from '../../providers/sports-artwork.js';
import { renderHomeView, stopHomeAutoRotate } from './home.js';
import {
  buildCategoriesSidebarHtml,
  buildChannelGridCardNode,
  buildChannelListRowNode,
  buildEnrichedChannelPlaylist,
  buildMobileCategoryChipsHtml,
  buildMobileCategorySheetItemsHtml,
  buildTvChannelDetailHtml,
  buildTvChannelHeaderHtml,
  createChannelsDpadHandler,
  createTvLivePreviewController,
  filterChannelsByQuery,
  getLastCatKey,
  isTvLivePreviewEnabled,
  patchChannelRowNode,
  setLastCatKey,
  setTvLivePreviewEnabled
} from './channels-panel.js';
import { triggerHapticTap } from '../../core/themes.js';
import { createProfileTabOptions, resolveMatchWatchPlaylist } from './workspace-profile-actions.js';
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
import { getNativeWireGuardStatus } from '../../core/network.js';
import { bindHeroParallax, triggerSpringPop, triggerTabReveal } from '../motion.js';


export async function renderWorkspaceView(container, profile, ctx) {
  let activeProfile = profile;
  let activeTab = 'home';
  let prevNonProfileTab = 'home';
  let profileTabCtrl = null;
  let wgStatus = { connected: false, endpoint: '' };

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
          <div class="mch-cat-bar">
            <button id="mobile-ch-filter-btn" type="button" class="mch-cat-heading-btn" aria-label="Escolher categoria">
              ${BACK_SVG}
              <span id="mobile-ch-filter-label" class="mch-cat-heading-title">Canais</span>
            </button>
            <div class="mch-cat-bar-actions">
              <button id="mobile-ch-search-toggle" type="button" class="icon-btn" aria-label="Filtrar canais" aria-expanded="false">
                ${SEARCH_SVG}
              </button>
              <button id="mobile-ch-cats-btn" type="button" class="icon-btn" aria-label="Todas as categorias">
                ${FILTER_SVG}
              </button>
            </div>
          </div>
          <div id="mobile-ch-search-row" class="mobile-ch-toolbar-row hidden">
            <div class="field-box mobile-ch-search-box">
              ${SEARCH_SVG}
              <input id="mobile-ch-search-input" type="search" placeholder="Filtrar canal ou programa..." autocomplete="off" />
              <button id="mobile-ch-search-clear" type="button" class="icon-btn hidden" aria-label="Limpar">
                <svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>
              </button>
            </div>
          </div>
          <div id="mobile-ch-cats-strip" class="mcat-strip" aria-label="Categorias rápidas"></div>
        </div>
        <div id="ws-vview-viewport" class="vview-viewport hidden"></div>
        <aside id="tv-channel-detail" class="tv-channel-detail hidden" aria-label="Detalhes do canal"></aside>
        <div id="ws-search-panel" class="tv-search-panel hidden"></div>
        <div id="ws-profile-panel" class="profile-tab-panel hidden"></div>
      </section>
    </div>

    <div id="mobile-cat-sheet" class="modal-scrim hidden" role="dialog" aria-modal="true" aria-label="Categorias">
      <div class="glass-modal mcat-sheet-card">
        <div class="modal-header">
          <h3>Categorias</h3>
          <button id="btn-mcat-sheet-close" type="button" class="icon-btn" aria-label="Fechar">
            <svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>
          </button>
        </div>
        <div class="field-box">
          ${SEARCH_SVG}
          <input id="mcat-sheet-search" type="search" placeholder="Filtrar categorias..." autocomplete="off" />
        </div>
        <div id="mcat-sheet-list" class="menu-list mcat-sheet-list"></div>
      </div>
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
    onOpenCinemaSettings: async () => {
      await selectTab('profile');
      profileTabCtrl?.openSubView?.('cinema');
    },
    toast: ctx.toast
  });
  const cinemaCtrl = createCinemaController(cinemaPanelEl, {
    onOpenDetail: (item, savedState, sourceEl) => cinemaDetailCtrl.open(activeProfile, item, savedState, sourceEl),
    toast: ctx.toast
  });
  const tvChHeaderEl = container.querySelector('#tv-ch-header');
  let lastTvHeading = 'Canais';
  tvChHeaderEl.addEventListener('click', (ev) => {
    if (!ev.target.closest('#btn-tv-preview-toggle')) return;
    const next = !isTvLivePreviewEnabled();
    setTvLivePreviewEnabled(next);
    paintTvChannelHeader(lastTvHeading, currentChannels.length);
    paintTvChannelDetail(focusedChannelForDetail);
    if (!next) tvPreviewCtrl.stop();
    ctx.toast(next ? 'Live Preview ativado' : 'Live Preview desativado');
  });
  const mobileHeroEl = container.querySelector('#mobile-ch-hero');
  const mobileToolbarEl = container.querySelector('#mobile-ch-toolbar');
  const mobileSearchInput = container.querySelector('#mobile-ch-search-input');
  const mobileSearchClear = container.querySelector('#mobile-ch-search-clear');
  const mobileFilterBtn = container.querySelector('#mobile-ch-filter-btn');
  const mobileFilterLabel = container.querySelector('#mobile-ch-filter-label');
  const mobileSearchToggleBtn = container.querySelector('#mobile-ch-search-toggle');
  const mobileSearchRowEl = container.querySelector('#mobile-ch-search-row');
  const mobileCatsOpenBtn = container.querySelector('#mobile-ch-cats-btn');
  const mobileCatsStripEl = container.querySelector('#mobile-ch-cats-strip');
  const mobileCatSheetEl = container.querySelector('#mobile-cat-sheet');
  const mobileCatSheetCloseBtn = container.querySelector('#btn-mcat-sheet-close');
  const mobileCatSheetSearchEl = container.querySelector('#mcat-sheet-search');
  const mobileCatSheetListEl = container.querySelector('#mcat-sheet-list');

  const viewportEl = container.querySelector('#ws-vview-viewport');
  const tvDetailEl = container.querySelector('#tv-channel-detail');
  const searchPanelEl = container.querySelector('#ws-search-panel');
  const profilePanelEl = container.querySelector('#ws-profile-panel');

  const bindHeroNavScroll = (panelEl, tabKey) => {
    if (!panelEl) return;
    panelEl.addEventListener(
      'scroll',
      () => {
        if (activeTab === tabKey) ctx.setNavScrolled?.(panelEl.scrollTop > 16);
      },
      { passive: true }
    );
  };
  bindHeroNavScroll(homePanelEl, 'home');
  bindHeroNavScroll(cinemaPanelEl, 'cinema');
  const unbindHomeParallax = bindHeroParallax(homePanelEl, {
    imgSelector: '.fb-hero-slide.is-active-slide .fb-hero-stadium',
    contentSelector: '.fb-hero-slide.is-active-slide .a1-hero-inner',
    maxShift: 44
  });
  const unbindCinemaParallax = bindHeroParallax(cinemaPanelEl, {
    imgSelector: '.cin-hero.is-active-slide .cin-hero-bg img',
    contentSelector: '.cin-hero.is-active-slide .cin-hero-content',
    maxShift: 52
  });
  bindHeroNavScroll(matchesPanelEl, 'games');
  bindHeroNavScroll(viewportEl, 'channels');
  bindHeroNavScroll(profilePanelEl, 'profile');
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
    if (!isMobileChannelsMode()) return;
    const target = ch || currentChannels.find((c) => c.id === selectedMobileChannelId) || currentChannels[0] || null;
    selectedMobileChannelId = target ? target.id : null;
  }

  function applyMobileInlineFilter() {
    const q = mobileChannelQuery.trim();
    mobileSearchClear.classList.toggle('hidden', !q);
    currentChannels = filterChannelsByQuery(baseCategoryChannels, q, buildEpg);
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

  function renderMobileCatsStrip() {
    if (!mobileCatsStripEl) return;
    mobileCatsStripEl.innerHTML = buildMobileCategoryChipsHtml(allCategories, activeCategoryKey);
  }

  function paintMobileCatSheetList(filterText = '') {
    if (!mobileCatSheetListEl) return;
    mobileCatSheetListEl.innerHTML = buildMobileCategorySheetItemsHtml(allCategories, activeCategoryKey, filterText, {
      starOutlineSvg: STAR_OUTLINE_SVG,
      clockSvg: CLOCK_SVG
    });
  }

  let catSheetCloseTimer = null;
  function openMobileCatSheet() {
    if (!mobileCatSheetEl) return;
    clearTimeout(catSheetCloseTimer);
    catSheetCloseTimer = null;
    triggerHapticTap();
    if (mobileCatSheetSearchEl) mobileCatSheetSearchEl.value = '';
    paintMobileCatSheetList('');
    mobileCatSheetEl.classList.remove('is-closing', 'hidden');
  }

  function closeMobileCatSheet() {
    if (!mobileCatSheetEl || mobileCatSheetEl.classList.contains('hidden') || mobileCatSheetEl.classList.contains('is-closing')) return false;
    mobileCatSheetEl.classList.add('is-closing');
    catSheetCloseTimer = setTimeout(() => {
      catSheetCloseTimer = null;
      mobileCatSheetEl.classList.remove('is-closing');
      mobileCatSheetEl.classList.add('hidden');
    }, 150);
    return true;
  }

  function pickCategoryByKey(key) {
    if (!key) return;
    triggerHapticTap();
    if (key === '__favs__' || key === '__recent__') {
      openSpecialCategory(key);
      return;
    }
    const cat = allCategories.find((c) => c.id === key);
    if (cat) openCategory(cat);
  }

  const openCatsAction = () => {
    if (isMobileChannelsMode()) openMobileCatSheet();
    else setSidebarCollapsed(!sidebarCollapsed);
  };
  mobileFilterBtn.addEventListener('click', openCatsAction);
  mobileCatsOpenBtn?.addEventListener('click', openCatsAction);
  mobileSearchToggleBtn?.addEventListener('click', () => {
    if (!mobileSearchRowEl) return;
    const willOpen = mobileSearchRowEl.classList.contains('hidden');
    mobileSearchRowEl.classList.toggle('hidden', !willOpen);
    mobileSearchToggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) mobileSearchInput?.focus();
    else if (mobileChannelQuery) {
      mobileSearchInput.value = '';
      mobileChannelQuery = '';
      applyMobileInlineFilter();
    }
  });

  mobileCatsStripEl?.addEventListener('click', (event) => {
    if (event.target.closest('[data-mcat-open-sheet="true"]')) {
      openMobileCatSheet();
      return;
    }
    const chip = event.target.closest('[data-mcat-key]');
    if (chip) pickCategoryByKey(chip.dataset.mcatKey);
  });

  mobileCatSheetCloseBtn?.addEventListener('click', () => closeMobileCatSheet());
  mobileCatSheetEl?.addEventListener('vorta:sheet-dismiss', () => closeMobileCatSheet());
  mobileCatSheetEl?.addEventListener('click', (event) => {
    if (event.target === mobileCatSheetEl) {
      closeMobileCatSheet();
      return;
    }
    const item = event.target.closest('[data-sheet-cat-key]');
    if (item) {
      closeMobileCatSheet();
      pickCategoryByKey(item.dataset.sheetCatKey);
    }
  });
  mobileCatSheetSearchEl?.addEventListener('input', () => {
    paintMobileCatSheetList(mobileCatSheetSearchEl.value);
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

  const tvPreviewCtrl = createTvLivePreviewController({
    getProfile: () => activeProfile,
    getStageEl: () => tvDetailEl?.querySelector('#tv-preview-stage'),
    isAllowed: () => !destroyed && activeTab === 'channels' && document.body.classList.contains('tv-layout') && !ctx.player.isOpen && !ctx.isModalOpen()
  });

  function paintTvChannelHeader(heading, count) {
    lastTvHeading = heading || 'Canais';
    if (!document.body.classList.contains('tv-layout') || !tvChHeaderEl) return;
    tvChHeaderEl.innerHTML = buildTvChannelHeaderHtml(lastTvHeading, count);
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
    tvPreviewCtrl.schedule(item);
  }

  viewportEl.addEventListener('focusin', (event) => {
    const row = event.target.closest('[data-ch-index]');
    if (!row) return;
    const ch = currentChannels[Number(row.dataset.chIndex)];
    if (ch) paintTvChannelDetail(ch);
  });

  function paintProfileTab() {
    if (destroyed || activeTab !== 'profile') return;
    profileTabCtrl = renderProfileTab(
      profilePanelEl,
      createProfileTabOptions({
        getProfile: () => activeProfile,
        setProfile: (next) => {
          activeProfile = next;
        },
        getWgStatus: () => wgStatus,
        setWgStatus: (next) => {
          wgStatus = next;
        },
        getEpgCount: () => (epgMap ? epgMap.size : 0),
        getIsSyncingEpg: () => isBackgroundSyncing,
        ctx,
        recomputeMatches,
        repaintProfile: paintProfileTab,
        runEpgSync,
        openSportsPrefsModal,
        onCloseProfile: () => selectTab(prevNonProfileTab || 'home')
      })
    );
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
      onOpenMatchDetail: (match, sourceEl) => matchDetailCtrl.open(match, sourceEl),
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
        paintMatchesView();
      },
      onWatchMatch: (match) => openMatchWatch(match),
      onOpenMatchDetail: (match, sourceEl) => matchDetailCtrl.open(match, sourceEl),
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
    const resolved = await resolveMatchWatchPlaylist(match, (opts) => ctx.pickMatchChannel(opts));
    if (!resolved) return;
    openChannelDirect(resolved.best, resolved.playlist);
  }

  function openChannelDirect(channel, playlist = null) {
    if (!channel) return;
    tvPreviewCtrl.stop();
    const list = buildEnrichedChannelPlaylist(channel, playlist, allProfileChannels, currentChannels);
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

  async function toggleChannelFavorite(channel) {
    if (!channel) return;
    triggerHapticTap();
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
  }

  viewportEl.addEventListener('click', async (event) => {
    const rowEl = event.target.closest('[data-ch-index]');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.chIndex);
    const channel = currentChannels[idx];
    if (!channel) return;

    const chFavBtn = event.target.closest('[data-fav-btn="true"]');
    if (chFavBtn) {
      event.stopPropagation();
      triggerSpringPop(chFavBtn);
      await toggleChannelFavorite(channel);
      return;
    }

    if (isMobileChannelsMode() && selectedMobileChannelId !== channel.id) {
      selectedMobileChannelId = channel.id;
      paintMobileChannelHero(channel);
      vview.updateVisible(patchChannelElement);
    }

    openChannelDirect(channel, currentChannels);
  });

  vview = new VirtualChannelView(viewportEl, {
    renderListItem: (ch, idx) =>
      buildChannelListRowNode(ch, idx, {
        isFav: favoritesSet.has(ch.id),
        isPlaying: ch.id === playingChannelId,
        isSelected: isMobileChannelsMode() && ch.id === selectedMobileChannelId,
        epg: buildEpg(ch),
        starSvg: STAR_SVG,
        starOutlineSvg: STAR_OUTLINE_SVG
      }),
    renderGridCard: (ch, idx) =>
      buildChannelGridCardNode(ch, idx, {
        isFav: favoritesSet.has(ch.id),
        isPlaying: ch.id === playingChannelId,
        epg: buildEpg(ch),
        starSvg: STAR_SVG,
        starOutlineSvg: STAR_OUTLINE_SVG
      })
  });

  const epgTickInterval = setInterval(() => {
    const hasLiveGames = matchedGames.some((g) => g.isNow || g.artwork?.liveScore?.state === 'in');
    if (epgMap && epgMap.size > 0) {
      if (activeTab === 'channels') {
        vview.updateVisible(patchChannelElement);
        if (isMobileChannelsMode()) paintMobileChannelHero();
      } else if (activeTab === 'home') {
        paintHome();
      }
    }
    if (hasLiveGames || activeTab === 'games' || activeTab === 'home') {
      recomputeMatches({ forceScoreboard: hasLiveGames });
    }
  }, 60000);

  const unregisterFocus = focusManager.registerHandler(
    createChannelsDpadHandler({
      isBlocked: () => ctx.player.isOpen || ctx.isModalOpen(),
      isChannelsTab: () => activeTab === 'channels',
      getCurrentChannels: () => currentChannels,
      getVview: () => vview,
      isSidebarCollapsed: () => sidebarCollapsed,
      setSidebarCollapsed,
      catListEl,
      onToggleFavorite: (ch) => toggleChannelFavorite(ch),
      viewportEl
    })
  );

  async function runEpgSync({ silent = false } = {}) {
    if (!activeProfile.epgUrl) {
      if (!silent) {
        selectTab('profile');
        ctx.toast('Adiciona o link do Guia EPG no separador Perfil.');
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
      if (activeTab === 'channels') {
        vview.updateVisible(patchChannelElement);
        if (isMobileChannelsMode()) paintMobileChannelHero();
      }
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
      if (!destroyed && !silent) {
        ctx.setLoading(false);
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
    } catch (err) {
      logWarn('workspace', err);
    }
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
    renderMobileCatsStrip();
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

  function syncUrlState(tab = activeTab) {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const params = new URLSearchParams();
      params.set('tab', tab);
      if (tab === 'games' && activeMatchDayFilter && activeMatchDayFilter !== 'today') {
        params.set('day', activeMatchDayFilter);
      }
      if (tab === 'games' && activeMatchFilter && activeMatchFilter !== 'all') {
        params.set('mfilter', activeMatchFilter);
      }
      const nextHash = `#${params.toString()}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
    } catch {
      // Ignore restricted history APIs in embedded WebViews
    }
  }

  function readInitialUrlState() {
    if (typeof window === 'undefined') return {};
    try {
      const raw = String(window.location.hash || '').replace(/^#/, '');
      if (!raw || !raw.includes('=')) return {};
      const p = new URLSearchParams(raw);
      return { tab: p.get('tab') || '', day: p.get('day') || '', mfilter: p.get('mfilter') || '' };
    } catch {
      return {};
    }
  }

  async function selectTab(tab) {
    if (!['home', 'games', 'cinema', 'channels', 'search', 'profile'].includes(tab)) return;
    syncUrlState(tab);
    focusManager.clearFocusGroup();
    matchDetailCtrl.close();
    cinemaDetailCtrl.close();
    if (document.activeElement && !document.activeElement.closest('#app-nav')) {
      focusManager.saveTabFocus(activeTab, document.activeElement);
    }

    if (tab !== 'profile' && tab !== 'search') prevNonProfileTab = tab;
    activeTab = tab;
    ctx.setActiveNavTab(tab);

    const isChannels = tab === 'channels';
    if (!isChannels) tvPreviewCtrl.stop();
    const isTvLayout = document.body.classList.contains('tv-layout');
    workspaceEl.classList.toggle('workspace-full-width', !isChannels);
    sidebarEl.classList.toggle('hidden', !isChannels);
    if (isChannels && isTvLayout && sidebarCollapsed) {
      setSidebarCollapsed(false);
    }
    backdropEl.classList.toggle('hidden', !isChannels || sidebarCollapsed || window.innerWidth >= 860 || isTvLayout);

    homePanelEl.classList.toggle('hidden', tab !== 'home');
    if (tab !== 'home') stopHomeAutoRotate(homePanelEl);
    matchesPanelEl.classList.toggle('hidden', tab !== 'games');
    cinemaPanelEl.classList.toggle('hidden', tab !== 'cinema');
    mobileHeroEl.classList.add('hidden');
    mobileToolbarEl.classList.toggle('hidden', !(isChannels && !isTvLayout));
    viewportEl.classList.toggle('hidden', !isChannels);
    tvChHeaderEl.classList.toggle('hidden', !(isChannels && isTvLayout));
    tvDetailEl.classList.toggle('hidden', !(isChannels && isTvLayout));
    searchPanelEl.classList.toggle('hidden', tab !== 'search');
    profilePanelEl.classList.toggle('hidden', tab !== 'profile');
    const activePanelMap = { home: homePanelEl, games: matchesPanelEl, cinema: cinemaPanelEl, search: searchPanelEl, profile: profilePanelEl, channels: viewportEl };
    triggerTabReveal(activePanelMap[tab]);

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
      ctx.setNavScrolled?.(matchesPanelEl.scrollTop > 16);
      if (matchedGames.length === 0) isLoadingGames = true;
      paintMatchesView();
      await recomputeMatches();
      if (isTvLayout && !destroyed && activeTab === 'games') {
        focusManager.restoreTabFocus(
          'games',
          '#ws-matches-panel .match-row-main[data-focusable="true"], #ws-matches-panel .match-comp-head[data-focusable="true"], #ws-matches-panel [data-focusable="true"]'
        );
      }
    } else if (tab === 'cinema') {
      ctx.setHeaderContext('');
      await cinemaCtrl.load(activeProfile);
      ctx.setNavScrolled?.(cinemaPanelEl.scrollTop > 16);
      if (isTvLayout && !destroyed && activeTab === 'cinema') {
        focusManager.restoreTabFocus('cinema', '#ws-cinema-panel [data-focus-group="true"], #ws-cinema-panel [data-focusable="true"]');
      }
    } else if (tab === 'search') {
      ctx.setHeaderContext('Pesquisa');
      await ensureAllChannelsLoaded();
      const searchCtrl = renderSearchTab(searchPanelEl, {
        allChannels: allProfileChannels,
        matches: matchedGames,
        epgMap,
        profile: activeProfile,
        onWatchChannel: (ch, list) => openChannelDirect(ch, list),
        onOpenMatchDetail: (match, sourceEl) => matchDetailCtrl.open(match, sourceEl),
        onSearchCinema: async (q) => {
          await selectTab('cinema');
          cinemaCtrl.search(q);
        }
      });
      setTimeout(() => searchCtrl.focusInput({ isMobile: !isTvLayout }), 40);
    } else if (tab === 'profile') {
      ctx.setHeaderContext('');
      ctx.setNavScrolled?.(profilePanelEl.scrollTop > 16);
      paintProfileTab();
      if (isTvLayout && !destroyed && activeTab === 'profile') {
        focusManager.restoreTabFocus('profile', '#ws-profile-panel .row[data-focusable="true"], #ws-profile-panel [data-focusable="true"]');
      }
    } else {
      const heading = activeCategoryObj?.name || (activeCategoryKey === '__favs__' ? 'Favoritos' : activeCategoryKey === '__recent__' ? 'Recentes' : 'Canais');
      ctx.setHeaderContext(heading);
      await ensureChannelsTabInitialized();
      ctx.setNavScrolled?.(viewportEl.scrollTop > 16);
      if (isTvLayout) {
        paintTvChannelHeader(heading, currentChannels.length);
        paintTvChannelDetail(focusedChannelForDetail || currentChannels[0] || null);
        if (!destroyed && activeTab === 'channels') focusManager.restoreTabFocus('channels', '#ws-vview-viewport [data-ch-main="true"], #ws-cat-list .menu-item.active, #ws-cat-list .menu-item');
      } else {
        paintMobileChannelHero();
      }
    }
  }

  function renderCategoriesSidebar() {
    catListEl.innerHTML = buildCategoriesSidebarHtml(allCategories, {
      starOutlineSvg: STAR_OUTLINE_SVG,
      clockSvg: CLOCK_SVG
    });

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
    onMobileShortcut: async (key) => {
      if (key === 'series') {
        cinemaCtrl.setFilter('series');
        await selectTab('cinema');
        ctx.setActiveMobileShortcut?.('series');
      } else if (key === 'cinema') {
        cinemaCtrl.setFilter('movie');
        await selectTab('cinema');
        ctx.setActiveMobileShortcut?.('cinema');
      } else if (['home', 'games', 'channels'].includes(key)) {
        await selectTab(key);
      }
    },
    onToggleSidebar: () => {
      setSidebarCollapsed(!sidebarCollapsed);
      if (!sidebarCollapsed) {
        const activeBtn = catListEl.querySelector('.menu-item.active') || catListEl.querySelector('.menu-item');
        if (activeBtn) activeBtn.focus();
      }
    }
  });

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
  renderMobileCatsStrip();

  const initUrl = readInitialUrlState();
  if (initUrl.day) { activeMatchDayFilter = initUrl.day; userPickedDayManually = true; }
  if (initUrl.mfilter) activeMatchFilter = initUrl.mfilter;
  if (['games', 'cinema', 'channels', 'search', 'profile'].includes(initUrl.tab)) {
    await selectTab(initUrl.tab);
  } else {
    ctx.setHeaderContext('');
    paintHome();
    syncUrlState('home');
    if (document.body.classList.contains('tv-layout')) {
      focusManager.restoreTabFocus('home', '#ws-home-panel [data-focusable="true"], #ws-home-panel [data-focus-group="true"]');
    }
  }
  getNativeWireGuardStatus()
    .then((st) => {
      wgStatus = st;
    })
    .catch((err) => logWarn('workspace.wgStatus', err));
  recomputeMatches();

  (async () => {
    try {
      const loadedEpg = await loadProfileEpgMap(activeProfile.id);
      if (destroyed) return;
      epgMap = loadedEpg;
      epgLoadedFromDb = true;
      if (activeTab === 'channels') {
        vview.updateVisible(patchChannelElement);
        if (isMobileChannelsMode()) paintMobileChannelHero();
      } else if (activeTab === 'home') {
        paintHome();
      }
      if (latestEspnEvents.length > 0) {
        rebuildMatchesSync();
      }
    } catch (err) {
      logWarn('workspace', err);
    }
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
    isSidebarOpenMobile: () =>
      activeTab === 'channels' &&
      window.innerWidth < 860 &&
      (!sidebarCollapsed || Boolean(mobileCatSheetEl && !mobileCatSheetEl.classList.contains('hidden'))),
    closeSidebar: () => {
      if (!closeMobileCatSheet()) setSidebarCollapsed(true);
    },
    cleanup: () => {
      destroyed = true;
      tvPreviewCtrl.stop();
      stopHomeAutoRotate(homePanelEl);
      unbindHomeParallax();
      unbindCinemaParallax();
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

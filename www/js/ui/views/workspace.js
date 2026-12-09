import { escapeHtml } from '../../core/utils.js';
/**
 * Workspace Unificado VORTA (v2.23.0 — Sistema Minimalista)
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
import { didLastScheduleFetchFail, fetchEspnSchedule, fetchStadiumPhotosForMatches, getCachedEspnSchedule } from '../../providers/sports-artwork.js';
import { renderHomeView } from './home.js';
import { renderProfileTab } from './profile-tab.js';
import { renderSearchTab } from './search-tab.js';
import { renderMatchesSection } from './matches.js';
import { createMatchDetailController } from './match-detail.js';
import { createCinemaController } from './cinema.js';
import { createCinemaDetailController } from './cinema-detail.js';
import { VirtualChannelView } from '../virtual-channels.js';
import { focusManager } from '../../core/focus.js';
import { logWarn } from '../../core/logger.js';
import { VORTA_THEMES, applyTheme } from '../../core/themes.js';

const STAR_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const STAR_OUTLINE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const CLOCK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`;
const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const FILTER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 5 21 5 14 13 14 19 10 21 10 13 3 5"/></svg>`;
const SEARCH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><line x1="16" y1="16" x2="20.5" y2="20.5"/></svg>`;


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
  let profileTabCtrl = null; // 'home' | 'games' | 'channels'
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

  function cleanChTitle(name) {
    return String(name || '')
      .replace(/^(?:PT|POR|PORTUGAL)\s*[:|\-]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim() || String(name || 'Canal');
  }

  function paintMobileChannelHero(ch = null) {
    if (!mobileHeroEl) return;
    const target =
      ch ||
      currentChannels.find((c) => c.id === selectedMobileChannelId) ||
      currentChannels.find((c) => c.id === playingChannelId) ||
      currentChannels[0] ||
      null;

    if (!target) {
      selectedMobileChannelId = null;
      mobileHeroEl.innerHTML = `
        <div class="mch-stage-empty">
          <img decoding="async" src="assets/vorta-logo.webp" alt="VORTA" class="mch-empty-logo" />
          <span>Seleciona um canal abaixo</span>
        </div>
      `;
      return;
    }

    selectedMobileChannelId = target.id;
    const epg = buildEpg(target);
    const isFav = favoritesSet.has(target.id);
    const cleanName = cleanChTitle(target.name);
    const initials = escapeHtml(cleanName.slice(0, 3).toUpperCase());
    const progNow = epg?.current?.title || 'Emissão em direto';
    const timeRange = epg?.current?.timeRange || '';
    const progNext = epg?.next ? `A seguir ${epg.next.time} · ${epg.next.title}` : '';

    mobileHeroEl.innerHTML = `
      <div class="mch-stage-card">
        <div class="mch-stage-bg" aria-hidden="true"></div>

        <div class="mch-stage-top">
          <span class="meta-live"><span class="live-dot"></span>Em direto</span>
          <button type="button" class="icon-btn${isFav ? ' is-active' : ''}" data-mch-fav="true" aria-label="Favorito">
            ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
          </button>
        </div>

        <div class="mch-stage-center">
          <div class="mch-hero-logo-box">
            ${
              target.logo
                ? `<img decoding="async" src="${escapeHtml(target.logo)}" alt="${escapeHtml(cleanName)}" referrerpolicy="no-referrer"
                        data-img-fallback="next" />
                   <span class="mch-logo-fallback" style="display:none">${initials}</span>`
                : `<span class="mch-logo-fallback">${initials}</span>`
            }
          </div>
          <button type="button" class="btn btn-primary btn-compact btn-pill">
            ${PLAY_SVG}<span>Ver em direto</span>
          </button>
        </div>

        <div class="mch-stage-bottom">
          <div class="mch-stage-titles">
            <div class="mch-stage-ch-name">${escapeHtml(cleanName)}${timeRange ? ` <span class="mch-stage-time">· ${escapeHtml(timeRange)}</span>` : ''}</div>
            <div class="mch-stage-prog">${escapeHtml(progNow)}</div>
            ${progNext ? `<div class="mch-stage-next">${escapeHtml(progNext)}</div>` : ''}
          </div>
          <div class="mch-stage-progress${epg?.current ? '' : ' hidden'}">
            <div class="mch-stage-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div>
          </div>
        </div>
      </div>
    `;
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
    const isFav = favoritesSet.has(ch.id);
    const isPlaying = ch.id === playingChannelId;
    const isSelected = isMobileChannelsMode() && ch.id === selectedMobileChannelId;
    const epg = buildEpg(ch);

    btn.classList.toggle('is-playing', isPlaying);
    btn.classList.toggle('is-selected', isSelected);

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

    const cleanName = cleanChTitle(ch.name);
    const progEl = btn.querySelector('.ch-prog-title');
    if (progEl) {
      progEl.textContent = epg?.current?.title || epg?.next?.title || cleanName;
    }

    const subEl = btn.querySelector('.ch-sub-meta');
    if (subEl) {
      const subText = epg?.current
        ? `${cleanName} · ${epg.current.timeRange}`
        : epg?.next
        ? `${cleanName} · ${epg.next.time}`
        : 'Emissão em direto';
      subEl.textContent = subText;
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

    const inlineTrack = btn.querySelector('.ch-inline-epg-track');
    const inlineFill = btn.querySelector('.ch-inline-epg-fill');
    if (inlineTrack && inlineFill) {
      if (epg?.current) {
        inlineTrack.classList.remove('hidden');
        inlineFill.style.width = `${epg.current.progressPct}%`;
      } else {
        inlineTrack.classList.add('hidden');
      }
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


  function paintTvChannelHeader(heading, count) {
    if (!document.body.classList.contains('tv-layout') || !tvChHeaderEl) return;
    const title = heading || 'Canais';
    const countLabel = `${count} ${count === 1 ? 'canal' : 'canais'}`;
    tvChHeaderEl.innerHTML = `
      <div class="tv-ch-header-left">
        <h2 class="tv-ch-header-title">${escapeHtml(title)}</h2>
        <span class="section-count">${escapeHtml(countLabel)}</span>
      </div>
      <div class="tv-ch-header-hints">
        <button type="button" id="btn-tv-open-search" class="btn btn-secondary btn-compact" data-focusable="true">Pesquisar</button>
        <span><strong>◀</strong> Categorias</span>
        <span><strong>OK</strong> Abrir canal</span>
      </div>
    `;
  }

  function paintTvChannelDetail(ch) {
    if (!document.body.classList.contains('tv-layout') || !tvDetailEl) return;
    focusedChannelForDetail = ch || currentChannels[0] || null;
    if (!focusedChannelForDetail) {
      tvDetailEl.innerHTML = '<div class="tv-epg-bar-empty">Seleciona um canal para ver o guia EPG.</div>';
      return;
    }

    const item = focusedChannelForDetail;
    const shiftHours = activeProfile.preferences?.epgShiftHours || 0;
    const epg = getEpgNowNext(epgMap, item.tvgKey, shiftHours, Date.now());
    const isFav = favoritesSet.has(item.id);
    const cleanName = cleanChTitle(item.name);
    const nowTitle = epg?.current?.title || 'Emissão em direto';
    const nowTime = epg?.current?.timeRange || '';
    const nextText = epg?.next ? `${epg.next.time} · ${epg.next.title}` : 'Sem informação seguinte';

    tvDetailEl.innerHTML = `
      <div class="tv-epg-bar-left">
        <span class="tv-epg-live-pill"><span class="live-dot"></span>A DAR</span>
        <span class="tv-epg-ch-name">${escapeHtml(cleanName)}</span>
        ${nowTime ? `<span class="tv-epg-time-range">${escapeHtml(nowTime)}</span>` : ''}
      </div>

      <div class="tv-epg-bar-next">
        <span class="tv-epg-next-label">A SEGUIR</span>
        <span class="tv-epg-next-title">${escapeHtml(nextText)}</span>
      </div>

      <div class="tv-epg-bar-right">
        ${isFav ? '<span class="tv-epg-fav-badge">★ Favorito</span>' : ''}
        <span class="tv-epg-ok-pill">OK · Ver</span>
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
    profileTabCtrl = renderProfileTab(profilePanelEl, {
      profile: activeProfile,
      epgCount: epgMap ? epgMap.size : 0,
      isSyncingEpg: isBackgroundSyncing,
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
      filter: matchesFilter,
      dayFilter: matchesDayFilter,
      onFilterChange: (nextFilter) => {
        matchesFilter = nextFilter;
        paintMatchesView();
      },
      onDayFilterChange: (nextDay) => {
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
      if (matchedGames.length > 0) {
        fetchStadiumPhotosForMatches(matchedGames, () => {
          if (!destroyed && activeTab === 'games') paintMatchesView();
        }, 28);
      }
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

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ch-list-row${isPlaying ? ' is-playing' : ''}${isSelected ? ' is-selected' : ''}`;
      btn.dataset.focusable = 'true';
      btn.dataset.chIndex = String(idx);

      const primaryTitle = epg?.current?.title || epg?.next?.title || cleanName;
      const subText = epg?.current
        ? `${cleanName} · ${epg.current.timeRange}`
        : epg?.next
        ? `${cleanName} · ${epg.next.time}`
        : 'Emissão em direto';

      btn.innerHTML = `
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
        <span class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" title="Favorito">
          ${isFav ? STAR_SVG : STAR_OUTLINE_SVG}
        </span>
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
                ? `<img decoding="async" src="${escapeHtml(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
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
        focusManager.restoreTabFocus('games', '#ws-matches-panel .match-glass-card[data-focus-group="true"], #ws-matches-panel [data-focus-group="true"]');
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
      cinemaDetailCtrl.destroy();
      cinemaCtrl.destroy();
      ctx.setLiveGamesIndicator(false);
      ctx.unbindWorkspaceHeader();
      if (vview) vview.destroy();
    }
  };
}

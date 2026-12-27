import { CHECK_SVG, PLAY_SVG, PLUS_SVG, SEARCH_SVG, clampPct, escapeHtml, sanitizeMediaUrl } from '../../core/utils.js';
import { getCinemaStates, toggleCinemaWatchlist } from '../../core/db.js';
import { CinemaEngine } from '../../providers/cinema-engine.js';
import { applyCinemaAmbientGlow, observeScrollReveals, triggerSpringPop } from '../motion.js';

const CIN_HERO_AUTO_MS = 7500;

export function resolveCinemaHeroItems(catalog, activeFilter = 'all', focusedItem = null, maxItems = 5) {
  const wantType = activeFilter === 'series' ? 'series' : activeFilter === 'movie' || activeFilter === 'all' ? 'movie' : '';
  if (focusedItem && focusedItem.title && (activeFilter === 'all' || !wantType || focusedItem.type === wantType)) {
    return [focusedItem];
  }
  const heroList = Array.isArray(catalog?.hero) ? catalog.hero : [];
  const rowItems = Array.isArray(catalog?.rows) ? catalog.rows.flatMap((r) => r?.items || []) : [];
  const seen = new Set();
  const picked = [];

  const pushPool = (list) => {
    for (let i = 0; i < list.length && picked.length < maxItems; i++) {
      const it = list[i];
      if (!it || (!it.backdrop && !it.poster)) continue;
      if (wantType && it.type !== wantType) continue;
      const k = `${it.type}:${it.tmdbId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      picked.push(it);
    }
  };

  pushPool(heroList);
  if (picked.length < maxItems) pushPool(rowItems);
  if (picked.length === 0) {
    const fallback = heroList[0] || rowItems[0];
    if (fallback) picked.push(fallback);
  }
  return picked;
}

export function resolveCinemaHeroItem(catalog, activeFilter = 'all', focusedItem = null) {
  return resolveCinemaHeroItems(catalog, activeFilter, focusedItem, 1)[0] || null;
}

export function createCinemaController(panelEl, { onOpenDetail, toast }) {
  let activeProfile = null;
  let engine = null;
  let catalog = { configured: true, hero: [], rows: [] };
  let userStates = [];
  let activeFilter = 'all';
  let searchQuery = '';
  let searchResults = [];
  let isLoading = false;
  let searchTimer = null;
  let heroFocusTimer = null;
  let heroAutoTimer = null;
  let activeHeroIdx = 0;
  let focusedHeroKey = '';
  let loadToken = 0;
  let shellMode = '';

  function stopHeroAutoRotate() {
    if (heroAutoTimer) {
      clearTimeout(heroAutoTimer);
      heroAutoTimer = null;
    }
  }

  function scheduleHeroAutoRotate(slideCount) {
    stopHeroAutoRotate();
    if (slideCount <= 1 || document.body.classList.contains('tv-layout')) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    heroAutoTimer = setTimeout(() => {
      heroAutoTimer = null;
      if (!panelEl.isConnected || panelEl.classList.contains('hidden')) return;
      const hasOverlay = Boolean(
        document.querySelector('#player-overlay:not(.hidden), #ws-cinema-detail:not(.hidden), .modal-scrim:not(.hidden)')
      );
      if (!document.hidden && !hasOverlay && !searchQuery.trim() && panelEl.scrollTop < 120) {
        goToCinemaHeroSlide(activeHeroIdx + 1);
      }
      scheduleHeroAutoRotate(slideCount);
    }, CIN_HERO_AUTO_MS);
  }

  function syncCinemaHeroSlide(nextIdx) {
    const track = panelEl.querySelector('#cin-hero-track');
    if (!track) return;
    const slides = track.querySelectorAll('[data-cin-hero-slide]');
    if (!slides.length) return;
    const safeIdx = ((nextIdx % slides.length) + slides.length) % slides.length;
    activeHeroIdx = safeIdx;
    slides.forEach((s, idx) => s.classList.toggle('is-active-slide', idx === safeIdx));
    panelEl.querySelectorAll('[data-cin-hero-dot]').forEach((d, idx) => {
      d.classList.toggle('active', idx === safeIdx);
      d.setAttribute('aria-current', idx === safeIdx ? 'true' : 'false');
    });
    const activeSlideEl = slides[safeIdx];
    const openKey = activeSlideEl?.querySelector('[data-cin-open]')?.dataset?.cinOpen;
    if (openKey) applyCinemaAmbientGlow(panelEl, findItemByKey(openKey));
  }

  function goToCinemaHeroSlide(nextIdx) {
    const track = panelEl.querySelector('#cin-hero-track');
    if (!track || !track.clientWidth) return;
    const slides = track.querySelectorAll('[data-cin-hero-slide]');
    if (!slides.length) return;
    const targetIdx = ((nextIdx % slides.length) + slides.length) % slides.length;
    syncCinemaHeroSlide(targetIdx);
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: targetIdx * track.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function buildWatchlistSet() {
    const set = new Set();
    for (const st of userStates) {
      if (st.inWatchlist) set.add(`${st.type}:${st.tmdbId}`);
    }
    return set;
  }

  function buildContinueItems() {
    return userStates
      .filter((st) => !st.completed && st.positionMs > 15000 && st.snapshot)
      .filter((st) => activeFilter === 'all' || activeFilter === 'watchlist' || st.type === activeFilter)
      .sort((a, b) => (b.lastWatchedTs || 0) - (a.lastWatchedTs || 0))
      .slice(0, 15)
      .map((st) => ({
        ...st.snapshot,
        progressPct: st.progressPct || 0,
        resumeSeason: st.season || null,
        resumeEpisode: st.episode || null
      }));
  }

  function buildWatchlistItems() {
    return userStates
      .filter((st) => st.inWatchlist && st.snapshot)
      .filter((st) => activeFilter === 'all' || activeFilter === 'watchlist' || st.type === activeFilter)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((st) => st.snapshot);
  }

  function renderContinueCard(item) {
    const epTag =
      item.resumeSeason && item.resumeEpisode
        ? `T${item.resumeSeason}:E${item.resumeEpisode}`
        : item.year;
    const safeBackdrop = sanitizeMediaUrl(item.backdrop);
    const safePoster = sanitizeMediaUrl(item.poster);
    const safeArt = safeBackdrop || safePoster;
    const fallbackAttrs =
      safeBackdrop && safePoster && safeBackdrop !== safePoster
        ? `data-img-fallback="cascade" data-fallback-src="${escapeHtml(safePoster)}"`
        : 'data-img-fallback="next"';
    const openKey = `${escapeHtml(item.type)}:${escapeHtml(item.tmdbId)}`;

    return `
      <button type="button" class="cin-poster-card cin-continue-card" data-cin-open="${openKey}" data-focusable="true">
        <span class="cin-poster-media cin-continue-media">
          ${
            safeArt
              ? `<img decoding="async" src="${escapeHtml(safeArt)}" alt="${escapeHtml(item.title)}" loading="lazy" referrerpolicy="no-referrer" ${fallbackAttrs} />
                 <span class="cin-poster-fallback" style="display:none">${escapeHtml(item.title)}</span>`
              : `<span class="cin-poster-fallback">${escapeHtml(item.title)}</span>`
          }
          ${
            item.progressPct > 0
              ? `<span class="cin-card-progress"><span class="cin-card-progress-fill" style="width:${clampPct(item.progressPct)}%"></span></span>`
              : ''
          }
        </span>
        <span class="cin-poster-title">${escapeHtml(item.title)}</span>
        ${epTag ? `<span class="cin-poster-sub">${escapeHtml(epTag)}</span>` : ''}
      </button>
    `;
  }

  function renderPosterCard(item, { showProgress = false } = {}) {
    if (showProgress) return renderContinueCard(item);
    const badgeType = item.type === 'series' ? 'SÉRIE' : 'FILME';
    const epTag = item.year;

    const safePoster = sanitizeMediaUrl(item.poster);
    const openKey = `${escapeHtml(item.type)}:${escapeHtml(item.tmdbId)}`;
    return `
      <button type="button" class="cin-poster-card" data-cin-open="${openKey}" data-focusable="true">
        <span class="cin-poster-media">
          ${
            safePoster
              ? `<img decoding="async" src="${escapeHtml(safePoster)}" alt="${escapeHtml(item.title)}" loading="lazy" data-img-fallback="next" />
                 <span class="cin-poster-fallback" style="display:none">${escapeHtml(item.title)}</span>`
              : `<span class="cin-poster-fallback">${escapeHtml(item.title)}</span>`
          }
          <span class="cin-poster-badges">
            ${item.rating ? `<span class="cin-rate-badge">★ ${escapeHtml(item.rating)}</span>` : ''}
            ${activeFilter === 'movie' || activeFilter === 'series' ? '' : `<span class="cin-type-badge">${badgeType}</span>`}
          </span>
        </span>
        <span class="cin-poster-title">${escapeHtml(item.title)}</span>
        ${epTag ? `<span class="cin-poster-sub">${escapeHtml(epTag)}</span>` : ''}
      </button>
    `;
  }

  function renderRail(title, items, opts = {}) {
    if (!items || items.length === 0) return '';
    const trackCls = opts.showProgress ? 'cin-rail-track cin-continue-track' : 'cin-rail-track';
    return `
      <section class="cin-rail">
        <div class="cin-rail-head">
          <h3 class="home-rail-title">${escapeHtml(title)}</h3>
          <span class="section-count">${items.length}</span>
        </div>
        <div class="${trackCls}">
          ${items.map((it) => renderPosterCard(it, opts)).join('')}
        </div>
      </section>
    `;
  }

  function getSearchPlaceholder() {
    if (activeFilter === 'movie') return 'Pesquisar filmes...';
    if (activeFilter === 'series') return 'Pesquisar séries...';
    return 'Pesquisar filmes ou séries...';
  }

  function mountCatalogShell() {
    if (shellMode === 'catalog' && panelEl.querySelector('#cin-search-input')) return;
    shellMode = 'catalog';

    panelEl.innerHTML = `
      <div class="cin-stage">
        <div id="cin-hero-slot"></div>

        <div class="cin-rails-body">
          <div class="cin-toolbar">
            <div class="field-box cin-search-box">
              ${SEARCH_SVG}
              <input id="cin-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="${getSearchPlaceholder()}" autocomplete="off" data-focusable="true" />
              <button id="cin-search-clear" type="button" class="icon-btn ${searchQuery ? '' : 'hidden'}" data-tv-skip="true" aria-label="Limpar">
                <svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>
              </button>
            </div>
          </div>

          <div id="cin-body-slot"></div>
        </div>
      </div>
    `;

    const inputEl = panelEl.querySelector('#cin-search-input');
    const clearBtn = panelEl.querySelector('#cin-search-clear');
    if (inputEl) {
      inputEl.addEventListener('input', () => {
        clearBtn?.classList.toggle('hidden', !inputEl.value);
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => runSearch(inputEl.value), 260);
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        clearTimeout(searchTimer);
        if (inputEl) inputEl.value = '';
        runSearch('');
        inputEl?.focus();
      });
    }
  }

  function captureCinemaFocus() {
    const active = document.activeElement;
    if (!active || !panelEl.contains(active)) return null;
    if (active.id === 'cin-search-input') return { sel: '#cin-search-input' };
    if (active.dataset.cinWatchlist) return { sel: `[data-cin-watchlist="${CSS.escape(active.dataset.cinWatchlist)}"]` };
    if (active.dataset.cinOpen && active.closest('#cin-hero-slot')) return { sel: `#cin-hero-slot [data-cin-open="${CSS.escape(active.dataset.cinOpen)}"]` };
    if (active.dataset.cinOpen) return { sel: `#cin-body-slot [data-cin-open="${CSS.escape(active.dataset.cinOpen)}"]` };
    if (active.dataset.cinAction) return { sel: `[data-cin-action="${CSS.escape(active.dataset.cinAction)}"]` };
    return null;
  }

  function restoreCinemaFocus(snap) {
    if (!snap?.sel) return;
    const target = panelEl.querySelector(snap.sel);
    if (target && target.isConnected && !target.closest('.hidden') && document.activeElement !== target) {
      target.focus({ preventScroll: true });
    }
  }

  function patchContent() {
    if (!activeProfile) return;
    const focusSnap = captureCinemaFocus();

    mountCatalogShell();

    const watchlistSet = buildWatchlistSet();
    const focusedItem = focusedHeroKey ? findItemByKey(focusedHeroKey) : null;
    const maxHeroSlides = document.body.classList.contains('tv-layout') ? 1 : 5;
    const heroItems = resolveCinemaHeroItems(catalog, activeFilter, focusedItem, maxHeroSlides);
    const continueItems = buildContinueItems();
    const watchlistItems = buildWatchlistItems();
    const trimmedQuery = searchQuery.trim();

    renderHeroSlot(trimmedQuery ? [] : heroItems, watchlistSet);

    const inputEl = panelEl.querySelector('#cin-search-input');
    if (inputEl) {
      inputEl.placeholder = getSearchPlaceholder();
      if (document.activeElement !== inputEl && inputEl.value !== searchQuery) {
        inputEl.value = searchQuery;
      }
    }
    const clearBtn = panelEl.querySelector('#cin-search-clear');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !searchQuery);
    }

    let bodyContent = '';
    if (isLoading && (!catalog.rows || catalog.rows.length === 0)) {
      const skelCards = Array.from({ length: 5 }, () => '<span class="cin-skel-poster vorta-shimmer"></span>').join('');
      bodyContent = `
        <div class="cin-skel-stack" aria-busy="true" aria-label="A carregar catálogo">
          <div class="cin-skel-hero vorta-shimmer"></div>
          <div class="cin-skel-rail"><span class="cin-skel-title vorta-shimmer"></span><div class="cin-skel-row">${skelCards}</div></div>
          <div class="cin-skel-rail"><span class="cin-skel-title vorta-shimmer"></span><div class="cin-skel-row">${skelCards}</div></div>
        </div>
      `;
    } else if (trimmedQuery) {
      bodyContent = searchResults.length
        ? `
          <div class="cin-rail-head">
            <h3 class="home-rail-title">Resultados para "${escapeHtml(trimmedQuery)}"</h3>
            <span class="section-count">${searchResults.length}</span>
          </div>
          <div class="cin-search-grid">
            ${searchResults.map((it) => renderPosterCard(it)).join('')}
          </div>
        `
        : `<div class="empty-state">Sem resultados para "${escapeHtml(trimmedQuery)}".</div>`;
    } else if (activeFilter === 'watchlist') {
      bodyContent = watchlistItems.length
        ? `<div class="cin-search-grid">${watchlistItems.map((it) => renderPosterCard(it)).join('')}</div>`
        : `<div class="empty-state">A tua lista está vazia. Adiciona filmes ou séries para os encontrares aqui.</div>`;
    } else {
      const heroDedupKeys = new Set(heroItems.map((it) => `${it.type}:${it.tmdbId}`));
      const filteredRows = (catalog.rows || [])
        .map((row) => ({
          ...row,
          items:
            activeFilter === 'all'
              ? row.items
              : row.items.filter((it) => it.type === activeFilter)
        }))
        .filter((r) => r.items.length > 0)
        .map((row, visibleIdx) =>
          visibleIdx === 0 && heroDedupKeys.size > 0
            ? { ...row, items: row.items.filter((it) => !heroDedupKeys.has(`${it.type}:${it.tmdbId}`)) }
            : row
        )
        .filter((r) => r.items.length > 0);

      bodyContent = `
        ${renderRail('Continuar a Ver', continueItems, { showProgress: true })}
        ${filteredRows.map((r) => renderRail(r.title, r.items)).join('')}
        ${renderRail('A Minha Lista', watchlistItems)}
      `;
    }

    const bodySlot = panelEl.querySelector('#cin-body-slot');
    if (bodySlot) {
      bodySlot.innerHTML = bodyContent;
      observeScrollReveals(panelEl, '.cin-rail');
    }
    restoreCinemaFocus(focusSnap);
  }

  function findItemByKey(key) {
    const raw = String(key || '');
    const sepIdx = raw.indexOf(':');
    const type = sepIdx >= 0 ? raw.slice(0, sepIdx) : 'movie';
    const idStr = sepIdx >= 0 ? raw.slice(sepIdx + 1) : '';
    const parsedId = /^\d+$/.test(idStr) ? Number(idStr) : idStr;
    const allPools = [
      ...(catalog.hero || []),
      ...((catalog.rows || []).flatMap((r) => r.items)),
      ...searchResults,
      ...buildContinueItems(),
      ...buildWatchlistItems()
    ];
    return allPools.find((i) => i.type === type && String(i.tmdbId) === idStr) || { type, tmdbId: parsedId, title: '' };
  }

  async function runSearch(q) {
    searchQuery = String(q || '');
    if (!searchQuery.trim()) {
      searchResults = [];
      patchContent();
      return;
    }
    const token = ++loadToken;
    try {
      const f = activeFilter === 'movie' || activeFilter === 'series' ? activeFilter : 'all';
      const found = await engine.searchCatalog(searchQuery, f);
      if (token !== loadToken) return;
      searchResults = found;
      patchContent();
    } catch (err) {
      toast?.(`Erro na pesquisa: ${err.message || err}`);
    }
  }

  function buildHeroSlideHtml(heroItem, idx, watchlistSet, isActive) {
    const inList = watchlistSet.has(`${heroItem.type}:${heroItem.tmdbId}`);
    const safeBackdropBg = sanitizeMediaUrl(heroItem.backdrop);
    const safePosterBg = sanitizeMediaUrl(heroItem.poster);
    const safeHeroBg = safeBackdropBg || safePosterBg;
    const isPosterFallback = !safeBackdropBg && Boolean(safePosterBg);
    const heroFallbackAttrs =
      safeBackdropBg && safePosterBg && safeBackdropBg !== safePosterBg
        ? `data-img-fallback="cascade" data-fallback-src="${escapeHtml(safePosterBg)}"`
        : 'data-img-fallback="remove"';
    const heroKey = `${escapeHtml(heroItem.type)}:${escapeHtml(heroItem.tmdbId)}`;
    const metaTags = [
      heroItem.type === 'series' ? 'Série' : 'Filme',
      heroItem.year ? escapeHtml(heroItem.year) : '',
      heroItem.rating ? `<span class="cin-hero-star">★ ${escapeHtml(heroItem.rating)}</span>` : ''
    ].filter(Boolean);

    return `
      <header class="cin-hero${isPosterFallback ? ' is-poster-art' : ''}${isActive ? ' is-active-slide' : ''}" data-cin-hero-slide="${idx}">
        <div class="cin-hero-bg" aria-hidden="true">
          ${safeHeroBg ? `<img decoding="async" src="${escapeHtml(safeHeroBg)}" alt="" referrerpolicy="no-referrer" ${heroFallbackAttrs} />` : ''}
          <div class="cin-hero-vignette"></div>
        </div>
        <div class="cin-hero-content">
          <h1 class="cin-hero-title">${escapeHtml(heroItem.title)}</h1>
          <div class="cin-hero-meta">
            <span>${metaTags.join(' · ')}</span>
          </div>
          ${heroItem.overview ? `<p class="cin-hero-overview">${escapeHtml(heroItem.overview)}</p>` : ''}
          <div class="cin-hero-actions">
            <button type="button" class="btn btn-primary btn-pill cin-hero-btn cin-hero-play-btn" data-cin-open="${heroKey}" data-focusable="true">
              ${PLAY_SVG}<span>Ver</span>
            </button>
            <button type="button" class="icon-btn cin-hero-wl-btn${inList ? ' is-saved' : ''}" aria-pressed="${inList ? 'true' : 'false'}" aria-label="${inList ? 'Remover da minha lista' : 'Adicionar à minha lista'}" title="${inList ? 'Na lista' : 'Minha lista'}" data-cin-watchlist="${heroKey}" data-focusable="true">
              ${inList ? CHECK_SVG : PLUS_SVG}
            </button>
          </div>
        </div>
      </header>
    `;
  }

  function renderHeroSlot(heroItemsInput, watchlistSet = buildWatchlistSet()) {
    const heroSlot = panelEl.querySelector('#cin-hero-slot');
    if (!heroSlot) return;
    const items = Array.isArray(heroItemsInput) ? heroItemsInput.filter(Boolean) : heroItemsInput ? [heroItemsInput] : [];
    stopHeroAutoRotate();
    if (items.length === 0) {
      activeHeroIdx = 0;
      applyCinemaAmbientGlow(panelEl, null);
      heroSlot.replaceChildren();
      return;
    }
    if (activeHeroIdx >= items.length) activeHeroIdx = 0;
    applyCinemaAmbientGlow(panelEl, items[activeHeroIdx]);

    const showDots = items.length > 1 && !document.body.classList.contains('tv-layout');
    const dotsHtml = showDots
      ? `<div class="cin-hero-dots" id="cin-hero-dots" data-tv-skip="true">
           ${items
             .map(
               (_it, idx) =>
                 `<button type="button" class="cin-hero-dot${idx === activeHeroIdx ? ' active' : ''}" data-cin-hero-dot="${idx}" data-tv-skip="true" aria-label="Destaque ${idx + 1}"></button>`
             )
             .join('')}
         </div>`
      : '';

    heroSlot.innerHTML = `
      <div class="cin-hero-wrap">
        <div id="cin-hero-track" class="cin-hero-track" data-scroll-id="cin-hero">
          ${items.map((it, idx) => buildHeroSlideHtml(it, idx, watchlistSet, idx === activeHeroIdx)).join('')}
        </div>
        ${dotsHtml}
      </div>
    `;

    const track = heroSlot.querySelector('#cin-hero-track');
    if (track && items.length > 1) {
      if (activeHeroIdx > 0 && track.clientWidth > 0) {
        track.scrollLeft = activeHeroIdx * track.clientWidth;
      }
      let rafId = null;
      track.addEventListener(
        'scroll',
        () => {
          if (rafId !== null) return;
          rafId = requestAnimationFrame(() => {
            rafId = null;
            const w = track.clientWidth || 1;
            const idx = Math.max(0, Math.min(items.length - 1, Math.round(track.scrollLeft / w)));
            if (idx !== activeHeroIdx) syncCinemaHeroSlide(idx);
          });
        },
        { passive: true }
      );
      track.addEventListener('pointerdown', () => scheduleHeroAutoRotate(items.length), { passive: true });
      scheduleHeroAutoRotate(items.length);
    }
  }

  panelEl.addEventListener('focusin', (event) => {
    if (!document.body.classList.contains('tv-layout') || searchQuery.trim()) return;
    const card = event.target?.closest?.('.cin-poster-card[data-cin-open]');
    if (!card) return;
    const key = card.dataset.cinOpen || '';
    if (!key || key === focusedHeroKey) return;
    clearTimeout(heroFocusTimer);
    heroFocusTimer = setTimeout(() => {
      if (searchQuery.trim()) return;
      const item = findItemByKey(key);
      if (!item || !item.title) return;
      focusedHeroKey = key;
      activeHeroIdx = 0;
      renderHeroSlot([item]);
    }, 120);
  });

  panelEl.addEventListener('click', async (event) => {
    const dotBtn = event.target.closest('[data-cin-hero-dot]');
    if (dotBtn) {
      const idx = Number(dotBtn.dataset.cinHeroDot);
      goToCinemaHeroSlide(idx);
      const slideCount = panelEl.querySelectorAll('[data-cin-hero-slide]').length;
      scheduleHeroAutoRotate(slideCount);
      return;
    }

    const wlBtn = event.target.closest('[data-cin-watchlist]');
    if (wlBtn && activeProfile) {
      triggerSpringPop(wlBtn);
      const item = findItemByKey(wlBtn.dataset.cinWatchlist);
      const added = await toggleCinemaWatchlist(activeProfile.id, item);
      userStates = await getCinemaStates(activeProfile.id);
      patchContent();
      toast?.(added ? 'Adicionado à Minha Lista' : 'Removido da Minha Lista');
      return;
    }

    const openBtn = event.target.closest('[data-cin-open]');
    if (openBtn) {
      const item = findItemByKey(openBtn.dataset.cinOpen);
      const savedState = userStates.find((s) => s.type === item.type && String(s.tmdbId) === String(item.tmdbId)) || null;
      const sourceEl = openBtn.querySelector('.cin-poster-media') || openBtn;
      onOpenDetail?.(item, savedState, sourceEl);
    }
  });

  return {
    async load(profile, { force = false } = {}) {
      activeProfile = profile;
      engine = new CinemaEngine(profile);
      const token = ++loadToken;

      userStates = await getCinemaStates(profile.id);
      isLoading = true;
      patchContent();

      try {
        const res = await engine.getHomeCatalog({ force });
        if (token !== loadToken) return;
        catalog = res;
      } catch (err) {
        if (token === loadToken) {
          toast?.(`Erro ao carregar catálogo: ${err.message || err}`);
        }
      } finally {
        if (token === loadToken) {
          isLoading = false;
          patchContent();
        }
      }
    },
    async refreshUserStates() {
      if (!activeProfile) return;
      userStates = await getCinemaStates(activeProfile.id);
      patchContent();
    },
    setFilter: (nextFilter = 'all') => {
      activeFilter = ['all', 'movie', 'series', 'watchlist'].includes(nextFilter) ? nextFilter : 'all';
      focusedHeroKey = '';
      activeHeroIdx = 0;
      if (searchQuery) {
        clearTimeout(searchTimer);
        searchQuery = '';
        searchResults = [];
      }
      if (activeProfile) patchContent();
    },
    search: (q) => runSearch(q),
    destroy: () => {
      loadToken += 1;
      clearTimeout(searchTimer);
      clearTimeout(heroFocusTimer);
      stopHeroAutoRotate();
    }
  };
}

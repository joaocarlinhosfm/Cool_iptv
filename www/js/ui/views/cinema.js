import { PLAY_SVG, SEARCH_SVG, clampPct, escapeHtml, sanitizeMediaUrl } from '../../core/utils.js';
import { getCinemaStates, toggleCinemaWatchlist } from '../../core/db.js';
import { CinemaEngine } from '../../providers/cinema-engine.js';

const PLUS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

export function createCinemaController(panelEl, { onOpenDetail, onOpenProfileSettings, toast }) {
  let activeProfile = null;
  let engine = null;
  let catalog = { configured: false, hero: [], rows: [] };
  let userStates = [];
  let activeFilter = 'all';
  let searchQuery = '';
  let searchResults = [];
  let isLoading = false;
  let searchTimer = null;
  let heroFocusTimer = null;
  let focusedHeroKey = '';
  let loadToken = 0;
  let shellMode = ''; // '' | 'setup' | 'catalog'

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
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((st) => st.snapshot);
  }

  function renderPosterCard(item, { showProgress = false } = {}) {
    const badgeType = item.type === 'series' ? 'SÉRIE' : 'FILME';
    const epTag =
      showProgress && item.resumeSeason && item.resumeEpisode
        ? `T${item.resumeSeason}:E${item.resumeEpisode}`
        : item.year;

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
            <span class="cin-type-badge">${badgeType}</span>
          </span>
          ${
            showProgress && item.progressPct > 0
              ? `<span class="cin-card-progress"><span class="cin-card-progress-fill" style="width:${clampPct(item.progressPct)}%"></span></span>`
              : ''
          }
        </span>
        <span class="cin-poster-title">${escapeHtml(item.title)}</span>
        ${epTag ? `<span class="cin-poster-sub">${escapeHtml(epTag)}</span>` : ''}
      </button>
    `;
  }

  function renderRail(title, items, opts = {}) {
    if (!items || items.length === 0) return '';
    return `
      <section class="cin-rail">
        <div class="cin-rail-head">
          <h3 class="home-rail-title">${escapeHtml(title)}</h3>
          <span class="section-count">${items.length}</span>
        </div>
        <div class="cin-rail-track">
          ${items.map((it) => renderPosterCard(it, opts)).join('')}
        </div>
      </section>
    `;
  }

  function mountCatalogShell() {
    if (shellMode === 'catalog' && panelEl.querySelector('#cin-search-input')) return;
    shellMode = 'catalog';

    panelEl.innerHTML = `
      <div class="cin-stage">
        <div id="cin-hero-slot"></div>

        <div class="cin-rails-body">
          <div class="cin-toolbar">
            <div class="segmented" role="radiogroup" aria-label="Filtro de cinema">
              <button type="button" class="segmented-btn active" role="radio" aria-checked="true" data-cin-filter="all" data-focusable="true">Destaque</button>
              <button type="button" class="segmented-btn" role="radio" aria-checked="false" data-cin-filter="movie" data-focusable="true">Filmes</button>
              <button type="button" class="segmented-btn" role="radio" aria-checked="false" data-cin-filter="series" data-focusable="true">Séries</button>
              <button type="button" class="segmented-btn" role="radio" aria-checked="false" data-cin-filter="watchlist" data-focusable="true">Minha lista</button>
            </div>

            <div class="field-box cin-search-box">
              ${SEARCH_SVG}
              <input id="cin-search-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="Pesquisar filmes ou séries..." autocomplete="off" data-focusable="true" />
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
    if (active.dataset.cinFilter) return { sel: `[data-cin-filter="${CSS.escape(active.dataset.cinFilter)}"]` };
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

    if (!engine?.hasTmdb()) {
      if (shellMode !== 'setup') {
        shellMode = 'setup';
        panelEl.innerHTML = `
          <div class="cin-setup-box">
            <div class="cin-setup-card">
              <span class="meta-line">Cinema e Séries · Real-Debrid</span>
              <h2>Configura o teu Catálogo e Real-Debrid</h2>
              <p class="muted-sm">Adiciona o teu <strong>TMDB Read Access Token</strong> (gratuito) e o URL do teu addon Stremio configurado com <strong>Real-Debrid</strong> (ex.: Torrentio, Comet ou AIOStreams) nas definições do Perfil.</p>
              <button type="button" class="btn btn-primary" data-cin-action="setup" data-focusable="true">
                Configurar
              </button>
            </div>
          </div>
        `;
      }
      return;
    }

    mountCatalogShell();

    const watchlistSet = buildWatchlistSet();
    const focusedItem = focusedHeroKey ? findItemByKey(focusedHeroKey) : null;
    const heroItem = (focusedItem && focusedItem.title ? focusedItem : null) || catalog.hero?.[0] || null;
    const continueItems = buildContinueItems();
    const watchlistItems = buildWatchlistItems();
    const trimmedQuery = searchQuery.trim();

    renderHeroSlot(trimmedQuery ? null : heroItem, watchlistSet);

    panelEl.querySelectorAll('[data-cin-filter]').forEach((btn) => {
      const isAct = btn.dataset.cinFilter === activeFilter && !trimmedQuery;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
    });

    const inputEl = panelEl.querySelector('#cin-search-input');
    if (inputEl && document.activeElement !== inputEl && inputEl.value !== searchQuery) {
      inputEl.value = searchQuery;
    }
    const clearBtn = panelEl.querySelector('#cin-search-clear');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !searchQuery);
    }

    let bodyContent = '';
    if (isLoading && (!catalog.rows || catalog.rows.length === 0)) {
      bodyContent = `<div class="empty-state">A carregar catálogo de cinema e séries...</div>`;
    } else if (trimmedQuery) {
      bodyContent = searchResults.length
        ? `
          <div class="cin-rail-head" style="padding:0 4px 12px;">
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
      const filteredRows = (catalog.rows || [])
        .map((row) => ({
          ...row,
          items:
            activeFilter === 'all'
              ? row.items
              : row.items.filter((it) => it.type === activeFilter)
        }))
        .filter((r) => r.items.length > 0);

      bodyContent = `
        ${activeFilter === 'all' ? renderRail('Continuar a Ver', continueItems, { showProgress: true }) : ''}
        ${filteredRows.map((r) => renderRail(r.title, r.items)).join('')}
        ${activeFilter === 'all' ? renderRail('A Minha Lista', watchlistItems) : ''}
      `;
    }

    const bodySlot = panelEl.querySelector('#cin-body-slot');
    if (bodySlot) {
      bodySlot.innerHTML = bodyContent;
    }
    restoreCinemaFocus(focusSnap);
  }

  function findItemByKey(key) {
    const [type, idStr] = String(key || '').split(':');
    const tmdbId = Number(idStr);
    const allPools = [
      ...(catalog.hero || []),
      ...((catalog.rows || []).flatMap((r) => r.items)),
      ...searchResults,
      ...buildContinueItems(),
      ...buildWatchlistItems()
    ];
    return allPools.find((i) => i.type === type && i.tmdbId === tmdbId) || { type, tmdbId, title: '' };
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

  function renderHeroSlot(heroItem, watchlistSet = buildWatchlistSet()) {
    const heroSlot = panelEl.querySelector('#cin-hero-slot');
    if (!heroSlot) return;
    if (!heroItem) {
      heroSlot.replaceChildren();
      return;
    }
    const inList = watchlistSet.has(`${heroItem.type}:${heroItem.tmdbId}`);
    const safeHeroBg = sanitizeMediaUrl(heroItem.backdrop || heroItem.poster);
    const heroKey = `${escapeHtml(heroItem.type)}:${escapeHtml(heroItem.tmdbId)}`;
    heroSlot.innerHTML = `
      <header class="cin-hero">
        <div class="cin-hero-bg" aria-hidden="true">
          ${safeHeroBg ? `<img decoding="async" src="${escapeHtml(safeHeroBg)}" alt="" data-img-fallback="remove" />` : ''}
          <div class="cin-hero-vignette"></div>
        </div>
        <div class="cin-hero-content">
          <div class="cin-hero-meta">
            <span class="meta-live">Real-Debrid</span>
            ${heroItem.rating ? `<span>· ★ ${escapeHtml(heroItem.rating)}</span>` : ''}
            ${heroItem.year ? `<span>· ${escapeHtml(heroItem.year)}</span>` : ''}
            <span>· ${heroItem.type === 'series' ? 'Série' : 'Filme'}</span>
          </div>
          <h1 class="cin-hero-title">${escapeHtml(heroItem.title)}</h1>
          ${heroItem.overview ? `<p class="cin-hero-overview">${escapeHtml(heroItem.overview)}</p>` : ''}
          <div class="cin-hero-actions">
            <button type="button" class="btn btn-primary btn-pill" data-cin-open="${heroKey}" data-focusable="true">
              ${PLAY_SVG}<span>Ver fontes</span>
            </button>
            <button type="button" class="icon-btn is-over-media${inList ? ' is-saved' : ''}" aria-pressed="${inList ? 'true' : 'false'}" aria-label="${inList ? 'Remover da minha lista' : 'Adicionar à minha lista'}" title="${inList ? 'Na minha lista' : 'Minha lista'}" data-cin-watchlist="${heroKey}" data-focusable="true">
              ${inList ? CHECK_SVG : PLUS_SVG}
            </button>
          </div>
        </div>
      </header>
    `;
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
      renderHeroSlot(item);
    }, 120);
  });

  panelEl.addEventListener('click', async (event) => {
    const setupBtn = event.target.closest('[data-cin-action="setup"]');
    if (setupBtn) {
      onOpenProfileSettings?.();
      return;
    }

    const filterBtn = event.target.closest('[data-cin-filter]');
    if (filterBtn) {
      activeFilter = filterBtn.dataset.cinFilter;
      if (searchQuery) {
        clearTimeout(searchTimer);
        searchQuery = '';
        searchResults = [];
      }
      patchContent();
      return;
    }

    const wlBtn = event.target.closest('[data-cin-watchlist]');
    if (wlBtn && activeProfile) {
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
      const savedState = userStates.find((s) => s.type === item.type && s.tmdbId === item.tmdbId) || null;
      onOpenDetail?.(item, savedState);
    }
  });

  return {
    async load(profile, { force = false } = {}) {
      activeProfile = profile;
      engine = new CinemaEngine(profile);
      const token = ++loadToken;

      userStates = await getCinemaStates(profile.id);
      if (!engine.hasTmdb()) {
        patchContent();
        return;
      }

      isLoading = true;
      patchContent();

      try {
        const res = await engine.getHomeCatalog({ force });
        if (token !== loadToken) return;
        catalog = res;
      } catch (err) {
        if (token === loadToken) {
          toast?.(`Erro TMDB: ${err.message || err}`);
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
    }
  };
}

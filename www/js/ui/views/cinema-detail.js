import {
  CALENDAR_SVG,
  CHECK_CIRCLE_FILLED_SVG,
  CHECK_CIRCLE_SVG,
  CHECK_SVG,
  CLOCK_SVG,
  CLOSE_SVG,
  HEART_FILLED_SVG,
  HEART_SVG,
  PLAY_SVG,
  PLUS_SVG,
  STAR_SVG,
  clampPct,
  escapeHtml,
  sanitizeMediaUrl
} from '../../core/utils.js';
import {
  getCinemaStates,
  saveCinemaProgress,
  toggleCinemaFavorite,
  toggleCinemaWatchlist,
  toggleCinemaWatched
} from '../../core/db.js';
import { CinemaEngine } from '../../providers/cinema-engine.js';
import { animateSharedElementToOverlay, triggerSpringPop } from '../motion.js';
import { PlayerManager } from '../../player/player-manager.js';

export function formatCinemaRemainingText(state) {
  if (!state) return '';
  const dur = Number(state.durationMs) || 0;
  const pos = Number(state.positionMs) || 0;
  if (dur > 0 && pos > 15000 && dur > pos) {
    const mins = Math.max(1, Math.round((dur - pos) / 60000));
    return `Faltam ${mins} min`;
  }
  const pct = clampPct(state.progressPct);
  if (pct > 0 && pct < 100) return `${pct}% visto`;
  return '';
}

export function createCinemaDetailController(hostEl, { onPlayVod, onStatesChanged, onOpenCinemaSettings, toast }) {
  const overlayEl = document.createElement('section');
  overlayEl.id = 'ws-cinema-detail';
  overlayEl.className = 'cinema-detail-overlay hidden';
  overlayEl.setAttribute('aria-label', 'Detalhes Cinema');
  hostEl.appendChild(overlayEl);

  let activeProfile = null;
  let engine = null;
  let baseItem = null;
  let details = null;
  let savedState = null;
  let selectedSeason = 1;
  let episodes = [];
  let selectedEpisode = 1;
  let streams = [];
  let subtitles = [];
  let streamFilter = 'all';
  let isLoadingDetails = false;
  let isLoadingStreams = false;
  let closeAnimTimer = null;
  let openToken = 0;
  let openerEl = null;

  function finishClose() {
    clearTimeout(closeAnimTimer);
    closeAnimTimer = null;
    overlayEl.classList.remove('is-closing');
    overlayEl.classList.add('hidden');
    overlayEl.replaceChildren();
    details = null;
    streams = [];
    episodes = [];
    const toFocus = openerEl;
    openerEl = null;
    if (toFocus && toFocus.isConnected && !toFocus.closest('.hidden')) {
      toFocus.focus({ preventScroll: true });
    }
  }

  function close() {
    if (overlayEl.classList.contains('hidden') || overlayEl.classList.contains('is-closing')) return false;
    openToken += 1;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      finishClose();
      return true;
    }
    overlayEl.classList.add('is-closing');
    closeAnimTimer = setTimeout(finishClose, 150);
    return true;
  }

  function hasMatchingResume(info) {
    if (!info || !savedState || !(savedState.positionMs > 15000) || savedState.completed) return false;
    if (info.type === 'series' && (savedState.season !== selectedSeason || savedState.episode !== selectedEpisode)) {
      return false;
    }
    return true;
  }

  function getResumeLabel(info) {
    if (!info) return 'Reproduzir';
    if (hasMatchingResume(info)) {
      if (info.type === 'series') return `Retomar T${selectedSeason}:E${selectedEpisode}`;
      const mins = Math.max(1, Math.floor(savedState.positionMs / 60000));
      return `Retomar (${mins}m)`;
    }
    if (info.type === 'series') return `Reproduzir T${selectedSeason}:E${selectedEpisode}`;
    return 'Reproduzir';
  }

  function buildProgressMeta(info) {
    if (!hasMatchingResume(info)) return { visible: false, title: '', remaining: '', pct: 0 };
    const pct =
      savedState.durationMs > 0
        ? clampPct(Math.round((savedState.positionMs * 100) / savedState.durationMs))
        : clampPct(savedState.progressPct || 12);
    const activeEp = info.type === 'series' ? episodes.find((e) => e.number === selectedEpisode) : null;
    const title =
      info.type === 'series'
        ? `T${selectedSeason}:E${selectedEpisode}${activeEp?.name ? ` ${activeEp.name}` : ''}`
        : info.title || 'Em curso';
    return {
      visible: true,
      title,
      remaining: formatCinemaRemainingText(savedState),
      pct
    };
  }

  function captureFocusSelector() {
    const active = document.activeElement;
    if (!active || !overlayEl.contains(active)) return '';
    if (active.dataset.cdAction) return `[data-cd-action="${active.dataset.cdAction}"]`;
    if (active.dataset.cdSeason) return `[data-cd-season="${active.dataset.cdSeason}"]`;
    if (active.dataset.cdEp) return `[data-cd-ep="${active.dataset.cdEp}"]`;
    if (active.dataset.cdSfilter) return `[data-cd-sfilter="${active.dataset.cdSfilter}"]`;
    return '';
  }

  function restoreFocusSelector(selector) {
    const target =
      (selector ? overlayEl.querySelector(selector) : null) ||
      overlayEl.querySelector('[data-cd-action="play-best"]') ||
      overlayEl.querySelector('[data-cd-action="close"]');
    if (target) target.focus({ preventScroll: true });
  }

  function getFilteredStreams() {
    if (streamFilter === '4k') return streams.filter((s) => s.resolution === '4K');
    if (streamFilter === '1080p') return streams.filter((s) => s.resolution === '1080p');
    if (streamFilter === 'pt') return streams.filter((s) => s.hasPT);
    return streams;
  }

  function renderEpisodesRowHtml() {
    const fallbackArt = sanitizeMediaUrl(details?.backdrop || baseItem?.backdrop || details?.poster || baseItem?.poster);
    return episodes
      .map((ep) => {
        const epNum = Number(ep.number) || 0;
        const sel = ep.number === selectedEpisode;
        const safeStill = sanitizeMediaUrl(ep.still);
        const thumbUrl = safeStill || fallbackArt;
        const thumbFallbackAttrs =
          safeStill && fallbackArt && safeStill !== fallbackArt
            ? `data-img-fallback="cascade" data-fallback-src="${escapeHtml(fallbackArt)}"`
            : 'data-img-fallback="remove"';
        return `
        <button type="button" class="cin-ep-card${sel ? ' active' : ''}" aria-pressed="${sel ? 'true' : 'false'}" data-cd-ep="${epNum}" data-focusable="true">
          <span class="cin-ep-thumb">
            ${
              thumbUrl
                ? `<img decoding="async" src="${escapeHtml(thumbUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" ${thumbFallbackAttrs} />`
                : ''
            }
            <span class="cin-ep-play-dot" aria-hidden="true">${PLAY_SVG}</span>
          </span>
          <span class="cin-ep-body">
            <span class="cin-ep-title">E${epNum}: ${escapeHtml(ep.name || `Episódio ${epNum}`)}</span>
            ${ep.overview ? `<span class="cin-ep-desc">${escapeHtml(ep.overview)}</span>` : ''}
            ${ep.runtime ? `<span class="cin-ep-meta">${escapeHtml(ep.runtime)} min</span>` : ''}
          </span>
        </button>
      `;
      })
      .join('');
  }

  function renderStreamsListHtml() {
    if (!engine?.hasAddons()) {
      return `
        <div class="cin-empty-streams">
          <span>Catálogo pronto! Adiciona o URL do teu addon Stremio / Real-Debrid (Torrentio, Comet, MediaFusion ou AIOStreams) para reproduzir.</span>
          <button type="button" class="btn btn-primary btn-compact" data-cd-action="open-addons" data-focusable="true">
            Adicionar Addons
          </button>
        </div>
      `;
    }
    if (isLoadingDetails) {
      return `<div class="cin-empty-streams">A obter metadados IMDb...</div>`;
    }
    if (details && !details.imdbId) {
      return `<div class="cin-empty-streams">Título sem ID IMDb disponível — sem fontes Real-Debrid.</div>`;
    }
    if (isLoadingStreams) {
      return `
        <div class="cin-empty-streams">
          <div class="spinner"></div>
          <span>A procurar fontes em cache Real-Debrid...</span>
        </div>
      `;
    }
    const list = getFilteredStreams();
    if (list.length === 0) {
      return `<div class="cin-empty-streams">Nenhuma fonte encontrada para este filtro.</div>`;
    }

    return list
      .map((st, idx) => {
        const metaParts = [st.resolution, st.hdr, st.audio, st.sizeLabel, st.hasPT ? 'PT' : ''].filter(Boolean);
        return `
          <button type="button" class="cin-stream-card" data-cd-stream="${idx}" data-focusable="true">
            <span class="cin-rd-badge ${st.cached ? 'is-cached' : ''}">${st.cached ? 'RD+' : 'RD'}</span>
            <span class="cin-stream-body">
              <span class="cin-stream-name">${escapeHtml(st.filename)}</span>
              <span class="cin-stream-meta">${escapeHtml(metaParts.join(' · '))}</span>
              <span class="cin-stream-status">${st.cached ? 'Instantâneo (Em Cache)' : 'Disponível via Real-Debrid'}</span>
            </span>
          </button>
        `;
      })
      .join('');
  }

  function mountShell({ preserveFocus = false } = {}) {
    const info = details || baseItem;
    if (!info) return;

    const focusSel = preserveFocus ? captureFocusSelector() : '';
    const inWatchlist = Boolean(savedState?.inWatchlist);
    const isFav = Boolean(savedState?.isFavorite);
    const isWatched = Boolean(savedState?.completed);
    const ctaLabel = getResumeLabel(info);
    const prog = buildProgressMeta(info);

    const seasonsCount = details?.seasons?.length || 0;
    const durationPillText =
      info.type === 'series'
        ? seasonsCount > 0
          ? `${seasonsCount} temporada${seasonsCount === 1 ? '' : 's'}`
          : 'Série'
        : details?.runtime
        ? `${details.runtime} min`
        : 'Filme';

    const metaPillsHtml = [
      info.year ? `<span class="cin-meta-pill">${CALENDAR_SVG}<span>${escapeHtml(info.year)}</span></span>` : '',
      `<span class="cin-meta-pill">${CLOCK_SVG}<span>${escapeHtml(durationPillText)}</span></span>`,
      info.rating ? `<span class="cin-meta-pill is-rating">${STAR_SVG}<span>${escapeHtml(info.rating)}</span></span>` : ''
    ]
      .filter(Boolean)
      .join('');

    const genresLine = details?.genres?.length ? details.genres.slice(0, 3).join(', ') : info.type === 'series' ? 'Série' : 'Filme';

    const seasonsHtml =
      info.type === 'series' && seasonsCount > 0
        ? `
          <section class="cin-episodes-section" aria-label="Episódios">
            <div class="cin-episodes-head">
              <h2 class="cin-season-heading" id="cd-season-heading">Temporada ${selectedSeason}</h2>
              ${
                seasonsCount > 1
                  ? `<div class="tabs-strip cin-seasons-bar" role="tablist" aria-label="Temporadas">
                       ${details.seasons
                         .map((s) => {
                           const sNum = Number(s.number) || 0;
                           return `
                           <button type="button" class="tab-item ${s.number === selectedSeason ? 'active' : ''}" role="tab" aria-selected="${s.number === selectedSeason ? 'true' : 'false'}" data-cd-season="${sNum}" data-focusable="true">
                             T${sNum}
                           </button>
                         `;
                         })
                         .join('')}
                     </div>`
                  : ''
              }
            </div>
            <div class="cin-episodes-list" id="cd-episodes-row">
              ${renderEpisodesRowHtml()}
            </div>
          </section>
        `
        : '';

    const castHtml =
      details?.cast?.length
        ? `
          <div class="cin-cast-row">
            ${details.cast
              .slice(0, 6)
              .map((c) => {
                const safePhoto = sanitizeMediaUrl(c.photo);
                return `
                <div class="cin-cast-chip">
                  ${
                    safePhoto
                      ? `<img decoding="async" src="${escapeHtml(safePhoto)}" alt="" loading="lazy" data-img-fallback="remove" />`
                      : ''
                  }
                  <span>${escapeHtml(c.name)}</span>
                </div>
              `;
              })
              .join('')}
          </div>
        `
        : '';

    const safeBackdropBg = sanitizeMediaUrl(details?.backdrop || baseItem?.backdrop);
    const safePosterBg = sanitizeMediaUrl(details?.poster || baseItem?.poster);
    const safeBg = safeBackdropBg || safePosterBg;
    const bgFallbackAttrs =
      safeBackdropBg && safePosterBg && safeBackdropBg !== safePosterBg
        ? `data-img-fallback="cascade" data-fallback-src="${escapeHtml(safePosterBg)}"`
        : 'data-img-fallback="remove"';

    overlayEl.innerHTML = `
      <div class="cin-detail-shell">
        <div class="cin-detail-bg" aria-hidden="true">
          ${
            safeBg
              ? `<img decoding="async" src="${escapeHtml(safeBg)}" alt="" referrerpolicy="no-referrer" ${bgFallbackAttrs} />`
              : ''
          }
          <div class="cin-detail-vignette"></div>
        </div>

        <div class="cin-detail-topbar">
          <button id="cd-close-btn" type="button" class="icon-btn cin-detail-close-btn" data-cd-action="close" data-focusable="true" aria-label="Fechar detalhes" title="Fechar">
            ${CLOSE_SVG}
          </button>
        </div>

        <div class="cin-detail-grid">
          <div class="cin-detail-info">
            <header class="cin-detail-hero-head">
              <h1 class="cin-detail-title">${escapeHtml(info.title)}</h1>
              <p class="cin-detail-genres">${escapeHtml(genresLine)}</p>
              <div class="cin-meta-pills">${metaPillsHtml}</div>
            </header>

            <button type="button" class="btn cin-detail-cta" data-cd-action="play-best" data-focusable="true">
              ${PLAY_SVG}<span id="cd-play-best-label">${escapeHtml(ctaLabel)}</span>
            </button>

            <div class="cin-detail-circle-actions">
              <button type="button" class="icon-btn cin-detail-circle-btn${inWatchlist ? ' is-saved' : ''}" id="cd-watchlist-btn" aria-pressed="${inWatchlist ? 'true' : 'false'}" aria-label="${inWatchlist ? 'Remover da minha lista' : 'Adicionar à minha lista'}" title="${inWatchlist ? 'Na minha lista' : 'Minha lista'}" data-cd-action="watchlist" data-focusable="true">
                ${inWatchlist ? CHECK_SVG : PLUS_SVG}
              </button>
              <button type="button" class="icon-btn cin-detail-circle-btn${isFav ? ' is-fav-active' : ''}" id="cd-fav-btn" aria-pressed="${isFav ? 'true' : 'false'}" aria-label="${isFav ? 'Remover dos favoritos' : 'Marcar como favorito'}" title="Favorito" data-cd-action="favorite" data-focusable="true">
                ${isFav ? HEART_FILLED_SVG : HEART_SVG}
              </button>
              <button type="button" class="icon-btn cin-detail-circle-btn${isWatched ? ' is-watched-active' : ''}" id="cd-watched-btn" aria-pressed="${isWatched ? 'true' : 'false'}" aria-label="${isWatched ? 'Desmarcar visto' : 'Marcar como visto'}" title="${isWatched ? 'Visto' : 'Marcar visto'}" data-cd-action="watched" data-focusable="true">
                ${isWatched ? CHECK_CIRCLE_FILLED_SVG : CHECK_CIRCLE_SVG}
              </button>
              ${
                details?.trailerUrl
                  ? `<button type="button" class="btn btn-ghost cin-detail-trailer-btn" data-cd-action="trailer" data-focusable="true">Trailer</button>`
                  : ''
              }
            </div>

            <div class="cin-detail-progress-wrap${prog.visible ? '' : ' hidden'}" id="cd-progress-wrap">
              <p class="cin-detail-progress-title" id="cd-progress-title">${escapeHtml(prog.title)}</p>
              <div class="cin-detail-progress-row">
                <div class="cin-detail-progress-bar">
                  <div class="cin-detail-progress-fill" id="cd-progress-fill" style="width:${prog.pct}%"></div>
                </div>
                <span class="cin-detail-progress-rem" id="cd-progress-rem">${escapeHtml(prog.remaining)}</span>
              </div>
            </div>

            ${info.overview ? `<p class="cin-detail-overview">${escapeHtml(info.overview)}</p>` : ''}

            ${seasonsHtml}
            ${castHtml}
          </div>

          <aside class="cin-streams-panel" aria-label="Fontes Real-Debrid">
            <div class="cin-streams-head">
              <div>
                <h3>Fontes Real-Debrid (RD+)</h3>
                <span class="meta-line" id="cd-subs-badge">
                  ${subtitles.length > 0 ? `Legendas: ${subtitles.length} PT disponíveis` : 'Legendas: Automáticas PT'}
                </span>
              </div>
              <div class="segmented" role="radiogroup" aria-label="Filtrar fontes">
                <button type="button" class="segmented-btn ${streamFilter === 'all' ? 'active' : ''}" role="radio" aria-checked="${streamFilter === 'all' ? 'true' : 'false'}" data-cd-sfilter="all" data-focusable="true">Todas</button>
                <button type="button" class="segmented-btn ${streamFilter === '4k' ? 'active' : ''}" role="radio" aria-checked="${streamFilter === '4k' ? 'true' : 'false'}" data-cd-sfilter="4k" data-focusable="true">4K</button>
                <button type="button" class="segmented-btn ${streamFilter === '1080p' ? 'active' : ''}" role="radio" aria-checked="${streamFilter === '1080p' ? 'true' : 'false'}" data-cd-sfilter="1080p" data-focusable="true">1080p</button>
                <button type="button" class="segmented-btn ${streamFilter === 'pt' ? 'active' : ''}" role="radio" aria-checked="${streamFilter === 'pt' ? 'true' : 'false'}" data-cd-sfilter="pt" data-focusable="true">PT</button>
              </div>
            </div>
            <div class="cin-streams-list" id="cd-streams-list">
              ${renderStreamsListHtml()}
            </div>
          </aside>
        </div>
      </div>
    `;

    if (preserveFocus) {
      restoreFocusSelector(focusSel);
    }
  }

  function patchWatchlistAndResume() {
    const info = details || baseItem;
    if (!info) return;
    const inWatchlist = Boolean(savedState?.inWatchlist);
    const isFav = Boolean(savedState?.isFavorite);
    const isWatched = Boolean(savedState?.completed);
    const ctaLabel = getResumeLabel(info);
    const prog = buildProgressMeta(info);

    const wlBtn = overlayEl.querySelector('#cd-watchlist-btn');
    if (wlBtn) {
      wlBtn.classList.toggle('is-saved', inWatchlist);
      wlBtn.setAttribute('aria-pressed', inWatchlist ? 'true' : 'false');
      wlBtn.setAttribute('aria-label', inWatchlist ? 'Remover da minha lista' : 'Adicionar à minha lista');
      wlBtn.innerHTML = inWatchlist ? CHECK_SVG : PLUS_SVG;
    }

    const favBtn = overlayEl.querySelector('#cd-fav-btn');
    if (favBtn) {
      favBtn.classList.toggle('is-fav-active', isFav);
      favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      favBtn.setAttribute('aria-label', isFav ? 'Remover dos favoritos' : 'Marcar como favorito');
      favBtn.innerHTML = isFav ? HEART_FILLED_SVG : HEART_SVG;
    }

    const watchedBtn = overlayEl.querySelector('#cd-watched-btn');
    if (watchedBtn) {
      watchedBtn.classList.toggle('is-watched-active', isWatched);
      watchedBtn.setAttribute('aria-pressed', isWatched ? 'true' : 'false');
      watchedBtn.setAttribute('aria-label', isWatched ? 'Desmarcar visto' : 'Marcar como visto');
      watchedBtn.innerHTML = isWatched ? CHECK_CIRCLE_FILLED_SVG : CHECK_CIRCLE_SVG;
    }

    const playLbl = overlayEl.querySelector('#cd-play-best-label');
    if (playLbl) playLbl.textContent = ctaLabel;

    const progWrap = overlayEl.querySelector('#cd-progress-wrap');
    if (progWrap) {
      progWrap.classList.toggle('hidden', !prog.visible);
      const tEl = overlayEl.querySelector('#cd-progress-title');
      const fEl = overlayEl.querySelector('#cd-progress-fill');
      const rEl = overlayEl.querySelector('#cd-progress-rem');
      if (tEl) tEl.textContent = prog.title;
      if (fEl) fEl.style.width = `${prog.pct}%`;
      if (rEl) rEl.textContent = prog.remaining;
    }
  }

  function patchEpisodesRegion() {
    const headingEl = overlayEl.querySelector('#cd-season-heading');
    if (headingEl) headingEl.textContent = `Temporada ${selectedSeason}`;
    overlayEl.querySelectorAll('[data-cd-season]').forEach((b) => {
      const sel = Number(b.dataset.cdSeason) === selectedSeason;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-selected', sel ? 'true' : 'false');
    });
    const epRow = overlayEl.querySelector('#cd-episodes-row');
    if (epRow) {
      epRow.innerHTML = renderEpisodesRowHtml();
    }
    patchWatchlistAndResume();
  }

  function patchStreamsRegion() {
    const listEl = overlayEl.querySelector('#cd-streams-list');
    if (listEl) listEl.innerHTML = renderStreamsListHtml();
    const subsEl = overlayEl.querySelector('#cd-subs-badge');
    if (subsEl) {
      subsEl.textContent = subtitles.length > 0 ? `Legendas: ${subtitles.length} PT disponíveis` : 'Legendas: Automáticas PT';
    }
    overlayEl.querySelectorAll('[data-cd-sfilter]').forEach((btn) => {
      const sel = btn.dataset.cdSfilter === streamFilter;
      btn.classList.toggle('active', sel);
      btn.setAttribute('aria-checked', sel ? 'true' : 'false');
    });
  }

  async function loadStreamsForCurrentSelection() {
    if (!engine) return;
    if (!details?.imdbId) {
      isLoadingStreams = false;
      streams = [];
      subtitles = [];
      patchStreamsRegion();
      return;
    }
    const token = openToken;
    isLoadingStreams = true;
    streams = [];
    subtitles = [];
    patchStreamsRegion();

    const isSeries = details.type === 'series';
    const [foundStreams, foundSubs] = await Promise.all([
      engine.getStreams(details.type, details.imdbId, isSeries ? selectedSeason : null, isSeries ? selectedEpisode : null),
      engine.getSubtitlesPT(details.type, details.imdbId, isSeries ? selectedSeason : null, isSeries ? selectedEpisode : null)
    ]);

    if (token !== openToken) return;
    isLoadingStreams = false;
    streams = foundStreams;
    subtitles = foundSubs;
    patchStreamsRegion();
  }

  async function selectSeason(seasonNum) {
    if (!details || details.type !== 'series') return;
    const token = openToken;
    selectedSeason = seasonNum;
    selectedEpisode = 1;
    episodes = await engine.getSeasonEpisodes(details.tmdbId, seasonNum);
    if (token !== openToken) return;
    patchEpisodesRegion();
    await loadStreamsForCurrentSelection();
  }

  function launchStream(chosenStream, listForPlayer) {
    if (!chosenStream || !activeProfile) return;
    const info = details || baseItem;
    const isSeries = info.type === 'series';
    const startPositionMs = hasMatchingResume(info) ? savedState.positionMs : 0;
    const startIdx = Math.max(0, listForPlayer.findIndex((s) => s.url === chosenStream.url));

    onPlayVod?.({
      profile: activeProfile,
      item: info,
      season: isSeries ? selectedSeason : null,
      episode: isSeries ? selectedEpisode : null,
      streams: listForPlayer,
      selectedStreamIdx: startIdx,
      subtitles,
      startPositionMs,
      onProgress: async ({ positionMs, durationMs }) => {
        if (positionMs > 10000) {
          await saveCinemaProgress(activeProfile.id, info, {
            season: isSeries ? selectedSeason : null,
            episode: isSeries ? selectedEpisode : null,
            positionMs,
            durationMs
          });
          const allStates = await getCinemaStates(activeProfile.id);
          savedState = allStates.find((s) => s.type === info.type && String(s.tmdbId) === String(info.tmdbId)) || savedState;
          onStatesChanged?.();
          if (!overlayEl.classList.contains('hidden')) patchWatchlistAndResume();
        }
      }
    });
  }

  async function refreshSavedState(info) {
    const allStates = await getCinemaStates(activeProfile.id);
    savedState = allStates.find((s) => s.type === info.type && String(s.tmdbId) === String(info.tmdbId)) || null;
  }

  overlayEl.addEventListener('click', async (event) => {
    const actBtn = event.target.closest('[data-cd-action]');
    if (actBtn) {
      const act = actBtn.dataset.cdAction;
      if (act === 'close') close();
      else if (act === 'open-addons') {
        close();
        onOpenCinemaSettings?.();
      } else if (act === 'play-best') {
        if (!engine?.hasAddons()) {
          toast?.('Adiciona primeiro um addon Stremio / Real-Debrid.');
          close();
          onOpenCinemaSettings?.();
          return;
        }
        const list = getFilteredStreams();
        const best = list[0] || streams[0];
        if (best) launchStream(best, list.length ? list : streams);
        else toast?.('Nenhuma fonte Real-Debrid disponível.');
      } else if (act === 'watchlist' && activeProfile) {
        const info = details || baseItem;
        const added = await toggleCinemaWatchlist(activeProfile.id, info);
        await refreshSavedState(info);
        patchWatchlistAndResume();
        triggerSpringPop(overlayEl.querySelector('#cd-watchlist-btn'));
        onStatesChanged?.();
        toast?.(added ? 'Adicionado à Minha Lista' : 'Removido da Minha Lista');
      } else if (act === 'favorite' && activeProfile) {
        const info = details || baseItem;
        const fav = await toggleCinemaFavorite(activeProfile.id, info);
        await refreshSavedState(info);
        patchWatchlistAndResume();
        triggerSpringPop(overlayEl.querySelector('#cd-fav-btn'));
        onStatesChanged?.();
        toast?.(fav ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
      } else if (act === 'watched' && activeProfile) {
        const info = details || baseItem;
        const watched = await toggleCinemaWatched(activeProfile.id, info);
        await refreshSavedState(info);
        patchWatchlistAndResume();
        triggerSpringPop(overlayEl.querySelector('#cd-watched-btn'));
        onStatesChanged?.();
        toast?.(watched ? 'Marcado como visto' : 'Marcado como não visto');
      } else if (act === 'trailer' && details?.trailerUrl) {
        PlayerManager.openExternal(details.trailerUrl, `${details.title} - Trailer`, { isWeb: true });
      }
      return;
    }

    const sfilterBtn = event.target.closest('[data-cd-sfilter]');
    if (sfilterBtn) {
      streamFilter = sfilterBtn.dataset.cdSfilter;
      patchStreamsRegion();
      return;
    }

    const seasonBtn = event.target.closest('[data-cd-season]');
    if (seasonBtn) {
      await selectSeason(Number(seasonBtn.dataset.cdSeason));
      return;
    }

    const epBtn = event.target.closest('[data-cd-ep]');
    if (epBtn) {
      selectedEpisode = Number(epBtn.dataset.cdEp);
      overlayEl.querySelectorAll('[data-cd-ep]').forEach((b) => {
        const sel = Number(b.dataset.cdEp) === selectedEpisode;
        b.classList.toggle('active', sel);
        b.setAttribute('aria-pressed', sel ? 'true' : 'false');
      });
      patchWatchlistAndResume();
      await loadStreamsForCurrentSelection();
      return;
    }

    const streamBtn = event.target.closest('[data-cd-stream]');
    if (streamBtn) {
      const list = getFilteredStreams();
      const chosen = list[Number(streamBtn.dataset.cdStream)];
      if (chosen) launchStream(chosen, list);
    }
  });

  return {
    async open(profile, item, existingState = null, sourceEl = null) {
      if (!profile || !item) return;
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      openToken += 1;
      const token = openToken;

      activeProfile = profile;
      engine = new CinemaEngine(profile);
      baseItem = item;
      details = null;
      savedState = existingState;
      selectedSeason = existingState?.season || 1;
      selectedEpisode = existingState?.episode || 1;
      episodes = [];
      streams = [];
      subtitles = [];
      streamFilter = 'all';
      isLoadingDetails = true;
      isLoadingStreams = false;

      clearTimeout(closeAnimTimer);
      closeAnimTimer = null;
      overlayEl.classList.remove('is-closing');
      overlayEl.classList.remove('hidden');
      overlayEl.scrollTop = 0;
      mountShell();
      animateSharedElementToOverlay(sourceEl, overlayEl, { imgUrl: item.poster || item.backdrop || '' });

      (
        overlayEl.querySelector('[data-cd-action="play-best"]') ||
        overlayEl.querySelector('[data-focusable="true"]')
      )?.focus({ preventScroll: true });

      try {
        const fetched = await engine.getDetails(item.type, item.tmdbId);
        if (token !== openToken) return;
        details = fetched;
        isLoadingDetails = false;

        if (fetched.type === 'series' && fetched.seasons?.length) {
          if (!fetched.seasons.some((s) => s.number === selectedSeason)) {
            selectedSeason = fetched.seasons[0].number;
            selectedEpisode = 1;
          }
          episodes = await engine.getSeasonEpisodes(fetched.tmdbId, selectedSeason);
          if (token !== openToken) return;
        }

        mountShell({ preserveFocus: true });
        await loadStreamsForCurrentSelection();
      } catch (err) {
        if (token === openToken) {
          isLoadingDetails = false;
          toast?.(`Erro ao carregar detalhes: ${err.message || err}`);
          patchStreamsRegion();
        }
      }
    },
    close,
    isOpen: () => !overlayEl.classList.contains('hidden'),
    destroy: () => {
      openToken += 1;
      clearTimeout(closeAnimTimer);
      overlayEl.remove();
    }
  };
}

import { escapeHtml } from '../../core/utils.js';
import { focusManager } from '../../core/focus.js';
/**
 * Hub de Jogos & Seletor "O Meu Futebol" (VORTA v2.11.0 — Liquid Obsidian Glass)
 * - Faixa seletora de dias (Ontem · Hoje · Amanhã · +2d · +3d · Todos)
 * - Filtros rápidos (Todos · ● A Dar · As Minhas Equipas)
 * - Agrupamento limpo por competição com indicador de cartão vermelho (🟥)
 * - Tocar no cartão abre o Centro de Jogo (Pressão do Jogo, Estatísticas, Cronologia, Onzes)
 * - Botão ▶ Ver abre imediatamente o stream no leitor nativo Media3 + FFmpeg
 */

import {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  formatCleanChannelDisplayName,
  formatMatchCountdown,
  getSportsPrefs,
  groupMatchSourcesByChannel,
  normalizeText
} from '../../providers/sports-matcher.js';
import { getCachedStadiumPhoto, hexToRgba } from '../../providers/sports-artwork.js';

function teamInitials(name) {
  const words = String(name || '')
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => !/^(fc|sc|sl|cd|cf|ac|as|de|do|da)$/i.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return String(name || 'TV').slice(0, 2).toUpperCase();
}

function buildBadgeHtml(badgeUrl, teamName, sizeClass = 'team-crest') {
  const initials = escapeHtml(teamInitials(teamName));
  if (badgeUrl) {
    return `
      <div class="${sizeClass}">
        <img decoding="async" src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer"
             data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </div>
    `;
  }
  return `
    <div class="${sizeClass}">
      <span class="crest-fallback">${initials}</span>
    </div>
  `;
}

function buildGlassGlowStyle(artwork) {
  if (!artwork) return '';
  const homeGlow = hexToRgba(artwork.homeColor, 0.22);
  const awayGlow = hexToRgba(artwork.awayColor, 0.22);
  return `--home-glow:${homeGlow};--away-glow:${awayGlow};`;
}

function formatMatchChannelSummary(options, fallbackChannel) {
  if (Array.isArray(options) && options.length > 0) {
    if (options.length === 1) return options[0].label;
    if (options.length === 2) return `${options[0].label} · ${options[1].label}`;
    return `${options[0].label} +${options.length - 1} canais`;
  }
  return formatCleanChannelDisplayName(fallbackChannel);
}

function getDayOffsetFromNow(startTs, nowTs) {
  const dStart = new Date(startTs);
  dStart.setHours(0, 0, 0, 0);
  const dNow = new Date(nowTs);
  dNow.setHours(0, 0, 0, 0);
  return Math.round((dStart.getTime() - dNow.getTime()) / (24 * 3600 * 1000));
}

function buildDayTabs(nowTs) {
  const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const d2 = new Date(nowTs + 2 * 24 * 3600 * 1000);
  const d3 = new Date(nowTs + 3 * 24 * 3600 * 1000);
  return [
    { key: 'yesterday', label: 'Ontem', offset: -1 },
    { key: 'today', label: 'Hoje', offset: 0 },
    { key: 'tomorrow', label: 'Amanhã', offset: 1 },
    { key: 'day2', label: `${weekdays[d2.getDay()]} ${d2.getDate()}`, offset: 2 },
    { key: 'day3', label: `${weekdays[d3.getDay()]} ${d3.getDate()}`, offset: 3 },
    { key: 'all', label: 'Todos os Dias', offset: null }
  ];
}

function computeMatchStructureSig(list, extraKey = '') {
  const parts = [extraKey, String(list.length)];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const p = m.sources?.[0];
    const art = m.artwork || {};
    parts.push(
      `${m.id}|${m.matchMode}|${p?.id || ''}|${(m.sources || []).length}|${art.homeBadge || ''}|${art.awayBadge || ''}|${m.isNow ? 1 : 0}|${m.isFinished ? 1 : 0}|${art.liveScore ? 1 : 0}|${m.homeRedCards || 0}|${m.awayRedCards || 0}|${getCachedStadiumPhoto(art.homeName || m.homeTeam, m.venueName) ? 1 : 0}`
    );
  }
  return parts.join('~');
}

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const TUNE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>`;
const REFRESH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;
const STATS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="6" y1="20" x2="6" y2="11"/><line x1="12" y1="20" x2="12" y2="5"/><line x1="18" y1="20" x2="18" y2="14"/></svg>`;
const PIN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;

export function sortMatchesForDisplay(list) {
  return (list || [])
    .map((m, origIdx) => ({ m, origIdx }))
    .sort((a, b) => {
      const rankA = a.m.isNow ? 0 : a.m.isFinished ? 2 : 1;
      const rankB = b.m.isNow ? 0 : b.m.isFinished ? 2 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const lgA = a.m.leagueName || '';
      const lgB = b.m.leagueName || '';
      if (lgA !== lgB) return lgA.localeCompare(lgB);
      return a.m.startTs - b.m.startTs || a.origIdx - b.origIdx;
    })
    .map((x) => x.m);
}

function captureMatchesFocus(containerEl, prevState) {
  const active = document.activeElement;
  if (!active || !containerEl.contains(active)) return null;

  if (active.dataset.mday) return { kind: 'mday', val: active.dataset.mday };
  if (active.dataset.mfilter) return { kind: 'mfilter', val: active.dataset.mfilter };
  if (active.dataset.matchesAction) return { kind: 'action', val: active.dataset.matchesAction };

  const card = active.closest('[data-match-idx]');
  if (card) {
    const mIdx = Number(card.dataset.matchIdx);
    const matchId = prevState?.filtered?.[mIdx]?.id || '';
    if (matchId) {
      if (active === card) return { kind: 'card', matchId };
      if (active.dataset.watchIdx !== undefined) return { kind: 'watch', matchId };
      if (active.dataset.detailIdx !== undefined) return { kind: 'detail', matchId };
    }
  }
  return null;
}

function restoreMatchesFocus(containerEl, snap, filtered) {
  if (!snap) return;
  let target = null;

  if (snap.kind === 'mday') {
    // If clicked from empty state ("Ver Todos os Dias"), move focus onto first match card if available
    const firstCard = containerEl.querySelector('#matches-cards-grid .match-glass-card[data-focus-group="true"]');
    target = firstCard || containerEl.querySelector(`[data-mday="${CSS.escape(snap.val)}"]`);
  } else if (snap.kind === 'mfilter') {
    target = containerEl.querySelector(`[data-mfilter="${CSS.escape(snap.val)}"]`);
  } else if (snap.kind === 'action') {
    target = containerEl.querySelector(`[data-matches-action="${CSS.escape(snap.val)}"]`);
  } else if (snap.matchId && Array.isArray(filtered)) {
    const newIdx = filtered.findIndex((m) => m.id === snap.matchId);
    if (newIdx !== -1) {
      const card = containerEl.querySelector(`[data-match-idx="${newIdx}"]`);
      if (card) {
        if (snap.kind === 'card') target = card;
        else if (snap.kind === 'watch') target = card.querySelector('[data-watch-idx]') || card;
        else if (snap.kind === 'detail') target = card.querySelector('[data-detail-idx]') || card;
      }
    }
  }

  if (target && target.isConnected && !target.closest('.hidden')) {
    target.focus({ preventScroll: true });
    focusManager.syncGroupForElement(target);
  }
}

const sectionStateMap = new WeakMap();

export function renderMatchesSection(containerEl, {
  matches,
  profile,
  isLoadingGames,
  fetchFailed = false,
  filter = 'all',
  dayFilter = 'today',
  onFilterChange,
  onDayFilterChange,
  onWatchMatch,
  onOpenMatchDetail,
  onOpenPrefs,
  onRefreshGames
}) {
  const prefs = getSportsPrefs(profile);
  const nowTs = Date.now();
  const hasSelection = prefs.leagues.length > 0 || prefs.teams.length > 0 || prefs.customTerms.length > 0;
  const dayTabs = buildDayTabs(nowTs);
  const activeDayObj = dayTabs.find((d) => d.key === dayFilter) || dayTabs[1];

  // Filter by day first (unless live-only filter is active)
  let dayFiltered = matches || [];
  if (filter !== 'live' && activeDayObj.offset !== null) {
    dayFiltered = dayFiltered.filter((m) => getDayOffsetFromNow(m.startTs, nowTs) === activeDayObj.offset);
  }

  let filtered = dayFiltered;
  if (filter === 'live') {
    filtered = (matches || []).filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in');
  } else if (filter === 'teams') {
    filtered = filtered.filter((m) => m.hasTeamMatch);
  }
  filtered = sortMatchesForDisplay(filtered);

  const liveCount = (matches || []).filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in').length;
  const sig = computeMatchStructureSig(
    filtered,
    `${filter}|${activeDayObj.key}|${hasSelection ? 1 : 0}|${isLoadingGames ? 1 : 0}|${fetchFailed ? 1 : 0}|${(matches || []).length}|${liveCount}`
  );
  const prevState = sectionStateMap.get(containerEl);

  if (prevState && prevState.sig === sig && filtered.length > 0 && containerEl.querySelector('#matches-cards-grid')) {
    prevState.filtered = filtered;
    prevState.callbacks = { onFilterChange, onDayFilterChange, onWatchMatch, onOpenMatchDetail, onOpenPrefs, onRefreshGames };

    const refreshBtn = containerEl.querySelector('[data-matches-action="refresh"]');
    if (refreshBtn) refreshBtn.classList.toggle('is-syncing', Boolean(isLoadingGames));

    for (let idx = 0; idx < filtered.length; idx++) {
      const m = filtered[idx];
      const card = containerEl.querySelector(`[data-match-idx="${idx}"]`);
      if (!card) continue;

      const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const score = m.artwork?.liveScore;
      const isLiveNow = Boolean(m.isNow || score?.state === 'in');
      card.classList.toggle('is-live', isLiveNow);

      const sbHome = card.querySelector('[data-score-home]');
      const sbAway = card.querySelector('[data-score-away]');
      if (sbHome && sbAway && score) {
        sbHome.textContent = score.home;
        sbAway.textContent = score.away;
      }

      const clockEl = card.querySelector('[data-arena-clock]');
      if (clockEl && score) {
        clockEl.textContent = score.clock || '';
        clockEl.classList.toggle('is-live', score.state === 'in');
      }

      const countdownEl = card.querySelector('[data-arena-countdown]');
      if (countdownEl) {
        countdownEl.textContent = isLiveNow ? timeInfo.label : timeInfo.sub;
      }

      const progFill = card.querySelector('.ch-edge-progress-fill');
      if (progFill && isLiveNow) {
        progFill.style.width = `${timeInfo.progressPct || 50}%`;
      }
    }
    return;
  }

  const savedScrollTop = containerEl.scrollTop;

  const dayPillsHtml = dayTabs
    .map((d) => {
      const isDayActive = activeDayObj.key === d.key && filter !== 'live';
      return `
        <button type="button" class="tab-item ${isDayActive ? 'active' : ''}" role="tab" aria-selected="${isDayActive ? 'true' : 'false'}" data-mday="${d.key}" data-focusable="true">
          ${escapeHtml(d.label)}
        </button>
      `;
    })
    .join('');

  const focusSnap = captureMatchesFocus(containerEl, prevState);

  containerEl.innerHTML = `
    <div class="matches-view">
      <div class="tabs-strip" role="tablist" aria-label="Dias">
        ${dayPillsHtml}
      </div>

      <div class="matches-toolbar">
        <div class="segmented" role="radiogroup" aria-label="Filtro de jogos">
          <button type="button" class="segmented-btn ${filter === 'all' ? 'active' : ''}" role="radio" aria-checked="${filter === 'all' ? 'true' : 'false'}" data-mfilter="all" data-focusable="true">
            Todos (${dayFiltered.length})
          </button>
          <button type="button" class="segmented-btn ${filter === 'live' ? 'active' : ''}" role="radio" aria-checked="${filter === 'live' ? 'true' : 'false'}" data-mfilter="live" data-focusable="true">
            <span class="live-dot"></span>A dar (${liveCount})
          </button>
          <button type="button" class="segmented-btn ${filter === 'teams' ? 'active' : ''}" role="radio" aria-checked="${filter === 'teams' ? 'true' : 'false'}" data-mfilter="teams" data-focusable="true">
            As minhas equipas
          </button>
        </div>

        <div class="matches-toolbar-right">
          <button type="button" class="icon-btn is-surface ${isLoadingGames ? 'is-syncing' : ''}" data-matches-action="refresh" data-focusable="true" aria-label="Atualizar jogos" title="Atualizar jogos e resultados">
            ${REFRESH_SVG}
          </button>
          <button type="button" class="btn btn-secondary btn-compact" data-matches-action="prefs" data-focusable="true">
            ${TUNE_SVG}<span>Equipas e ligas</span>
          </button>
        </div>
      </div>

      <div id="matches-cards-grid" class="matches-grid"></div>
    </div>
  `;

  const gridEl = containerEl.querySelector('#matches-cards-grid');

  if (!hasSelection) {
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>Escolhe as tuas equipas e ligas</h3>
        <p class="muted-sm">A VORTA obtém o calendário oficial de jogos, estatísticas em direto, emblemas e liga-os aos canais da tua lista IPTV.</p>
        <button type="button" class="btn btn-primary" data-matches-action="prefs" data-focusable="true">
          ${TUNE_SVG}<span>Configurar O Meu Futebol</span>
        </button>
      </div>
    `;
  } else if (isLoadingGames && filtered.length === 0) {
    gridEl.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
          <div class="match-skeleton-card" aria-hidden="true">
            <div class="skel-row">
              <span class="skel-bar skel-w-28"></span>
              <span class="skel-bar skel-w-24"></span>
            </div>
            <div class="skel-arena">
              <span class="skel-circle"></span>
              <span class="skel-bar skel-w-20"></span>
              <span class="skel-circle"></span>
            </div>
            <div class="skel-bar skel-h-36"></div>
            <div class="skel-bar skel-h-40"></div>
          </div>
        `
      )
      .join('');
  } else if (filtered.length === 0) {
    const emptyTitle = fetchFailed
      ? 'Não foi possível carregar o calendário de jogos'
      : filter === 'live'
      ? 'Sem jogos a decorrer neste momento'
      : `Sem jogos agendados para ${activeDayObj.label}`;
    const emptyDesc = fetchFailed
      ? 'Verifica a ligação à internet e toca em Tentar Novamente.'
      : (matches || []).length > 0 && activeDayObj.key !== 'all'
      ? `Tens ${(matches || []).length} jogos nos restantes dias. Toca em "Todos os Dias" para ver o calendário completo.`
      : 'Não há jogos oficiais agendados para os filtros selecionados. Podes adicionar mais ligas ou atualizar.';
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>${escapeHtml(emptyTitle)}</h3>
        <p class="muted-sm">${escapeHtml(emptyDesc)}</p>
        <div class="matches-empty-btns">
          ${
            (matches || []).length > 0 && activeDayObj.key !== 'all'
              ? `<button type="button" class="btn btn-primary" data-mday="all" data-focusable="true">Ver todos os dias</button>`
              : `<button type="button" class="btn btn-secondary" data-matches-action="refresh" data-focusable="true">${fetchFailed ? 'Tentar novamente' : 'Atualizar'}</button>
                 <button type="button" class="btn btn-primary" data-matches-action="prefs" data-focusable="true">Editar equipas e ligas</button>`
          }
        </div>
      </div>
    `;
  } else {
    let lastLeague = '';

    gridEl.innerHTML = filtered
      .map((m, idx) => {
        const leagueGroup = m.leagueName || m.matchedLeagues[0] || m.matchedCustom[0] || 'Futebol';
        const leagueHeaderHtml =
          leagueGroup !== lastLeague
            ? `<div class="matches-day-header"><span>${escapeHtml(leagueGroup)}</span></div>`
            : '';
        lastLeague = leagueGroup;

        const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
        const channelOptions =
          Array.isArray(m.channelOptions) && m.channelOptions.length > 0
            ? m.channelOptions
            : groupMatchSourcesByChannel(m.sources || []);
        const primary = channelOptions[0]?.best || m.sources?.[0] || null;
        const channelDisplayLabel = formatMatchChannelSummary(channelOptions, primary);
        const art = m.artwork || {};
        const hasMatchup = Boolean(art.homeName && art.awayName);
        const score = art.liveScore;
        const isLiveNow = Boolean(m.isNow || score?.state === 'in');
        const isFinished = Boolean(m.isFinished || score?.state === 'post');
        const glowStyle = buildGlassGlowStyle(art);
        const canOpenDetail = Boolean(m.leagueSlug && !String(m.id).startsWith('custom:'));
        const stadiumUrl = hasMatchup
          ? getCachedStadiumPhoto(art.homeName || m.homeTeam, m.venueName) || 'assets/tv-stadium-bg.webp'
          : '';

        const dStart = new Date(m.startTs);
        const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

        const centerArenaHtml = score
          ? `<div class="arena-center">
               <div class="arena-scoreboard">
                 <span data-score-home>${escapeHtml(score.home)}</span>
                 <span class="score-sep">:</span>
                 <span data-score-away>${escapeHtml(score.away)}</span>
               </div>
               <span class="arena-clock ${score.state === 'in' ? 'is-live' : ''}" data-arena-clock>${escapeHtml(score.clock || '')}</span>
             </div>`
          : `<div class="arena-center">
               <div class="arena-kickoff">${escapeHtml(kickoffTime)}</div>
               <span class="arena-countdown" data-arena-countdown>${escapeHtml(isLiveNow ? timeInfo.label : timeInfo.sub)}</span>
             </div>`;

        const channelOriginTag =
          m.matchMode === 'epg'
            ? '<span class="match-ch-origin is-confirmed">EPG</span>'
            : '';

        const hasGroupActions = Boolean(primary || canOpenDetail);
        const isDirectOnly = Boolean((!primary && canOpenDetail) || (primary && !canOpenDetail));
        return `${leagueHeaderHtml}
          <article class="match-glass-card has-club-glow ${hasMatchup ? 'has-poster-fullbleed' : ''} ${isLiveNow ? 'is-live' : ''} ${canOpenDetail ? 'is-clickable' : ''}" style="${glowStyle}" data-match-idx="${idx}" ${canOpenDetail ? 'data-open-detail="true"' : ''} ${hasGroupActions ? 'tabindex="0" data-focus-group="true"' : ''} ${isDirectOnly ? 'data-focus-direct="true"' : ''}>
            ${
              hasMatchup
                ? `<div class="match-poster-bg" aria-hidden="true">
                     <img decoding="async" class="match-poster-stadium" src="${escapeHtml(stadiumUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="stadium" />
                     <div class="match-poster-glow"></div>
                     <div class="match-poster-scrim"></div>
                   </div>`
                : art.epgIcon
                ? `<img decoding="async" class="match-bg-poster" src="${escapeHtml(art.epgIcon)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
                : ''
            }

            <div class="match-card-top">
              <div class="match-time-wrap">
                ${
                  isLiveNow
                    ? `<span class="meta-live"><span class="live-dot"></span>Em direto</span>`
                    : isFinished
                    ? `<span class="meta-line">Terminado</span>`
                    : `<span class="meta-line">${escapeHtml(timeInfo.label)}</span>`
                }
              </div>
              ${
                canOpenDetail
                  ? `<span class="mc-detail-hint">${STATS_SVG}<span>Centro de Jogo</span></span>`
                  : ''
              }
            </div>

            ${
              hasMatchup
                ? `<div class="match-arena">
                     <div class="arena-side">
                       ${buildBadgeHtml(art.homeBadge, art.homeName, 'team-crest')}
                       <span class="arena-team-name">
                         ${escapeHtml(art.homeName)}
                         ${m.homeRedCards > 0 ? `<span class="match-red-card-badge" title="Cartão vermelho">🟥</span>` : ''}
                       </span>
                     </div>
                     ${centerArenaHtml}
                     <div class="arena-side">
                       ${buildBadgeHtml(art.awayBadge, art.awayName, 'team-crest')}
                       <span class="arena-team-name">
                         ${escapeHtml(art.awayName)}
                         ${m.awayRedCards > 0 ? `<span class="match-red-card-badge" title="Cartão vermelho">🟥</span>` : ''}
                       </span>
                     </div>
                   </div>
                   ${
                     m.venueName
                       ? `<div class="match-venue-line">${PIN_SVG}<span>${escapeHtml(m.venueCity ? `${m.venueName} · ${m.venueCity}` : m.venueName)}</span></div>`
                       : ''
                   }`
                : `<div class="match-card-body">
                     <h3 class="match-card-title">${escapeHtml(m.title)}</h3>
                     ${m.desc ? `<p class="match-card-desc">${escapeHtml(m.desc)}</p>` : ''}
                   </div>`
            }

            ${
              primary
                ? `<div class="match-card-channel">
                     <div class="match-ch-logo">
                       ${
                         primary.logo
                           ? `<img decoding="async" src="${escapeHtml(primary.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
                           : escapeHtml((channelDisplayLabel || 'TV').slice(0, 2).toUpperCase())
                       }
                     </div>
                     <div class="match-ch-meta">
                       <div class="match-ch-header">
                         <div class="match-ch-name">${escapeHtml(channelDisplayLabel)}</div>
                         ${channelOriginTag}
                       </div>
                     </div>
                   </div>

                   <div class="match-card-footer match-dual-footer">
                     ${
                       canOpenDetail
                         ? `<button type="button" class="btn btn-secondary btn-compact match-stats-btn" data-detail-idx="${idx}" data-focusable="true">
                              ${STATS_SVG}<span>Estatísticas</span>
                            </button>`
                         : ''
                     }
                     <button type="button" class="btn btn-primary btn-compact match-watch-btn" data-watch-idx="${idx}" data-focusable="true" data-group-default="true">
                       ${PLAY_SVG}<span>${isLiveNow ? 'Ver jogo' : 'Abrir canal'}</span>
                     </button>
                   </div>`
                : `${
                    canOpenDetail
                      ? `<div class="match-card-footer">
                           <button type="button" class="btn btn-secondary btn-compact btn-block" data-detail-idx="${idx}" data-focusable="true" data-group-default="true">
                             ${STATS_SVG}<span>Ver centro de jogo</span>
                           </button>
                         </div>`
                      : `<div class="match-no-channel">Canal não encontrado na tua lista IPTV</div>`
                  }`
            }

            ${
              isLiveNow
                ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct || 50}%"></div></div>`
                : ''
            }
          </article>
        `;
      })
      .join('');
  }

  if (savedScrollTop > 0) containerEl.scrollTop = savedScrollTop;
  restoreMatchesFocus(containerEl, focusSnap, filtered);

  sectionStateMap.set(containerEl, {
    sig,
    filtered,
    callbacks: { onFilterChange, onDayFilterChange, onWatchMatch, onOpenMatchDetail, onOpenPrefs, onRefreshGames }
  });

  if (!containerEl._vortaMatchesDelegated) {
    containerEl._vortaMatchesDelegated = true;
    containerEl.addEventListener('click', (event) => {
      const st = sectionStateMap.get(containerEl);
      if (!st) return;

      const dayBtn = event.target.closest('[data-mday]');
      if (dayBtn) {
        st.callbacks.onDayFilterChange?.(dayBtn.dataset.mday);
        return;
      }

      const filterBtn = event.target.closest('[data-mfilter]');
      if (filterBtn) {
        st.callbacks.onFilterChange?.(filterBtn.dataset.mfilter);
        return;
      }

      const actionBtn = event.target.closest('[data-matches-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.matchesAction;
        if (act === 'prefs') st.callbacks.onOpenPrefs?.();
        else if (act === 'refresh') st.callbacks.onRefreshGames?.();
        return;
      }

      const watchBtn = event.target.closest('[data-watch-idx]');
      if (watchBtn) {
        event.stopPropagation();
        const mIdx = Number(watchBtn.dataset.watchIdx);
        const match = st.filtered[mIdx];
        if (match) {
          st.callbacks.onWatchMatch?.(match);
        }
        return;
      }

      const detailBtn = event.target.closest('[data-detail-idx]');
      if (detailBtn) {
        event.stopPropagation();
        const mIdx = Number(detailBtn.dataset.detailIdx);
        const match = st.filtered[mIdx];
        if (match) {
          st.callbacks.onOpenMatchDetail?.(match);
        }
        return;
      }

      const clickableCard = event.target.closest('[data-open-detail="true"]');
      if (clickableCard) {
        const mIdx = Number(clickableCard.dataset.matchIdx);
        const match = st.filtered[mIdx];
        if (match) {
          st.callbacks.onOpenMatchDetail?.(match);
        }
      }
    });
  }
}

export function createSportsPrefsModal(modalEl) {
  const btnClose = modalEl.querySelector('#btn-sports-close');
  const searchInput = modalEl.querySelector('#sports-filter-input');
  const leaguesWrap = modalEl.querySelector('#sports-leagues-chips');
  const teamsWrap = modalEl.querySelector('#sports-teams-chips');
  const customInput = modalEl.querySelector('#sports-custom-input');
  const btnAddCustom = modalEl.querySelector('#btn-sports-add-custom');
  const customList = modalEl.querySelector('#sports-custom-chips');
  const btnSave = modalEl.querySelector('#btn-sports-save');

  let draft = { leagues: new Set(), teams: new Set(), customTerms: [] };
  let onSaveCb = null;
  let filterDebounceTimer = null;

  function close() {
    if (modalEl.classList.contains('hidden')) return false;
    clearTimeout(filterDebounceTimer);
    modalEl.classList.add('hidden');
    onSaveCb = null;
    return true;
  }

  function paintChips() {
    const q = normalizeText(searchInput.value);

    const visibleLeagues = LEAGUE_CATALOG.filter(
      (l) => !q || normalizeText(l.name).includes(q) || l.aliases.some((a) => normalizeText(a).includes(q))
    );
    leaguesWrap.innerHTML = visibleLeagues
      .map((l) => {
        const sel = draft.leagues.has(l.id);
        return `<button type="button" class="choice-item ${sel ? 'active' : ''}" aria-pressed="${sel ? 'true' : 'false'}" data-league-id="${l.id}" data-focusable="true">${escapeHtml(l.name)}</button>`;
      })
      .join('');

    const visibleTeams = TEAM_CATALOG.filter(
      (t) => !q || normalizeText(t.name).includes(q) || t.aliases.some((a) => normalizeText(a).includes(q))
    );
    teamsWrap.innerHTML = visibleTeams
      .map((t) => {
        const sel = draft.teams.has(t.id);
        return `<button type="button" class="choice-item ${sel ? 'active' : ''}" aria-pressed="${sel ? 'true' : 'false'}" data-team-id="${t.id}" data-focusable="true">${escapeHtml(t.name)}</button>`;
      })
      .join('');

    customList.innerHTML = draft.customTerms
      .map(
        (term, idx) =>
          `<button type="button" class="choice-item active" aria-pressed="true" data-remove-custom="${idx}" data-focusable="true">${escapeHtml(term)} &times;</button>`
      )
      .join('');
  }

  leaguesWrap.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-league-id]');
    if (!btn) return;
    const id = btn.dataset.leagueId;
    if (draft.leagues.has(id)) draft.leagues.delete(id);
    else draft.leagues.add(id);
    const on = draft.leagues.has(id);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  teamsWrap.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-team-id]');
    if (!btn) return;
    const id = btn.dataset.teamId;
    if (draft.teams.has(id)) draft.teams.delete(id);
    else draft.teams.add(id);
    const on = draft.teams.has(id);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  customList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-remove-custom]');
    if (!btn) return;
    draft.customTerms.splice(Number(btn.dataset.removeCustom), 1);
    paintChips();
  });

  function addCustomTerm() {
    const val = customInput.value.trim();
    if (!val) return;
    if (!draft.customTerms.some((t) => t.toLowerCase() === val.toLowerCase())) {
      draft.customTerms.push(val);
    }
    customInput.value = '';
    paintChips();
  }

  searchInput.addEventListener('input', () => {
    clearTimeout(filterDebounceTimer);
    filterDebounceTimer = setTimeout(paintChips, 150);
  });

  btnAddCustom.addEventListener('click', addCustomTerm);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCustomTerm();
    }
  });

  btnClose.addEventListener('click', close);
  btnSave.addEventListener('click', async () => {
    const result = {
      leagues: Array.from(draft.leagues),
      teams: Array.from(draft.teams),
      customTerms: [...draft.customTerms]
    };
    const cb = onSaveCb;
    close();
    if (cb) await cb(result);
  });

  return {
    open(currentPrefs, onSave) {
      draft = {
        leagues: new Set(currentPrefs?.leagues || []),
        teams: new Set(currentPrefs?.teams || []),
        customTerms: [...(currentPrefs?.customTerms || [])]
      };
      onSaveCb = onSave;
      searchInput.value = '';
      customInput.value = '';
      paintChips();
      modalEl.classList.remove('hidden');
      btnSave.focus();
    },
    close,
    isOpen: () => !modalEl.classList.contains('hidden')
  };
}

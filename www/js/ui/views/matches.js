import { ARROW_RIGHT_SVG, CHEV_UP_SVG, PLAY_SVG, REFRESH_SVG, TUNE_SVG, escapeHtml, sanitizeMediaUrl, teamInitials } from '../../core/utils.js';
import { focusManager } from '../../core/focus.js';
/**
 * Hub de Jogos & Seletor "O Meu Futebol" (VORTA — Agrupado por Competição)
 * - Jogos agrupados em cartões colapsáveis por competição dentro do seu dia (sem fragmentação)
 * - Linhas compactas (Equipa Casa + emblema | Placar/Minuto ou Hora/Canal | emblema + Equipa Fora)
 * - Tocar na linha abre o Centro de Jogo (estatísticas, atividade, onzes e botão Ver em direto)
 * - Botão ▶ à direita abre diretamente o canal de TV em 1 toque
 */

import {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  TOP_LEAGUE_IDS,
  formatCleanChannelDisplayName,
  formatMatchCountdown,
  getLeaguePriority,
  getSportsPrefs,
  groupMatchSourcesByChannel,
  normalizeText
} from '../../providers/sports-matcher.js';


const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];
const MONTHS_SHORT_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAYS_FULL_PT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function buildCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  const safeBadge = sanitizeMediaUrl(badgeUrl);
  if (safeBadge) {
    return `
      <span class="mr-crest">
        <img decoding="async" src="${escapeHtml(safeBadge)}" alt="" loading="lazy" referrerpolicy="no-referrer"
             data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `
    <span class="mr-crest">
      <span class="crest-fallback">${initials}</span>
    </span>
  `;
}

function buildLeagueLogoHtml(logoUrl, leagueName) {
  const initials = escapeHtml(teamInitials(leagueName, 'FT'));
  const safeLogo = sanitizeMediaUrl(logoUrl);
  if (safeLogo) {
    return `
      <span class="match-comp-logo">
        <img decoding="async" src="${escapeHtml(safeLogo)}" alt="" loading="lazy" referrerpolicy="no-referrer"
             data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `
    <span class="match-comp-logo">
      <span class="crest-fallback">${initials}</span>
    </span>
  `;
}

function formatMatchChannelShort(options, fallbackChannel) {
  if (Array.isArray(options) && options.length > 0) {
    return options[0].label;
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

function formatDaySectionLabel(offset, sampleTs) {
  const d = new Date(sampleTs);
  const datePart = `${d.getDate()} ${MONTHS_SHORT_PT[d.getMonth()]}`;
  if (offset === -1) return `Ontem · ${datePart}`;
  if (offset === 0) return `Hoje · ${datePart}`;
  if (offset === 1) return `Amanhã · ${datePart}`;
  return `${WEEKDAYS_PT[d.getDay()]} · ${datePart}`;
}

function buildDayTabs(nowTs) {
  const d2 = new Date(nowTs + 2 * 24 * 3600 * 1000);
  const d3 = new Date(nowTs + 3 * 24 * 3600 * 1000);
  return [
    { key: 'yesterday', label: 'Ontem', offset: -1 },
    { key: 'today', label: 'Hoje', offset: 0 },
    { key: 'tomorrow', label: 'Amanhã', offset: 1 },
    { key: 'day2', label: `${WEEKDAYS_PT[d2.getDay()]} ${d2.getDate()}`, offset: 2 },
    { key: 'day3', label: `${WEEKDAYS_PT[d3.getDay()]} ${d3.getDate()}`, offset: 3 },
    { key: 'all', label: 'Próximos dias', offset: null }
  ];
}

function formatHeroWeekdayTitle(activeDayObj, filter, nowTs) {
  if (filter === 'live') return 'Ao vivo';
  if (activeDayObj.offset === null) return 'Próximos dias';
  const target = new Date(nowTs + activeDayObj.offset * 24 * 3600 * 1000);
  return WEEKDAYS_FULL_PT[target.getDay()] || activeDayObj.label;
}

function formatHeroDateSubtitle(activeDayObj, filter, nowTs) {
  if (filter === 'live') return 'Jogos a decorrer agora';
  if (activeDayObj.offset === null) return 'Calendário completo';
  const target = new Date(nowTs + activeDayObj.offset * 24 * 3600 * 1000);
  return `${MONTHS_PT[target.getMonth()]} ${target.getDate()}`;
}

function getHeroCalendarDayNum(activeDayObj, nowTs) {
  const offset = activeDayObj?.offset ?? 0;
  const target = new Date(nowTs + offset * 24 * 3600 * 1000);
  return String(target.getDate());
}

export function getScoreOutcomeClasses(score) {
  if (!score) return { home: '', away: '' };
  const h = Number(score.home);
  const a = Number(score.away);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return { home: '', away: '' };
  if (h > a) return { home: ' is-winner', away: ' is-muted' };
  if (a > h) return { home: ' is-muted', away: ' is-winner' };
  return { home: ' is-muted', away: ' is-muted' };
}

function computeMatchStructureSig(list, extraKey = '') {
  const parts = [extraKey, String(list.length)];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const p = m.sources?.[0];
    const art = m.artwork || {};
    parts.push(
      `${m.id}|${m.leagueId || ''}|${m.leagueLogo || ''}|${p?.id || ''}|${art.homeBadge || ''}|${art.awayBadge || ''}|${m.isNow ? 1 : 0}|${m.isFinished ? 1 : 0}|${art.liveScore ? 1 : 0}|${m.homeRedCards || 0}|${m.awayRedCards || 0}`
    );
  }
  return parts.join('~');
}

export function sortMatchesForDisplay(list) {
  return (list || [])
    .map((m, origIdx) => ({ m, origIdx }))
    .sort((a, b) => {
      const rankA = a.m.isNow ? 0 : a.m.isFinished ? 2 : 1;
      const rankB = b.m.isNow ? 0 : b.m.isFinished ? 2 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const prioA = getLeaguePriority(a.m.leagueId, a.m.leagueName);
      const prioB = getLeaguePriority(b.m.leagueId, b.m.leagueName);
      if (prioA !== prioB) return prioA - prioB;
      const lgA = a.m.leagueName || '';
      const lgB = b.m.leagueName || '';
      if (lgA !== lgB) return lgA.localeCompare(lgB);
      return a.m.startTs - b.m.startTs || a.origIdx - b.origIdx;
    })
    .map((x) => x.m);
}

/**
 * Agrupa jogos estritamente por competição dentro do seu dia:
 * - Nunca divide a mesma competição em vários blocos no mesmo dia.
 * - Competições com jogos ao vivo sobem para o topo, depois ordenadas por prioridade (Champions, Liga Portugal, Premier...).
 * - Dentro de cada competição, jogos ordenados por estado (Ao vivo -> Agendado -> Terminado) e hora de início.
 */
export function groupMatchesByCompetition(list, { groupByDay = false, nowTs = Date.now() } = {}) {
  const items = Array.isArray(list) ? list : [];
  if (items.length === 0) return [];

  const dayMap = new Map();
  for (let i = 0; i < items.length; i++) {
    const m = items[i];
    const offset = groupByDay ? getDayOffsetFromNow(m.startTs, nowTs) : 0;
    const dayKey = groupByDay ? `d:${offset}` : 'single';
    let dayBucket = dayMap.get(dayKey);
    if (!dayBucket) {
      dayBucket = {
        dayKey,
        offset,
        dayLabel: groupByDay ? formatDaySectionLabel(offset, m.startTs) : '',
        compMap: new Map()
      };
      dayMap.set(dayKey, dayBucket);
    }

    const leagueName = m.leagueName || m.matchedLeagues?.[0] || m.matchedCustom?.[0] || 'Futebol';
    const compId = m.leagueId || leagueName;
    const compKey = `${dayKey}::${compId}`;
    let comp = dayBucket.compMap.get(compKey);
    if (!comp) {
      comp = {
        key: compKey,
        leagueId: m.leagueId || '',
        leagueName,
        leagueLogo: m.leagueLogo || '',
        priority: getLeaguePriority(m.leagueId, leagueName),
        hasLive: false,
        matches: []
      };
      dayBucket.compMap.set(compKey, comp);
    }
    if (!comp.leagueLogo && m.leagueLogo) comp.leagueLogo = m.leagueLogo;
    if (m.isNow || m.artwork?.liveScore?.state === 'in') comp.hasLive = true;
    comp.matches.push(m);
  }

  const orderedDays = Array.from(dayMap.values()).sort((a, b) => a.offset - b.offset);

  return orderedDays.map((day) => {
    const competitions = Array.from(day.compMap.values());
    for (let i = 0; i < competitions.length; i++) {
      competitions[i].matches.sort((a, b) => {
        const liveA = a.isNow || a.artwork?.liveScore?.state === 'in';
        const liveB = b.isNow || b.artwork?.liveScore?.state === 'in';
        const rankA = liveA ? 0 : a.isFinished ? 2 : 1;
        const rankB = liveB ? 0 : b.isFinished ? 2 : 1;
        if (rankA !== rankB) return rankA - rankB;
        return (a.startTs || 0) - (b.startTs || 0) || String(a.title || '').localeCompare(String(b.title || ''));
      });
    }
    competitions.sort((a, b) => {
      if (a.hasLive !== b.hasLive) return a.hasLive ? -1 : 1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.leagueName.localeCompare(b.leagueName);
    });
    return {
      dayKey: day.dayKey,
      dayLabel: day.dayLabel,
      competitions
    };
  });
}

function captureMatchesFocus(containerEl, prevState) {
  const active = document.activeElement;
  if (!active || !containerEl.contains(active)) return null;

  if (active.dataset.mday) return { kind: 'mday', val: active.dataset.mday };
  if (active.dataset.mfilter) return { kind: 'mfilter', val: active.dataset.mfilter };
  if (active.dataset.matchesAction) return { kind: 'action', val: active.dataset.matchesAction };
  if (active.dataset.toggleComp) return { kind: 'comp', val: active.dataset.toggleComp };

  const row = active.closest('[data-match-idx]');
  if (row) {
    const mIdx = Number(row.dataset.matchIdx);
    const matchId = prevState?.flatMatches?.[mIdx]?.id || '';
    if (matchId) {
      if (active.dataset.watchIdx !== undefined) return { kind: 'watch', matchId };
      return { kind: 'detail', matchId };
    }
  }
  return null;
}

function restoreMatchesFocus(containerEl, snap, flatMatches) {
  if (!snap) return;
  let target = null;

  if (snap.kind === 'mday') {
    target = containerEl.querySelector(`[data-mday="${CSS.escape(snap.val)}"]`);
  } else if (snap.kind === 'mfilter') {
    target = containerEl.querySelector(`[data-mfilter="${CSS.escape(snap.val)}"]`);
  } else if (snap.kind === 'action') {
    target = containerEl.querySelector(`[data-matches-action="${CSS.escape(snap.val)}"]`);
  } else if (snap.kind === 'comp') {
    target = containerEl.querySelector(`[data-toggle-comp="${CSS.escape(snap.val)}"]`);
  } else if (snap.matchId && Array.isArray(flatMatches)) {
    const newIdx = flatMatches.findIndex((m) => m.id === snap.matchId);
    if (newIdx !== -1) {
      const row = containerEl.querySelector(`[data-match-idx="${newIdx}"]`);
      if (row) {
        target =
          snap.kind === 'watch'
            ? row.querySelector('[data-watch-idx]') || row.querySelector('.match-row-main')
            : row.querySelector('.match-row-main');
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
  fetchError = '',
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

  const groupByDay = filter !== 'live' && activeDayObj.offset === null;
  const daySections = groupMatchesByCompetition(filtered, { groupByDay, nowTs });

  const flatMatches = [];
  for (let d = 0; d < daySections.length; d++) {
    const comps = daySections[d].competitions;
    for (let c = 0; c < comps.length; c++) {
      const ms = comps[c].matches;
      for (let k = 0; k < ms.length; k++) {
        flatMatches.push(ms[k]);
      }
    }
  }

  const liveCount = (matches || []).filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in').length;
  const sig = computeMatchStructureSig(
    flatMatches,
    `${filter}|${activeDayObj.key}|${hasSelection ? 1 : 0}|${isLoadingGames ? 1 : 0}|${fetchFailed ? 1 : 0}|${(matches || []).length}|${liveCount}`
  );
  const prevState = sectionStateMap.get(containerEl);
  const collapsedSet = prevState?.collapsedSet || new Set();

  if (prevState && prevState.sig === sig && flatMatches.length > 0 && containerEl.querySelector('#matches-comp-list')) {
    prevState.flatMatches = flatMatches;
    prevState.callbacks = { onFilterChange, onDayFilterChange, onWatchMatch, onOpenMatchDetail, onOpenPrefs, onRefreshGames };

    const refreshBtn = containerEl.querySelector('[data-matches-action="refresh"]');
    if (refreshBtn) refreshBtn.classList.toggle('is-syncing', Boolean(isLoadingGames));

    for (let idx = 0; idx < flatMatches.length; idx++) {
      const m = flatMatches[idx];
      const row = containerEl.querySelector(`[data-match-idx="${idx}"]`);
      if (!row) continue;

      const score = m.artwork?.liveScore;
      const isLiveNow = Boolean(m.isNow || score?.state === 'in');
      row.classList.toggle('is-live', isLiveNow);

      const sbHome = row.querySelector('[data-score-home]');
      const sbAway = row.querySelector('[data-score-away]');
      if (sbHome && sbAway && score) {
        sbHome.textContent = score.home;
        sbAway.textContent = score.away;
        const out = getScoreOutcomeClasses(score);
        const hTeam = row.querySelector('.mr-team.is-home');
        const aTeam = row.querySelector('.mr-team.is-away');
        sbHome.classList.toggle('is-winner', out.home === ' is-winner');
        sbHome.classList.toggle('is-muted', out.home === ' is-muted');
        sbAway.classList.toggle('is-winner', out.away === ' is-winner');
        sbAway.classList.toggle('is-muted', out.away === ' is-muted');
        hTeam?.classList.toggle('is-winner', out.home === ' is-winner');
        hTeam?.classList.toggle('is-muted', out.home === ' is-muted');
        aTeam?.classList.toggle('is-winner', out.away === ' is-winner');
        aTeam?.classList.toggle('is-muted', out.away === ' is-muted');
      }

      const clockEl = row.querySelector('[data-mr-clock]');
      if (clockEl && score) {
        clockEl.textContent = score.clock || (m.isFinished ? 'Final' : '');
        clockEl.classList.toggle('is-live', isLiveNow);
      }
    }
    return;
  }

  const savedScrollTop = containerEl.scrollTop;
  const focusSnap = captureMatchesFocus(containerEl, prevState);

  const heroTitle = formatHeroWeekdayTitle(activeDayObj, filter, nowTs);
  const heroSubtitle = formatHeroDateSubtitle(activeDayObj, filter, nowTs);
  const calDayNum = getHeroCalendarDayNum(activeDayObj, nowTs);
  const liveActive = filter === 'live';
  const teamsActive = filter === 'teams';
  const subbarOpen = Boolean(prevState?.subbarOpen);
  const curDayIdx = Math.max(0, dayTabs.findIndex((d) => d.key === activeDayObj.key));
  const nextDayKey = dayTabs[(curDayIdx + 1) % dayTabs.length]?.key || 'tomorrow';

  const dayPillsHtml = dayTabs
    .map((d) => {
      const isDayActive = activeDayObj.key === d.key && filter !== 'live';
      return `
        <button type="button" class="tab-item ${isDayActive ? 'active' : ''}" role="tab" aria-selected="${isDayActive ? 'true' : 'false'}" data-mday="${escapeHtml(d.key)}" data-focusable="true">
          ${escapeHtml(d.label)}
        </button>
      `;
    })
    .join('');

  containerEl.innerHTML = `
    <div class="matches-view">
      <div class="matches-hero-bar">
        <div class="matches-hero-headings">
          <h1 class="matches-hero-title">${escapeHtml(heroTitle)}</h1>
          <p class="matches-hero-date">${escapeHtml(heroSubtitle)}</p>
        </div>

        <div class="matches-hero-actions">
          <button type="button" class="icon-btn matches-circle-btn" data-mday="${escapeHtml(nextDayKey)}" data-focusable="true" aria-label="Dia seguinte" title="Dia seguinte">
            ${ARROW_RIGHT_SVG}
          </button>
          <button type="button" class="matches-live-pill${liveActive ? ' active' : ''}" aria-pressed="${liveActive ? 'true' : 'false'}" data-mfilter="${liveActive ? 'all' : 'live'}" data-focusable="true">
            <span class="live-dot"></span><span>Ao vivo${liveCount > 0 ? ` (${liveCount})` : ''}</span>
          </button>
          <button type="button" class="icon-btn matches-cal-btn${subbarOpen ? ' is-open' : ''}" data-matches-action="toggle-cal" aria-expanded="${subbarOpen ? 'true' : 'false'}" data-focusable="true" aria-label="Calendário e filtros" title="Calendário e filtros">
            <span class="matches-cal-badge">${escapeHtml(calDayNum)}</span>
          </button>
        </div>
      </div>

      <div class="matches-subbar${subbarOpen ? ' is-open' : ''}" id="matches-subbar">
        <div class="tabs-strip" role="tablist" aria-label="Dias">
          ${dayPillsHtml}
        </div>
        <div class="matches-subbar-tools">
          <button type="button" class="choice-item matches-teams-chip${teamsActive ? ' active' : ''}" aria-pressed="${teamsActive ? 'true' : 'false'}" data-mfilter="${teamsActive ? 'all' : 'teams'}" data-focusable="true">
            As minhas equipas
          </button>
          <button type="button" class="icon-btn is-surface ${isLoadingGames ? 'is-syncing' : ''}" data-matches-action="refresh" data-focusable="true" aria-label="Atualizar jogos" title="Atualizar jogos e resultados">
            ${REFRESH_SVG}
          </button>
          <button type="button" class="icon-btn is-surface" data-matches-action="prefs" data-focusable="true" aria-label="Gerir equipas e ligas" title="Gerir equipas e ligas">
            ${TUNE_SVG}
          </button>
        </div>
      </div>

      <div id="matches-comp-list" class="matches-list"></div>
    </div>
  `;

  const listEl = containerEl.querySelector('#matches-comp-list');

  if (!hasSelection) {
    listEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>Escolhe as tuas equipas e ligas</h3>
        <p class="muted-sm">A VORTA obtém o calendário oficial de jogos, estatísticas em direto, emblemas e liga-os aos canais da tua lista IPTV.</p>
        <button type="button" class="btn btn-primary" data-matches-action="prefs" data-focusable="true">
          ${TUNE_SVG}<span>Gerir equipas</span>
        </button>
      </div>
    `;
  } else if (isLoadingGames && flatMatches.length === 0) {
    listEl.innerHTML = Array.from({ length: 2 })
      .map(
        () => `
          <div class="match-skeleton-card" aria-hidden="true">
            <div class="skel-row">
              <span class="skel-bar skel-w-28"></span>
              <span class="skel-bar skel-w-20"></span>
            </div>
            <div class="skel-comp-row">
              <span class="skel-bar skel-w-28"></span>
              <span class="skel-circle"></span>
              <span class="skel-bar skel-w-20"></span>
              <span class="skel-circle"></span>
              <span class="skel-bar skel-w-28"></span>
            </div>
            <div class="skel-comp-row">
              <span class="skel-bar skel-w-24"></span>
              <span class="skel-circle"></span>
              <span class="skel-bar skel-w-20"></span>
              <span class="skel-circle"></span>
              <span class="skel-bar skel-w-24"></span>
            </div>
          </div>
        `
      )
      .join('');
  } else if (flatMatches.length === 0) {
    const emptyTitle = fetchFailed
      ? 'Não foi possível carregar o calendário de jogos'
      : filter === 'live'
      ? 'Sem jogos a decorrer neste momento'
      : `Sem jogos agendados para ${activeDayObj.label}`;
    const emptyDesc = fetchFailed
      ? `Sem resposta da ESPN${fetchError ? ` (${fetchError})` : ''}. Verifica a ligação e toca em Tentar.`
      : (matches || []).length > 0 && activeDayObj.key !== 'all'
      ? `Tens ${(matches || []).length} jogos agendados noutros dias. Toca em "Próximos dias" para ver o calendário completo.`
      : 'Não há jogos oficiais agendados para os filtros selecionados. Ativa as competições principais em "Gerir equipas" ou atualiza.';
    listEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>${escapeHtml(emptyTitle)}</h3>
        <p class="muted-sm">${escapeHtml(emptyDesc)}</p>
        <div class="matches-empty-btns">
          ${
            (matches || []).length > 0 && activeDayObj.key !== 'all'
              ? `<button type="button" class="btn btn-primary" data-mday="all" data-focusable="true">Próximos dias</button>`
              : `<button type="button" class="btn btn-primary" data-matches-action="prefs" data-focusable="true">Gerir equipas</button>
                 <button type="button" class="btn btn-ghost" data-matches-action="refresh" data-focusable="true">${fetchFailed ? 'Tentar' : 'Atualizar'}</button>`
          }
        </div>
      </div>
    `;
  } else {
    let flatIdx = 0;
    const chunks = [];

    for (let d = 0; d < daySections.length; d++) {
      const daySec = daySections[d];
      if (daySec.dayLabel) {
        chunks.push(`<div class="matches-day-header"><span>${escapeHtml(daySec.dayLabel)}</span></div>`);
      }

      for (let c = 0; c < daySec.competitions.length; c++) {
        const comp = daySec.competitions[c];
        const isCollapsed = collapsedSet.has(comp.key);

        const rowsHtml = comp.matches
          .map((m) => {
            const idx = flatIdx++;
            const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
            const channelOptions =
              Array.isArray(m.channelOptions) && m.channelOptions.length > 0
                ? m.channelOptions
                : groupMatchSourcesByChannel(m.sources || []);
            const primary = channelOptions[0]?.best || m.sources?.[0] || null;
            const channelShort = primary ? formatMatchChannelShort(channelOptions, primary) : '';

            const art = m.artwork || {};
            const hasMatchup = Boolean(art.homeName && art.awayName);
            const score = art.liveScore;
            const isLiveNow = Boolean(m.isNow || score?.state === 'in');
            const isFinished = Boolean(m.isFinished || score?.state === 'post');
            const canOpenDetail = Boolean(m.leagueSlug && !String(m.id).startsWith('custom:'));

            const dStart = new Date(m.startTs);
            const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

            const mainActionAttr = canOpenDetail
              ? `data-detail-idx="${idx}"`
              : primary
              ? `data-watch-idx="${idx}"`
              : '';

            const homeRedHtml = m.homeRedCards > 0 ? '<span class="mr-red-dot" title="Cartão vermelho"></span>' : '';
            const awayRedHtml = m.awayRedCards > 0 ? '<span class="mr-red-dot" title="Cartão vermelho"></span>' : '';

            const outcome = getScoreOutcomeClasses(score);
            let centerTopHtml = '';
            let centerSubHtml = '';
            if (score) {
              centerTopHtml = `${homeRedHtml}<span class="mr-digit${outcome.home}" data-score-home>${escapeHtml(score.home)}</span><span class="mr-colon">:</span><span class="mr-digit${outcome.away}" data-score-away>${escapeHtml(score.away)}</span>${awayRedHtml}`;
              const subText = isLiveNow ? (score.clock || 'Ao vivo') : (isFinished ? '' : timeInfo.label);
              centerSubHtml = subText ? `<span class="mr-sub${isLiveNow ? ' is-live' : ''}" data-mr-clock>${escapeHtml(subText)}</span>` : '';
            } else {
              centerTopHtml = `<span>${escapeHtml(kickoffTime)}</span>`;
              const subText = channelShort || timeInfo.sub;
              centerSubHtml = subText ? `<span class="mr-sub">${escapeHtml(subText)}</span>` : '';
            }

            const mainInnerHtml = hasMatchup
              ? `
                <span class="match-row-grid">
                  <span class="mr-team is-home${outcome.home}">
                    <span class="mr-name">${escapeHtml(art.homeName)}</span>
                    ${buildCrestHtml(art.homeBadge, art.homeName)}
                  </span>
                  <span class="mr-center">
                    <span class="mr-score-line${isLiveNow ? ' is-live' : ''}">${centerTopHtml}</span>
                    ${centerSubHtml}
                  </span>
                  <span class="mr-team is-away${outcome.away}">
                    ${buildCrestHtml(art.awayBadge, art.awayName)}
                    <span class="mr-name">${escapeHtml(art.awayName)}</span>
                  </span>
                </span>
              `
              : `
                <span class="match-row-custom">
                  <span class="mr-custom-title">${escapeHtml(m.title)}</span>
                  <span class="mr-sub">${escapeHtml(channelShort || kickoffTime)}</span>
                </span>
              `;

            return `
              <div class="match-comp-row${isLiveNow ? ' is-live' : ''}" data-match-idx="${idx}">
                <button type="button" class="match-row-main" ${mainActionAttr} data-focusable="true" aria-label="Centro de jogo: ${escapeHtml(m.title)}">
                  ${mainInnerHtml}
                </button>
                ${
                  primary && canOpenDetail
                    ? `<button type="button" class="match-row-play${isLiveNow ? ' is-live' : ''}" data-watch-idx="${idx}" data-focusable="true" aria-label="Ver ${escapeHtml(m.title)} em ${escapeHtml(channelShort || 'TV')}" title="${escapeHtml(channelShort ? `Ver em ${channelShort}` : 'Abrir canal')}">
                         ${PLAY_SVG}
                       </button>`
                    : ''
                }
              </div>
            `;
          })
          .join('');

        chunks.push(`
          <section class="match-comp-card${isCollapsed ? ' is-collapsed' : ''}" data-comp-card="${escapeHtml(comp.key)}">
            <button type="button" class="match-comp-head" data-toggle-comp="${escapeHtml(comp.key)}" aria-expanded="${isCollapsed ? 'false' : 'true'}" data-focusable="true">
              ${buildLeagueLogoHtml(comp.leagueLogo, comp.leagueName)}
              <span class="match-comp-title">${escapeHtml(comp.leagueName)}</span>
              <span class="section-count">${comp.matches.length}</span>
              <span class="match-comp-chev" aria-hidden="true">${CHEV_UP_SVG}</span>
            </button>
            <div class="match-comp-rows${isCollapsed ? ' hidden' : ''}">
              ${rowsHtml}
            </div>
          </section>
        `);
      }
    }

    listEl.innerHTML = chunks.join('');
  }

  if (savedScrollTop > 0) containerEl.scrollTop = savedScrollTop;
  restoreMatchesFocus(containerEl, focusSnap, flatMatches);

  sectionStateMap.set(containerEl, {
    sig,
    flatMatches,
    collapsedSet,
    subbarOpen,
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
        else if (act === 'toggle-cal') {
          st.subbarOpen = !st.subbarOpen;
          actionBtn.classList.toggle('is-open', st.subbarOpen);
          actionBtn.setAttribute('aria-expanded', st.subbarOpen ? 'true' : 'false');
          containerEl.querySelector('#matches-subbar')?.classList.toggle('is-open', st.subbarOpen);
        }
        return;
      }

      const toggleCompBtn = event.target.closest('[data-toggle-comp]');
      if (toggleCompBtn) {
        const compKey = toggleCompBtn.dataset.toggleComp;
        const card = toggleCompBtn.closest('.match-comp-card');
        const rows = card?.querySelector('.match-comp-rows');
        const willCollapse = !st.collapsedSet.has(compKey);
        if (willCollapse) st.collapsedSet.add(compKey);
        else st.collapsedSet.delete(compKey);
        card?.classList.toggle('is-collapsed', willCollapse);
        rows?.classList.toggle('hidden', willCollapse);
        toggleCompBtn.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
        return;
      }

      const detailBtn = event.target.closest('[data-detail-idx]');
      if (detailBtn) {
        event.stopPropagation();
        const mIdx = Number(detailBtn.dataset.detailIdx);
        const match = st.flatMatches?.[mIdx];
        if (match) {
          st.callbacks.onOpenMatchDetail?.(match);
        }
        return;
      }

      const watchBtn = event.target.closest('[data-watch-idx]');
      if (watchBtn) {
        event.stopPropagation();
        const mIdx = Number(watchBtn.dataset.watchIdx);
        const match = st.flatMatches?.[mIdx];
        if (match) {
          st.callbacks.onWatchMatch?.(match);
        }
      }
    });
  }
}

export function createSportsPrefsModal(modalEl) {
  const btnClose = modalEl.querySelector('#btn-sports-close');
  const searchInput = modalEl.querySelector('#sports-filter-input');
  const leaguesWrap = modalEl.querySelector('#sports-leagues-chips');
  const btnTop8 = modalEl.querySelector('#btn-sports-top8');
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
        return `<button type="button" class="choice-item ${sel ? 'active' : ''}" aria-pressed="${sel ? 'true' : 'false'}" data-league-id="${escapeHtml(l.id)}" data-focusable="true">${escapeHtml(l.name)}</button>`;
      })
      .join('');

    const visibleTeams = TEAM_CATALOG.filter(
      (t) => !q || normalizeText(t.name).includes(q) || t.aliases.some((a) => normalizeText(a).includes(q))
    );
    teamsWrap.innerHTML = visibleTeams
      .map((t) => {
        const sel = draft.teams.has(t.id);
        return `<button type="button" class="choice-item ${sel ? 'active' : ''}" aria-pressed="${sel ? 'true' : 'false'}" data-team-id="${escapeHtml(t.id)}" data-focusable="true">${escapeHtml(t.name)}</button>`;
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

  btnTop8?.addEventListener('click', () => {
    TOP_LEAGUE_IDS.forEach((id) => draft.leagues.add(id));
    paintChips();
  });
  btnAddCustom.addEventListener('click', addCustomTerm);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      addCustomTerm();
    }
  });

  btnClose.addEventListener('click', close);
  btnSave.addEventListener('click', async () => {
    const result = {
      version: 2,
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

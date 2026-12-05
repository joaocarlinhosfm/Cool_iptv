/**
 * Hub de Jogos & Seletor "O Meu Futebol" (VORTA v1.6 — Liquid Obsidian Glass)
 * - Atualização in-place por assinatura estrutural (zero flicker nos emblemas, preserva scroll e foco D-Pad)
 * - Debounce de 150 ms no filtro do modal O Meu Futebol
 */

import {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  extractQualityBadge,
  formatMatchCountdown,
  getSportsPrefs,
  normalizeText
} from '../../providers/sports-matcher.js';
import { hexToRgba } from '../../providers/sports-artwork.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
        <img src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer"
             onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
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

function formatSourcePillLabel(src, sIdx, allSources, matchMode) {
  if (matchMode === 'rights' && src._slotLabel) {
    return src._slotLabel;
  }
  const q = extractQualityBadge(src.name);
  const sameQCount = allSources.filter((s) => extractQualityBadge(s.name) === q).length;
  const shortCh = String(src.name || '')
    .replace(/^(?:PT|POR|UK|ES|FR|IT|DE|VIP)\s*[:|\-]\s*/i, '')
    .replace(/\b(?:4K|UHD|FHD|HD|SD|HEVC|RAW|50FPS)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);

  if (q === 'STD') return shortCh || `Fonte ${sIdx + 1}`;
  if (sameQCount > 1 && shortCh) return `${q} · ${shortCh}`;
  return q;
}

function computeMatchStructureSig(list, extraKey = '') {
  const parts = [extraKey, String(list.length)];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const p = m.sources?.[0];
    const art = m.artwork || {};
    parts.push(
      `${m.id}|${m.matchMode}|${p?.id || ''}|${(m.sources || []).length}|${art.homeBadge || ''}|${art.awayBadge || ''}|${m.isFinished ? 1 : 0}|${art.liveScore ? 1 : 0}`
    );
  }
  return parts.join('~');
}


function getMatchDayBucket(m, nowTs) {
  if (m.isNow || m.artwork?.liveScore?.state === 'in') return 'A Dar Agora';
  if (m.isFinished || m.artwork?.liveScore?.state === 'post') return 'Terminados';

  const dStart = new Date(m.startTs);
  const dNow = new Date(nowTs);
  if (
    dStart.getDate() === dNow.getDate() &&
    dStart.getMonth() === dNow.getMonth() &&
    dStart.getFullYear() === dNow.getFullYear()
  ) {
    return 'Hoje';
  }
  const tomorrow = new Date(dNow);
  tomorrow.setDate(dNow.getDate() + 1);
  if (
    dStart.getDate() === tomorrow.getDate() &&
    dStart.getMonth() === tomorrow.getMonth() &&
    dStart.getFullYear() === tomorrow.getFullYear()
  ) {
    return 'Amanhã';
  }
  return 'Próximos Dias';
}

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const TUNE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>`;
const REFRESH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;

const stripStateMap = new WeakMap();

export function renderMatchesStrip(stripEl, matches, { onWatchChannel, onOpenAllMatches, onOpenPrefs }) {
  const nowTs = Date.now();
  const next36h = nowTs + 36 * 3600 * 1000;
  const relevant = (matches || [])
    .filter((m) => !m.isFinished && (m.isNow || m.startTs <= next36h))
    .slice(0, 10);

  if (relevant.length === 0) {
    stripEl.innerHTML = '';
    stripEl.classList.add('hidden');
    stripStateMap.delete(stripEl);
    return;
  }

  stripEl.classList.remove('hidden');

  const sig = computeMatchStructureSig(relevant, String(matches.length));
  const prevState = stripStateMap.get(stripEl);

  if (prevState && prevState.sig === sig && stripEl.querySelector('.matches-strip-rail')) {
    prevState.relevant = relevant;
    prevState.callbacks = { onWatchChannel, onOpenAllMatches, onOpenPrefs };

    for (let idx = 0; idx < relevant.length; idx++) {
      const m = relevant[idx];
      const card = stripEl.querySelector(`[data-mini-idx="${idx}"]`);
      if (!card) continue;
      const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const score = m.artwork?.liveScore;
      const isLiveNow = Boolean(m.isNow || score?.state === 'in');
      card.classList.toggle('is-live', isLiveNow);

      const scoreEl = card.querySelector('[data-mini-score]');
      if (scoreEl && score) {
        scoreEl.innerHTML = `${escapeHtml(score.home)}<span class="score-sep">-</span>${escapeHtml(score.away)}`;
      }
      const clockEl = card.querySelector('[data-mini-clock]');
      if (clockEl && score) {
        clockEl.textContent = score.clock || '';
        clockEl.classList.toggle('is-live', score.state === 'in');
      }
      const timeChip = card.querySelector('.mini-time-chip');
      if (timeChip && !isLiveNow) {
        timeChip.textContent = timeInfo.label;
      }
      const progFill = card.querySelector('.ch-edge-progress-fill');
      if (progFill && isLiveNow) {
        progFill.style.width = `${timeInfo.progressPct || 50}%`;
      }
    }
    return;
  }

  const prevRail = stripEl.querySelector('.matches-strip-rail');
  const savedScrollLeft = prevRail ? prevRail.scrollLeft : 0;

  stripEl.innerHTML = `
    <div class="matches-strip-head">
      <div class="matches-strip-title">
        <span class="live-dot"></span>
        <span>Os Teus Jogos</span>
      </div>
      <div class="matches-strip-actions">
        <button type="button" class="strip-link-btn" data-strip-action="prefs" data-focusable="true">Equipas</button>
        <button type="button" class="strip-link-btn" data-strip-action="all" data-focusable="true">Ver todos (${matches.length})</button>
      </div>
    </div>
    <div class="matches-strip-rail">
      ${relevant
        .map((m, idx) => {
          const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
          const primaryCh = m.sources?.[0] || null;
          const qBadge = primaryCh ? extractQualityBadge(primaryCh.name) : '';
          const art = m.artwork || {};
          const hasMatchup = Boolean(art.homeName && art.awayName);
          const score = art.liveScore;
          const isLiveNow = Boolean(m.isNow || score?.state === 'in');
          const glowStyle = buildGlassGlowStyle(art);

          const centerHtml = score
            ? `<div class="mini-score-box">
                 <span class="mini-score" data-mini-score>${escapeHtml(score.home)}<span class="score-sep">-</span>${escapeHtml(score.away)}</span>
                 <span class="mini-clock ${score.state === 'in' ? 'is-live' : ''}" data-mini-clock>${escapeHtml(score.clock || '')}</span>
               </div>`
            : `<div class="mini-vs">${isLiveNow ? 'A DAR' : 'VS'}</div>`;

          return `
            <button type="button" class="match-mini-card has-club-glow ${isLiveNow ? 'is-live' : ''}" style="${glowStyle}" data-mini-idx="${idx}" data-focusable="true">
              <div class="mini-card-top">
                ${
                  isLiveNow
                    ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
                    : `<span class="mini-time-chip">${escapeHtml(timeInfo.label)}</span>`
                }
                <span class="mini-tag">${escapeHtml(m.leagueName || m.matchedTeams[0] || 'Futebol')}</span>
              </div>

              ${
                hasMatchup
                  ? `<div class="mini-matchup">
                       <div class="mini-team">
                         ${buildBadgeHtml(art.homeBadge, art.homeName, 'mini-crest')}
                         <span class="mini-team-name">${escapeHtml(art.homeName)}</span>
                       </div>
                       ${centerHtml}
                       <div class="mini-team">
                         ${buildBadgeHtml(art.awayBadge, art.awayName, 'mini-crest')}
                         <span class="mini-team-name">${escapeHtml(art.awayName)}</span>
                       </div>
                     </div>`
                  : `<div class="mini-title">${escapeHtml(m.title)}</div>`
              }

              <div class="mini-bottom">
                <span class="mini-channel">${escapeHtml(primaryCh ? primaryCh.name : 'Sem canal na lista')}</span>
                ${
                  primaryCh
                    ? `<span class="mini-play-pill">${PLAY_SVG}<span>${qBadge && qBadge !== 'STD' ? qBadge : 'Ver'}</span></span>`
                    : ''
                }
              </div>
              ${
                isLiveNow
                  ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct || 50}%"></div></div>`
                  : ''
              }
            </button>
          `;
        })
        .join('')}
    </div>
  `;

  const newRail = stripEl.querySelector('.matches-strip-rail');
  if (newRail && savedScrollLeft > 0) newRail.scrollLeft = savedScrollLeft;

  stripStateMap.set(stripEl, {
    sig,
    relevant,
    callbacks: { onWatchChannel, onOpenAllMatches, onOpenPrefs }
  });

  if (!stripEl._vortaStripDelegated) {
    stripEl._vortaStripDelegated = true;
    stripEl.addEventListener('click', (event) => {
      const st = stripStateMap.get(stripEl);
      if (!st) return;

      const actionBtn = event.target.closest('[data-strip-action]');
      if (actionBtn) {
        if (actionBtn.dataset.stripAction === 'prefs') st.callbacks.onOpenPrefs?.();
        else if (actionBtn.dataset.stripAction === 'all') st.callbacks.onOpenAllMatches?.();
        return;
      }

      const cardBtn = event.target.closest('[data-mini-idx]');
      if (cardBtn) {
        const m = st.relevant[Number(cardBtn.dataset.miniIdx)];
        if (m?.sources?.[0]) {
          st.callbacks.onWatchChannel?.(m.sources[0], m.sources);
        } else {
          st.callbacks.onOpenAllMatches?.();
        }
      }
    });
  }
}

const sectionStateMap = new WeakMap();

export function renderMatchesSection(containerEl, {
  matches,
  profile,
  isLoadingGames,
  fetchFailed = false,
  filter = 'all',
  onFilterChange,
  onWatchChannel,
  onOpenPrefs,
  onRefreshGames
}) {
  const prefs = getSportsPrefs(profile);
  const nowTs = Date.now();
  const hasSelection = prefs.leagues.length > 0 || prefs.teams.length > 0 || prefs.customTerms.length > 0;

  let filtered = matches || [];
  if (filter === 'live') {
    filtered = filtered.filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in');
  } else if (filter === 'teams') {
    filtered = filtered.filter((m) => m.hasTeamMatch);
  }

  const liveCount = (matches || []).filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in').length;
  const sig = computeMatchStructureSig(
    filtered,
    `${filter}|${hasSelection ? 1 : 0}|${isLoadingGames ? 1 : 0}|${fetchFailed ? 1 : 0}|${(matches || []).length}|${liveCount}`
  );
  const prevState = sectionStateMap.get(containerEl);

  if (prevState && prevState.sig === sig && filtered.length > 0 && containerEl.querySelector('#matches-cards-grid')) {
    prevState.filtered = filtered;
    prevState.callbacks = { onFilterChange, onWatchChannel, onOpenPrefs, onRefreshGames };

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
  const selectedSourceIdx = prevState?.selectedSourceIdx || new Map();

  containerEl.innerHTML = `
    <div class="matches-view">
      <div class="matches-toolbar">
        <div class="matches-filter-pills">
          <button type="button" class="filter-chip ${filter === 'all' ? 'active' : ''}" data-mfilter="all" data-focusable="true">
            Todos (${(matches || []).length})
          </button>
          <button type="button" class="filter-chip ${filter === 'live' ? 'active' : ''}" data-mfilter="live" data-focusable="true">
            <span class="live-dot"></span>A Dar (${liveCount})
          </button>
          <button type="button" class="filter-chip ${filter === 'teams' ? 'active' : ''}" data-mfilter="teams" data-focusable="true">
            As Minhas Equipas
          </button>
        </div>

        <div class="matches-toolbar-right">
          <button type="button" class="icon-glass-btn ${isLoadingGames ? 'is-syncing' : ''}" data-matches-action="refresh" data-focusable="true" title="Atualizar Jogos e Resultados">
            ${REFRESH_SVG}
          </button>
          <button type="button" class="pill-glass-btn" data-matches-action="prefs" data-focusable="true">
            ${TUNE_SVG}<span>Equipas e Ligas</span>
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
        <p class="muted-sm">A VORTA obtém o calendário oficial de jogos, emblemas e resultados, e liga-os aos canais da tua lista IPTV.</p>
        <button type="button" class="pill-primary-btn" data-matches-action="prefs" data-focusable="true">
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
      : 'Sem jogos previstos nos próximos 4 dias';
    const emptyDesc = fetchFailed
      ? 'Verifica a ligação à internet e toca em Tentar Novamente.'
      : filter === 'live'
      ? 'Muda para o filtro Todos para ver os jogos de hoje e amanhã.'
      : 'Não há jogos oficiais agendados para os filtros selecionados. Podes adicionar mais ligas ou atualizar.';
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>${emptyTitle}</h3>
        <p class="muted-sm">${emptyDesc}</p>
        <div class="matches-empty-btns">
          <button type="button" class="pill-glass-btn" data-matches-action="refresh" data-focusable="true">${fetchFailed ? 'Tentar Novamente' : 'Atualizar'}</button>
          <button type="button" class="pill-primary-btn" data-matches-action="prefs" data-focusable="true">Editar Equipas e Ligas</button>
        </div>
      </div>
    `;
  } else {
    let lastBucket = '';
    gridEl.innerHTML = filtered
      .map((m, idx) => {
        const bucket = getMatchDayBucket(m, nowTs);
        const bucketHeaderHtml =
          bucket !== lastBucket
            ? `<div class="matches-day-header"><span>${escapeHtml(bucket)}</span></div>`
            : '';
        lastBucket = bucket;
        const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
        const sourcesList = (m.sources || []).slice(0, 5);
        const pickedIdx = Math.min(selectedSourceIdx.get(m.id) || 0, Math.max(0, sourcesList.length - 1));
        const primary = sourcesList[pickedIdx] || null;
        const art = m.artwork || {};
        const hasMatchup = Boolean(art.homeName && art.awayName);
        const score = art.liveScore;
        const isLiveNow = Boolean(m.isNow || score?.state === 'in');
        const isFinished = Boolean(m.isFinished || score?.state === 'post');
        const glowStyle = buildGlassGlowStyle(art);
        const leagueTag = m.leagueName || m.matchedLeagues[0] || m.matchedCustom[0] || '';
        const hasMultipleSources = sourcesList.length > 1;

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
            ? '<span class="channel-mode-tag is-confirmed">EPG</span>'
            : m.matchMode === 'rights'
            ? '<span class="channel-mode-tag">Canais da Liga</span>'
            : '';

        return `${bucketHeaderHtml}
          <article class="match-glass-card has-club-glow ${isLiveNow ? 'is-live' : ''}" style="${glowStyle}" data-match-idx="${idx}">
            ${
              !hasMatchup && art.epgIcon
                ? `<img class="match-bg-poster" src="${escapeHtml(art.epgIcon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                : ''
            }

            <div class="match-card-top">
              <div class="match-time-wrap">
                ${
                  isLiveNow
                    ? `<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>`
                    : isFinished
                    ? `<span class="subtle-tag">TERMINADO</span>`
                    : `<span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>`
                }
              </div>
              ${leagueTag ? `<span class="subtle-tag">${escapeHtml(leagueTag)}</span>` : ''}
            </div>

            ${
              hasMatchup
                ? `<div class="match-arena">
                     <div class="arena-side">
                       ${buildBadgeHtml(art.homeBadge, art.homeName, 'team-crest')}
                       <span class="arena-team-name">${escapeHtml(art.homeName)}</span>
                     </div>
                     ${centerArenaHtml}
                     <div class="arena-side">
                       ${buildBadgeHtml(art.awayBadge, art.awayName, 'team-crest')}
                       <span class="arena-team-name">${escapeHtml(art.awayName)}</span>
                     </div>
                   </div>`
                : `<div class="match-card-body">
                     <h3 class="match-card-title">${escapeHtml(m.title)}</h3>
                     ${m.desc ? `<p class="match-card-desc">${escapeHtml(m.desc)}</p>` : ''}
                   </div>`
            }

            ${
              primary
                ? `<div class="match-card-channel">
                     <div class="match-ch-logo" data-ch-logo="${idx}">
                       ${
                         primary.logo
                           ? `<img src="${escapeHtml(primary.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                           : escapeHtml((primary.name || 'TV').slice(0, 2).toUpperCase())
                       }
                     </div>
                     <div class="match-ch-meta">
                       <div class="match-ch-header">
                         <div class="match-ch-name" data-ch-label="${idx}">${escapeHtml(primary.name)}</div>
                         ${channelOriginTag}
                       </div>
                       ${
                         hasMultipleSources
                           ? `<div class="match-sources-row">
                               ${sourcesList
                                 .map((src, sIdx) => {
                                   const lbl = formatSourcePillLabel(src, sIdx, sourcesList, m.matchMode);
                                   return `<button type="button" class="source-pill ${sIdx === pickedIdx ? 'active' : ''}" data-pick-source="${idx}:${sIdx}" data-focusable="true">${escapeHtml(lbl)}</button>`;
                                 })
                                 .join('')}
                             </div>`
                           : ''
                       }
                     </div>
                   </div>

                   <div class="match-card-footer">
                     <button type="button" class="pill-primary-btn match-watch-btn" data-watch-idx="${idx}" data-focusable="true">
                       ${PLAY_SVG}<span>${isLiveNow ? 'Ver Jogo' : 'Abrir Canal'}</span>
                     </button>
                   </div>`
                : `<div class="match-no-channel">Canal não encontrado na tua lista IPTV</div>`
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

  sectionStateMap.set(containerEl, {
    sig,
    filtered,
    selectedSourceIdx,
    callbacks: { onFilterChange, onWatchChannel, onOpenPrefs, onRefreshGames }
  });

  if (!containerEl._vortaMatchesDelegated) {
    containerEl._vortaMatchesDelegated = true;
    containerEl.addEventListener('click', (event) => {
      const st = sectionStateMap.get(containerEl);
      if (!st) return;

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

      const pickBtn = event.target.closest('[data-pick-source]');
      if (pickBtn) {
        const [mIdxStr, sIdxStr] = pickBtn.dataset.pickSource.split(':');
        const mIdx = Number(mIdxStr);
        const sIdx = Number(sIdxStr);
        const match = st.filtered[mIdx];
        if (!match || !match.sources?.[sIdx]) return;

        st.selectedSourceIdx.set(match.id, sIdx);
        const chosen = match.sources[sIdx];
        const card = containerEl.querySelector(`[data-match-idx="${mIdx}"]`);
        card?.querySelectorAll('[data-pick-source]').forEach((b) => {
          b.classList.toggle('active', b === pickBtn);
        });
        const labelEl = card?.querySelector(`[data-ch-label="${mIdx}"]`);
        if (labelEl) labelEl.textContent = chosen.name;

        const logoEl = card?.querySelector(`[data-ch-logo="${mIdx}"]`);
        if (logoEl) {
          logoEl.innerHTML = chosen.logo
            ? `<img src="${escapeHtml(chosen.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
            : escapeHtml((chosen.name || 'TV').slice(0, 2).toUpperCase());
        }
        return;
      }

      const watchBtn = event.target.closest('[data-watch-idx]');
      if (watchBtn) {
        const mIdx = Number(watchBtn.dataset.watchIdx);
        const match = st.filtered[mIdx];
        if (!match) return;
        const sIdx = st.selectedSourceIdx.get(match.id) || 0;
        const chosen = match.sources?.[sIdx] || match.sources?.[0];
        if (chosen) {
          st.callbacks.onWatchChannel?.(chosen, match.sources);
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
      .map(
        (l) =>
          `<button type="button" class="select-chip ${draft.leagues.has(l.id) ? 'active' : ''}" data-league-id="${l.id}" data-focusable="true">${escapeHtml(l.name)}</button>`
      )
      .join('');

    const visibleTeams = TEAM_CATALOG.filter(
      (t) => !q || normalizeText(t.name).includes(q) || t.aliases.some((a) => normalizeText(a).includes(q))
    );
    teamsWrap.innerHTML = visibleTeams
      .map(
        (t) =>
          `<button type="button" class="select-chip ${draft.teams.has(t.id) ? 'active' : ''}" data-team-id="${t.id}" data-focusable="true">${escapeHtml(t.name)}</button>`
      )
      .join('');

    customList.innerHTML = draft.customTerms
      .map(
        (term, idx) =>
          `<button type="button" class="select-chip active" data-remove-custom="${idx}" data-focusable="true">${escapeHtml(term)} &times;</button>`
      )
      .join('');
  }

  leaguesWrap.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-league-id]');
    if (!btn) return;
    const id = btn.dataset.leagueId;
    if (draft.leagues.has(id)) draft.leagues.delete(id);
    else draft.leagues.add(id);
    btn.classList.toggle('active', draft.leagues.has(id));
  });

  teamsWrap.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-team-id]');
    if (!btn) return;
    const id = btn.dataset.teamId;
    if (draft.teams.has(id)) draft.teams.delete(id);
    else draft.teams.add(id);
    btn.classList.toggle('active', draft.teams.has(id));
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

import { escapeHtml } from '../../core/utils.js';
import { extractQualityBadge, formatMatchCountdown } from '../../providers/sports-matcher.js';
import { fetchMatchSummary, getCachedStadiumPhoto, hexToRgba } from '../../providers/sports-artwork.js';

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const BACK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`;
const REFRESH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;

function teamInitials(name) {
  const words = String(name || '')
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => !/^(fc|sc|sl|cd|cf|ac|as|de|do|da)$/i.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return 'TV';
}

function buildCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  if (badgeUrl) {
    return `
      <div class="mc-hero-crest">
        <img decoding="async" src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer"
             onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </div>
    `;
  }
  return `<div class="mc-hero-crest"><span class="crest-fallback">${initials}</span></div>`;
}

function buildMomentumSvgHtml(summary, match) {
  const art = match.artwork || {};
  const homeColor = art.homeColor || '#10B981';
  const awayColor = art.awayColor || '#38BDF8';

  if (!summary || summary.state === 'pre' || !Array.isArray(summary.momentum) || summary.momentum.length === 0) {
    return `
      <div class="mc-card mc-momentum-card">
        <div class="mc-card-head">
          <h4>Pressão do Jogo</h4>
          <span class="subtle-tag">Pré-Jogo</span>
        </div>
        <div class="mc-momentum-empty">
          O gráfico de pressão minuto a minuto fica disponível assim que o jogo começar.
        </div>
      </div>
    `;
  }

  const series = summary.momentum;
  const maxMin = Math.max(90, series.length);
  const w = 900;
  const h = 152;
  const midY = 78;
  const maxBarH = 54;
  const padX = 28;
  const usableW = w - padX * 2;
  const stepX = usableW / maxMin;
  const barW = Math.max(3, stepX * 0.72);

  const barsSvg = series
    .map((pt, idx) => {
      if (!pt.played || pt.value === 0) return '';
      const x = (padX + idx * stepX).toFixed(1);
      const mag = Math.max(3, Math.round((Math.abs(pt.value) / 100) * maxBarH));
      if (pt.value > 0) {
        const y = midY - mag;
        return `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${mag}" rx="1.5" fill="${escapeHtml(homeColor)}" opacity="0.88" />`;
      }
      return `<rect x="${x}" y="${midY}" width="${barW.toFixed(1)}" height="${mag}" rx="1.5" fill="${escapeHtml(awayColor)}" opacity="0.88" />`;
    })
    .join('');

  // Plot key event markers (goals & red cards) along top/bottom rail
  const eventMarkersSvg = (summary.events || [])
    .filter((ev) => ['goal', 'penalty', 'own-goal', 'red'].includes(ev.kind) && ev.minute > 0)
    .map((ev) => {
      const mIdx = Math.min(maxMin - 1, Math.max(0, ev.minute - 1));
      const cx = (padX + mIdx * stepX + barW / 2).toFixed(1);
      const cy = ev.side === 'home' ? 14 : h - 14;
      const isGoal = ev.kind !== 'red';
      const fill = isGoal ? '#10B981' : '#EF4444';
      const glyph = isGoal ? '⚽' : '🟥';
      return `<g>
        <circle cx="${cx}" cy="${cy}" r="9" fill="${fill}" fill-opacity="0.22" stroke="${fill}" stroke-width="1.2" />
        <text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-size="9" fill="#ffffff">${glyph}</text>
      </g>`;
    })
    .join('');

  const halfX = (padX + 45 * stepX).toFixed(1);

  return `
    <div class="mc-card mc-momentum-card">
      <div class="mc-card-head">
        <h4>Pressão do Jogo</h4>
        <div class="mc-momentum-legend">
          <span><i style="background:${escapeHtml(homeColor)}"></i>${escapeHtml(art.homeName || 'Casa')}</span>
          <span><i style="background:${escapeHtml(awayColor)}"></i>${escapeHtml(art.awayName || 'Fora')}</span>
        </div>
      </div>

      <div class="mc-momentum-svg-wrap">
        <svg viewBox="0 0 ${w} ${h}" class="mc-momentum-svg" role="img" aria-label="Gráfico de pressão do jogo">
          <rect x="${padX}" y="${midY - maxBarH}" width="${usableW}" height="${maxBarH}" fill="${escapeHtml(homeColor)}" opacity="0.06" />
          <rect x="${padX}" y="${midY}" width="${usableW}" height="${maxBarH}" fill="${escapeHtml(awayColor)}" opacity="0.06" />
          <line x1="${padX}" y1="${midY}" x2="${w - padX}" y2="${midY}" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
          <line x1="${halfX}" y1="22" x2="${halfX}" y2="${h - 22}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="3 3" stroke-width="1" />
          ${barsSvg}
          ${eventMarkersSvg}
          <text x="${padX}" y="${midY - 4}" font-size="10" fill="rgba(148,163,184,0.75)">1'</text>
          <text x="${halfX}" y="15" text-anchor="middle" font-size="10" font-weight="700" fill="rgba(148,163,184,0.8)">INT</text>
          <text x="${w - padX}" y="${midY - 4}" text-anchor="end" font-size="10" fill="rgba(148,163,184,0.75)">${maxMin}'</text>
        </svg>
      </div>
    </div>
  `;
}

function getEventBadgeVisual(kind) {
  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') {
    return { cls: 'is-goal', icon: '⚽' };
  }
  if (kind === 'red') {
    return { cls: 'is-red', icon: '🟥' };
  }
  if (kind === 'yellow') {
    return { cls: 'is-yellow', icon: '🟨' };
  }
  if (kind === 'sub') {
    return { cls: 'is-sub', icon: '⇄' };
  }
  return { cls: 'is-var', icon: 'VAR' };
}

function buildTimelineTabHtml(summary, match) {
  const momentumHtml = buildMomentumSvgHtml(summary, match);
  const events = summary?.events || [];

  if (events.length === 0) {
    return `
      ${momentumHtml}
      <div class="mc-card">
        <div class="mc-empty-note">
          ${summary?.state === 'pre' ? 'A cronologia de golos, cartões e substituições aparecerá aqui durante o jogo.' : 'Sem eventos detalhados registados para esta partida.'}
        </div>
      </div>
    `;
  }

  const rowsHtml = events
    .map((ev) => {
      const vis = getEventBadgeVisual(ev.kind);
      const isHome = ev.side === 'home';
      const metaSub =
        ev.kind === 'sub' && ev.secondary
          ? `Sai: ${ev.secondary}`
          : ev.secondary
          ? `Assist.: ${ev.secondary}`
          : ev.label;

      return `
        <div class="mc-tl-row ${isHome ? 'is-home' : 'is-away'}">
          <div class="mc-tl-side mc-tl-home">
            ${
              isHome
                ? `<div class="mc-tl-text">
                     <strong>${escapeHtml(ev.player)}</strong>
                     <span>${escapeHtml(metaSub)}</span>
                   </div>
                   <span class="mc-tl-icon ${vis.cls}">${vis.icon}</span>`
                : ''
            }
          </div>
          <div class="mc-tl-min">${escapeHtml(ev.displayClock || `${ev.minute}'`)}</div>
          <div class="mc-tl-side mc-tl-away">
            ${
              !isHome
                ? `<span class="mc-tl-icon ${vis.cls}">${vis.icon}</span>
                   <div class="mc-tl-text">
                     <strong>${escapeHtml(ev.player)}</strong>
                     <span>${escapeHtml(metaSub)}</span>
                   </div>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  return `
    ${momentumHtml}
    <div class="mc-card">
      <div class="mc-card-head">
        <h4>Cronologia do Jogo</h4>
        <span class="subtle-tag">${events.length} eventos</span>
      </div>
      <div class="mc-tl-list">${rowsHtml}</div>
    </div>
  `;
}

function buildStatsTabHtml(summary, match) {
  const art = match.artwork || {};
  const homeColor = art.homeColor || '#10B981';
  const awayColor = art.awayColor || '#38BDF8';
  const stats = summary?.stats || [];

  if (stats.length === 0) {
    return `
      <div class="mc-card">
        <div class="mc-empty-note">
          As estatísticas comparativas (posse de bola, remates, cantos, passes) ficam disponíveis durante e após o jogo.
        </div>
      </div>
    `;
  }

  const rowsHtml = stats
    .map(
      (st) => `
        <div class="mc-stat-row">
          <div class="mc-stat-top">
            <span class="mc-stat-val">${escapeHtml(st.homeDisplay)}</span>
            <span class="mc-stat-lbl">${escapeHtml(st.label)}</span>
            <span class="mc-stat-val">${escapeHtml(st.awayDisplay)}</span>
          </div>
          <div class="mc-stat-bars">
            <div class="mc-stat-track is-left">
              <div class="mc-stat-fill" style="width:${st.homePct}%;background:${escapeHtml(homeColor)}"></div>
            </div>
            <div class="mc-stat-track is-right">
              <div class="mc-stat-fill" style="width:${st.awayPct}%;background:${escapeHtml(awayColor)}"></div>
            </div>
          </div>
        </div>
      `
    )
    .join('');

  return `
    <div class="mc-card">
      <div class="mc-card-head">
        <h4>Estatísticas Comparativas</h4>
        <span class="subtle-tag">Jogo Completo</span>
      </div>
      <div class="mc-stats-list">${rowsHtml}</div>
    </div>
  `;
}

function buildLineupsTabHtml(summary, match) {
  const art = match.artwork || {};
  const homeLineup = summary?.lineups?.home || { formation: '', starters: [], bench: [] };
  const awayLineup = summary?.lineups?.away || { formation: '', starters: [], bench: [] };

  if (homeLineup.starters.length === 0 && awayLineup.starters.length === 0) {
    return `
      <div class="mc-card">
        <div class="mc-empty-note">
          Os onzes iniciais são publicados oficialmente cerca de 45 a 60 minutos antes do pontapé de saída.
        </div>
      </div>
    `;
  }

  function renderTeamCol(teamName, lineup) {
    const startersHtml = lineup.starters
      .map(
        (p) => `
          <div class="mc-player-row">
            <span class="mc-jersey">${escapeHtml(p.jersey || '·')}</span>
            <span class="mc-player-name">${escapeHtml(p.name)}</span>
            ${p.position ? `<span class="mc-pos-tag">${escapeHtml(p.position)}</span>` : ''}
            ${p.subbedOut ? '<span class="mc-sub-tag is-out">↓</span>' : ''}
          </div>
        `
      )
      .join('');

    const benchHtml =
      lineup.bench.length > 0
        ? `<div class="mc-bench-head">Suplentes</div>` +
          lineup.bench
            .map(
              (p) => `
                <div class="mc-player-row is-bench">
                  <span class="mc-jersey">${escapeHtml(p.jersey || '·')}</span>
                  <span class="mc-player-name">${escapeHtml(p.name)}</span>
                  ${p.position ? `<span class="mc-pos-tag">${escapeHtml(p.position)}</span>` : ''}
                  ${p.subbedIn ? '<span class="mc-sub-tag is-in">↑</span>' : ''}
                </div>
              `
            )
            .join('')
        : '';

    return `
      <div class="mc-lineup-col">
        <div class="mc-lineup-head">
          <strong>${escapeHtml(teamName)}</strong>
          ${lineup.formation ? `<span class="subtle-tag">${escapeHtml(lineup.formation)}</span>` : ''}
        </div>
        <div class="mc-players-list">${startersHtml}${benchHtml}</div>
      </div>
    `;
  }

  return `
    <div class="mc-card">
      <div class="mc-lineups-grid">
        ${renderTeamCol(art.homeName || match.homeTeam || 'Casa', homeLineup)}
        ${renderTeamCol(art.awayName || match.awayTeam || 'Fora', awayLineup)}
      </div>
    </div>
  `;
}

function buildInfoTabHtml(summary, match) {
  const art = match.artwork || {};
  const venue = summary?.venue || match.venueName || '';
  const city = summary?.city || match.venueCity || '';
  const referee = summary?.referee || '';
  const attendance = summary?.attendance ? summary.attendance.toLocaleString('pt-PT') : '';
  const dStart = new Date(match.startTs);
  const dateFull = dStart.toLocaleString('pt-PT', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit'
  });

  const facts = [
    { label: 'Competição', val: match.leagueName || 'Futebol' },
    { label: 'Data e Hora', val: dateFull },
    venue ? { label: 'Estádio', val: city ? `${venue} · ${city}` : venue } : null,
    referee ? { label: 'Árbitro', val: referee } : null,
    attendance ? { label: 'Assistência', val: `${attendance} espectadores` } : null
  ].filter(Boolean);

  const factsHtml = facts
    .map(
      (f) => `
        <div class="mc-info-row">
          <span class="mc-info-lbl">${escapeHtml(f.label)}</span>
          <strong class="mc-info-val">${escapeHtml(f.val)}</strong>
        </div>
      `
    )
    .join('');

  const homeForm = summary?.form?.home || [];
  const awayForm = summary?.form?.away || [];
  const formHtml =
    homeForm.length > 0 || awayForm.length > 0
      ? `
        <div class="mc-card">
          <div class="mc-card-head"><h4>Forma Recente (Últimos 5 Jogos)</h4></div>
          <div class="mc-form-grid">
            <div class="mc-form-side">
              <span>${escapeHtml(art.homeName || 'Casa')}</span>
              <div class="mc-form-pills">
                ${homeForm
                  .map((f) => {
                    const cls = f.result === 'W' ? 'is-win' : f.result === 'D' ? 'is-draw' : 'is-loss';
                    const lbl = f.result === 'W' ? 'V' : f.result === 'D' ? 'E' : 'D';
                    return `<span class="mc-form-pill ${cls}" title="${escapeHtml(`${f.opponent} (${f.score})`)}">${lbl}</span>`;
                  })
                  .join('')}
              </div>
            </div>
            <div class="mc-form-side">
              <span>${escapeHtml(art.awayName || 'Fora')}</span>
              <div class="mc-form-pills">
                ${awayForm
                  .map((f) => {
                    const cls = f.result === 'W' ? 'is-win' : f.result === 'D' ? 'is-draw' : 'is-loss';
                    const lbl = f.result === 'W' ? 'V' : f.result === 'D' ? 'E' : 'D';
                    return `<span class="mc-form-pill ${cls}" title="${escapeHtml(`${f.opponent} (${f.score})`)}">${lbl}</span>`;
                  })
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      `
      : '';

  const h2h = summary?.h2h || [];
  const h2hHtml =
    h2h.length > 0
      ? `
        <div class="mc-card">
          <div class="mc-card-head"><h4>Confrontos Diretos (H2H)</h4></div>
          <div class="mc-h2h-list">
            ${h2h
              .map(
                (g) => `
                  <div class="mc-h2h-row">
                    <span class="mc-h2h-date">${escapeHtml(g.date)}</span>
                    <span class="mc-h2h-teams">${escapeHtml(g.homeName)} <strong>${escapeHtml(g.score)}</strong> ${escapeHtml(g.awayName)}</span>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : '';

  return `
    <div class="mc-card">
      <div class="mc-card-head"><h4>Ficha do Jogo</h4></div>
      <div class="mc-info-list">${factsHtml}</div>
    </div>
    ${formHtml}
    ${h2hHtml}
  `;
}

export function createMatchDetailController(hostEl, { onWatchChannel }) {
  const overlayEl = document.createElement('section');
  overlayEl.id = 'ws-match-detail';
  overlayEl.className = 'match-center-overlay hidden';
  overlayEl.setAttribute('aria-label', 'Centro de Jogo');
  hostEl.appendChild(overlayEl);

  let activeMatch = null;
  let activeSummary = null;
  let activeTab = 'summary'; // 'summary' | 'stats' | 'lineups' | 'info'
  let selectedSourceIdx = 0;
  let isLoadingSummary = false;
  let livePollTimer = null;
  let openToken = 0;

  function stopPolling() {
    if (livePollTimer) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  }

  function close() {
    if (overlayEl.classList.contains('hidden')) return false;
    openToken += 1;
    stopPolling();
    overlayEl.classList.add('hidden');
    overlayEl.innerHTML = '';
    activeMatch = null;
    activeSummary = null;
    return true;
  }

  function render() {
    if (!activeMatch) return;
    const m = activeMatch;
    const art = m.artwork || {};
    const nowTs = Date.now();
    const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
    const liveScore = activeSummary?.state && activeSummary.state !== 'pre'
      ? {
          home: activeSummary.homeScore || art.liveScore?.home || '0',
          away: activeSummary.awayScore || art.liveScore?.away || '0',
          state: activeSummary.state,
          clock: activeSummary.clock || art.liveScore?.clock || ''
        }
      : art.liveScore;

    const isLiveNow = Boolean(m.isNow || liveScore?.state === 'in');
    const isFinished = Boolean(m.isFinished || liveScore?.state === 'post');
    const homeGlow = hexToRgba(art.homeColor, 0.34);
    const awayGlow = hexToRgba(art.awayColor, 0.34);
    const stadiumUrl = getCachedStadiumPhoto(art.homeName || m.homeTeam, m.venueName) || 'assets/tv-stadium-bg.webp';
    const dStart = new Date(m.startTs);
    const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

    const sourcesList = (m.sources || []).slice(0, 5);
    const safeSrcIdx = Math.min(selectedSourceIdx, Math.max(0, sourcesList.length - 1));
    const chosenCh = sourcesList[safeSrcIdx] || null;

    let bodyHtml = '';
    if (isLoadingSummary && !activeSummary) {
      bodyHtml = `
        <div class="mc-card mc-loading-box">
          <div class="spinner-ring"></div>
          <span>A carregar estatísticas, eventos e onzes...</span>
        </div>
      `;
    } else if (activeTab === 'stats') {
      bodyHtml = buildStatsTabHtml(activeSummary, m);
    } else if (activeTab === 'lineups') {
      bodyHtml = buildLineupsTabHtml(activeSummary, m);
    } else if (activeTab === 'info') {
      bodyHtml = buildInfoTabHtml(activeSummary, m);
    } else {
      bodyHtml = buildTimelineTabHtml(activeSummary, m);
    }

    overlayEl.innerHTML = `
      <div class="mc-shell">
        <header class="mc-hero" style="--home-glow:${homeGlow};--away-glow:${awayGlow};">
          <div class="mc-hero-bg" aria-hidden="true">
            <img decoding="async" src="${escapeHtml(stadiumUrl)}" alt="" onerror="this.src='assets/tv-stadium-bg.webp';this.onerror=null;" />
            <div class="mc-hero-vignette"></div>
          </div>

          <div class="mc-hero-top">
            <button type="button" class="mc-back-btn" data-mc-action="close" data-focusable="true">
              ${BACK_SVG}<span>Jogos</span>
            </button>
            <span class="subtle-tag">${escapeHtml(m.leagueName || 'Futebol')}</span>
            <button type="button" class="icon-glass-btn ${isLoadingSummary ? 'is-syncing' : ''}" data-mc-action="refresh" data-focusable="true" title="Atualizar dados">
              ${REFRESH_SVG}
            </button>
          </div>

          <div class="mc-hero-arena">
            <div class="mc-team-col">
              ${buildCrestHtml(art.homeBadge, art.homeName || m.homeTeam)}
              <strong class="mc-team-name">${escapeHtml(art.homeName || m.homeTeam)}</strong>
              ${m.homeRedCards > 0 ? `<span class="mc-red-pill">🟥 ${m.homeRedCards}</span>` : ''}
            </div>

            <div class="mc-score-col">
              ${
                liveScore
                  ? `<div class="mc-score-val">${escapeHtml(liveScore.home)} <span>:</span> ${escapeHtml(liveScore.away)}</div>
                     <span class="${isLiveNow ? 'match-live-chip' : 'subtle-tag'}">
                       ${isLiveNow ? '<span class="live-dot"></span>' : ''}${escapeHtml(liveScore.clock || (isFinished ? 'Final' : timeInfo.label))}
                     </span>`
                  : `<div class="mc-score-val is-time">${escapeHtml(kickoffTime)}</div>
                     <span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>`
              }
            </div>

            <div class="mc-team-col">
              ${buildCrestHtml(art.awayBadge, art.awayName || m.awayTeam)}
              <strong class="mc-team-name">${escapeHtml(art.awayName || m.awayTeam)}</strong>
              ${m.awayRedCards > 0 ? `<span class="mc-red-pill">🟥 ${m.awayRedCards}</span>` : ''}
            </div>
          </div>

          ${
            chosenCh
              ? `<div class="mc-stream-bar">
                   <div class="mc-stream-info">
                     <span class="mc-stream-ch">${escapeHtml(chosenCh.name)}</span>
                     ${
                       sourcesList.length > 1
                         ? `<div class="mc-stream-pills">
                              ${sourcesList
                                .map((s, idx) => {
                                  const q = extractQualityBadge(s.name);
                                  return `<button type="button" class="source-pill ${idx === safeSrcIdx ? 'active' : ''}" data-mc-src="${idx}" data-focusable="true">${escapeHtml(q === 'STD' ? `F${idx + 1}` : q)}</button>`;
                                })
                                .join('')}
                            </div>`
                         : ''
                     }
                   </div>
                   <button type="button" class="pill-primary-btn mc-watch-cta" data-mc-action="watch" data-focusable="true">
                     ${PLAY_SVG}<span>${isLiveNow ? 'Ver em Direto' : 'Abrir Canal'}</span>
                   </button>
                 </div>`
              : ''
          }
        </header>

        <nav class="mc-tabs" role="tablist">
          <button type="button" class="mc-tab-btn ${activeTab === 'summary' ? 'active' : ''}" data-mc-tab="summary" data-focusable="true">Resumo</button>
          <button type="button" class="mc-tab-btn ${activeTab === 'stats' ? 'active' : ''}" data-mc-tab="stats" data-focusable="true">Estatísticas</button>
          <button type="button" class="mc-tab-btn ${activeTab === 'lineups' ? 'active' : ''}" data-mc-tab="lineups" data-focusable="true">Onzes</button>
          <button type="button" class="mc-tab-btn ${activeTab === 'info' ? 'active' : ''}" data-mc-tab="info" data-focusable="true">Info</button>
        </nav>

        <div class="mc-body">
          ${bodyHtml}
        </div>
      </div>
    `;
  }

  async function loadSummary(force = false) {
    if (!activeMatch || !activeMatch.leagueSlug || String(activeMatch.id).startsWith('custom:')) {
      isLoadingSummary = false;
      render();
      return;
    }
    const token = openToken;
    isLoadingSummary = true;
    render();

    const data = await fetchMatchSummary(activeMatch.leagueSlug, activeMatch.id, { force });
    if (token !== openToken) return;
    isLoadingSummary = false;
    if (data) activeSummary = data;
    render();
  }

  overlayEl.addEventListener('click', (event) => {
    const actBtn = event.target.closest('[data-mc-action]');
    if (actBtn) {
      const act = actBtn.dataset.mcAction;
      if (act === 'close') close();
      else if (act === 'refresh') loadSummary(true);
      else if (act === 'watch' && activeMatch?.sources?.length) {
        const ch = activeMatch.sources[selectedSourceIdx] || activeMatch.sources[0];
        if (ch) onWatchChannel?.(ch, activeMatch.sources);
      }
      return;
    }

    const tabBtn = event.target.closest('[data-mc-tab]');
    if (tabBtn) {
      activeTab = tabBtn.dataset.mcTab;
      render();
      return;
    }

    const srcBtn = event.target.closest('[data-mc-src]');
    if (srcBtn) {
      selectedSourceIdx = Number(srcBtn.dataset.mcSrc) || 0;
      render();
    }
  });

  return {
    async open(match, initialSourceIdx = 0) {
      if (!match) return;
      openToken += 1;
      stopPolling();
      activeMatch = match;
      activeSummary = null;
      activeTab = 'summary';
      selectedSourceIdx = initialSourceIdx;
      overlayEl.classList.remove('hidden');
      render();

      await loadSummary(false);

      if (match.isNow || match.artwork?.liveScore?.state === 'in') {
        livePollTimer = setInterval(() => {
          if (!overlayEl.classList.contains('hidden')) {
            loadSummary(true);
          }
        }, 30000);
      }
    },
    close,
    isOpen: () => !overlayEl.classList.contains('hidden'),
    destroy: () => {
      stopPolling();
      overlayEl.remove();
    }
  };
}

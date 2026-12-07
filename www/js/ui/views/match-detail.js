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

const BALL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7.2 15.8 10 14.3 14.4 9.7 14.4 8.2 10" fill="currentColor" stroke="none"/><line x1="12" y1="7.2" x2="12" y2="2.8"/><line x1="15.8" y1="10" x2="20.4" y2="8.5"/><line x1="14.3" y1="14.4" x2="17.8" y2="19"/><line x1="9.7" y1="14.4" x2="6.2" y2="19"/><line x1="8.2" y1="10" x2="3.6" y2="8.5"/></svg>`;
const SUB_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h12m0 0-3.2-3.2M17 9l-3.2 3.2" stroke="#22c55e"/><path d="M19 15H7m0 0 3.2-3.2M7 15l3.2 3.2" stroke="#ef4444"/></svg>`;

function buildSmallCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  if (badgeUrl) {
    return `
      <span class="mc-mom-crest">
        <img decoding="async" src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer"
             onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `<span class="mc-mom-crest"><span class="crest-fallback">${initials}</span></span>`;
}

function buildMomentumSvgHtml(summary, match) {
  const art = match.artwork || {};
  const homeColor = art.homeColor || '#22C55E';
  const awayColor = art.awayColor || '#60A5FA';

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
  const w = 600;
  const h = 140;
  const midY = 70;
  const maxAmp = 66;
  const stepX = w / Math.max(1, maxMin - 1);

  // Build continuous sharp mountain-peak polygons above (home) and below (away) midline
  let playedEndX = 0;
  const homePts = [`0,${midY}`];
  const awayPts = [`0,${midY}`];

  for (let i = 0; i < series.length; i++) {
    const pt = series[i];
    if (!pt.played) break;
    const x = (i * stepX).toFixed(1);
    playedEndX = x;
    const val = pt.value || 0;
    if (val > 0) {
      const yH = (midY - Math.max(2, (val / 100) * maxAmp)).toFixed(1);
      homePts.push(`${x},${yH}`);
      awayPts.push(`${x},${midY}`);
    } else if (val < 0) {
      const yA = (midY + Math.max(2, (Math.abs(val) / 100) * maxAmp)).toFixed(1);
      homePts.push(`${x},${midY}`);
      awayPts.push(`${x},${yA}`);
    } else {
      homePts.push(`${x},${midY}`);
      awayPts.push(`${x},${midY}`);
    }
  }
  homePts.push(`${playedEndX},${midY}`);
  awayPts.push(`${playedEndX},${midY}`);

  const halfPct = ((45 / maxMin) * 100).toFixed(2);
  const keyEvents = (summary.events || []).filter(
    (ev) => ['goal', 'penalty', 'own-goal', 'red'].includes(ev.kind) && ev.minute > 0
  );

  function renderRailMarkers(targetSide) {
    const list = keyEvents.filter((ev) => ev.side === targetSide);
    if (list.length === 0) return '';
    const markerColor = targetSide === 'home' ? homeColor : awayColor;
    return list
      .map((ev) => {
        const pct = Math.max(3, Math.min(97, (ev.minute / maxMin) * 100)).toFixed(1);
        const isRed = ev.kind === 'red';
        const title = `${ev.displayClock || `${ev.minute}'`} ${ev.player || ev.label}`;
        if (isRed) {
          return `<span class="mc-mom-marker is-red" style="left:${pct}%" title="${escapeHtml(title)}"><span class="mc-card-rect is-red"></span></span>`;
        }
        return `<span class="mc-mom-marker is-goal" style="left:${pct}%;color:${escapeHtml(markerColor)};border-color:${escapeHtml(markerColor)};" title="${escapeHtml(title)}">${BALL_SVG}</span>`;
      })
      .join('');
  }

  return `
    <div class="mc-card mc-momentum-card">
      <div class="mc-card-head">
        <h4>Pressão do Jogo</h4>
        <div class="mc-momentum-legend">
          <span><i style="background:${escapeHtml(homeColor)}"></i>${escapeHtml(art.homeName || 'Casa')}</span>
          <span><i style="background:${escapeHtml(awayColor)}"></i>${escapeHtml(art.awayName || 'Fora')}</span>
        </div>
      </div>

      <div class="mc-mom-stage">
        <div class="mc-mom-crests" aria-hidden="true">
          ${buildSmallCrestHtml(art.homeBadge, art.homeName || match.homeTeam)}
          ${buildSmallCrestHtml(art.awayBadge, art.awayName || match.awayTeam)}
        </div>

        <div class="mc-mom-chart-col">
          <div class="mc-mom-rail is-top">${renderRailMarkers('home')}</div>

          <div class="mc-mom-wave-box">
            <div class="mc-mom-band is-home" style="background:${escapeHtml(hexToRgba(homeColor, 0.22))}"></div>
            <div class="mc-mom-band is-away" style="background:${escapeHtml(hexToRgba(awayColor, 0.22))}"></div>
            <div class="mc-mom-half-line" style="left:${halfPct}%"></div>
            <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="mc-mom-svg" role="img" aria-label="Gráfico de pressão do jogo">
              <polygon points="${homePts.join(' ')}" fill="${escapeHtml(homeColor)}" opacity="0.92" />
              <polygon points="${awayPts.join(' ')}" fill="${escapeHtml(awayColor)}" opacity="0.92" />
              <line x1="0" y1="${midY}" x2="${w}" y2="${midY}" stroke="rgba(255,255,255,0.28)" stroke-width="1.2" />
            </svg>
          </div>

          <div class="mc-mom-rail is-bottom">${renderRailMarkers('away')}</div>
        </div>
      </div>
    </div>
  `;
}

function buildEventIconHtml(kind) {
  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') {
    return `<span class="mc-tl-icon is-goal">${BALL_SVG}</span>`;
  }
  if (kind === 'red') {
    return `<span class="mc-tl-icon"><span class="mc-card-rect is-red"></span></span>`;
  }
  if (kind === 'yellow') {
    return `<span class="mc-tl-icon"><span class="mc-card-rect is-yellow"></span></span>`;
  }
  if (kind === 'sub') {
    return `<span class="mc-tl-icon is-sub">${SUB_SVG}</span>`;
  }
  if (kind === 'var') {
    return `<span class="mc-tl-icon is-var">VAR</span>`;
  }
  return '';
}

function buildTimelineTabHtml(summary, match) {
  const momentumHtml = buildMomentumSvgHtml(summary, match);
  const eventsAsc = summary?.events || [];

  if (eventsAsc.length === 0) {
    return `
      ${momentumHtml}
      <div class="mc-card">
        <div class="mc-empty-note">
          ${summary?.state === 'pre' ? 'A cronologia de golos, cartões e substituições aparecerá aqui durante o jogo.' : 'Sem eventos detalhados registados para esta partida.'}
        </div>
      </div>
    `;
  }

  // Most recent events at the top (descending order)
  const eventsDesc = eventsAsc.slice().reverse();
  const hasSecondHalf = eventsDesc.some((e) => e.minute > 45);
  const hasFirstHalf = eventsDesc.some((e) => e.minute <= 45);
  let insertedHalfDivider = false;

  const chunks = [];

  if (summary?.completed) {
    const scoreStr = summary.homeScore !== '' && summary.awayScore !== '' ? ` · ${summary.homeScore} - ${summary.awayScore}` : '';
    chunks.push(`<div class="mc-tl-divider"><span>Final${escapeHtml(scoreStr)}</span></div>`);
  }

  for (let i = 0; i < eventsDesc.length; i++) {
    const ev = eventsDesc[i];
    if (hasSecondHalf && hasFirstHalf && !insertedHalfDivider && ev.minute <= 45) {
      insertedHalfDivider = true;
      chunks.push(`<div class="mc-tl-divider"><span>Intervalo</span></div>`);
    }

    const isHome = ev.side === 'home';
    const isGoal = ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal';
    const iconHtml = buildEventIconHtml(ev.kind);
    const minStr = ev.displayClock || `${ev.minute}'`;

    let subText = '';
    if (ev.kind === 'sub') {
      subText = ev.secondary || '';
    } else if (isGoal) {
      if (ev.kind === 'penalty') subText = ev.secondary ? `Penálti · ${ev.secondary}` : 'Penálti';
      else if (ev.kind === 'own-goal') subText = 'Autogolo';
      else subText = ev.secondary || '';
    } else if (ev.kind === 'yellow' || ev.kind === 'red') {
      subText = ev.reason || '';
    }

    const scorePillHtml =
      isGoal && ev.runningScore
        ? `<span class="mc-tl-score-pill">${escapeHtml(ev.runningScore)}</span>`
        : '';

    const primaryText = ev.player || ev.label;

    if (isHome) {
      chunks.push(`
        <div class="mc-tl-item is-home${isGoal ? ' is-goal-row' : ''}">
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
          ${iconHtml}
          ${scorePillHtml}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
        </div>
      `);
    } else {
      chunks.push(`
        <div class="mc-tl-item is-away${isGoal ? ' is-goal-row' : ''}">
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${scorePillHtml}
          ${iconHtml}
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
        </div>
      `);
    }
  }

  return `
    ${momentumHtml}
    <div class="mc-card">
      <div class="mc-card-head">
        <h4>Momentos do Jogo</h4>
        <span class="subtle-tag">${eventsDesc.length} eventos</span>
      </div>
      <div class="mc-tl-list">${chunks.join('')}</div>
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

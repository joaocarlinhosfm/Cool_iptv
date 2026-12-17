import { BACK_SVG, PLAY_SVG, REFRESH_SVG, escapeHtml, teamInitials } from '../../core/utils.js';
import { formatCleanChannelDisplayName, formatMatchCountdown, groupMatchSourcesByChannel } from '../../providers/sports-matcher.js';
import { fetchMatchSummary, getLastSummaryError, hexToRgba } from '../../providers/sports-artwork.js';

const BALL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7.2 15.8 10 14.3 14.4 9.7 14.4 8.2 10" fill="currentColor" stroke="none"/><line x1="12" y1="7.2" x2="12" y2="2.8"/><line x1="15.8" y1="10" x2="20.4" y2="8.5"/><line x1="14.3" y1="14.4" x2="17.8" y2="19"/><line x1="9.7" y1="14.4" x2="6.2" y2="19"/><line x1="8.2" y1="10" x2="3.6" y2="8.5"/></svg>`;
const SUB_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h12m0 0-3.2-3.2M17 9l-3.2 3.2" stroke="#22c55e"/><path d="M19 15H7m0 0 3.2-3.2M7 15l3.2 3.2" stroke="#ef4444"/></svg>`;

function buildCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  if (badgeUrl) {
    return `
      <div class="mc-hero-crest">
        <img decoding="async" src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </div>
    `;
  }
  return `<div class="mc-hero-crest"><span class="crest-fallback">${initials}</span></div>`;
}

function buildSmallCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  if (badgeUrl) {
    return `
      <span class="mc-mom-crest">
        <img decoding="async" src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `<span class="mc-mom-crest"><span class="crest-fallback">${initials}</span></span>`;
}

function resolveSelectedMinute(activity, requestedMin) {
  const activeMins = Array.isArray(activity?.activeMinutes) ? activity.activeMinutes : [];
  if (activeMins.length === 0) return null;
  if (requestedMin && activeMins.includes(requestedMin)) return requestedMin;
  return activeMins[activeMins.length - 1];
}

function buildInspectorReadoutInnerHtml(activity, selectedMin, match) {
  const activeMins = Array.isArray(activity?.activeMinutes) ? activity.activeMinutes : [];
  const chosenMin = resolveSelectedMinute(activity, selectedMin);
  if (!chosenMin) return '';

  const art = match.artwork || {};
  const homeColor = art.homeColor || '#22C55E';
  const awayColor = art.awayColor || '#60A5FA';
  const homeName = art.homeName || match.homeTeam || 'Casa';
  const awayName = art.awayName || match.awayTeam || 'Fora';

  const pt = (activity.series || []).find((p) => p.minute === chosenMin) || null;
  const items = Array.isArray(pt?.items) ? pt.items : [];
  const domSide = pt?.dominantSide || (items[0]?.side || 'home');
  const domColor = domSide === 'away' ? awayColor : homeColor;
  const domTeam = domSide === 'away' ? awayName : homeName;
  const posIdx = activeMins.indexOf(chosenMin);

  const tagsHtml = items
    .map((it) => {
      const c = it.side === 'away' ? awayColor : homeColor;
      return `<span class="mc-mom-readout-tag" style="--tag-dot:${escapeHtml(c)}">${escapeHtml(it.label)}</span>`;
    })
    .join('');

  return `
    <div class="mc-mom-readout-head">
      <span class="mc-mom-readout-min">${chosenMin}'</span>
      <span class="mc-mom-readout-team">
        <i style="background:${escapeHtml(domColor)}"></i>${escapeHtml(domTeam)}
      </span>
      <span class="mc-mom-nav-pos">${posIdx + 1}/${activeMins.length}</span>
    </div>
    <div class="mc-mom-readout-tags">${tagsHtml}</div>
  `;
}

function buildActivityBarsHtml(summary, match, selectedMin = null) {
  const art = match.artwork || {};
  const homeColor = art.homeColor || '#22C55E';
  const awayColor = art.awayColor || '#60A5FA';

  const headerLegendHtml = `
    <div class="mc-momentum-legend">
      <span class="mc-mom-legend-item">
        ${buildSmallCrestHtml(art.homeBadge, art.homeName || match.homeTeam)}
        <i style="background:${escapeHtml(homeColor)}"></i>
        <span>${escapeHtml(art.homeName || 'Casa')}</span>
      </span>
      <span class="mc-mom-legend-item">
        ${buildSmallCrestHtml(art.awayBadge, art.awayName || match.awayTeam)}
        <i style="background:${escapeHtml(awayColor)}"></i>
        <span>${escapeHtml(art.awayName || 'Fora')}</span>
      </span>
    </div>
  `;

  const matchIsLiveOrPost = Boolean(
    match?.isNow || match?.isFinished || match?.artwork?.liveScore?.state === 'in' || match?.artwork?.liveScore?.state === 'post'
  );
  if ((!summary && !matchIsLiveOrPost) || summary?.state === 'pre') {
    return `
      <div class="mc-card mc-momentum-card">
        <div class="mc-card-head">
          <h4>Atividade do Jogo</h4>
          <span class="subtle-tag">Pré-Jogo</span>
        </div>
        <div class="mc-momentum-empty">
          A linha de atividade por minuto fica disponível assim que existam lances registados no jogo.
        </div>
      </div>
    `;
  }

  const activity = summary?.activity || { series: [], activeMinutes: [], hasRealData: false, totalActions: 0, liveDeltasCount: 0 };
  if (!activity.hasRealData || !Array.isArray(activity.series) || activity.series.length === 0) {
    return `
      <div class="mc-card mc-momentum-card">
        <div class="mc-card-head mc-mom-head">
          <h4>Atividade do Jogo</h4>
          <span class="subtle-tag">Sem lances</span>
        </div>
        <div class="mc-momentum-empty">
          Sem eventos ou lances minuto a minuto disponíveis para esta partida.
        </div>
      </div>
    `;
  }

  const series = activity.series;
  const activeMins = Array.isArray(activity.activeMinutes) ? activity.activeMinutes : [];
  const chosenMin = resolveSelectedMinute(activity, selectedMin);
  const maxMin = Math.max(90, series.length);
  const w = 640;
  const h = 132;
  const midY = 66;
  const maxBarH = 60;
  const padX = 8;
  const usableW = w - padX * 2;
  const stepX = usableW / maxMin;
  const barW = Math.max(3.6, stepX * 0.72);
  const hitW = Math.max(stepX, 7);

  const selGuideSvg = chosenMin
    ? `<rect id="mc-mom-sel-band" class="mc-mom-sel-band" x="${(padX + (chosenMin - 1) * stepX - 1).toFixed(1)}" y="0" width="${(barW + 2).toFixed(1)}" height="${h}" rx="2" />`
    : '';

  const barsSvg = series
    .map((pt, idx) => {
      if (!pt.played || pt.value === 0) return '';
      const x = (padX + idx * stepX).toFixed(1);
      const mag = Math.max(6, Math.round((Math.abs(pt.value) / 100) * maxBarH));
      const isSel = pt.minute === chosenMin;
      const barColor = pt.value > 0 ? homeColor : awayColor;
      const y = pt.value > 0 ? midY - mag : midY;
      const hitX = Math.max(0, padX + idx * stepX - (hitW - barW) / 2).toFixed(1);
      return `<rect class="mc-mom-bar${isSel ? ' is-selected' : ''}" data-bar-min="${pt.minute}" x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${mag}" rx="1.6" fill="${escapeHtml(barColor)}" />` +
        `<rect class="mc-mom-hit" data-act-min="${pt.minute}" x="${hitX}" y="0" width="${hitW.toFixed(1)}" height="${h}" fill="transparent" />`;
    })
    .join('');

  const halfPct = ((45 / maxMin) * 100).toFixed(2);
  const keyEvents = (summary?.events || []).filter(
    (ev) => ['goal', 'penalty', 'own-goal', 'red'].includes(ev.kind) && ev.minute > 0 && (ev.side === 'home' || ev.side === 'away')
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
          return `<span class="mc-mom-marker is-red" data-act-min="${ev.minute}" style="left:${pct}%" title="${escapeHtml(title)}"><span class="mc-card-rect is-red"></span></span>`;
        }
        return `<span class="mc-mom-marker is-goal" data-act-min="${ev.minute}" style="left:${pct}%;color:${escapeHtml(markerColor)};border-color:${escapeHtml(markerColor)};" title="${escapeHtml(title)}">${BALL_SVG}</span>`;
      })
      .join('');
  }

  const deltaLabel = activity.liveDeltasCount > 0 ? ` · ${activity.liveDeltasCount}m ao vivo` : '';

  return `
    <div class="mc-card mc-momentum-card">
      <div class="mc-card-head mc-mom-head">
        <h4>Atividade do Jogo</h4>
        ${headerLegendHtml}
      </div>

      <div class="mc-mom-chart-col">
        <div class="mc-mom-rail is-top">${renderRailMarkers('home')}</div>

        <div class="mc-mom-bars-box">
          <div class="mc-mom-band is-home" style="background:${escapeHtml(hexToRgba(homeColor, 0.12))}"></div>
          <div class="mc-mom-band is-away" style="background:${escapeHtml(hexToRgba(awayColor, 0.12))}"></div>
          <div class="mc-mom-half-line" style="left:${halfPct}%"></div>
          <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="mc-mom-svg" data-max-min="${maxMin}" role="img" aria-label="Linha temporal de atividade real do jogo">
            ${selGuideSvg}
            ${barsSvg}
            <line x1="0" y1="${midY}" x2="${w}" y2="${midY}" stroke="rgba(255,255,255,0.24)" stroke-width="1.2" />
          </svg>
        </div>

        <div class="mc-mom-axis" aria-hidden="true">
          <span>1'</span>
          <span>INT · ${activity.totalActions} lances${deltaLabel}</span>
          <span>${maxMin}'</span>
        </div>

        <div class="mc-mom-rail is-bottom">${renderRailMarkers('away')}</div>

        ${
          chosenMin
            ? `<div class="mc-mom-inspector" id="mc-mom-inspector">
                 <div class="mc-mom-readout" id="mc-mom-readout">
                   ${buildInspectorReadoutInnerHtml(activity, chosenMin, match)}
                 </div>
                 ${
                   activeMins.length > 1
                     ? `<div class="mc-mom-nav">
                          <button type="button" class="icon-btn" data-act-nav="prev" data-focusable="true" aria-label="Lance anterior"><svg class="icon" aria-hidden="true"><use href="#i-back"/></svg></button>
                          <button type="button" class="icon-btn" data-act-nav="next" data-focusable="true" aria-label="Lance seguinte"><svg class="icon" aria-hidden="true"><use href="#i-chev"/></svg></button>
                        </div>`
                     : ''
                 }
               </div>`
            : ''
        }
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

function buildTimelineTabHtml(summary, match, selectedMin = null) {
  const activityHtml = buildActivityBarsHtml(summary, match, selectedMin);
  const eventsAsc = summary?.events || [];

  if (eventsAsc.length === 0) {
    return `
      ${activityHtml}
      <div class="mc-card">
        <div class="mc-empty-note">
          ${summary?.state === 'pre' ? 'A cronologia de golos, cartões e substituições aparecerá aqui durante o jogo.' : 'Sem eventos detalhados registados para esta partida.'}
        </div>
      </div>
    `;
  }

  const eventsDesc = eventsAsc.slice().reverse();
  const hasSecondHalf = eventsDesc.some((e) => e.minute > 45);
  const hasFirstHalf = eventsDesc.some((e) => e.minute <= 45);
  let insertedHalfDivider = false;

  const chunks = [];

  if (summary?.completed) {
    const scoreStr = summary?.homeScore !== '' && summary?.awayScore !== '' ? ` · ${summary.homeScore} - ${summary.awayScore}` : '';
    chunks.push(`<div class="mc-tl-divider"><span>Final${escapeHtml(scoreStr)}</span></div>`);
  }

  for (let i = 0; i < eventsDesc.length; i++) {
    const ev = eventsDesc[i];
    if (hasSecondHalf && hasFirstHalf && !insertedHalfDivider && ev.minute <= 45) {
      insertedHalfDivider = true;
      chunks.push(`<div class="mc-tl-divider"><span>Intervalo</span></div>`);
    }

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

    if (ev.side === 'home') {
      chunks.push(`
        <div class="mc-tl-item is-home${isGoal ? ' is-goal-row' : ''}">
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
          ${iconHtml}
          ${scorePillHtml}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
        </div>
      `);
    } else if (ev.side === 'away') {
      chunks.push(`
        <div class="mc-tl-item is-away${isGoal ? ' is-goal-row' : ''}">
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${scorePillHtml}
          ${iconHtml}
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
        </div>
      `);
    } else {
      chunks.push(`
        <div class="mc-tl-item is-neutral${isGoal ? ' is-goal-row' : ''}">
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
          ${iconHtml}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
        </div>
      `);
    }
  }

  return `
    ${activityHtml}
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
    const preCards = [];
    const hForm = summary?.form?.home || [];
    const aForm = summary?.form?.away || [];
    const hRec = match.homeRecord || '';
    const aRec = match.awayRecord || '';
    if (hRec || aRec) {
      preCards.push(`
        <div class="mc-card">
          <div class="mc-card-head">
            <h4>Registo na Época</h4>
            <span class="subtle-tag">Pré-Jogo</span>
          </div>
          <div class="mc-stats-list">
            <div class="mc-stat-row">
              <div class="mc-stat-top">
                <span class="mc-stat-val">${escapeHtml(hRec || '—')}</span>
                <span class="mc-stat-lbl">V-E-D</span>
                <span class="mc-stat-val">${escapeHtml(aRec || '—')}</span>
              </div>
            </div>
          </div>
        </div>
      `);
    }
    if (hForm.length > 0 || aForm.length > 0) {
      const renderPills = (arr) =>
        arr
          .map((g) => {
            const cls = g.result === 'W' ? 'is-win' : g.result === 'L' ? 'is-loss' : 'is-draw';
            const lbl = g.result === 'W' ? 'V' : g.result === 'L' ? 'D' : 'E';
            return `<span class="mc-form-pill ${cls}" title="${escapeHtml(`${g.opponent} ${g.score}`)}">${lbl}</span>`;
          })
          .join('');
      preCards.push(`
        <div class="mc-card">
          <div class="mc-card-head">
            <h4>Forma Recente</h4>
            <span class="subtle-tag">Últimos 5 jogos</span>
          </div>
          <div class="mc-form-grid">
            <div class="mc-form-row">
              <span class="mc-form-team">${escapeHtml(art.homeName || match.homeTeam)}</span>
              <div class="mc-form-pills">${renderPills(hForm) || '<span class="muted-sm">—</span>'}</div>
            </div>
            <div class="mc-form-row">
              <span class="mc-form-team">${escapeHtml(art.awayName || match.awayTeam)}</span>
              <div class="mc-form-pills">${renderPills(aForm) || '<span class="muted-sm">—</span>'}</div>
            </div>
          </div>
        </div>
      `);
    }
    const h2h = summary?.h2h || [];
    if (h2h.length > 0) {
      preCards.push(`
        <div class="mc-card">
          <div class="mc-card-head"><h4>Confronto Direto (H2H)</h4></div>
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
      `);
    }
    preCards.push(`
      <div class="mc-card">
        <div class="mc-empty-note">
          As estatísticas ao vivo (posse de bola, remates, cantos, passes) ficam disponíveis a partir do pontapé de saída.
        </div>
      </div>
    `);
    return preCards.join('');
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

export function createMatchDetailController(hostEl, { onWatchMatch }) {
  const overlayEl = document.createElement('section');
  overlayEl.id = 'ws-match-detail';
  overlayEl.className = 'match-center-overlay hidden';
  overlayEl.setAttribute('aria-label', 'Centro de Jogo');
  hostEl.appendChild(overlayEl);

  let activeMatch = null;
  let activeSummary = null;
  let activeTab = 'summary'; // 'summary' | 'stats' | 'lineups' | 'info'
  let isLoadingSummary = false;
  let summaryLoadFailed = false;
  let livePollTimer = null;
  let openToken = 0;
  let openerEl = null;
  let selectedActivityMinute = null;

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
    selectedActivityMinute = null;
    const toFocus = openerEl;
    openerEl = null;
    if (toFocus && toFocus.isConnected && !toFocus.closest('.hidden')) {
      toFocus.focus({ preventScroll: true });
    }
    return true;
  }

  function getLiveScoreView(m) {
    const art = m.artwork || {};
    if (activeSummary?.state && activeSummary.state !== 'pre') {
      return {
        home: activeSummary.homeScore || art.liveScore?.home || '0',
        away: activeSummary.awayScore || art.liveScore?.away || '0',
        state: activeSummary.state,
        clock: activeSummary.clock || art.liveScore?.clock || ''
      };
    }
    return art.liveScore || null;
  }

  function buildScoreSlotHtml(m) {
    const nowTs = Date.now();
    const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean((activeSummary ? activeSummary.state === 'in' : m.isNow) || liveScore?.state === 'in');
    const isFinished = Boolean((activeSummary ? activeSummary.completed || activeSummary.state === 'post' : m.isFinished) || liveScore?.state === 'post');
    const dStart = new Date(m.startTs);
    const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

    if (liveScore) {
      return `
        <div class="mc-score-val">${escapeHtml(liveScore.home)} <span>:</span> ${escapeHtml(liveScore.away)}</div>
        <span class="${isLiveNow ? 'match-live-chip' : 'subtle-tag'}">
          ${isLiveNow ? '<span class="live-dot"></span>' : ''}${escapeHtml(liveScore.clock || (isFinished ? 'Final' : timeInfo.label))}
        </span>
      `;
    }
    return `
      <div class="mc-score-val is-time">${escapeHtml(kickoffTime)}</div>
      <span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>
    `;
  }

  function buildBodyHtml(m) {
    if (isLoadingSummary && !activeSummary) {
      return `
        <div class="mc-card mc-loading-box">
          <div class="spinner-ring"></div>
          <span>A carregar estatísticas, eventos e onzes...</span>
        </div>
      `;
    }
    if (summaryLoadFailed && !activeSummary) {
      return `
        <div class="mc-card mc-loading-box">
          <span>Não foi possível carregar as estatísticas e eventos deste jogo.</span>
          ${getLastSummaryError() ? `<span class="muted-sm">${escapeHtml(getLastSummaryError())}</span>` : ''}
          <button type="button" class="btn btn-secondary btn-compact" data-mc-action="refresh" data-focusable="true">
            ${REFRESH_SVG}<span>Tentar novamente</span>
          </button>
        </div>
      `;
    }
    if (activeTab === 'stats') return buildStatsTabHtml(activeSummary, m);
    if (activeTab === 'lineups') return buildLineupsTabHtml(activeSummary, m);
    if (activeTab === 'info') return buildInfoTabHtml(activeSummary, m);
    return buildTimelineTabHtml(activeSummary, m, selectedActivityMinute);
  }

  function mountShell() {
    if (!activeMatch) return;
    const m = activeMatch;
    const art = m.artwork || {};
    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean(m.isNow || liveScore?.state === 'in');

    const channelOptions =
      Array.isArray(m.channelOptions) && m.channelOptions.length > 0
        ? m.channelOptions
        : groupMatchSourcesByChannel(m.sources || []);
    const chosenCh = channelOptions[0]?.best || m.sources?.[0] || null;
    const channelLabel =
      channelOptions.length > 2
        ? `${channelOptions[0].label} +${channelOptions.length - 1} canais`
        : channelOptions.length === 2
        ? `${channelOptions[0].label} · ${channelOptions[1].label}`
        : chosenCh
        ? formatCleanChannelDisplayName(chosenCh)
        : '';

    overlayEl.innerHTML = `
      <div class="mc-shell">
        <header class="mc-hero">

          <div class="mc-hero-top">
            <button type="button" class="btn-back" data-mc-action="close" data-focusable="true">
              ${BACK_SVG}<span>Jogos</span>
            </button>
            <span class="meta-line">${escapeHtml(m.leagueName || 'Futebol')}</span>
            <button type="button" id="mc-refresh-btn" class="icon-btn ${isLoadingSummary ? 'is-syncing' : ''}" data-mc-action="refresh" data-focusable="true" aria-label="Atualizar dados" title="Atualizar dados">
              ${REFRESH_SVG}
            </button>
          </div>

          <div class="mc-hero-arena">
            <div class="mc-team-col">
              ${buildCrestHtml(art.homeBadge, art.homeName || m.homeTeam)}
              <strong class="mc-team-name">${escapeHtml(art.homeName || m.homeTeam)}</strong>
              ${m.homeRedCards > 0 ? `<span class="mc-red-pill">🟥 ${m.homeRedCards}</span>` : ''}
            </div>

            <div class="mc-score-col" id="mc-score-slot">
              ${buildScoreSlotHtml(m)}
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
                     <span class="mc-stream-ch" id="mc-stream-ch">${escapeHtml(channelLabel)}</span>
                   </div>
                   <button type="button" class="btn btn-primary btn-compact btn-pill mc-watch-cta" data-mc-action="watch" data-focusable="true">
                     ${PLAY_SVG}<span id="mc-watch-label">${isLiveNow ? 'Ver em direto' : 'Abrir canal'}</span>
                   </button>
                 </div>`
              : ''
          }
        </header>

        <nav class="tabs-strip tabs-strip-equal" role="tablist" aria-label="Secções do jogo">
          <button type="button" class="tab-item ${activeTab === 'summary' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'summary' ? 'true' : 'false'}" data-mc-tab="summary" data-focusable="true">Resumo</button>
          <button type="button" class="tab-item ${activeTab === 'stats' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'stats' ? 'true' : 'false'}" data-mc-tab="stats" data-focusable="true">Estatísticas</button>
          <button type="button" class="tab-item ${activeTab === 'lineups' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'lineups' ? 'true' : 'false'}" data-mc-tab="lineups" data-focusable="true">Onzes</button>
          <button type="button" class="tab-item ${activeTab === 'info' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'info' ? 'true' : 'false'}" data-mc-tab="info" data-focusable="true">Info</button>
        </nav>

        <div class="mc-body" id="mc-body">
          ${buildBodyHtml(m)}
        </div>
      </div>
    `;
  }

  /**
   * Atualização incremental in-place: mantém cabeçalho, botões e separadores no DOM
   * para nunca destruir o foco D-Pad na Android TV nem perder o scroll.
   */
  function patchDynamicRegions() {
    if (!activeMatch) return;
    const m = activeMatch;
    const scoreSlot = overlayEl.querySelector('#mc-score-slot');
    if (scoreSlot) {
      scoreSlot.innerHTML = buildScoreSlotHtml(m);
    }

    const refreshBtn = overlayEl.querySelector('#mc-refresh-btn');
    if (refreshBtn) {
      refreshBtn.classList.toggle('is-syncing', Boolean(isLoadingSummary));
    }

    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean((activeSummary ? activeSummary.state === 'in' : m.isNow) || liveScore?.state === 'in');
    const watchLbl = overlayEl.querySelector('#mc-watch-label');
    if (watchLbl) {
      watchLbl.textContent = isLiveNow ? 'Ver em direto' : 'Abrir canal';
    }

    overlayEl.querySelectorAll('[data-mc-tab]').forEach((btn) => {
      const sel = btn.dataset.mcTab === activeTab;
      btn.classList.toggle('active', sel);
      btn.setAttribute('aria-selected', sel ? 'true' : 'false');
    });



    const bodyEl = overlayEl.querySelector('#mc-body');
    if (bodyEl) {
      const focusedNav =
        document.activeElement && bodyEl.contains(document.activeElement)
          ? document.activeElement.dataset?.actNav || ''
          : '';
      if (activeSummary?.activity) {
        selectedActivityMinute = resolveSelectedMinute(activeSummary.activity, selectedActivityMinute);
      }
      bodyEl.innerHTML = buildBodyHtml(m);
      if (focusedNav) {
        const nextBtn = bodyEl.querySelector(`[data-act-nav="${focusedNav}"]`);
        if (nextBtn) nextBtn.focus({ preventScroll: true });
      }
    }
  }

  async function loadSummary(force = false) {
    if (!activeMatch || !activeMatch.leagueSlug || String(activeMatch.id).startsWith('custom:')) {
      isLoadingSummary = false;
      patchDynamicRegions();
      return;
    }
    const token = openToken;
    isLoadingSummary = true;
    summaryLoadFailed = false;
    patchDynamicRegions();

    const data = await fetchMatchSummary(activeMatch.leagueSlug, activeMatch.id, { force });
    if (token !== openToken) return;
    isLoadingSummary = false;
    if (data) {
      activeSummary = data;
      summaryLoadFailed = false;
      if (data.state === 'post' || data.completed) {
        stopPolling();
      }
    } else if (!activeSummary) {
      summaryLoadFailed = true;
    }
    patchDynamicRegions();
  }

  overlayEl.addEventListener('click', (event) => {
    const actBtn = event.target.closest('[data-mc-action]');
    if (actBtn) {
      const act = actBtn.dataset.mcAction;
      if (act === 'close') close();
      else if (act === 'refresh') loadSummary(true);
      else if (act === 'watch' && activeMatch?.sources?.length) {
        onWatchMatch?.(activeMatch);
      }
      return;
    }

    const tabBtn = event.target.closest('[data-mc-tab]');
    if (tabBtn) {
      activeTab = tabBtn.dataset.mcTab;
      patchDynamicRegions();
      return;
    }

    const navBtn = event.target.closest('[data-act-nav]');
    if (navBtn && activeSummary?.activity?.activeMinutes?.length) {
      const mins = activeSummary.activity.activeMinutes;
      const cur = resolveSelectedMinute(activeSummary.activity, selectedActivityMinute);
      const curIdx = Math.max(0, mins.indexOf(cur));
      const delta = navBtn.dataset.actNav === 'prev' ? -1 : 1;
      const nextIdx = (curIdx + delta + mins.length) % mins.length;
      updateActivitySelection(mins[nextIdx]);
      return;
    }

    const barTarget = event.target.closest('[data-act-min]');
    if (barTarget && activeSummary?.activity) {
      const minVal = Number(barTarget.dataset.actMin) || 0;
      if (minVal > 0) updateActivitySelection(minVal);
    }
  });

  function updateActivitySelection(nextMin) {
    if (!activeMatch || !activeSummary?.activity) return;
    const chosen = resolveSelectedMinute(activeSummary.activity, nextMin);
    if (!chosen) return;
    selectedActivityMinute = chosen;

    const readoutEl = overlayEl.querySelector('#mc-mom-readout');
    if (readoutEl) {
      readoutEl.innerHTML = buildInspectorReadoutInnerHtml(activeSummary.activity, chosen, activeMatch);
    }

    const svgEl = overlayEl.querySelector('.mc-mom-svg');
    if (svgEl) {
      const maxMin = Number(svgEl.dataset.maxMin) || 90;
      const padX = 8;
      const stepX = (640 - padX * 2) / maxMin;
      const selBand = svgEl.querySelector('#mc-mom-sel-band');
      if (selBand) {
        selBand.setAttribute('x', (padX + (chosen - 1) * stepX - 1).toFixed(1));
      }
      svgEl.querySelectorAll('[data-bar-min]').forEach((rect) => {
        rect.classList.toggle('is-selected', Number(rect.dataset.barMin) === chosen);
      });
    }
  }

  return {
    async open(match) {
      if (!match) return;
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      openToken += 1;
      const token = openToken;
      stopPolling();
      activeMatch = match;
      activeSummary = null;
      summaryLoadFailed = false;
      isLoadingSummary = Boolean(match.leagueSlug && !String(match.id).startsWith('custom:'));
      selectedActivityMinute = null;
      activeTab = 'summary';
      mountShell();
      overlayEl.classList.remove('hidden');
      overlayEl.scrollTop = 0;

      // Focar elemento inicial para D-Pad na Android TV
      const initialFocus =
        overlayEl.querySelector('.mc-watch-cta') ||
        overlayEl.querySelector('.tab-item.active') ||
        overlayEl.querySelector('.btn-back');
      if (initialFocus) initialFocus.focus({ preventScroll: true });

      await loadSummary(false);

      // Validar se o overlay ainda está aberto para o mesmo jogo antes de criar o polling
      if (token !== openToken || overlayEl.classList.contains('hidden')) return;

      const isStillLive = activeSummary
        ? activeSummary.state === 'in' && !activeSummary.completed
        : Boolean(match.isNow || match.artwork?.liveScore?.state === 'in');

      if (isStillLive) {
        livePollTimer = setInterval(() => {
          if (token !== openToken || overlayEl.classList.contains('hidden')) {
            stopPolling();
            return;
          }
          loadSummary(true);
        }, 30000);
      }
    },
    close,
    isOpen: () => !overlayEl.classList.contains('hidden'),
    destroy: () => {
      openToken += 1;
      stopPolling();
      overlayEl.remove();
    }
  };
}

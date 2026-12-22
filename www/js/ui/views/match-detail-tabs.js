/**
 * Renderizadores dos separadores Resumo (Atividade + Cronologia) e Estatísticas do Centro de Jogo (VORTA)
 */

import { PLAY_SVG, clampPct, escapeHtml, sanitizeCssColor, sanitizeMediaUrl, teamInitials } from '../../core/utils.js';
import { hexToRgba } from '../../providers/sports-artwork.js';
import { findVideoForGoalEvent } from '../../providers/match-videos.js';

export const BALL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7.2 15.8 10 14.3 14.4 9.7 14.4 8.2 10" fill="currentColor" stroke="none"/><line x1="12" y1="7.2" x2="12" y2="2.8"/><line x1="15.8" y1="10" x2="20.4" y2="8.5"/><line x1="14.3" y1="14.4" x2="17.8" y2="19"/><line x1="9.7" y1="14.4" x2="6.2" y2="19"/><line x1="8.2" y1="10" x2="3.6" y2="8.5"/></svg>`;
const SUB_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h12m0 0-3.2-3.2M17 9l-3.2 3.2" stroke="#22c55e"/><path d="M19 15H7m0 0 3.2-3.2M7 15l3.2 3.2" stroke="#ef4444"/></svg>`;

export function buildCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  const safeBadge = sanitizeMediaUrl(badgeUrl);
  if (safeBadge) {
    return `
      <div class="mc-hero-crest">
        <img decoding="async" src="${escapeHtml(safeBadge)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </div>
    `;
  }
  return `<div class="mc-hero-crest"><span class="crest-fallback">${initials}</span></div>`;
}

export function buildSmallCrestHtml(badgeUrl, teamName) {
  const initials = escapeHtml(teamInitials(teamName));
  const safeBadge = sanitizeMediaUrl(badgeUrl);
  if (safeBadge) {
    return `
      <span class="mc-mom-crest">
        <img decoding="async" src="${escapeHtml(safeBadge)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `<span class="mc-mom-crest"><span class="crest-fallback">${initials}</span></span>`;
}

export function computeSeparatedMarkerPositions(minutes, maxMin = 90, minGapPct = 5.5) {
  const list = Array.isArray(minutes) ? minutes : [];
  if (list.length === 0) return [];
  const safeMax = Math.max(1, Number(maxMin) || 90);
  const gap = Math.max(1, Number(minGapPct) || 5.5);
  const entries = list.map((m, idx) => ({
    idx,
    pct: Math.max(3, Math.min(97, ((Number(m) || 0) / safeMax) * 100))
  }));
  entries.sort((a, b) => a.pct - b.pct || a.idx - b.idx);

  for (let i = 1; i < entries.length; i++) {
    if (entries[i].pct - entries[i - 1].pct < gap) {
      entries[i].pct = entries[i - 1].pct + gap;
    }
  }
  const overflow = entries[entries.length - 1].pct - 97;
  if (overflow > 0) {
    for (let i = entries.length - 1; i >= 0; i--) {
      entries[i].pct = Math.max(3, entries[i].pct - overflow);
      if (i < entries.length - 1 && entries[i + 1].pct - entries[i].pct < gap) {
        entries[i].pct = Math.max(3, entries[i + 1].pct - gap);
      }
    }
  }

  const out = new Array(list.length);
  for (let i = 0; i < entries.length; i++) {
    out[entries[i].idx] = Math.max(3, Math.min(97, entries[i].pct));
  }
  return out;
}

export function resolveSelectedMinute(activity, requestedMin) {
  const activeMins = Array.isArray(activity?.activeMinutes) ? activity.activeMinutes : [];
  if (activeMins.length === 0) return null;
  if (requestedMin && activeMins.includes(requestedMin)) return requestedMin;
  return activeMins[activeMins.length - 1];
}

export function buildInspectorReadoutInnerHtml(activity, selectedMin, match) {
  const activeMins = Array.isArray(activity?.activeMinutes) ? activity.activeMinutes : [];
  const chosenMin = Number(resolveSelectedMinute(activity, selectedMin)) || 0;
  if (!chosenMin) return '';

  const art = match.artwork || {};
  const homeColor = sanitizeCssColor(art.homeColor, '#22C55E');
  const awayColor = sanitizeCssColor(art.awayColor, '#60A5FA');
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
      return `<span class="mc-mom-readout-tag" style="--tag-dot:${c}">${escapeHtml(it.label)}</span>`;
    })
    .join('');

  return `
    <div class="mc-mom-readout-head">
      <span class="mc-mom-readout-min">${chosenMin}'</span>
      <span class="mc-mom-readout-team">
        <i style="background:${domColor}"></i>${escapeHtml(domTeam)}
      </span>
      <span class="mc-mom-nav-pos">${posIdx + 1}/${activeMins.length}</span>
    </div>
    <div class="mc-mom-readout-tags">${tagsHtml}</div>
  `;
}

export function buildActivityBarsHtml(summary, match, selectedMin = null) {
  const art = match.artwork || {};
  const homeColor = sanitizeCssColor(art.homeColor, '#22C55E');
  const awayColor = sanitizeCssColor(art.awayColor, '#60A5FA');

  const headerLegendHtml = `
    <div class="mc-momentum-legend">
      <span class="mc-mom-legend-item">
        ${buildSmallCrestHtml(art.homeBadge, art.homeName || match.homeTeam)}
        <i style="background:${homeColor}"></i>
        <span>${escapeHtml(art.homeName || 'Casa')}</span>
      </span>
      <span class="mc-mom-legend-item">
        ${buildSmallCrestHtml(art.awayBadge, art.awayName || match.awayTeam)}
        <i style="background:${awayColor}"></i>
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
  const chosenMin = Number(resolveSelectedMinute(activity, selectedMin)) || 0;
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
      const minNum = Number(pt.minute) || 0;
      const x = (padX + idx * stepX).toFixed(1);
      const mag = Math.max(6, Math.round((Math.abs(pt.value) / 100) * maxBarH));
      const isSel = minNum === chosenMin;
      const barColor = pt.value > 0 ? homeColor : awayColor;
      const y = pt.value > 0 ? midY - mag : midY;
      const hitX = Math.max(0, padX + idx * stepX - (hitW - barW) / 2).toFixed(1);
      return (
        `<rect class="mc-mom-bar${isSel ? ' is-selected' : ''}" data-bar-min="${minNum}" x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${mag}" rx="1.6" fill="${escapeHtml(barColor)}" />` +
        `<rect class="mc-mom-hit" data-act-min="${minNum}" x="${hitX}" y="0" width="${hitW.toFixed(1)}" height="${h}" fill="transparent" />`
      );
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
    const positions = computeSeparatedMarkerPositions(
      list.map((ev) => Number(ev.minute) || 0),
      maxMin
    );
    return list
      .map((ev, idx) => {
        const minNum = Number(ev.minute) || 0;
        const pct = positions[idx].toFixed(1);
        const isRed = ev.kind === 'red';
        const title = `${ev.displayClock || `${minNum}'`} ${ev.player || ev.label}`;
        if (isRed) {
          return `<span class="mc-mom-marker is-red" data-act-min="${minNum}" style="left:${pct}%" title="${escapeHtml(title)}"><span class="mc-card-rect is-red"></span></span>`;
        }
        return `<span class="mc-mom-marker is-goal" data-act-min="${minNum}" style="left:${pct}%;color:${markerColor};border-color:${markerColor};" title="${escapeHtml(title)}">${BALL_SVG}</span>`;
      })
      .join('');
  }

  const liveDeltas = Number(activity.liveDeltasCount) || 0;
  const totalActs = Number(activity.totalActions) || 0;
  const deltaLabel = liveDeltas > 0 ? ` · ${liveDeltas}m ao vivo` : '';
  const homeBandBg = sanitizeCssColor(hexToRgba(homeColor, 0.12), 'rgba(34, 197, 94, 0.12)');
  const awayBandBg = sanitizeCssColor(hexToRgba(awayColor, 0.12), 'rgba(96, 165, 250, 0.12)');

  return `
    <div class="mc-card mc-momentum-card">
      <div class="mc-card-head mc-mom-head">
        <h4>Atividade do Jogo</h4>
        ${headerLegendHtml}
      </div>

      <div class="mc-mom-chart-col">
        <div class="mc-mom-rail is-top">${renderRailMarkers('home')}</div>

        <div class="mc-mom-bars-box">
          <div class="mc-mom-band is-home" style="background:${homeBandBg}"></div>
          <div class="mc-mom-band is-away" style="background:${awayBandBg}"></div>
          <div class="mc-mom-half-line" style="left:${halfPct}%"></div>
          <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="mc-mom-svg" data-max-min="${maxMin}" role="img" aria-label="Linha temporal de atividade real do jogo">
            ${selGuideSvg}
            ${barsSvg}
            <line x1="0" y1="${midY}" x2="${w}" y2="${midY}" stroke="rgba(255,255,255,0.24)" stroke-width="1.2" />
          </svg>
        </div>

        <div class="mc-mom-axis" aria-hidden="true">
          <span>1'</span>
          <span>INT · ${totalActs} lances${deltaLabel}</span>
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

export function buildTimelineTabHtml(summary, match, selectedMin = null, videos = []) {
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

  const eventsDesc = eventsAsc.toReversed();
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
    const minStr = ev.displayClock || `${Number(ev.minute) || 0}'`;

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
    const goalVideo = isGoal ? findVideoForGoalEvent(ev, videos) : null;
    const goalPlayBtnHtml = goalVideo
      ? `<button type="button" class="mc-tl-clip-btn" data-mc-play-video="${escapeHtml(goalVideo.id)}" data-focusable="true" aria-label="Ver golo ${escapeHtml(primaryText)}" title="Ver vídeo do golo">${PLAY_SVG}<span>Ver</span></button>`
      : '';

    if (ev.side === 'home') {
      chunks.push(`
        <div class="mc-tl-item is-home${isGoal ? ' is-goal-row' : ''}">
          <span class="mc-tl-min">${escapeHtml(minStr)}</span>
          ${iconHtml}
          ${scorePillHtml}
          <span class="mc-tl-primary">${escapeHtml(primaryText)}</span>
          ${subText ? `<span class="mc-tl-secondary">${escapeHtml(subText)}</span>` : ''}
          ${goalPlayBtnHtml}
        </div>
      `);
    } else if (ev.side === 'away') {
      chunks.push(`
        <div class="mc-tl-item is-away${isGoal ? ' is-goal-row' : ''}">
          ${goalPlayBtnHtml}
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

export function buildStatsTabHtml(summary, match) {
  const art = match.artwork || {};
  const homeColor = sanitizeCssColor(art.homeColor, '#10B981');
  const awayColor = sanitizeCssColor(art.awayColor, '#38BDF8');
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
            <div class="mc-form-side">
              <span>${escapeHtml(art.homeName || match.homeTeam)}</span>
              <div class="mc-form-pills">${renderPills(hForm) || '<span class="muted-sm">—</span>'}</div>
            </div>
            <div class="mc-form-side">
              <span>${escapeHtml(art.awayName || match.awayTeam)}</span>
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
              <div class="mc-stat-fill" style="width:${clampPct(st.homePct)}%;background:${homeColor}"></div>
            </div>
            <div class="mc-stat-track is-right">
              <div class="mc-stat-fill" style="width:${clampPct(st.awayPct)}%;background:${awayColor}"></div>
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

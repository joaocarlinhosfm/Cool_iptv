/**
 * Renderizadores dos separadores 11 Inicial (Campo Tático), Info e Golos/Resumos Oficiais (VORTA)
 */

import { PLAY_SVG, clampPct, escapeHtml, sanitizeCssColor, sanitizeMediaUrl, teamInitials } from '../../core/utils.js';
import { getPlayerCoords } from '../../providers/formations.js';
import { resolvePlayerAvatar } from '../../providers/player-photos.js';
import { isSafeVideoEmbedUrl } from '../../providers/match-videos.js';
import { BALL_SVG } from './match-detail-tabs.js';

function buildPitchSvgHtml(mode = 'full') {
  if (mode === 'full') {
    return `
      <svg class="mc-pitch-svg" viewBox="0 0 100 154" preserveAspectRatio="none" aria-hidden="true">
        <rect x="2" y="2" width="96" height="150" rx="2" fill="none" stroke="currentColor" stroke-width="0.6" />
        <line x1="2" y1="77" x2="98" y2="77" stroke="currentColor" stroke-width="0.6" />
        <circle cx="50" cy="77" r="12" fill="none" stroke="currentColor" stroke-width="0.6" />
        <circle cx="50" cy="77" r="0.9" fill="currentColor" />
        <rect x="22" y="2" width="56" height="21" fill="none" stroke="currentColor" stroke-width="0.6" />
        <rect x="35" y="2" width="30" height="8" fill="none" stroke="currentColor" stroke-width="0.6" />
        <path d="M 38 23 A 12 10 0 0 0 62 23" fill="none" stroke="currentColor" stroke-width="0.6" />
        <rect x="22" y="131" width="56" height="21" fill="none" stroke="currentColor" stroke-width="0.6" />
        <rect x="35" y="144" width="30" height="8" fill="none" stroke="currentColor" stroke-width="0.6" />
        <path d="M 38 131 A 12 10 0 0 1 62 131" fill="none" stroke="currentColor" stroke-width="0.6" />
      </svg>
    `;
  }
  return `
    <svg class="mc-pitch-svg" viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">
      <rect x="2" y="2" width="96" height="116" rx="2" fill="none" stroke="currentColor" stroke-width="0.6" />
      <line x1="2" y1="60" x2="98" y2="60" stroke="currentColor" stroke-width="0.5" stroke-dasharray="2 2" />
      <circle cx="50" cy="2" r="14" fill="none" stroke="currentColor" stroke-width="0.6" />
      <rect x="22" y="96" width="56" height="22" fill="none" stroke="currentColor" stroke-width="0.6" />
      <rect x="36" y="109" width="28" height="9" fill="none" stroke="currentColor" stroke-width="0.6" />
      <path d="M 38 96 A 12 9 0 0 1 62 96" fill="none" stroke="currentColor" stroke-width="0.6" />
    </svg>
  `;
}

const SURNAME_PARTICLES = new Set(['de', 'da', 'do', 'dos', 'das', 'di', 'van', 'von', 'al', 'el', 'le', 'la', 'st']);

export function formatPitchPlayerLabel(shortName, fullName = '') {
  const raw = String(shortName || fullName || 'Jogador').trim();
  if (!raw) return 'Jogador';
  if (raw.length <= 12) return raw;
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return raw;
  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  if (prev && SURNAME_PARTICLES.has(prev.toLowerCase().replace(/\.$/, ''))) {
    const compound = `${prev} ${last}`;
    if (compound.length <= 13) return compound;
  }
  return last;
}

function buildPlayerAvatarInnerHtml(player, teamName, teamColor) {
  const avatar = resolvePlayerAvatar(player, teamName);
  const jerseyText = escapeHtml(player.jersey || teamInitials(player.name, 'J'));
  const fallbackBg = sanitizeCssColor(teamColor, '#1D2633');
  const safePrimary = sanitizeMediaUrl(avatar.primarySrc);
  const safeFallback = sanitizeMediaUrl(avatar.fallbackSrc);
  const safeExtra = Array.isArray(avatar.extraFallbacks)
    ? avatar.extraFallbacks.map((u) => sanitizeMediaUrl(u)).filter(Boolean)
    : [];
  if (safePrimary) {
    const extraAttr = safeExtra.length > 0 ? ` data-fallback-extra="${escapeHtml(safeExtra.join('||'))}"` : '';
    const modeAttr = safeFallback
      ? `data-img-fallback="cascade" data-fallback-src="${escapeHtml(safeFallback)}"${extraAttr}`
      : 'data-img-fallback="next"';
    return `
      <img decoding="async" class="mc-pitch-photo${avatar.isCutout ? ' is-cutout' : ''}" src="${escapeHtml(safePrimary)}" alt="${escapeHtml(player.name)}" loading="lazy" referrerpolicy="no-referrer" ${modeAttr} />
      <span class="mc-pitch-jersey-fb" style="display:none;background:${fallbackBg}">${jerseyText}</span>
    `;
  }
  return `<span class="mc-pitch-jersey-fb" style="background:${fallbackBg}">${jerseyText}</span>`;
}

function buildPlayerBadgesHtml(player) {
  const ev = player.events || {};
  const goals = Number(ev.goals) || 0;
  const ownGoals = Number(ev.ownGoals) || 0;
  const assists = Number(ev.assists) || 0;
  const redCards = Number(ev.redCards) || 0;
  const yellowCards = Number(ev.yellowCards) || 0;
  const subOutMin = Number(ev.subOutMinute) || 0;

  const topRight = [];
  if (goals > 0) {
    topRight.push(`<span class="mc-pbadge is-goal" title="${goals} golo${goals > 1 ? 's' : ''}">${BALL_SVG}${goals > 1 ? `<em>${goals}</em>` : ''}</span>`);
  }
  if (ownGoals > 0) {
    topRight.push(`<span class="mc-pbadge is-og" title="Autogolo">AG</span>`);
  }
  if (assists > 0) {
    topRight.push(`<span class="mc-pbadge is-assist" title="${assists} assistência${assists > 1 ? 's' : ''}">A${assists > 1 ? assists : ''}</span>`);
  }
  if (redCards > 0) {
    topRight.push(`<span class="mc-pbadge is-card" title="Cartão vermelho"><span class="mc-card-rect is-red"></span></span>`);
  } else if (yellowCards > 0) {
    topRight.push(`<span class="mc-pbadge is-card" title="Cartão amarelo"><span class="mc-card-rect is-yellow"></span></span>`);
  }

  let topLeft = '';
  if (player.subbedOut || subOutMin > 0) {
    const minLbl = subOutMin > 0 ? `${subOutMin}'` : '';
    const subTip = ev.replacedBy ? `Saiu ${minLbl} · Entrou ${ev.replacedBy}` : `Substituído ${minLbl}`;
    topLeft = `<span class="mc-pbadge-sub" title="${escapeHtml(subTip)}">↓${escapeHtml(minLbl)}</span>`;
  }

  return `
    ${topLeft ? `<span class="mc-pbadges-tl">${topLeft}</span>` : ''}
    ${topRight.length > 0 ? `<span class="mc-pbadges-tr">${topRight.join('')}</span>` : ''}
  `;
}

function buildPitchNodesHtml(lineup, teamName, teamColor, { mode = 'full', side = 'home' } = {}) {
  const formation = lineup.formation || '4-4-2';
  const invertX = Boolean(lineup.invertX);
  const safeBorderColor = sanitizeCssColor(teamColor, '#6EC6F0');
  return lineup.starters
    .map((p, idx) => {
      const place = p.formationPlace || String(idx + 1);
      const coords = getPlayerCoords(formation, place, { mode, side, invertX });
      const x = clampPct(coords.x);
      const y = clampPct(coords.y);
      const pitchName = formatPitchPlayerLabel(p.shortName, p.name);
      const titleParts = [`${p.jersey ? `#${p.jersey} ` : ''}${p.name}`];
      if (p.events?.replacedBy) {
        const subOutMin = Number(p.events.subOutMinute) || 0;
        titleParts.push(`↓ ${subOutMin || ''}' (${p.events.replacedBy})`);
      }
      return `
        <div class="mc-pitch-node${side === 'away' ? ' is-away' : ' is-home'}" style="left:${x}%;top:${y}%;" title="${escapeHtml(titleParts.join(' · '))}">
          <div class="mc-pitch-avatar" style="border-color:${safeBorderColor}">
            ${buildPlayerAvatarInnerHtml(p, teamName, safeBorderColor)}
            ${buildPlayerBadgesHtml(p)}
          </div>
          <span class="mc-pitch-label">
            ${p.jersey ? `<span class="mc-pitch-num">${escapeHtml(p.jersey)}</span>` : ''}
            <span class="mc-pitch-name">${escapeHtml(pitchName)}</span>
          </span>
        </div>
      `;
    })
    .join('');
}

function buildBenchSectionHtml(teamName, teamColor, lineup) {
  if (!lineup || !Array.isArray(lineup.bench) || lineup.bench.length === 0) return '';
  const safeBorderColor = sanitizeCssColor(teamColor, '#6EC6F0');
  const rowsHtml = lineup.bench
    .map((p) => {
      const ev = p.events || {};
      const subInMin = Number(ev.subInMinute) || 0;
      const goals = Number(ev.goals) || 0;
      const assists = Number(ev.assists) || 0;
      const cameOn = Boolean(p.subbedIn || subInMin > 0);
      const minText = subInMin > 0 ? `${subInMin}'` : '';
      const subNote = cameOn
        ? `<span class="mc-sub-tag is-in">↑ ${escapeHtml(minText)}${ev.replacedPlayer ? ` · ${escapeHtml(ev.replacedPlayer)}` : ''}</span>`
        : '';
      const evTags = [];
      if (goals > 0) evTags.push(`<span class="mc-bench-ev is-goal">⚽${goals > 1 ? `×${goals}` : ''}</span>`);
      if (assists > 0) evTags.push(`<span class="mc-bench-ev">A${assists > 1 ? assists : ''}</span>`);
      if (Number(ev.yellowCards) > 0) evTags.push('<span class="mc-card-rect is-yellow"></span>');
      if (Number(ev.redCards) > 0) evTags.push('<span class="mc-card-rect is-red"></span>');

      return `
        <div class="mc-player-row is-bench${cameOn ? ' is-subbed-in' : ''}">
          <span class="mc-bench-avatar" style="border-color:${safeBorderColor}">
            ${buildPlayerAvatarInnerHtml(p, teamName, safeBorderColor)}
          </span>
          <span class="mc-jersey">${escapeHtml(p.jersey || '·')}</span>
          <span class="mc-player-name">${escapeHtml(p.shortName || p.name)}</span>
          ${evTags.length > 0 ? `<span class="mc-bench-evs">${evTags.join('')}</span>` : ''}
          ${subNote || (p.position ? `<span class="mc-pos-tag">${escapeHtml(p.position)}</span>` : '')}
        </div>
      `;
    })
    .join('');

  return `
    <div class="mc-lineup-col">
      <div class="mc-lineup-head">
        <h4>Suplentes · ${escapeHtml(teamName)}</h4>
        <span class="subtle-tag">${lineup.bench.length}</span>
      </div>
      <div class="mc-players-list">
        ${rowsHtml}
      </div>
    </div>
  `;
}

export function buildLineupsTabHtml(summary, match, pitchMode = 'full') {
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

  const homeName = art.homeName || match.homeTeam || homeLineup.teamName || 'Casa';
  const awayName = art.awayName || match.awayTeam || awayLineup.teamName || 'Fora';
  const homeColor = sanitizeCssColor(art.homeColor || homeLineup.primaryColor, '#6EC6F0');
  const awayColor = sanitizeCssColor(art.awayColor || awayLineup.primaryColor, '#94A3B8');

  const hasBoth = homeLineup.starters.length > 0 && awayLineup.starters.length > 0;
  let effectiveMode = pitchMode;
  if (!hasBoth) {
    effectiveMode = homeLineup.starters.length > 0 ? 'home' : 'away';
  }

  const isFull = effectiveMode === 'full';
  const pitchNodesHtml = isFull
    ? buildPitchNodesHtml(awayLineup, awayName, awayColor, { mode: 'full', side: 'away' }) +
      buildPitchNodesHtml(homeLineup, homeName, homeColor, { mode: 'full', side: 'home' })
    : effectiveMode === 'away'
    ? buildPitchNodesHtml(awayLineup, awayName, awayColor, { mode: 'single', side: 'away' })
    : buildPitchNodesHtml(homeLineup, homeName, homeColor, { mode: 'single', side: 'home' });

  const pitchLegendHtml = isFull
    ? `
      <div class="mc-pitch-bar is-top">
        <span class="mc-pitch-team-tag"><i style="background:${awayColor}"></i>${escapeHtml(awayName)}</span>
        ${awayLineup.formation ? `<span class="subtle-tag">${escapeHtml(awayLineup.formation)}</span>` : ''}
      </div>
    `
    : `
      <div class="mc-pitch-bar is-top">
        <span class="mc-pitch-team-tag"><i style="background:${effectiveMode === 'away' ? awayColor : homeColor}"></i>${escapeHtml(effectiveMode === 'away' ? awayName : homeName)}</span>
        ${(effectiveMode === 'away' ? awayLineup.formation : homeLineup.formation) ? `<span class="subtle-tag">${escapeHtml(effectiveMode === 'away' ? awayLineup.formation : homeLineup.formation)}</span>` : ''}
      </div>
    `;

  const pitchBottomLegendHtml = isFull
    ? `
      <div class="mc-pitch-bar is-bottom">
        <span class="mc-pitch-team-tag"><i style="background:${homeColor}"></i>${escapeHtml(homeName)}</span>
        ${homeLineup.formation ? `<span class="subtle-tag">${escapeHtml(homeLineup.formation)}</span>` : ''}
      </div>
    `
    : '';

  const modeSwitcherHtml = hasBoth
    ? `
      <div class="segmented mc-pitch-switch" role="radiogroup" aria-label="Vista do campo tático">
        <button type="button" class="segmented-btn${effectiveMode === 'full' ? ' active' : ''}" role="radio" aria-checked="${effectiveMode === 'full' ? 'true' : 'false'}" data-mc-pitch="full" data-focusable="true">Campo inteiro</button>
        <button type="button" class="segmented-btn${effectiveMode === 'home' ? ' active' : ''}" role="radio" aria-checked="${effectiveMode === 'home' ? 'true' : 'false'}" data-mc-pitch="home" data-focusable="true">${escapeHtml(homeName)}</button>
        <button type="button" class="segmented-btn${effectiveMode === 'away' ? ' active' : ''}" role="radio" aria-checked="${effectiveMode === 'away' ? 'true' : 'false'}" data-mc-pitch="away" data-focusable="true">${escapeHtml(awayName)}</button>
      </div>
    `
    : '';

  const benchHtml = isFull
    ? buildBenchSectionHtml(homeName, homeColor, homeLineup) + buildBenchSectionHtml(awayName, awayColor, awayLineup)
    : effectiveMode === 'away'
    ? buildBenchSectionHtml(awayName, awayColor, awayLineup)
    : buildBenchSectionHtml(homeName, homeColor, homeLineup);

  return `
    <div class="mc-card mc-pitch-card">
      <div class="mc-card-head">
        <h4>11 Inicial</h4>
        ${modeSwitcherHtml}
      </div>
      ${pitchLegendHtml}
      <div class="mc-pitch-board${isFull ? ' is-full' : ' is-single'}">
        ${buildPitchSvgHtml(isFull ? 'full' : 'single')}
        <div class="mc-pitch-layer">
          ${pitchNodesHtml}
        </div>
      </div>
      ${pitchBottomLegendHtml}
    </div>
    ${
      benchHtml
        ? `<div class="mc-card"><div class="mc-lineups-grid">${benchHtml}</div></div>`
        : ''
    }
  `;
}

export function buildInfoTabHtml(summary, match) {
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

export function buildVideosTabHtml(videos, loadedVideoIds) {
  const safeVideos = Array.isArray(videos) ? videos.filter((v) => v && isSafeVideoEmbedUrl(v.embedUrl)) : [];
  if (safeVideos.length === 0) {
    return `
      <div class="mc-card">
        <div class="mc-empty-note">
          Ainda não existem vídeos oficiais de golos ou resumos disponíveis para este jogo.
        </div>
      </div>
    `;
  }

  const cardsHtml = safeVideos
    .map((v) => {
      const isLoaded = loadedVideoIds.has(v.id);
      const minNum = Number(v.minute) || 0;
      const badgeLabel = v.type === 'goal' ? (minNum > 0 ? `Golo · ${minNum}'` : 'Golo') : 'Resumo Oficial';
      const safeThumb = sanitizeMediaUrl(v.thumbnailUrl);
      const safeWatchUrl = sanitizeMediaUrl(v.watchUrl);
      const playerHtml = isLoaded
        ? `<div class="mc-vid-frame-wrap">
             <iframe class="mc-vid-iframe" src="${escapeHtml(v.embedUrl)}" title="${escapeHtml(v.title)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>
           </div>`
        : `<button type="button" class="mc-vid-poster" data-mc-load-video="${escapeHtml(v.id)}" data-focusable="true" aria-label="Reproduzir ${escapeHtml(v.title)}">
             ${
               safeThumb
                 ? `<img decoding="async" class="mc-vid-thumb" src="${escapeHtml(safeThumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
                 : ''
             }
             <span class="mc-vid-play-circle">${PLAY_SVG}</span>
             <span class="mc-vid-type-tag${v.type === 'goal' ? ' is-goal' : ''}">${escapeHtml(badgeLabel)}</span>
           </button>`;

      return `
        <article class="mc-card mc-vid-card" data-vid-card="${escapeHtml(v.id)}">
          ${playerHtml}
          <div class="mc-vid-meta">
            <div class="mc-vid-info">
              <strong class="mc-vid-title">${escapeHtml(v.title)}</strong>
              <span class="mc-vid-source">${escapeHtml(v.channelName || 'Fonte oficial')}</span>
            </div>
            ${
              safeWatchUrl
                ? `<button type="button" class="btn btn-secondary btn-compact" data-mc-ext-video="${escapeHtml(safeWatchUrl)}" data-focusable="true">Abrir</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  return `<div class="mc-videos-list">${cardsHtml}</div>`;
}

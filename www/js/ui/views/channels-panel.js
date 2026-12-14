/**
 * Renderização dos painéis de Canais (VORTA v2.24.0)
 * Extraído de workspace.js: Hero móvel de canais, cabeçalho TV, barra EPG TV e patch incremental de linha.
 */

import { escapeHtml } from '../../core/utils.js';

export function cleanChTitle(name) {
  return String(name || '')
    .replace(/^(?:PT|POR|PORTUGAL)\s*[:|\-]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim() || String(name || 'Canal');
}

export function buildMobileChannelHeroHtml({ target, epg, isFav, starSvg, starOutlineSvg, playSvg }) {
  if (!target) {
    return `
      <div class="mch-stage-empty">
        <img decoding="async" src="assets/vorta-logo.webp" alt="VORTA" class="mch-empty-logo" />
        <span>Seleciona um canal abaixo</span>
      </div>
    `;
  }

  const cleanName = cleanChTitle(target.name);
  const initials = escapeHtml(cleanName.slice(0, 3).toUpperCase());
  const progNow = epg?.current?.title || 'Emissão em direto';
  const timeRange = epg?.current?.timeRange || '';
  const progNext = epg?.next ? `A seguir ${epg.next.time} · ${epg.next.title}` : '';

  return `
    <div class="mch-stage-card">
      <div class="mch-stage-bg" aria-hidden="true"></div>

      <div class="mch-stage-top">
        <span class="meta-live"><span class="live-dot"></span>Em direto</span>
        <button type="button" class="icon-btn${isFav ? ' is-active' : ''}" data-mch-fav="true" aria-label="Favorito">
          ${isFav ? starSvg : starOutlineSvg}
        </button>
      </div>

      <div class="mch-stage-center">
        <div class="mch-hero-logo-box">
          ${
            target.logo
              ? `<img decoding="async" src="${escapeHtml(target.logo)}" alt="${escapeHtml(cleanName)}" referrerpolicy="no-referrer"
                      data-img-fallback="next" />
                 <span class="mch-logo-fallback" style="display:none">${initials}</span>`
              : `<span class="mch-logo-fallback">${initials}</span>`
          }
        </div>
        <button type="button" class="btn btn-primary btn-compact btn-pill">
          ${playSvg}<span>Ver em direto</span>
        </button>
      </div>

      <div class="mch-stage-bottom">
        <div class="mch-stage-titles">
          <div class="mch-stage-ch-name">${escapeHtml(cleanName)}${timeRange ? ` <span class="mch-stage-time">· ${escapeHtml(timeRange)}</span>` : ''}</div>
          <div class="mch-stage-prog">${escapeHtml(progNow)}</div>
          ${progNext ? `<div class="mch-stage-next">${escapeHtml(progNext)}</div>` : ''}
        </div>
        <div class="mch-stage-progress${epg?.current ? '' : ' hidden'}">
          <div class="mch-stage-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div>
        </div>
      </div>
    </div>
  `;
}

export function buildTvChannelHeaderHtml(heading, count) {
  const title = heading || 'Canais';
  const countLabel = `${count} ${count === 1 ? 'canal' : 'canais'}`;
  return `
    <div class="tv-ch-header-left">
      <h2 class="tv-ch-header-title">${escapeHtml(title)}</h2>
      <span class="section-count">${escapeHtml(countLabel)}</span>
    </div>
    <div class="tv-ch-header-hints">
      <button type="button" id="btn-tv-open-search" class="btn btn-secondary btn-compact" data-focusable="true">Pesquisar</button>
      <span><strong>◀</strong> Categorias</span>
      <span><strong>OK</strong> Abrir canal</span>
    </div>
  `;
}

export function buildTvChannelDetailHtml({ channel, epg, isFav }) {
  if (!channel) {
    return '<div class="tv-epg-bar-empty">Seleciona um canal para ver o guia EPG.</div>';
  }
  const cleanName = cleanChTitle(channel.name);
  const nowTime = epg?.current?.timeRange || '';
  const nextText = epg?.next ? `${epg.next.time} · ${epg.next.title}` : 'Sem informação seguinte';

  return `
    <div class="tv-epg-bar-left">
      <span class="tv-epg-live-pill"><span class="live-dot"></span>A DAR</span>
      <span class="tv-epg-ch-name">${escapeHtml(cleanName)}</span>
      ${nowTime ? `<span class="tv-epg-time-range">${escapeHtml(nowTime)}</span>` : ''}
    </div>

    <div class="tv-epg-bar-next">
      <span class="tv-epg-next-label">A SEGUIR</span>
      <span class="tv-epg-next-title">${escapeHtml(nextText)}</span>
    </div>

    <div class="tv-epg-bar-right">
      ${isFav ? '<span class="tv-epg-fav-badge">★ Favorito</span>' : ''}
      <span class="tv-epg-ok-pill">OK · Ver</span>
    </div>
  `;
}

export function patchChannelRowNode(btn, ch, { isFav, isPlaying, isSelected, epg, starSvg, starOutlineSvg }) {
  btn.classList.toggle('is-playing', isPlaying);
  btn.classList.toggle('is-selected', isSelected);

  const liveDot = btn.querySelector('.live-dot');
  if (liveDot) liveDot.classList.toggle('hidden', !isPlaying);

  const favEl = btn.querySelector('[data-fav-btn="true"]');
  if (favEl) {
    const wasActive = favEl.classList.contains('active');
    if (wasActive !== isFav) {
      favEl.classList.toggle('active', isFav);
      favEl.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      favEl.innerHTML = isFav ? starSvg : starOutlineSvg;
    }
  }

  const cleanName = cleanChTitle(ch.name);
  const progEl = btn.querySelector('.ch-prog-title');
  if (progEl) {
    progEl.textContent = epg?.current?.title || epg?.next?.title || cleanName;
  }

  const subEl = btn.querySelector('.ch-sub-meta');
  if (subEl) {
    const subText = epg?.current
      ? `${cleanName} · ${epg.current.timeRange}`
      : epg?.next
      ? `${cleanName} · ${epg.next.time}`
      : 'Emissão em direto';
    subEl.textContent = subText;
  }

  const epgLine = epg?.current
    ? `${epg.current.timeRange} · ${epg.current.title}`
    : epg?.next
    ? `${epg.next.time} · ${epg.next.title}`
    : '';

  const epgEl = btn.querySelector('.ch-epg-text');
  if (epgEl) {
    epgEl.textContent = epgLine;
    epgEl.classList.toggle('hidden', !epgLine);
  }

  const inlineTrack = btn.querySelector('.ch-inline-epg-track');
  const inlineFill = btn.querySelector('.ch-inline-epg-fill');
  if (inlineTrack && inlineFill) {
    if (epg?.current) {
      inlineTrack.classList.remove('hidden');
      inlineFill.style.width = `${epg.current.progressPct}%`;
    } else {
      inlineTrack.classList.add('hidden');
    }
  }

  const progressWrap = btn.querySelector('.ch-edge-progress');
  const progressFill = btn.querySelector('.ch-edge-progress-fill');
  if (progressWrap && progressFill) {
    if (epg?.current) {
      progressWrap.classList.remove('hidden');
      progressFill.style.width = `${epg.current.progressPct}%`;
    } else {
      progressWrap.classList.add('hidden');
    }
  }
}

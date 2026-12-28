/**
 * Renderização e controlo dos painéis de Canais (VORTA)
 * Hero móvel, cabeçalho/barra EPG TV, itens da lista/grelha virtualizada, sidebar de categorias, playlist enriquecida e navegação D-Pad.
 */

import { PLAY_SVG, clampPct, escapeHtml, sanitizeMediaUrl } from '../../core/utils.js';
import { buildXtreamLiveUrl } from '../../providers/xtream-adapter.js';

const TV_PREVIEW_PREF_KEY = 'vorta_tv_live_preview';

export function extractChannelQualityBadge(name) {
  const s = String(name || '');
  if (/\b(?:4K|UHD|2160P)\b/i.test(s)) return '4K';
  if (/\b(?:FHD|1080P)\b/i.test(s)) return 'FHD';
  if (/\b(?:HD|720P)\b/i.test(s)) return 'HD';
  return '';
}

export function isTvLivePreviewEnabled() {
  try {
    return localStorage.getItem(TV_PREVIEW_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setTvLivePreviewEnabled(enabled) {
  try {
    localStorage.setItem(TV_PREVIEW_PREF_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignorar storage bloqueado
  }
}

export function resolveChannelPreviewUrl(profile, channel) {
  if (!channel) return '';
  if (profile?.type === 'xtream' && channel.streamId) {
    const ext = profile.preferences?.liveFormat === 'ts' ? 'ts' : 'm3u8';
    return buildXtreamLiveUrl(profile, channel.streamId, ext) || String(channel.streamUrl || channel.url || '').trim();
  }
  return String(channel.streamUrl || channel.url || '').trim();
}

export function createTvLivePreviewController({ getProfile, getStageEl, isAllowed }) {
  let timer = null;
  let lastUrl = '';

  const stop = () => {
    clearTimeout(timer);
    timer = null;
    if (!lastUrl) return;
    lastUrl = '';
    const np = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativePlayer : null;
    if (np && typeof np.stopChannelPreview === 'function') {
      np.stopChannelPreview().catch(() => {});
    }
  };

  const schedule = (channel) => {
    clearTimeout(timer);
    timer = null;
    if (!isTvLivePreviewEnabled() || !isAllowed?.() || !channel) {
      stop();
      return;
    }
    const np = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativePlayer : null;
    if (!np || typeof np.startChannelPreview !== 'function') return;

    const url = resolveChannelPreviewUrl(getProfile?.(), channel);
    if (!url) {
      stop();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!isTvLivePreviewEnabled() || !isAllowed?.()) return;
      const stageEl = getStageEl?.();
      if (!stageEl || !stageEl.isConnected) return;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 24) return;
      lastUrl = url;
      const payload = {
        url,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        muted: false
      };
      if (channel.headers) payload.headers = channel.headers;
      if (channel.drm) payload.drm = channel.drm;
      np.startChannelPreview(payload).catch(() => {});
    }, 520);
  };

  return { schedule, stop };
}

export function getLastCatKey(profileId) {
  try {
    return localStorage.getItem(`vorta_last_cat_${profileId}`) || '';
  } catch {
    return '';
  }
}

export function setLastCatKey(profileId, key) {
  try {
    if (key) localStorage.setItem(`vorta_last_cat_${profileId}`, key);
  } catch {
    // Ignorar storage bloqueado
  }
}

export function cleanChTitle(name) {
  return (
    String(name || '')
      .replace(/^(?:PT|POR|PORTUGAL)\s*[:|\-]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim() || String(name || 'Canal')
  );
}

export function filterChannelsByQuery(channels, rawQuery, buildEpgFn = null, limit = 0) {
  const q = String(rawQuery || '').trim().toLowerCase();
  const list = Array.isArray(channels) ? channels : [];
  if (!q) return list;
  const max = limit > 0 ? limit : list.length;
  const out = [];
  for (let i = 0; i < list.length && out.length < max; i++) {
    const ch = list[i];
    if (!ch) continue;
    if (ch.nameLower && ch.nameLower.includes(q)) {
      out.push(ch);
      continue;
    }
    if (buildEpgFn) {
      const epg = buildEpgFn(ch);
      if (epg?.current?.title && epg.current.title.toLowerCase().includes(q)) {
        out.push(ch);
      }
    }
  }
  return out;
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
  const safeLogo = sanitizeMediaUrl(target.logo);

  return `
    <div class="mch-stage-card">

      <div class="mch-stage-top">
        <button type="button" class="icon-btn${isFav ? ' is-active' : ''}" data-mch-fav="true" aria-label="Favorito">
          ${isFav ? starSvg : starOutlineSvg}
        </button>
      </div>

      <div class="mch-stage-center">
        <div class="mch-hero-logo-box">
          ${
            safeLogo
              ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(cleanName)}" referrerpolicy="no-referrer"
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
          <div class="mch-stage-progress-fill" style="width:${epg?.current ? clampPct(epg.current.progressPct) : 0}%"></div>
        </div>
      </div>
    </div>
  `;
}

export function buildTvChannelHeaderHtml(heading, count, { previewEnabled = isTvLivePreviewEnabled() } = {}) {
  const title = heading || 'Canais';
  const countLabel = `${count} ${count === 1 ? 'canal' : 'canais'}`;
  return `
    <div class="tv-ch-header-left">
      <h2 class="tv-ch-header-title">${escapeHtml(title)}</h2>
      <span class="section-count">${escapeHtml(countLabel)}</span>
    </div>
    <div class="tv-ch-header-hints">
      <button type="button" id="btn-tv-preview-toggle" class="btn btn-secondary btn-compact tv-preview-toggle${previewEnabled ? ' is-on' : ''}" data-focusable="true" aria-pressed="${previewEnabled ? 'true' : 'false'}">
        ${previewEnabled ? 'Preview: ON' : 'Preview: OFF'}
      </button>
      <span><strong>◀</strong> Categorias</span>
      <span><strong>CH±</strong> Página</span>
      <span><strong>OK</strong> Ver · Manter ★</span>
    </div>
  `;
}

export function buildTvChannelDetailHtml({ channel, epg, isFav, previewEnabled = isTvLivePreviewEnabled() }) {
  if (!channel) {
    return '<div class="tv-epg-bar-empty">Seleciona um canal para ver a pré-visualização e o guia EPG.</div>';
  }
  const cleanName = cleanChTitle(channel.name);
  const initials = cleanName.slice(0, 3).toUpperCase();
  const safeLogo = sanitizeMediaUrl(channel.logo);
  const quality = extractChannelQualityBadge(channel.name);
  const nowTitle = epg?.current?.title || 'Emissão em direto';
  const nowTime = epg?.current?.timeRange || 'Em direto agora';
  const nowPct = epg?.current ? clampPct(epg.current.progressPct) : 0;
  const nextText = epg?.next ? `${epg.next.time} · ${epg.next.title}` : 'Sem informação seguinte';

  return `
    <div id="tv-preview-stage" class="tv-preview-stage">
      ${
        safeLogo
          ? `<img decoding="async" class="tv-preview-logo" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(cleanName)}" referrerpolicy="no-referrer" data-img-fallback="next" />
             <span class="tv-preview-initials" style="display:none">${escapeHtml(initials)}</span>`
          : `<span class="tv-preview-initials">${escapeHtml(initials)}</span>`
      }
      ${
        quality
          ? `<div class="tv-preview-badges"><span class="ch-quality-badge">${escapeHtml(quality)}</span></div>`
          : ''
      }
      <span class="tv-preview-status">${previewEnabled ? 'A carregar preview ao vivo...' : 'Preview desativado'}</span>
    </div>

    <div class="tv-spot-head">
      <span class="tv-spot-ch">${escapeHtml(cleanName)}</span>
      ${isFav ? '<span class="tv-epg-fav-badge">★ Favorito</span>' : ''}
    </div>

    <div class="tv-spot-now">
      <span class="tv-spot-prog">${escapeHtml(nowTitle)}</span>
      <span class="tv-spot-time">${escapeHtml(nowTime)}</span>
      ${
        epg?.current
          ? `<span class="tv-epg-detail-track"><span class="tv-epg-detail-fill" style="width:${nowPct}%"></span></span>`
          : ''
      }
    </div>

    <div class="tv-spot-next">
      <span class="tv-epg-next-label">A SEGUIR</span>
      <span class="tv-spot-next-title">${escapeHtml(nextText)}</span>
    </div>

    <div class="tv-spot-foot">
      <span><strong>OK</strong> Ecrã inteiro</span>
      <span><strong>Manter OK</strong> ${isFav ? 'Remover ★' : 'Favorito ★'}</span>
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
    progEl.textContent = cleanName;
  }

  const nowLine = btn.querySelector('.ch-now-line');
  const nowTitleEl = btn.querySelector('.ch-now-title');
  const nowTimeEl = btn.querySelector('.ch-now-time');
  if (nowLine && nowTitleEl && nowTimeEl) {
    if (epg?.current) {
      nowLine.classList.remove('hidden');
      nowTitleEl.textContent = epg.current.title;
      nowTimeEl.textContent = epg.current.timeRange || '';
    } else {
      nowLine.classList.add('hidden');
    }
  }

  const nextLine = btn.querySelector('.ch-next-line');
  const nextTitleEl = btn.querySelector('.ch-next-title');
  const nextTimeEl = btn.querySelector('.ch-next-time');
  if (nextLine && nextTitleEl && nextTimeEl) {
    if (epg?.next) {
      nextLine.classList.remove('hidden');
      nextTitleEl.textContent = epg.next.title;
      nextTimeEl.textContent = epg.next.time || '';
    } else {
      nextLine.classList.add('hidden');
    }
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
      inlineFill.style.width = `${clampPct(epg.current.progressPct)}%`;
    } else {
      inlineTrack.classList.add('hidden');
    }
  }

  const progressWrap = btn.querySelector('.ch-edge-progress');
  const progressFill = btn.querySelector('.ch-edge-progress-fill');
  if (progressWrap && progressFill) {
    if (epg?.current) {
      progressWrap.classList.remove('hidden');
      progressFill.style.width = `${clampPct(epg.current.progressPct)}%`;
    } else {
      progressWrap.classList.add('hidden');
    }
  }
}

export function buildChannelListRowNode(ch, idx, { isFav, isPlaying, isSelected, epg, starSvg, starOutlineSvg }) {
  const cleanName = cleanChTitle(ch.name);
  const initials = cleanName.slice(0, 3).toUpperCase();
  const safeLogo = sanitizeMediaUrl(ch.logo);

  const row = document.createElement('div');
  row.className = `ch-list-row${isPlaying ? ' is-playing' : ''}${isSelected ? ' is-selected' : ''}`;
  row.dataset.chIndex = String(idx);

  const quality = extractChannelQualityBadge(ch.name);
  const hasNow = Boolean(epg?.current);
  const hasNext = Boolean(epg?.next);

  row.innerHTML = `
    <button type="button" class="ch-row-main" data-ch-main="true" data-focusable="true">
      <span class="ch-logo-tile">
        ${
          safeLogo
            ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="" loading="lazy" referrerpolicy="no-referrer"
                    data-img-fallback="next" />
               <span class="ch-tile-fallback" style="display:none">${escapeHtml(initials)}</span>`
            : `<span class="ch-tile-fallback">${escapeHtml(initials)}</span>`
        }
      </span>
      <span class="ch-list-body">
        <span class="ch-title-line">
          <span class="ch-row-num">#${idx + 1}</span>
          <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
          <span class="ch-prog-title">${escapeHtml(cleanName)}</span>
          ${quality ? `<span class="ch-quality-badge">${escapeHtml(quality)}</span>` : ''}
        </span>
        <span class="ch-now-line${hasNow ? '' : ' hidden'}">
          <span class="ch-now-dot" aria-hidden="true"></span>
          <span class="ch-now-title">${escapeHtml(epg?.current?.title || '')}</span>
          <span class="ch-now-time">${escapeHtml(epg?.current?.timeRange || '')}</span>
        </span>
        <span class="ch-inline-epg-track${hasNow ? '' : ' hidden'}">
          <span class="ch-inline-epg-fill" style="width:${hasNow ? clampPct(epg.current.progressPct) : 0}%"></span>
        </span>
        <span class="ch-next-line${hasNext ? '' : ' hidden'}">
          <span class="ch-next-arrow" aria-hidden="true">→</span>
          <span class="ch-next-title">${escapeHtml(epg?.next?.title || '')}</span>
          <span class="ch-next-time">${escapeHtml(epg?.next?.time || '')}</span>
        </span>
      </span>
      <span class="ch-play-caret" aria-hidden="true">${PLAY_SVG}</span>
    </button>
    <button type="button" class="ch-fav-btn ${isFav ? 'active' : ''}" data-fav-btn="true" ${typeof document !== 'undefined' && document.body?.classList?.contains('tv-layout') ? 'tabindex="-1" data-tv-skip="true"' : 'data-focusable="true"'} aria-label="Favorito" aria-pressed="${isFav ? 'true' : 'false'}" title="Favorito">
      ${isFav ? starSvg : starOutlineSvg}
    </button>
  `;

  return row;
}

export function buildChannelGridCardNode(ch, idx, { isFav, isPlaying, epg, starSvg, starOutlineSvg }) {
  const initials = (ch.name || '?').slice(0, 2).toUpperCase();
  const safeLogo = sanitizeMediaUrl(ch.logo);

  const card = document.createElement('div');
  card.className = `ch-card${isPlaying ? ' is-playing' : ''}`;
  card.dataset.chIndex = String(idx);

  const epgLine = epg?.current
    ? `${epg.current.timeRange} · ${epg.current.title}`
    : epg?.next
    ? `${epg.next.time} · ${epg.next.title}`
    : '';

  card.innerHTML = `
    <button type="button" class="ch-card-main" data-ch-main="true" data-focusable="true">
      <span class="ch-card-top">
        <span class="ch-card-logo">
          ${
            safeLogo
              ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
              : escapeHtml(initials)
          }
        </span>
        <span class="ch-card-corner">
          <span class="live-dot${isPlaying ? '' : ' hidden'}"></span>
        </span>
      </span>

      <span class="ch-card-bottom">
        <span class="ch-name">${escapeHtml(ch.name)}</span>
        <span class="ch-epg-text${epgLine ? '' : ' hidden'}">${escapeHtml(epgLine)}</span>
      </span>
    </button>

    <button type="button" class="ch-fav-btn ch-card-fav ${isFav ? 'active' : ''}" data-fav-btn="true" data-focusable="true" aria-label="Favorito" aria-pressed="${isFav ? 'true' : 'false'}" title="Favorito">
      ${isFav ? starSvg : starOutlineSvg}
    </button>

    <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}"><div class="ch-edge-progress-fill" style="width:${epg?.current ? clampPct(epg.current.progressPct) : 0}%"></div></div>
  `;

  return card;
}

export function buildCategoriesSidebarHtml(allCategories, { starOutlineSvg, clockSvg }) {
  const specialHtml = `
    <button type="button" class="menu-item" data-cat-key="__favs__" data-focusable="true">
      ${starOutlineSvg}<span>Favoritos</span>
    </button>
    <button type="button" class="menu-item" data-cat-key="__recent__" data-focusable="true">
      ${clockSvg}<span>Recentes</span>
    </button>
    <div class="menu-divider"></div>
  `;

  const catsHtml = (allCategories || [])
    .map(
      (cat) => `
        <button type="button" class="menu-item" data-cat-key="${escapeHtml(cat.id)}" data-focusable="true">
          <span>${escapeHtml(cat.name)}</span>
        </button>
      `
    )
    .join('');

  return specialHtml + (catsHtml || '<div class="empty-state">Sem categorias</div>');
}

export function buildMobileCategoryChipsHtml(allCategories, activeKey, { maxQuick = 10 } = {}) {
  const cats = Array.isArray(allCategories) ? allCategories : [];
  const quick = cats.slice(0, maxQuick);
  if (
    activeKey &&
    activeKey !== '__favs__' &&
    activeKey !== '__recent__' &&
    !quick.some((c) => c.id === activeKey)
  ) {
    const activeCat = cats.find((c) => c.id === activeKey);
    if (activeCat) quick.unshift(activeCat);
  }

  const favOn = activeKey === '__favs__';
  const recOn = activeKey === '__recent__';

  const fixedChips = `
    <button type="button" class="choice-item mcat-chip${favOn ? ' active' : ''}" aria-pressed="${favOn ? 'true' : 'false'}" data-mcat-key="__favs__">★ Favoritos</button>
    <button type="button" class="choice-item mcat-chip${recOn ? ' active' : ''}" aria-pressed="${recOn ? 'true' : 'false'}" data-mcat-key="__recent__">Recentes</button>
  `;

  const catChips = quick
    .map((cat) => {
      const on = cat.id === activeKey;
      const label = cleanChTitle(cat.name);
      return `<button type="button" class="choice-item mcat-chip${on ? ' active' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-mcat-key="${escapeHtml(cat.id)}">${escapeHtml(label)}</button>`;
    })
    .join('');

  const moreBtn =
    cats.length > quick.length
      ? `<button type="button" class="choice-item is-subtle mcat-chip" data-mcat-open-sheet="true">Todas (${cats.length})</button>`
      : '';

  return fixedChips + catChips + moreBtn;
}

export function buildMobileCategorySheetItemsHtml(allCategories, activeKey, filterQuery = '', { starOutlineSvg = '', clockSvg = '' } = {}) {
  const q = String(filterQuery || '').trim().toLowerCase();
  const cats = Array.isArray(allCategories) ? allCategories : [];

  const specials = [
    { key: '__favs__', label: 'Favoritos', icon: starOutlineSvg },
    { key: '__recent__', label: 'Recentes', icon: clockSvg }
  ].filter((sp) => !q || sp.label.toLowerCase().includes(q));

  const filteredCats = q
    ? cats.filter((c) => String(c.name || '').toLowerCase().includes(q))
    : cats;

  const spHtml = specials
    .map((sp) => {
      const on = activeKey === sp.key;
      return `
        <button type="button" class="menu-item${on ? ' active' : ''}" data-sheet-cat-key="${escapeHtml(sp.key)}" aria-current="${on ? 'true' : 'false'}">
          ${sp.icon}<span>${escapeHtml(sp.label)}</span>
        </button>
      `;
    })
    .join('');

  const divider = spHtml && filteredCats.length > 0 ? '<div class="menu-divider"></div>' : '';

  const catsHtml = filteredCats
    .map((cat) => {
      const on = activeKey === cat.id;
      return `
        <button type="button" class="menu-item${on ? ' active' : ''}" data-sheet-cat-key="${escapeHtml(cat.id)}" aria-current="${on ? 'true' : 'false'}">
          <span>${escapeHtml(cat.name)}</span>
        </button>
      `;
    })
    .join('');

  if (!spHtml && !catsHtml) {
    return '<div class="empty-state">Nenhuma categoria encontrada.</div>';
  }
  return spHtml + divider + catsHtml;
}

export function buildEnrichedChannelPlaylist(channel, incomingList, allProfileChannels, currentChannels) {
  const base = Array.isArray(incomingList) && incomingList.length > 0 ? incomingList : [channel];
  if (base.length > 3) return base;

  // Quando o canal é aberto a partir de Jogos ou Hero (1–3 fontes), junta os canais da mesma categoria
  // para que "Lista de canais" e o zapping ◀/▶ funcionem sempre dentro do leitor.
  const pool =
    allProfileChannels && allProfileChannels.length > 0
      ? allProfileChannels
      : currentChannels && currentChannels.length > 0
      ? currentChannels
      : [];
  if (pool.length <= 1) return base;

  const sameCategory = channel.categoryId
    ? pool.filter((c) => c && c.categoryId === channel.categoryId)
    : [];
  const extraSource = sameCategory.length > 1 ? sameCategory : pool;

  const merged = [];
  const seen = new Set();
  const pushIfNew = (c) => {
    if (c && c.id && !seen.has(c.id)) {
      seen.add(c.id);
      merged.push(c);
    }
  };
  base.forEach(pushIfNew);
  for (let i = 0; i < extraSource.length && merged.length < 240; i++) {
    pushIfNew(extraSource[i]);
  }
  return merged.length > 0 ? merged : base;
}

export function computeChannelPageTargetIndex(currentIdx, total, direction, pageStep = 6) {
  const maxIdx = Math.max(0, Number(total) - 1);
  if (maxIdx === 0) return 0;
  const step = Math.max(1, Math.round(Number(pageStep) || 6));
  const cur = Math.max(0, Math.min(maxIdx, Number(currentIdx) || 0));
  if (direction === 'up') {
    return Math.max(0, cur - step);
  }
  return Math.min(maxIdx, cur + step);
}

export function createChannelsDpadHandler({
  isBlocked,
  isChannelsTab,
  getCurrentChannels,
  getVview,
  isSidebarCollapsed,
  setSidebarCollapsed,
  catListEl,
  onToggleFavorite = null,
  viewportEl = null
}) {
  let longPressTimer = null;
  let longPressIdx = -1;
  let longPressFired = false;
  let suppressClickUntil = 0;

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    longPressIdx = -1;
  };

  if (viewportEl) {
    viewportEl.addEventListener('keyup', (ev) => {
      const k = ev.key;
      if (k === 'Enter' || k === 'Select' || k === 'Accept' || ev.keyCode === 23) {
        if (longPressFired) {
          ev.preventDefault();
          ev.stopPropagation();
          suppressClickUntil = Date.now() + 360;
          longPressFired = false;
        }
        clearLongPress();
      }
    });
    viewportEl.addEventListener(
      'click',
      (ev) => {
        if (Date.now() < suppressClickUntil) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      true
    );
  }

  return (event) => {
    if (isBlocked() || !isChannelsTab()) return false;

    const currentChannels = getCurrentChannels();
    const vview = getVview();
    if (!vview) return false;

    const active = document.activeElement;
    const isTvLayout = typeof document !== 'undefined' && Boolean(document.body?.classList?.contains('tv-layout'));

    if (active && active.classList.contains('menu-item') && (event.key === 'ArrowRight' || event.keyCode === 22)) {
      if (currentChannels.length > 0) {
        event.preventDefault();
        vview.scrollToItemIndex(0, { focus: true });
        return true;
      }
    }

    const rowEl = active ? active.closest('[data-ch-index]') : null;
    if (!rowEl) return false;
    const idx = Number(rowEl.dataset.chIndex);
    if (Number.isNaN(idx)) return false;

    const cols = vview.columns;
    const total = currentChannels.length;
    const isFavFocus = active.dataset.favBtn === 'true';
    const isOkKey =
      event.key === 'Enter' || event.key === 'Select' || event.key === 'Accept' || event.keyCode === 23;

    // Long-Press OK na Android TV: manter OK ~550ms marca/desmarca Favorito sem sair da lista
    if (isTvLayout && isOkKey && !isFavFocus && typeof onToggleFavorite === 'function') {
      if (event.repeat) {
        if (longPressIdx === idx || longPressFired) {
          event.preventDefault();
          return true;
        }
      } else {
        clearLongPress();
        longPressIdx = idx;
        longPressFired = false;
        const targetCh = currentChannels[idx];
        if (targetCh) {
          longPressTimer = setTimeout(() => {
            longPressTimer = null;
            if (longPressIdx !== idx) return;
            longPressFired = true;
            suppressClickUntil = Date.now() + 450;
            onToggleFavorite(targetCh);
          }, 550);
        }
      }
      return false;
    }

    clearLongPress();

    if (event.key === 'ArrowRight' || event.keyCode === 22) {
      if (!isFavFocus && !isTvLayout) {
        const favBtn = rowEl.querySelector('[data-fav-btn="true"]');
        if (favBtn && cols === 1) {
          event.preventDefault();
          favBtn.focus({ preventScroll: true });
          return true;
        }
      }
      if (cols > 1 && idx + 1 < total && (idx + 1) % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx + 1, { focus: true });
        return true;
      }
      if (isTvLayout && cols === 1) {
        event.preventDefault();
        return true;
      }
    }

    if (event.key === 'ArrowLeft' || event.keyCode === 21) {
      if (isFavFocus) {
        const mainBtn = rowEl.querySelector('[data-ch-main="true"]');
        if (mainBtn) {
          event.preventDefault();
          mainBtn.focus({ preventScroll: true });
          return true;
        }
      }
      if (cols > 1 && idx % cols !== 0) {
        event.preventDefault();
        vview.scrollToItemIndex(idx - 1, { focus: true });
        return true;
      }
      event.preventDefault();
      if (isSidebarCollapsed()) setSidebarCollapsed(false);
      setTimeout(() => {
        const activeCatBtn = catListEl.querySelector('.menu-item.active') || catListEl.querySelector('.menu-item');
        if (activeCatBtn) activeCatBtn.focus();
      }, 40);
      return true;
    }

    if (event.key === 'ArrowDown' || event.keyCode === 20) {
      const next = idx + cols;
      if (next < total) {
        event.preventDefault();
        vview.scrollToItemIndex(next, { focus: true });
        return true;
      }
    }

    if (event.key === 'ArrowUp' || event.keyCode === 19) {
      const prev = idx - cols;
      if (prev >= 0) {
        event.preventDefault();
        vview.scrollToItemIndex(prev, { focus: true });
        return true;
      }
    }

    const visibleRows = Math.max(
      4,
      Math.floor((vview.viewport?.clientHeight || 480) / (vview.rowHeight || 86))
    );
    const pageStep = cols * visibleRows;

    if (event.key === 'PageDown' || event.key === 'ChannelDown') {
      event.preventDefault();
      const targetIdx = computeChannelPageTargetIndex(idx, total, 'down', pageStep);
      vview.scrollToItemIndex(targetIdx, { focus: true });
      return true;
    }

    if (event.key === 'PageUp' || event.key === 'ChannelUp') {
      event.preventDefault();
      const targetIdx = computeChannelPageTargetIndex(idx, total, 'up', pageStep);
      vview.scrollToItemIndex(targetIdx, { focus: true });
      return true;
    }

    return false;
  };
}

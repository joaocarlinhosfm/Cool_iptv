import { PLAY_SVG, STAR_OUTLINE_SVG, clampPct, escapeHtml, sanitizeMediaUrl, teamInitials } from '../../core/utils.js';
import { focusManager } from '../../core/focus.js';
/**
 * Ecrã Principal "Início" VORTA (Hero de Jogos + Faixas Curadas de Categorias)
 * - Hero estilo Netflix (84vh full-bleed TV/Tablet paisagem, 76vh Tablet retrato; cartão vertical poster 56dvh com sombreado em Mobile)
 *   com estádio fundido em var(--bg), emblemas, placar/hora, ações diretas e rotação automática a cada 8 s
 * - Faixa "Jogos Hoje" em pílulas compactas (seleção no hero + abertura direta)
 * - Faixa "Continuar a Ver" (quando existe histórico) ou "Canais em Destaque" + "Favoritos"
 * - Faixas horizontais curadas por categoria com até 12 canais, EPG atual e barra de progresso
 */

import { getEpgNowNext } from '../../providers/epg-importer.js';
import { LEAGUE_CATALOG, formatCleanChannelDisplayName, formatMatchCountdown, groupMatchSourcesByChannel } from '../../providers/sports-matcher.js';
import { getCachedStadiumPhoto } from '../../providers/sports-artwork.js';
import { observeScrollReveals, triggerSpringPop } from '../motion.js';

function cleanChannelLabel(rawName) {
  return String(rawName || '')
    .replace(/^(?:PT|POR|PORTUGAL)\s*[:|\-]\s*/i, '')
    .replace(/\bsport\s*\.\s*tv/gi, 'Sport TV')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildMiniCrestHtml(badgeUrl, teamName, cls = 'a1-mini-crest') {
  const initials = escapeHtml(teamInitials(teamName));
  const safeBadge = sanitizeMediaUrl(badgeUrl);
  const safeCls = escapeHtml(cls);
  if (safeBadge) {
    return `
      <span class="${safeCls}">
        <img decoding="async" src="${escapeHtml(safeBadge)}" alt="${escapeHtml(teamName)}" loading="lazy" referrerpolicy="no-referrer"
             data-img-fallback="next" />
        <span class="crest-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `<span class="${safeCls}"><span class="crest-fallback">${initials}</span></span>`;
}

const STAR_FILLED_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.5 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>`;
const INFO_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none"/></svg>`;

const LEAGUE_LOGO_BY_ID = new Map(
  (LEAGUE_CATALOG || []).filter((l) => l?.id && l?.logoUrl).map((l) => [l.id, l.logoUrl])
);

function formatHeroChannelSummary(m) {
  const chOpts =
    Array.isArray(m.channelOptions) && m.channelOptions.length > 0
      ? m.channelOptions
      : groupMatchSourcesByChannel(m.sources || []);
  const primaryCh = chOpts[0]?.best || m.sources?.[0] || null;
  const cleanChName =
    chOpts.length > 2
      ? `${chOpts[0].label} +${chOpts.length - 1} canais`
      : chOpts.length === 2
      ? `${chOpts[0].label} · ${chOpts[1].label}`
      : primaryCh
      ? formatCleanChannelDisplayName(primaryCh)
      : '';
  return { chOpts, primaryCh, cleanChName };
}

function resolveMatchLeagueLogo(match) {
  return sanitizeMediaUrl(match?.leagueLogo || LEAGUE_LOGO_BY_ID.get(match?.leagueId) || '');
}

export const HERO_AUTO_ADVANCE_MS = 8000;

const FEATURED_CHANNEL_PATTERNS = [
  /\bsport\s*\.?\s*tv\s*1\b/i,
  /\bsport\s*\.?\s*tv\s*2\b/i,
  /\bdazn\s*1\b|\beleven\s*(?:sports\s*)?1\b/i,
  /\bdazn\s*2\b|\beleven\s*(?:sports\s*)?2\b/i,
  /\bbtv\b|\bbenfica\s*tv\b/i,
  /\brtp\s*1\b/i,
  /\bsic\b/i,
  /\btvi\b/i,
  /\bsport\s*\.?\s*tv\s*3\b/i,
  /\bcanal\s*11\b/i,
  /\bsporting\s*tv\b/i,
  /\bporto\s*canal\b/i
];

// Filtro rigoroso de conteúdo adulto (normaliza acentos e sem \b quebrado após '+')
const ADULT_CONTENT_RX =
  /(?:^|[\s|:_\-[(\/])(?:xxx|adulto?s?|adults?|erotic[ao]?s?|porn\w*|playboy|hustler|dorcel|brazzers|penthouse|venus|redlight|private|vivid|bangbros|naughty|onlyfans|xvideos|xhamster|sexy?|hot\s*tv|maiores\s*de\s*18|for\s+adults)(?:$|[\s|:_\-\])\/])|(?:^|[^\d])18\+(?:$|[^\d])|\+18(?:$|[^\d])/i;

export function isAdultText(raw) {
  const normalized = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!normalized) return false;
  return ADULT_CONTENT_RX.test(normalized);
}

const REGION_PREFIX_RX = /^(PT|POR|PORTUGAL|BR|BRA|BRASIL|BRAZIL|ES|ESP|SPAIN|UK|GB|US|USA|FR|FRA|DE|GER|IT|ITA|AR|TR|PL|NL|RO|GR|AL|RU)(?:\s*[:|\-\s]|$)/i;

const REGION_ALIASES = { POR: 'PT', PORTUGAL: 'PT', BRA: 'BR', BRASIL: 'BR', BRAZIL: 'BR', ESP: 'ES', SPAIN: 'ES', GB: 'UK', USA: 'US', FRA: 'FR', GER: 'DE', ITA: 'IT' };
function normalizeRegionCode(rawPrefix) {
  const p = String(rawPrefix || '').toUpperCase();
  return REGION_ALIASES[p] || p;
}

function extractRegionPrefix(name) {
  const m = String(name || '').trim().match(REGION_PREFIX_RX);
  return m ? normalizeRegionCode(m[1]) : '';
}

/**
 * Deteta automaticamente o prefixo regional dominante da lista IPTV do utilizador.
 * Se a lista for mista internacional e contiver a língua do navegador (ex.: pt-PT -> PT),
 * dá preferência à língua do utilizador sem penalizar listas de outros países.
 */
export function detectDominantRegion(categories = [], allChannels = []) {
  const counts = new Map();
  let totalTagged = 0;

  for (let i = 0; i < categories.length; i++) {
    const code = extractRegionPrefix(categories[i]?.name);
    if (!code) continue;
    counts.set(code, (counts.get(code) || 0) + 3);
    totalTagged += 3;
  }

  const sampleLimit = Math.min(allChannels.length, 600);
  for (let i = 0; i < sampleLimit; i++) {
    const code = extractRegionPrefix(allChannels[i]?.name);
    if (!code) continue;
    counts.set(code, (counts.get(code) || 0) + 1);
    totalTagged += 1;
  }

  if (totalTagged === 0) return '';

  // Se o idioma do dispositivo estiver bem representado na lista, priorizá-lo em listas multi-país
  const navLang = typeof navigator !== 'undefined' ? String(navigator.language || '').toLowerCase() : '';
  const langMap = [['pt-br', 'BR'], ['pt', 'PT'], ['es', 'ES'], ['fr', 'FR'], ['de', 'DE'], ['it', 'IT'], ['en-gb', 'UK'], ['en', 'US']];
  const langRegion = (langMap.find(([p]) => navLang.startsWith(p)) || ['', ''])[1];

  let topCode = '';
  let topCount = 0;
  for (const [code, cnt] of counts.entries()) {
    if (cnt > topCount) {
      topCount = cnt;
      topCode = code;
    }
  }

  if (langRegion && counts.has(langRegion)) {
    const langShare = counts.get(langRegion) / totalTagged;
    if (langShare >= 0.08 && counts.size >= 3) {
      return langRegion;
    }
  }

  return topCode;
}

// Curadoria de categorias prioritárias estilo Netflix (adaptada à região dominante da lista)
const CATEGORY_CURATION_RULES = [
  { rx: /\b(?:desporto|deportes|sports?|futebol|futbol|football|sport\s*tv|dazn|eleven|espn)\b/i, bonus: 140 },
  { rx: /\b(?:generalistas?|nacionais|nacionales|abertos|abiertos|tdt|freeview|national)\b/i, bonus: 125 },
  { rx: /\b(?:cinema|filmes|peliculas|movies?|series?|entretenimento|entretenimiento|entertainment)\b/i, bonus: 105 },
  { rx: /\b(?:noticias|news|informacao|informacion)\b/i, bonus: 90 },
  { rx: /\b(?:infantil|kids|criancas|ninos|desenhos|cartoons)\b/i, bonus: 75 },
  { rx: /\b(?:documentarios|documentales|documentary|discovery|nat\s*geo|historia|history)\b/i, bonus: 70 }
];

export function scoreCategoryForHome(cat, dominantRegion = '') {
  const name = String(cat?.name || '').trim();
  if (!name) return -999;
  if (isAdultText(name)) return -999;

  let score = 0;
  const catRegion = extractRegionPrefix(name);
  if (dominantRegion && catRegion) {
    if (catRegion === dominantRegion) score += 95;
    else score -= 65;
  }

  const normName = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (let i = 0; i < CATEGORY_CURATION_RULES.length; i++) {
    if (CATEGORY_CURATION_RULES[i].rx.test(normName)) {
      score += CATEGORY_CURATION_RULES[i].bonus;
      break;
    }
  }
  return score;
}

function buildCuratedCategoryRails(categories, allChannels, maxRails = 4, perRailLimit = 12, dominantRegion = '') {
  if (!Array.isArray(categories) || categories.length === 0 || !Array.isArray(allChannels) || allChannels.length === 0) {
    return [];
  }

  const region = dominantRegion || detectDominantRegion(categories, allChannels);

  // Agrupa canais não-adultos por categoryId numa única passagem O(N)
  const channelsByCat = new Map();
  for (let i = 0; i < allChannels.length; i++) {
    const ch = allChannels[i];
    if (!ch || !ch.categoryId || isAdultText(ch.name)) continue;
    let arr = channelsByCat.get(ch.categoryId);
    if (!arr) { arr = []; channelsByCat.set(ch.categoryId, arr); }
    if (arr.length < perRailLimit) arr.push(ch);
  }

  const candidates = [];
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    const items = channelsByCat.get(cat.id);
    if (!items || items.length < 2) continue;
    const score = scoreCategoryForHome(cat, region);
    if (score < -500) continue;
    candidates.push({ cat, items, score, idx: i });
  }

  candidates.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const rails = [];
  const usedTitles = new Set();
  for (let i = 0; i < candidates.length && rails.length < maxRails; i++) {
    const { cat, items } = candidates[i];
    const cleanTitle = cleanChannelLabel(cat.name) || cat.name;
    const normKey = cleanTitle.toLowerCase();
    if (usedTitles.has(normKey)) continue;
    usedTitles.add(normKey);
    rails.push({
      key: `cat:${cat.id}`,
      category: cat,
      title: cleanTitle,
      channels: items
    });
  }

  return rails;
}

function scoreFeaturedCandidate(ch, dominantRegion = '') {
  const name = String(ch?.name || '');
  if (isAdultText(name)) return -9999;
  let s = 0;
  const chRegion = extractRegionPrefix(name);
  if (dominantRegion && chRegion) {
    if (chRegion === dominantRegion) s += 120;
    else s -= 110;
  }
  const u = name.toUpperCase();
  if (/\b(4K|UHD)\b/.test(u)) s += 40;
  else if (/\b(FHD|1080)\b/.test(u)) s += 30;
  else if (/\b(HD|720)\b/.test(u)) s += 18;
  if (/\b(NOTICIAS|MULHER|RADICAL|CARAS|INTERNACIONAL|REALITY|CNN)\b/.test(u)) s -= 90;
  return s;
}

function pickFeaturedChannels(allChannels, dominantRegion = '') {
  if (!Array.isArray(allChannels) || allChannels.length === 0) return [];
  const picked = [];
  const seenIds = new Set();

  if (!dominantRegion || dominantRegion === 'PT') {
    for (let p = 0; p < FEATURED_CHANNEL_PATTERNS.length; p++) {
      const rx = FEATURED_CHANNEL_PATTERNS[p];
      let best = null;
      let bestScore = -999;
      for (let i = 0; i < allChannels.length; i++) {
        const ch = allChannels[i];
        if (!ch || seenIds.has(ch.id) || isAdultText(ch.name) || !rx.test(ch.name || '')) continue;
        const sc = scoreFeaturedCandidate(ch, dominantRegion);
        if (sc > bestScore) {
          bestScore = sc;
          best = ch;
        }
      }
      if (best) {
        seenIds.add(best.id);
        picked.push(best);
      }
      if (picked.length >= 12) break;
    }
  }

  if (picked.length < 12) {
    const pool = [];
    for (let i = 0; i < allChannels.length && pool.length < 250; i++) {
      const ch = allChannels[i];
      if (!ch || seenIds.has(ch.id) || isAdultText(ch.name)) continue;
      pool.push({ ch, sc: scoreFeaturedCandidate(ch, dominantRegion), idx: i });
    }
    pool.sort((a, b) => b.sc - a.sc || a.idx - b.idx);
    for (let i = 0; i < pool.length && picked.length < 12; i++) {
      seenIds.add(pool[i].ch.id);
      picked.push(pool[i].ch);
    }
  }
  return picked;
}

function pickNearMatches(matches, nowTs, nearHours) {
  if (!matches || matches.length === 0) return [];
  const nearLimit = nowTs + nearHours * 3600 * 1000;
  const nearPool = matches.filter((m) => !m.isFinished && (m.isNow || m.artwork?.liveScore?.state === 'in' || m.startTs <= nearLimit));
  if (nearPool.length > 0) return nearPool.slice(0, 12);
  const horizon10d = nowTs + 10 * 24 * 3600 * 1000;
  return matches.filter((m) => !m.isFinished && m.startTs >= nowTs - 3 * 3600 * 1000 && m.startTs <= horizon10d).slice(0, 12);
}

function buildA1ChannelCardHtml(ch, idx, railKey, epg, isPlaying) {
  const cleanName = cleanChannelLabel(ch.name) || ch.name;
  const epgTitle = epg?.current?.title || epg?.next?.title || cleanName;
  const progressPct = epg?.current ? clampPct(epg.current.progressPct) : 0;
  const safeLogo = sanitizeMediaUrl(ch.logo);

  return `
    <button type="button" class="home-ch-card a1-ch-card${isPlaying ? ' is-playing' : ''}" data-home-rail="${escapeHtml(railKey)}" data-home-idx="${idx}" data-focusable="true">
      <span class="a1-ch-visual">
        ${
          safeLogo
            ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(cleanName)}" loading="lazy" referrerpolicy="no-referrer"
                    data-img-fallback="next" />
               <span class="home-ch-fallback" style="display:none">${escapeHtml(cleanName)}</span>`
            : `<span class="home-ch-fallback">${escapeHtml(cleanName)}</span>`
        }
      </span>
      <span class="a1-ch-meta">
        <span class="a1-ch-program" data-home-epg>${escapeHtml(epgTitle)}</span>
      </span>
      <span class="ch-edge-progress${epg?.current ? '' : ' hidden'}" data-home-prog-wrap>
        <span class="ch-edge-progress-fill" data-home-prog-fill style="width:${progressPct}%"></span>
      </span>
    </button>
  `;
}

function formatShortMatchDay(startTs, nowTs) {
  const dStart = new Date(startTs);
  const dNow = new Date(nowTs);
  if (dStart.toDateString() === dNow.toDateString()) return '';
  const tomorrow = new Date(dNow);
  tomorrow.setDate(dNow.getDate() + 1);
  if (dStart.toDateString() === tomorrow.toDateString()) return 'Amanhã';
  const raw = dStart.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit' }).replace('.', '');
  return raw ? raw[0].toUpperCase() + raw.slice(1) : '';
}

function formatHeroStatusLabel(startTs, isLiveNow, scoreClock, kickoffTime, nowTs) {
  if (isLiveNow) return `AO VIVO${scoreClock ? ` · ${scoreClock}` : ''}`;
  const dayLbl = formatShortMatchDay(startTs, nowTs) || 'Hoje';
  return `${dayLbl} · ${kickoffTime}`;
}

function buildTodayMatchPillHtml(m, idx, isHeroFocus = false, nowTs = Date.now()) {
  const art = m.artwork || {};
  const score = art.liveScore;
  const isLive = Boolean(m.isNow || score?.state === 'in');
  const dStart = new Date(m.startTs);
  const timeStr = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
  const centerStr = score ? `${score.home} - ${score.away}` : timeStr;
  const homeLabel = art.homeName || m.homeTeam || 'Casa';
  const awayLabel = art.awayName || m.awayTeam || 'Fora';
  const metaLabel = isLive ? (score?.clock || 'AO VIVO') : formatShortMatchDay(m.startTs, nowTs);

  return `
    <button type="button" class="a1-today-pill${isLive ? ' is-live' : ''}${isHeroFocus ? ' is-focus' : ''}" data-today-idx="${idx}" data-today-match-id="${escapeHtml(String(m.id || ''))}" data-focusable="true">
      <span class="a1-today-side">
        ${buildMiniCrestHtml(art.homeBadge, homeLabel, 'a1-pill-crest')}
        <span class="a1-pill-team">${escapeHtml(homeLabel)}</span>
      </span>
      <span class="a1-pill-center">
        <span class="a1-pill-time${isLive ? ' is-live' : ''}">${escapeHtml(centerStr)}</span>
        <span class="a1-pill-meta${isLive ? ' is-live' : ''}${metaLabel ? '' : ' hidden'}">${escapeHtml(metaLabel)}</span>
      </span>
      <span class="a1-today-side">
        ${buildMiniCrestHtml(art.awayBadge, awayLabel, 'a1-pill-crest')}
        <span class="a1-pill-team">${escapeHtml(awayLabel)}</span>
      </span>
    </button>
  `;
}

function computeHomeSignature({
  isTvLayout,
  heroMatches,
  heroChannelId,
  primaryRailKey,
  primaryRail,
  todayMatches,
  favorites,
  categoryRails,
  playingChannelId,
  favSig
}) {
  const hmKey = heroMatches
    .map((m) => `${m.id}:${m.sources?.[0]?.id || ''}:${m.isNow ? 1 : 0}:${m.isFinished ? 1 : 0}:${m.artwork?.liveScore ? 1 : 0}:${getCachedStadiumPhoto(m.artwork?.homeName || m.homeTeam, m.venueName) ? 1 : 0}:${resolveMatchLeagueLogo(m) ? 1 : 0}`)
    .join(',');
  const prKey = primaryRail.map((c) => c.id).join(',');
  const tmKey = todayMatches.map((m) => `${m.id}:${m.isNow ? 1 : 0}`).join(',');
  const favKey = favorites.map((c) => c.id).join(',');
  const catKey = categoryRails.map((r) => `${r.key}:${r.channels[0]?.id || ''}:${r.channels.length}`).join(';');
  return `${isTvLayout ? 'TV' : 'MOB'}|${hmKey}|${heroChannelId || ''}|${playingChannelId || ''}|${primaryRailKey}:${prKey}|${tmKey}|${favKey}|${catKey}|${favSig}`;
}

function syncHeroSlideFocusability(containerEl, activeSlideIdx) {
  const slides = containerEl.querySelectorAll('[data-hero-slide]');
  slides.forEach((slide) => {
    const idx = Number(slide.dataset.heroSlide);
    const isActive = idx === activeSlideIdx;
    slide.querySelectorAll('[data-focusable="true"], button').forEach((btn) => {
      if (btn.classList.contains('hero-dot')) return;
      btn.tabIndex = isActive ? 0 : -1;
      if (isActive) btn.removeAttribute('data-tv-skip');
      else btn.setAttribute('data-tv-skip', 'true');
    });
  });
}

function captureHomeFocus(containerEl) {
  const active = document.activeElement;
  if (!active || !containerEl.contains(active)) return null;

  if (active.dataset.heroSlide !== undefined) return { sel: `[data-hero-slide="${active.dataset.heroSlide}"]` };
  if (active.dataset.heroWatch !== undefined) return { sel: `[data-hero-watch="${active.dataset.heroWatch}"]` };
  if (active.dataset.heroDetail !== undefined) return { sel: `[data-hero-detail="${active.dataset.heroDetail}"]` };
  if (active.dataset.heroFav !== undefined) return { sel: `[data-hero-fav="${active.dataset.heroFav}"]` };
  if (active.dataset.todayIdx !== undefined) return { sel: `[data-today-idx="${active.dataset.todayIdx}"]` };
  if (active.dataset.homeRail !== undefined && active.dataset.homeIdx !== undefined) {
    return { sel: `[data-home-rail="${CSS.escape(active.dataset.homeRail)}"][data-home-idx="${active.dataset.homeIdx}"]` };
  }
  if (active.dataset.openCatIdx !== undefined) return { sel: `[data-open-cat-idx="${active.dataset.openCatIdx}"]` };
  if (active.dataset.homeAction !== undefined) return { sel: `[data-home-action="${CSS.escape(active.dataset.homeAction)}"]` };
  return null;
}

function restoreHomeFocus(containerEl, snap) {
  if (!snap || !snap.sel) return;
  let target = containerEl.querySelector(snap.sel);
  if (!target || !target.isConnected || target.closest('.hidden') || target.dataset.tvSkip === 'true') {
    target =
      containerEl.querySelector('[data-hero-watch]:not([data-tv-skip="true"]), [data-hero-detail]:not([data-tv-skip="true"])') ||
      containerEl.querySelector('[data-focusable="true"]:not([data-tv-skip="true"])');
  }
  if (target && target.isConnected && !target.closest('.hidden') && target.dataset.tvSkip !== 'true') {
    target.focus({ preventScroll: true });
    focusManager.syncGroupForElement(target);
  }
}

const homeStateMap = new WeakMap();

function toAmbientGlow(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.22)`;
}

function applyAmbientMatchGlow(containerEl, matchObj) {
  const stageEl = containerEl.querySelector('.a1-home-stage');
  if (!stageEl) return;
  const glow = toAmbientGlow(matchObj?.artwork?.homeColor);
  if (glow) stageEl.style.setProperty('--tv-ambient-glow', glow);
  else stageEl.style.removeProperty('--tv-ambient-glow');
}

function syncHeroActiveIndicators(containerEl, st, activeIdx, { force = false, activateSlide = true } = {}) {
  if (activateSlide) {
    containerEl.querySelectorAll('[data-hero-slide]').forEach((slide) => {
      slide.classList.toggle('is-active-slide', Number(slide.dataset.heroSlide) === activeIdx);
    });
  }
  if (!force && st.lastSyncedIdx === activeIdx) return;
  st.lastSyncedIdx = activeIdx;

  const focusedHeroMatch = st.heroMatches?.[activeIdx] || null;
  applyAmbientMatchGlow(containerEl, focusedHeroMatch);
  const focusedHeroId = String(focusedHeroMatch?.id || '');
  if (focusedHeroId) {
    containerEl.querySelectorAll('[data-today-match-id]').forEach((pill) => {
      pill.classList.toggle('is-focus', pill.dataset.todayMatchId === focusedHeroId);
    });
  }
  const dotsWrap = containerEl.querySelector('#hero-carousel-dots');
  if (dotsWrap) {
    dotsWrap.querySelectorAll('.hero-dot').forEach((d, idx) => {
      const on = idx === activeIdx;
      d.classList.toggle('active', on);
      d.setAttribute('aria-current', on ? 'true' : 'false');
    });
  }
}

function goToHeroSlide(containerEl, nextIdx, { transferFocus = false } = {}) {
  const st = homeStateMap.get(containerEl);
  if (!st || !st.heroMatches?.length) return;
  const total = st.heroMatches.length;
  const prevIdx = st.activeHeroSlideIdx ?? 0;
  const targetIdx = ((nextIdx % total) + total) % total;
  const track = containerEl.querySelector('#hero-carousel-track');
  if (!track || !track.clientWidth) return;

  if (typeof st.slideAnimCleanup === 'function') st.slideAnimCleanup();

  const activeEl = document.activeElement;
  let focusKind = '';
  if (transferFocus && activeEl && track.contains(activeEl)) {
    if (activeEl.dataset?.heroWatch !== undefined) focusKind = 'watch';
    else if (activeEl.dataset?.heroDetail !== undefined) focusKind = 'detail';
    else if (activeEl.dataset?.heroFav !== undefined) focusKind = 'fav';
  }

  st.activeHeroSlideIdx = targetIdx;
  syncHeroSlideFocusability(containerEl, targetIdx);

  if (focusKind) {
    const nextBtn =
      track.querySelector(`[data-hero-${focusKind}="${targetIdx}"]`) ||
      track.querySelector(`[data-hero-watch="${targetIdx}"], [data-hero-detail="${targetIdx}"]`);
    if (nextBtn && nextBtn.isConnected) nextBtn.focus({ preventScroll: true });
  }

  const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  st.isProgrammaticSlide = true;
  track.scrollLeft = targetIdx * track.clientWidth;
  requestAnimationFrame(() => { st.isProgrammaticSlide = false; });

  if (reduceMotion || prevIdx === targetIdx) {
    syncHeroActiveIndicators(containerEl, st, targetIdx, { force: true, activateSlide: true });
    return;
  }

  syncHeroActiveIndicators(containerEl, st, targetIdx, { force: true, activateSlide: false });
  const prevSlide = track.querySelector(`[data-hero-slide="${prevIdx}"]`);
  const targetSlide = track.querySelector(`[data-hero-slide="${targetIdx}"]`);
  if (!prevSlide || !targetSlide) {
    syncHeroActiveIndicators(containerEl, st, targetIdx, { force: true, activateSlide: true });
    return;
  }

  const dir = nextIdx > prevIdx ? 1 : -1;
  const prevStartPct = (targetIdx - prevIdx) * 100;
  const prevEndPct = (targetIdx - prevIdx - dir) * 100;

  prevSlide.classList.add('is-sliding');
  targetSlide.classList.add('is-sliding');
  targetSlide.classList.remove('is-active-slide');
  prevSlide.style.transition = 'none';
  targetSlide.style.transition = 'none';
  prevSlide.style.transform = `translate3d(${prevStartPct}%, 0, 0)`;
  targetSlide.style.transform = `translate3d(${dir * 100}%, 0, 0)`;
  prevSlide.style.opacity = '1';
  targetSlide.style.opacity = '0.88';

  let rafId = 0;
  let staggerTimer = null;
  let doneTimer = null;
  const cleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    clearTimeout(staggerTimer);
    clearTimeout(doneTimer);
    st.slideAnimCleanup = null;
    prevSlide.classList.remove('is-sliding', 'is-active-slide');
    targetSlide.classList.remove('is-sliding');
    targetSlide.classList.add('is-active-slide');
    prevSlide.style.transition = '';
    targetSlide.style.transition = '';
    prevSlide.style.transform = '';
    targetSlide.style.transform = '';
    prevSlide.style.opacity = '';
    targetSlide.style.opacity = '';
  };
  st.slideAnimCleanup = cleanup;

  rafId = requestAnimationFrame(() => {
    rafId = 0;
    const ease = '340ms cubic-bezier(0.22, 1, 0.36, 1)';
    prevSlide.style.transition = `transform ${ease}, opacity 280ms ease-out`;
    targetSlide.style.transition = `transform ${ease}, opacity 240ms ease-out`;
    prevSlide.style.transform = `translate3d(${prevEndPct}%, 0, 0)`;
    prevSlide.style.opacity = '0.55';
    targetSlide.style.transform = 'translate3d(0, 0, 0)';
    targetSlide.style.opacity = '1';
    staggerTimer = setTimeout(() => targetSlide.classList.add('is-active-slide'), 110);
    doneTimer = setTimeout(cleanup, 360);
  });
}

export function stopHomeAutoRotate(containerEl) {
  const st = containerEl ? homeStateMap.get(containerEl) : null;
  if (st?.autoRotateTimer) { clearTimeout(st.autoRotateTimer); st.autoRotateTimer = null; }
  st?.slideAnimCleanup?.();
}

function scheduleHomeAutoRotate(containerEl) {
  const st = homeStateMap.get(containerEl);
  if (!st) return;
  stopHomeAutoRotate(containerEl);
  if (!st.heroMatches || st.heroMatches.length <= 1) return;

  st.autoRotateTimer = setTimeout(() => {
    st.autoRotateTimer = null;
    const latest = homeStateMap.get(containerEl);
    if (!latest || !latest.heroMatches || latest.heroMatches.length <= 1) return;
    if (!containerEl.isConnected || containerEl.classList.contains('hidden')) return;

    const isVisible = typeof document === 'undefined' || !document.hidden;
    const hasOpenOverlay = Boolean(
      document.querySelector(
        '#player-overlay:not(.hidden), #ws-match-detail:not(.hidden), #ws-cinema-detail:not(.hidden), .modal-scrim:not(.hidden)'
      )
    );
    const browsingTodayRail = Boolean(document.activeElement?.closest?.('[data-today-match-id]'));

    if (isVisible && !hasOpenOverlay && !browsingTodayRail && containerEl.scrollTop < 120) {
      goToHeroSlide(containerEl, latest.activeHeroSlideIdx + 1, { transferFocus: true });
    }
    scheduleHomeAutoRotate(containerEl);
  }, HERO_AUTO_ADVANCE_MS);
}

export function renderHomeView(containerEl, {
  matches,
  categories,
  allChannels,
  recentChannels,
  favoriteChannels,
  favoritesSet,
  epgMap,
  profile,
  playingChannelId,
  onWatchChannel,
  onWatchMatch,
  onOpenMatchDetail,
  onToggleFavorite,
  onOpenTab,
  onOpenCategory,
  onOpenSpecial,
  onOpenSportsPrefs
}) {
  const nowTs = Date.now();
  const shiftHours = profile?.preferences?.epgShiftHours || 0;
  const isTvLayout = document.body.classList.contains('tv-layout');

  const recents = (recentChannels || []).slice(0, 12);
  const dominantRegion = detectDominantRegion(categories, allChannels);
  const featured = pickFeaturedChannels(allChannels, dominantRegion);
  const favorites = (favoriteChannels || []).slice(0, 12);
  const heroMatches = pickNearMatches(matches, nowTs, 48);
  const todayMatches = pickNearMatches(matches, nowTs, 36);
  const heroChannel = heroMatches.length === 0 && (recents[0] || featured[0]) ? (recents[0] || featured[0]) : null;

  const hasRecents = recents.length > 0;
  const primaryRailKey = hasRecents ? 'recents' : 'featured';
  const primaryRailTitle = hasRecents ? 'Continuar a Ver' : 'Canais em Destaque';
  const primaryRail = hasRecents ? recents : featured;

  const categoryRails = buildCuratedCategoryRails(categories, allChannels, isTvLayout ? 3 : 4, 12, dominantRegion);
  const railsByKey = new Map();
  railsByKey.set(primaryRailKey, primaryRail);
  if (favorites.length > 0) railsByKey.set('favorites', favorites);
  for (let i = 0; i < categoryRails.length; i++) {
    railsByKey.set(categoryRails[i].key, categoryRails[i].channels);
  }

  const favSig = favoritesSet ? Array.from(favoritesSet).slice(0, 20).join(',') : '';

  const prevState = homeStateMap.get(containerEl);
  const sig = computeHomeSignature({
    isTvLayout,
    heroMatches,
    heroChannelId: heroChannel?.id || '',
    primaryRailKey,
    primaryRail,
    todayMatches,
    favorites,
    categoryRails,
    playingChannelId,
    favSig
  });

  if (prevState && prevState.sig === sig && containerEl.querySelector('.home-stage')) {
    prevState.heroMatches = heroMatches;
    prevState.heroChannel = heroChannel;
    prevState.railsByKey = railsByKey;
    prevState.categoryRails = categoryRails;
    prevState.todayMatches = todayMatches;
    prevState.callbacks = { onWatchChannel, onWatchMatch, onOpenMatchDetail, onToggleFavorite, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs };

    // Atualizar placares e relógios ao vivo no Hero sem destruir o DOM
    for (let idx = 0; idx < heroMatches.length; idx++) {
      const m = heroMatches[idx];
      const slide = containerEl.querySelector(`[data-hero-slide="${idx}"]`);
      if (!slide) continue;
      const art = m.artwork || {};
      const score = art.liveScore;
      const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const isLiveNow = Boolean(m.isNow || score?.state === 'in');
      const dStart = new Date(m.startTs);
      const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
      const { cleanChName } = formatHeroChannelSummary(m);

      const a1TitleEl = slide.querySelector(`[data-a1-hero-title="${idx}"]`);
      const a1ScoreEl = slide.querySelector(`[data-a1-hero-score="${idx}"]`);
      if (a1ScoreEl) {
        if (a1TitleEl) a1TitleEl.textContent = `${art.homeName} vs ${art.awayName}`;
        const nextScoreTxt = score ? `${score.home} - ${score.away}` : '';
        const prevScoreTxt = a1ScoreEl.textContent;
        a1ScoreEl.textContent = nextScoreTxt;
        a1ScoreEl.classList.toggle('hidden', !score);
        if (nextScoreTxt && prevScoreTxt && prevScoreTxt !== nextScoreTxt) {
          a1ScoreEl.classList.remove('is-score-updated');
          void a1ScoreEl.offsetWidth;
          a1ScoreEl.classList.add('is-score-updated');
        }
      } else if (a1TitleEl) {
        a1TitleEl.textContent = score
          ? `${art.homeName} ${score.home} - ${score.away} ${art.awayName}`
          : `${art.homeName} vs ${art.awayName}`;
      }
      const a1SubEl = slide.querySelector(`[data-a1-hero-sub="${idx}"]`);
      if (a1SubEl) {
        if (isTvLayout) {
          a1SubEl.textContent = isLiveNow && score?.clock
            ? `${score.clock}${cleanChName ? ` · ${cleanChName}` : ''}`
            : `${kickoffTime}${cleanChName ? ` · ${cleanChName}` : ''}`;
        } else {
          a1SubEl.textContent = [cleanChName, m.venueName].filter(Boolean).join(' · ') || m.leagueName || 'Futebol';
        }
      }
      const a1PillEl = slide.querySelector(`[data-a1-hero-status="${idx}"]`);
      if (a1PillEl) {
        a1PillEl.classList.toggle('is-live', isLiveNow);
        const stLbl = a1PillEl.querySelector('[data-a1-hero-status-lbl]');
        if (stLbl) {
          stLbl.textContent = formatHeroStatusLabel(m.startTs, isLiveNow, score?.clock, kickoffTime, nowTs);
        }
      }
    }

    // Atualizar pílulas "Jogos Hoje" in-place
    for (let idx = 0; idx < todayMatches.length; idx++) {
      const m = todayMatches[idx];
      const pill = containerEl.querySelector(`[data-today-idx="${idx}"]`);
      if (!pill) continue;
      const score = m.artwork?.liveScore;
      const isLive = Boolean(m.isNow || score?.state === 'in');
      const dStart = new Date(m.startTs);
      const timeStr = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
      pill.classList.toggle('is-live', isLive);
      const timeEl = pill.querySelector('.a1-pill-time');
      if (timeEl) {
        timeEl.textContent = score ? `${score.home} - ${score.away}` : timeStr;
        timeEl.classList.toggle('is-live', isLive);
      }
      const metaEl = pill.querySelector('.a1-pill-meta');
      if (metaEl) {
        const metaTxt = isLive ? (score?.clock || 'AO VIVO') : formatShortMatchDay(m.startTs, nowTs);
        metaEl.textContent = metaTxt;
        metaEl.classList.toggle('is-live', isLive);
        metaEl.classList.toggle('hidden', !metaTxt);
      }
    }

    for (const [railKey, list] of railsByKey.entries()) {
      for (let i = 0; i < list.length; i++) {
        const ch = list[i];
        const card = containerEl.querySelector(`[data-home-rail="${CSS.escape(railKey)}"][data-home-idx="${i}"]`);
        if (!card) continue;
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        const epgEl = card.querySelector('[data-home-epg]');
        if (epgEl) epgEl.textContent = epg?.current?.title || epg?.next?.title || cleanChannelLabel(ch.name) || ch.name;
        const wrap = card.querySelector('[data-home-prog-wrap]');
        const fill = card.querySelector('[data-home-prog-fill]');
        if (wrap && fill) {
          if (epg?.current) {
            wrap.classList.remove('hidden');
            fill.style.width = `${epg.current.progressPct}%`;
          } else {
            wrap.classList.add('hidden');
          }
        }
      }
    }
    if (!prevState.autoRotateTimer && heroMatches.length > 1) {
      scheduleHomeAutoRotate(containerEl);
    }
    return;
  }

  const homeFocusSnap = captureHomeFocus(containerEl);
  const savedScrollTop = containerEl.scrollTop;
  const savedRailsScroll = {};
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    savedRailsScroll[el.dataset.scrollId] = el.scrollLeft;
  });


  // 1. Hero Cinematográfico Full-Bleed (Jogos no topo)
  let heroSectionHtml = '';

  if (heroMatches.length > 0) {
    const slidesHtml = heroMatches
      .map((m, idx) => {
        const art = m.artwork || {};
        const score = art.liveScore;
        const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
        const isLiveNow = Boolean(m.isNow || score?.state === 'in');
        const dStart = new Date(m.startTs);
        const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
        const { primaryCh, cleanChName } = formatHeroChannelSummary(m);
        const isPrimaryFav = primaryCh && favoritesSet ? favoritesSet.has(primaryCh.id) : false;
        const stadiumUrl = sanitizeMediaUrl(getCachedStadiumPhoto(art.homeName || m.homeTeam, m.venueName)) || 'assets/tv-stadium-bg.webp';

        const statusText = isLiveNow
          ? `Em direto · ${m.leagueName || 'Futebol'}`
          : `${tInfo.label} · ${m.leagueName || 'Futebol'}`;

        const matchHeadline = score
          ? `${art.homeName} ${score.home} - ${score.away} ${art.awayName}`
          : `${art.homeName} vs ${art.awayName}`;

        const subLine = isLiveNow && score?.clock
          ? `${score.clock}${cleanChName ? ` · ${cleanChName}` : ''}`
          : `${kickoffTime}${cleanChName ? ` · ${cleanChName}` : ''}`;

        if (isTvLayout) {
          return `
            <article class="fb-hero-slide tv-hero-slide${isLiveNow ? ' is-live' : ''}" data-hero-slide="${idx}">
              <div class="fb-hero-backdrop" aria-hidden="true">
                <svg class="tv-hero-arena" viewBox="0 0 1100 520" preserveAspectRatio="none">
                  <ellipse cx="620" cy="330" rx="520" ry="200" fill="none" stroke="#2A3C5A" stroke-width="3"/>
                  <ellipse cx="620" cy="330" rx="420" ry="150" fill="none" stroke="#223250" stroke-width="3"/>
                  <ellipse cx="620" cy="330" rx="320" ry="100" fill="none" stroke="#1B2A44" stroke-width="3"/>
                </svg>
                <img decoding="async" class="fb-hero-stadium tv-hero-stadium" src="${escapeHtml(stadiumUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="stadium" />
                <div class="fb-hero-vignette tv-hero-vignette"></div>
              </div>

              <div class="fb-hero-inner tv-hero-inner">
                <div class="a1-hero-top-meta">
                  <div class="a1-crests-pair">
                    ${buildMiniCrestHtml(art.homeBadge, art.homeName, 'a1-mini-crest')}
                    ${buildMiniCrestHtml(art.awayBadge, art.awayName, 'a1-mini-crest')}
                  </div>
                  <span class="${isLiveNow ? 'meta-live' : 'tv-hero-meta-text'}">
                    ${isLiveNow ? '<span class="live-dot"></span>' : ''}${escapeHtml(statusText)}
                  </span>
                </div>

                <h2 class="tv-hero-title" data-a1-hero-title="${idx}">${escapeHtml(matchHeadline)}</h2>
                <p class="tv-hero-sub" data-a1-hero-sub="${idx}">${escapeHtml(subLine)}</p>

                <div class="tv-hero-cta-row">
                  ${
                    primaryCh
                      ? `<button type="button" class="btn btn-primary btn-pill" data-hero-watch="${idx}" data-focusable="true">
                           ${PLAY_SVG}<span>${isLiveNow ? 'Ver agora' : 'Abrir canal'}</span>
                         </button>
                         <button type="button" class="icon-btn is-over-media tv-hero-circle-btn" data-hero-detail="${idx}" data-focusable="true" aria-label="Centro de jogo" title="Centro de jogo">
                           <svg class="icon" aria-hidden="true"><use href="#i-info"/></svg>
                         </button>
                         <button type="button" class="icon-btn is-over-media tv-hero-circle-btn a1-hero-fav${isPrimaryFav ? ' is-active' : ''}" aria-pressed="${isPrimaryFav ? 'true' : 'false'}" data-hero-fav="${idx}" data-focusable="true" aria-label="Favorito" title="Favorito">
                           ${isPrimaryFav ? STAR_FILLED_SVG : STAR_OUTLINE_SVG}
                         </button>`
                      : `<button type="button" class="btn btn-primary btn-pill" data-hero-detail="${idx}" data-focusable="true">
                           Centro de jogo
                         </button>`
                  }
                </div>
              </div>
            </article>
          `;
        }

        const leagueLogoUrl = resolveMatchLeagueLogo(m);
        const mobStatusLabel = formatHeroStatusLabel(m.startTs, isLiveNow, score?.clock, kickoffTime, nowTs);
        const mobMetaLine = [cleanChName, m.venueName].filter(Boolean).join(' · ') || m.leagueName || 'Futebol';

        return `
          <article class="fb-hero-slide a1-hero-slide${isLiveNow ? ' is-live' : ''}" data-hero-slide="${idx}">
            <div class="fb-hero-backdrop" aria-hidden="true">
              <svg class="a1-hero-arena" viewBox="0 0 358 150" preserveAspectRatio="none">
                <ellipse cx="179" cy="120" rx="230" ry="70" fill="none" stroke="#2A3C5A" stroke-width="2"/>
                <ellipse cx="179" cy="120" rx="190" ry="52" fill="none" stroke="#223250" stroke-width="2"/>
                <ellipse cx="179" cy="120" rx="150" ry="36" fill="none" stroke="#1B2A44" stroke-width="2"/>
              </svg>
              <img decoding="async" class="fb-hero-stadium" src="${escapeHtml(stadiumUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="stadium" />
              <div class="fb-hero-vignette a1-hero-vignette"></div>
            </div>

            <div class="a1-hero-card-top">
              <div class="a1-hero-league">
                ${
                  leagueLogoUrl
                    ? `<img decoding="async" class="a1-hero-league-logo" src="${escapeHtml(leagueLogoUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="remove" />`
                    : ''
                }
                <span class="a1-hero-league-name">${escapeHtml(m.leagueName || 'Futebol')}</span>
              </div>
              <div class="a1-hero-top-right">
                <span class="a1-hero-status-pill${isLiveNow ? ' is-live' : ''}" data-a1-hero-status="${idx}">
                  ${isLiveNow ? '<span class="live-dot"></span>' : ''}<span data-a1-hero-status-lbl>${escapeHtml(mobStatusLabel)}</span>
                </span>
                ${
                  primaryCh
                    ? `<button type="button" class="icon-btn a1-hero-fav${isPrimaryFav ? ' is-active' : ''}" aria-pressed="${isPrimaryFav ? 'true' : 'false'}" data-hero-fav="${idx}" data-focusable="true" aria-label="Favorito">
                         ${isPrimaryFav ? STAR_FILLED_SVG : STAR_OUTLINE_SVG}
                       </button>`
                    : ''
                }
              </div>
            </div>

            <div class="fb-hero-inner a1-hero-inner">
              <div class="a1-hero-top-meta">
                <div class="a1-crests-pair">
                  ${buildMiniCrestHtml(art.homeBadge, art.homeName, 'a1-mini-crest')}
                  ${buildMiniCrestHtml(art.awayBadge, art.awayName, 'a1-mini-crest')}
                </div>
                <span class="a1-hero-tablet-meta ${isLiveNow ? 'meta-live' : 'tv-hero-meta-text'}">
                  ${isLiveNow ? '<span class="live-dot"></span>' : ''}${escapeHtml(statusText)}
                </span>
              </div>

              <h2 class="a1-hero-title" data-a1-hero-title="${idx}">${escapeHtml(`${art.homeName} vs ${art.awayName}`)}</h2>
              <div class="a1-hero-score${score ? '' : ' hidden'}" data-a1-hero-score="${idx}">${score ? escapeHtml(`${score.home} - ${score.away}`) : ''}</div>
              <p class="a1-hero-sub" data-a1-hero-sub="${idx}">${escapeHtml(mobMetaLine)}</p>

              <div class="a1-hero-actions">
                ${
                  primaryCh
                    ? `<button type="button" class="btn btn-primary btn-pill a1-hero-btn" data-hero-watch="${idx}" data-focusable="true">
                         ${PLAY_SVG}<span>${isLiveNow ? 'Ver agora' : 'Abrir canal'}</span>
                       </button>
                       <button type="button" class="btn btn-secondary btn-pill a1-hero-btn" data-hero-detail="${idx}" data-focusable="true">
                         ${INFO_SVG}<span>Centro de jogo</span>
                       </button>`
                    : `<button type="button" class="btn btn-primary btn-pill a1-hero-btn" data-hero-detail="${idx}" data-focusable="true">
                         ${INFO_SVG}<span>Centro de jogo</span>
                       </button>`
                }
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    const showMobileHeroDots = !isTvLayout && typeof window !== 'undefined' && window.innerWidth < 768;
    const dotsHtml =
      showMobileHeroDots && heroMatches.length > 1
        ? `<div class="hero-dots a1-hero-dots" id="hero-carousel-dots">
             ${heroMatches
               .map(
                 (_m, idx) =>
                   `<button type="button" class="hero-dot${idx === 0 ? ' active' : ''}" data-hero-dot="${idx}" data-tv-skip="true" aria-current="${idx === 0 ? 'true' : 'false'}" aria-label="Jogo ${idx + 1}"></button>`
               )
               .join('')}
           </div>`
        : '';

    heroSectionHtml = `
      <section class="fb-hero-carousel-wrap">
        <div id="hero-carousel-track" class="fb-hero-track" data-scroll-id="hero-carousel">
          ${slidesHtml}
        </div>
        ${dotsHtml}
      </section>
    `;
  } else if (heroChannel) {
    const epg = getEpgNowNext(epgMap, heroChannel.tvgKey, shiftHours, nowTs);
    heroSectionHtml = `
      <section class="fb-hero-carousel-wrap">
        <article class="fb-hero-slide a1-hero-slide fb-hero-fallback is-active-slide">
          <div class="fb-hero-backdrop" aria-hidden="true">
            <div class="fb-hero-vignette a1-hero-vignette"></div>
          </div>
          <div class="fb-hero-inner a1-hero-inner">
            <h2 class="a1-hero-title">${escapeHtml(cleanChannelLabel(heroChannel.name) || heroChannel.name)}</h2>
            <p class="a1-hero-sub">${escapeHtml(
              epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : 'Emissão em direto'
            )}</p>
            <div class="a1-hero-actions">
              <button type="button" class="btn btn-primary btn-pill a1-hero-btn" data-home-action="watch-hero-ch" data-focusable="true">
                ${PLAY_SVG}<span>Ver agora</span>
              </button>
            </div>
          </div>
        </article>
      </section>
    `;
  } else {
    heroSectionHtml = `
      <section class="fb-hero-carousel-wrap">
        <article class="fb-hero-slide a1-hero-slide fb-hero-fallback is-active-slide">
          <div class="fb-hero-backdrop" aria-hidden="true">
            <div class="fb-hero-vignette a1-hero-vignette"></div>
          </div>
          <div class="fb-hero-inner a1-hero-inner">
            <h2 class="a1-hero-title">VORTA</h2>
            <p class="a1-hero-sub">Os teus canais de televisão e jogos de futebol num só lugar.</p>
            <div class="a1-hero-actions">
              <button type="button" class="btn btn-primary btn-pill a1-hero-btn" data-home-action="open-channels" data-focusable="true">
                ${PLAY_SVG}<span>Ver canais</span>
              </button>
              <button type="button" class="btn btn-secondary btn-pill a1-hero-btn" data-home-action="open-sports-prefs" data-focusable="true">
                O Meu Futebol
              </button>
            </div>
          </div>
        </article>
      </section>
    `;
  }

  // 2. Faixa Jogos Hoje / Próximos Jogos imediatamente abaixo do Hero
  const hasAnyTodayGame = todayMatches.some(
    (m) => m.isNow || m.artwork?.liveScore?.state === 'in' || formatShortMatchDay(m.startTs, nowTs) === ''
  );
  const todayRailHeading = hasAnyTodayGame ? 'Jogos Hoje' : 'Próximos Jogos';
  const todayMatchesHtml =
    todayMatches.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">${todayRailHeading}<span class="tv-rail-count"> · ${todayMatches.length}</span></h3>
            <button type="button" class="btn-link a1-rail-more" data-tv-skip="true" data-home-action="open-games" data-focusable="true">
              Ver todos
            </button>
          </div>
          <div class="home-rail-track a1-today-track a1-edge-fade" data-scroll-id="today-matches">
            ${todayMatches.map((m, idx) => buildTodayMatchPillHtml(m, idx, Boolean(heroMatches[0] && m.id === heroMatches[0].id), nowTs)).join('')}
          </div>
        </section>
      `
      : '';

  const buildChannelRailHtml = (title, channels, railKey, scrollId, moreAttr) =>
    channels.length > 0
      ? `<section class="home-rail-section">
           <div class="home-rail-head">
             <h3 class="home-rail-title">${escapeHtml(title)}</h3>
             <button type="button" class="btn-link a1-rail-more" data-tv-skip="true" ${moreAttr} data-focusable="true">Ver todos</button>
           </div>
           <div class="home-rail-track a1-edge-fade" data-scroll-id="${escapeHtml(scrollId)}">
             ${channels.map((ch, idx) => buildA1ChannelCardHtml(ch, idx, railKey, getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs), ch.id === playingChannelId)).join('')}
           </div>
         </section>`
      : '';

  const primaryRailHtml = buildChannelRailHtml(primaryRailTitle, primaryRail, primaryRailKey, 'primary-rail', `data-home-action="${hasRecents ? 'open-recents' : 'open-channels'}"`);
  const favoritesHtml = buildChannelRailHtml('Favoritos', favorites, 'favorites', 'favorites', 'data-home-action="open-favs"');
  const categoryRailsHtml = categoryRails.map((rail, rIdx) => buildChannelRailHtml(rail.title, rail.channels, rail.key, rail.key, `data-open-cat-idx="${rIdx}"`)).join('');

  containerEl.innerHTML = `
    <div class="home-stage home-stage-fullbleed a1-home-stage">
      ${heroSectionHtml}
      <div class="home-rails-body a1-rails-body">
        ${todayMatchesHtml}
        ${primaryRailHtml}
        ${favoritesHtml}
        ${categoryRailsHtml}
      </div>
    </div>
  `;

  if (savedScrollTop > 0) containerEl.scrollTop = savedScrollTop;
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    const sl = savedRailsScroll[el.dataset.scrollId];
    if (sl) el.scrollLeft = sl;
  });

  stopHomeAutoRotate(containerEl);
  const initialSlideIdx = Math.max(0, Math.min(Math.max(0, heroMatches.length - 1), prevState?.activeHeroSlideIdx || 0));
  const stateObj = {
    sig,
    heroMatches,
    heroChannel,
    activeHeroSlideIdx: initialSlideIdx,
    lastSyncedIdx: -1,
    isProgrammaticSlide: false,
    slideAnimCleanup: null,
    autoRotateTimer: null,
    railsByKey,
    categoryRails,
    todayMatches,
    callbacks: { onWatchChannel, onWatchMatch, onOpenMatchDetail, onToggleFavorite, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs }
  };
  homeStateMap.set(containerEl, stateObj);

  const heroTrack = containerEl.querySelector('#hero-carousel-track');
  if (heroTrack) {
    if (initialSlideIdx > 0 && heroTrack.clientWidth > 0) heroTrack.scrollLeft = initialSlideIdx * heroTrack.clientWidth;
    let dotRaf = null;
    const syncDots = (force = false) => {
      dotRaf = null;
      if (stateObj.isProgrammaticSlide && !force) return;
      const w = heroTrack.clientWidth || 1;
      const activeIdx = Math.max(0, Math.min(heroMatches.length - 1, Math.round(heroTrack.scrollLeft / w)));
      stateObj.activeHeroSlideIdx = activeIdx;
      syncHeroSlideFocusability(containerEl, activeIdx);
      syncHeroActiveIndicators(containerEl, stateObj, activeIdx, { force, activateSlide: true });
    };
    heroTrack.addEventListener('pointerdown', () => stateObj.slideAnimCleanup?.(), { passive: true });
    heroTrack.addEventListener('scroll', () => {
      if (!stateObj.isProgrammaticSlide && dotRaf === null) dotRaf = requestAnimationFrame(() => syncDots(false));
    }, { passive: true });
    syncDots(true);
    scheduleHomeAutoRotate(containerEl);
  }

  observeScrollReveals(containerEl, '.home-rail-section');
  restoreHomeFocus(containerEl, homeFocusSnap);

  if (!containerEl._vortaHomeDelegated) {
    containerEl._vortaHomeDelegated = true;
    let ambientFocusTimer = null;
    containerEl.addEventListener(
      'pointerdown',
      () => {
        scheduleHomeAutoRotate(containerEl);
      },
      { passive: true }
    );
    containerEl.addEventListener('focusin', (event) => {
      if (!document.body.classList.contains('tv-layout')) return;
      const pill = event.target?.closest?.('[data-today-match-id]');
      if (!pill) return;
      const st = homeStateMap.get(containerEl);
      if (!st || !st.heroMatches?.length) return;
      const matchId = pill.dataset.todayMatchId;
      const slideIdx = st.heroMatches.findIndex((m) => String(m.id) === matchId);
      if (slideIdx < 0) return;
      scheduleHomeAutoRotate(containerEl);
      if (slideIdx === st.activeHeroSlideIdx) return;
      clearTimeout(ambientFocusTimer);
      ambientFocusTimer = setTimeout(() => {
        goToHeroSlide(containerEl, slideIdx);
      }, 110);
    });
    containerEl.addEventListener('click', (event) => {
      const st = homeStateMap.get(containerEl);
      if (!st) return;

      const dotBtn = event.target.closest('[data-hero-dot]');
      if (dotBtn) {
        goToHeroSlide(containerEl, Number(dotBtn.dataset.heroDot));
        scheduleHomeAutoRotate(containerEl);
        return;
      }

      const favBtn = event.target.closest('[data-hero-fav]');
      if (favBtn) {
        const mIdx = Number(favBtn.dataset.heroFav);
        const match = st.heroMatches?.[mIdx];
        if (!match) return;
        const ch = match.channelOptions?.[0]?.best || match.sources?.[0];
        triggerSpringPop(favBtn); if (ch) st.callbacks.onToggleFavorite?.(ch);
        return;
      }

      const watchBtn = event.target.closest('[data-hero-watch]');
      if (watchBtn) {
        const mIdx = Number(watchBtn.dataset.heroWatch);
        const match = st.heroMatches?.[mIdx];
        if (match) st.callbacks.onWatchMatch?.(match);
        return;
      }

      const detailBtn = event.target.closest('[data-hero-detail]');
      if (detailBtn) {
        const mIdx = Number(detailBtn.dataset.heroDetail);
        const match = st.heroMatches?.[mIdx];
        if (match) st.callbacks.onOpenMatchDetail?.(match, detailBtn.closest('.fb-hero-slide') || detailBtn);
        return;
      }

      const todayBtn = event.target.closest('[data-today-idx]');
      if (todayBtn) {
        const m = st.todayMatches?.[Number(todayBtn.dataset.todayIdx)];
        if (m) {
          const isTv = document.body.classList.contains('tv-layout');
          const slideIdx = st.heroMatches?.findIndex((hm) => String(hm.id) === String(m.id)) ?? -1;
          if (!isTv && slideIdx >= 0 && slideIdx !== st.activeHeroSlideIdx) {
            goToHeroSlide(containerEl, slideIdx);
            scheduleHomeAutoRotate(containerEl);
            return;
          }
          const isLive = Boolean(m.isNow || m.artwork?.liveScore?.state === 'in');
          if (isLive && m.sources?.length > 0) {
            st.callbacks.onWatchMatch?.(m);
          } else if (m.leagueSlug && !String(m.id).startsWith('custom:')) {
            st.callbacks.onOpenMatchDetail?.(m, todayBtn);
          } else {
            st.callbacks.onOpenTab?.('games');
          }
        }
        return;
      }

      const openCatBtn = event.target.closest('[data-open-cat-idx]');
      if (openCatBtn) {
        const railObj = st.categoryRails?.[Number(openCatBtn.dataset.openCatIdx)];
        if (railObj?.category) {
          st.callbacks.onOpenCategory?.(railObj.category);
        } else {
          st.callbacks.onOpenTab?.('channels');
        }
        return;
      }

      const actionBtn = event.target.closest('[data-home-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.homeAction;
        if (act === 'watch-hero-ch' && st.heroChannel) {
          const fallbackList = st.railsByKey.values().next().value || [st.heroChannel];
          st.callbacks.onWatchChannel?.(st.heroChannel, fallbackList);
        } else if (act === 'open-games') {
          st.callbacks.onOpenTab?.('games');
        } else if (act === 'open-channels') {
          st.callbacks.onOpenTab?.('channels');
        } else if (act === 'open-recents') {
          st.callbacks.onOpenSpecial?.('__recent__');
        } else if (act === 'open-favs') {
          st.callbacks.onOpenSpecial?.('__favs__');
        } else if (act === 'open-sports-prefs') {
          st.callbacks.onOpenSportsPrefs?.();
        }
        return;
      }

      const chCard = event.target.closest('[data-home-rail]');
      if (chCard) {
        const railKey = chCard.dataset.homeRail;
        const idx = Number(chCard.dataset.homeIdx);
        const list = st.railsByKey.get(railKey);
        const ch = list?.[idx];
        if (ch) st.callbacks.onWatchChannel?.(ch, list);
      }
    });
  }
}

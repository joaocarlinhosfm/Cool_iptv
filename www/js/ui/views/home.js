/**
 * Ecrã Principal "Início" VORTA (v2.0 — Carrossel Hero Full-Bleed de Jogos)
 * - Cada jogo em destaque aparece em ecrã grande (carrossel horizontal com snap + indicadores em pontos)
 * - Fallback automático para o Último Canal Visto fora de dias de jogo
 * - Faixas limpas por baixo: Continuar a Ver, Favoritos e Explorar por Categoria
 */

import { getEpgNowNext } from '../../providers/epg-importer.js';
import { extractQualityBadge, formatMatchCountdown } from '../../providers/sports-matcher.js';
import { getCachedStadiumPhoto, hexToRgba } from '../../providers/sports-artwork.js';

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

function buildCrestHtml(badgeUrl, teamName, sizeClass = 'hero-crest') {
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

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const ARROW_RIGHT_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`;

function pickHeroMatches(matches, nowTs) {
  if (!matches || matches.length === 0) return [];
  const horizon48h = nowTs + 48 * 3600 * 1000;
  const activePool = matches.filter(
    (m) => !m.isFinished && (m.isNow || m.artwork?.liveScore?.state === 'in' || m.startTs <= horizon48h)
  );
  return activePool.slice(0, 8);
}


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

function scoreFeaturedCandidate(ch) {
  const name = String(ch?.name || '');
  let s = 0;
  if (/^(?:PT|POR|PORTUGAL)\b/i.test(name)) s += 120;
  else if (/^(?:UK|US|FR|DE|ES|IT|BR|AR|TR|PL|NL)\s*[:|\-\s]/i.test(name)) s -= 150;
  const u = name.toUpperCase();
  if (/\b(4K|UHD)\b/.test(u)) s += 40;
  else if (/\b(FHD|1080)\b/.test(u)) s += 30;
  else if (/\b(HD|720)\b/.test(u)) s += 18;
  if (/\b(NOTICIAS|MULHER|RADICAL|CARAS|INTERNACIONAL|REALITY|CNN)\b/.test(u)) s -= 90;
  return s;
}

function pickFeaturedChannels(allChannels) {
  if (!Array.isArray(allChannels) || allChannels.length === 0) return [];
  const picked = [];
  const seenIds = new Set();

  for (let p = 0; p < FEATURED_CHANNEL_PATTERNS.length; p++) {
    const rx = FEATURED_CHANNEL_PATTERNS[p];
    let best = null;
    let bestScore = -999;
    for (let i = 0; i < allChannels.length; i++) {
      const ch = allChannels[i];
      if (!ch || seenIds.has(ch.id) || !rx.test(ch.name || '')) continue;
      const sc = scoreFeaturedCandidate(ch);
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

  // Completar até 12 canais com os primeiros da lista se a lista for internacional/pequena
  if (picked.length < 12) {
    for (let i = 0; i < allChannels.length && picked.length < 12; i++) {
      const ch = allChannels[i];
      if (ch && !seenIds.has(ch.id)) {
        seenIds.add(ch.id);
        picked.push(ch);
      }
    }
  }
  return picked;
}

function pickQuickCategories(categories) {
  if (!Array.isArray(categories) || categories.length === 0) return [];
  const priorityRx = /(desporto|sport|generalista|portugal|pt\b|noticias|news|document|infantil|kids|cinema)/i;
  const prioritized = [];
  const rest = [];
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i];
    if (priorityRx.test(c.name || '')) prioritized.push(c);
    else rest.push(c);
  }
  return [...prioritized, ...rest].slice(0, 8);
}

function buildHomeChannelCardHtml(ch, idx, railKey, epg, isPlaying) {
  const initials = escapeHtml((ch.name || 'TV').slice(0, 3).toUpperCase());
  const epgTitle = epg?.current?.title || epg?.next?.title || '';
  const progressPct = epg?.current ? epg.current.progressPct : 0;

  return `
    <button type="button" class="home-ch-card${isPlaying ? ' is-playing' : ''}" data-home-rail="${railKey}" data-home-idx="${idx}" data-focusable="true">
      <div class="home-ch-visual">
        ${isPlaying ? '<span class="home-ch-live-dot"><span class="live-dot"></span></span>' : ''}
        ${
          ch.logo
            ? `<img src="${escapeHtml(ch.logo)}" alt="${escapeHtml(ch.name)}" loading="lazy" referrerpolicy="no-referrer"
                    onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
               <span class="home-ch-fallback" style="display:none">${initials}</span>`
            : `<span class="home-ch-fallback">${initials}</span>`
        }
      </div>
      <div class="home-ch-info">
        <div class="home-ch-name">${escapeHtml(ch.name)}</div>
        <div class="home-ch-epg${epgTitle ? '' : ' hidden'}" data-home-epg>${escapeHtml(epgTitle)}</div>
      </div>
      <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}" data-home-prog-wrap>
        <div class="ch-edge-progress-fill" data-home-prog-fill style="width:${progressPct}%"></div>
      </div>
    </button>
  `;
}

function computeHomeSignature({ heroMatches, heroChannelId, recents, featured, favorites, quickCats, playingChannelId }) {
  const hmKey = heroMatches
    .map((m) => `${m.id}:${m.sources?.[0]?.id || ''}:${m.artwork?.liveScore ? 1 : 0}:${getCachedStadiumPhoto(m.artwork?.homeName || m.homeTeam) ? 1 : 0}`)
    .join(',');
  const recKey = recents.map((c) => c.id).join(',');
  const featKey = featured.map((c) => c.id).join(',');
  const favKey = favorites.map((c) => c.id).join(',');
  const catKey = quickCats.map((c) => c.id).join(',');
  return `${hmKey}|${heroChannelId || ''}|${playingChannelId || ''}|${recKey}|${featKey}|${favKey}|${catKey}`;
}

const homeStateMap = new WeakMap();

export function renderHomeView(containerEl, {
  matches,
  allChannels,
  recentChannels,
  favoriteChannels,
  categories,
  epgMap,
  profile,
  playingChannelId,
  onWatchChannel,
  onOpenTab,
  onOpenCategory,
  onOpenSpecial,
  onOpenSportsPrefs
}) {
  const nowTs = Date.now();
  const shiftHours = profile?.preferences?.epgShiftHours || 0;

  const recents = (recentChannels || []).slice(0, 12);
  const featured = pickFeaturedChannels(allChannels);
  const favorites = (favoriteChannels || []).slice(0, 12);
  const quickCats = pickQuickCategories(categories);
  const heroMatches = pickHeroMatches(matches, nowTs);
  const heroChannel = heroMatches.length === 0 && recents.length > 0 ? recents[0] : null;

  const prevState = homeStateMap.get(containerEl);
  const sig = computeHomeSignature({
    heroMatches,
    heroChannelId: heroChannel?.id || '',
    recents,
    featured,
    favorites,
    quickCats,
    playingChannelId
  });

  // Fast-path in-place update: atualiza placares, minutos e barras EPG sem recriar DOM nem resetar carrossel
  if (prevState && prevState.sig === sig && containerEl.querySelector('.home-stage')) {
    prevState.heroMatches = heroMatches;
    prevState.heroChannel = heroChannel;
    prevState.recents = recents;
    prevState.featured = featured;
    prevState.favorites = favorites;
    prevState.quickCats = quickCats;
    prevState.callbacks = { onWatchChannel, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs };

    for (let i = 0; i < heroMatches.length; i++) {
      const m = heroMatches[i];
      const slide = containerEl.querySelector(`[data-hero-slide="${i}"]`);
      if (!slide) continue;
      const score = m.artwork?.liveScore;
      const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const sbH = slide.querySelector('[data-hero-score-home]');
      const sbA = slide.querySelector('[data-hero-score-away]');
      if (sbH && sbA && score) {
        sbH.textContent = score.home;
        sbA.textContent = score.away;
      }
      const clk = slide.querySelector('[data-hero-clock]');
      if (clk) {
        clk.textContent = score ? score.clock || '' : tInfo.isLive ? tInfo.label : tInfo.sub;
      }
    }

    const updateChannelRailInPlace = (list, railKey) => {
      for (let i = 0; i < list.length; i++) {
        const ch = list[i];
        const card = containerEl.querySelector(`[data-home-rail="${railKey}"][data-home-idx="${i}"]`);
        if (!card) continue;
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        const epgEl = card.querySelector('[data-home-epg]');
        if (epgEl) {
          const t = epg?.current?.title || epg?.next?.title || '';
          epgEl.textContent = t;
          epgEl.classList.toggle('hidden', !t);
        }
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
    };
    updateChannelRailInPlace(recents, 'recents');
    updateChannelRailInPlace(featured, 'featured');
    updateChannelRailInPlace(favorites, 'favorites');
    return;
  }

  const savedScrollTop = containerEl.scrollTop;
  const savedRailsScroll = {};
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    savedRailsScroll[el.dataset.scrollId] = el.scrollLeft;
  });

  const heroSourceByMatchId = prevState?.heroSourceByMatchId || new Map();

  // 1. Carrossel Hero Full-Bleed de Jogos (cada jogo em tela grande + pontos indicadores)
  let heroSectionHtml = '';

  if (heroMatches.length > 0) {
    const slidesHtml = heroMatches
      .map((m, idx) => {
        const art = m.artwork || {};
        const score = art.liveScore;
        const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
        const isLiveNow = Boolean(m.isNow || score?.state === 'in');
        const homeGlow = hexToRgba(art.homeColor, 0.42);
        const awayGlow = hexToRgba(art.awayColor, 0.42);
        const dStart = new Date(m.startTs);
        const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
        const sourcesList = (m.sources || []).slice(0, 4);
        const pickedSrcIdx = Math.min(heroSourceByMatchId.get(m.id) || 0, Math.max(0, sourcesList.length - 1));
        const primaryCh = sourcesList[pickedSrcIdx] || null;

        const centerHtml = score
          ? `<div class="fb-hero-center">
               <div class="fb-hero-score">
                 <span data-hero-score-home>${escapeHtml(score.home)}</span>
                 <span class="hero-score-sep">:</span>
                 <span data-hero-score-away>${escapeHtml(score.away)}</span>
               </div>
               <div class="fb-hero-clock ${score.state === 'in' ? 'is-live' : ''}" data-hero-clock>${escapeHtml(score.clock || '')}</div>
             </div>`
          : `<div class="fb-hero-center">
               <div class="fb-hero-kickoff">${escapeHtml(kickoffTime)}</div>
               <div class="fb-hero-clock" data-hero-clock>${escapeHtml(isLiveNow ? tInfo.label : tInfo.sub)}</div>
             </div>`;

        const stadiumUrl = getCachedStadiumPhoto(art.homeName || m.homeTeam);
        const leagueTheme = m.leagueId || 'football';

        return `
          <article class="fb-hero-slide${isLiveNow ? ' is-live' : ''}" data-hero-slide="${idx}" data-league-theme="${escapeHtml(leagueTheme)}" style="--home-glow:${homeGlow};--away-glow:${awayGlow};">
            <div class="fb-hero-backdrop" aria-hidden="true">
              ${
                stadiumUrl
                  ? `<img class="fb-hero-stadium" src="${escapeHtml(stadiumUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                  : ''
              }
              <div class="fb-hero-beams"></div>
              <div class="fb-hero-pattern"></div>
              ${
                art.homeBadge
                  ? `<img class="fb-hero-wm fb-hero-wm-left" src="${escapeHtml(art.homeBadge)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                  : ''
              }
              ${
                art.awayBadge
                  ? `<img class="fb-hero-wm fb-hero-wm-right" src="${escapeHtml(art.awayBadge)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                  : ''
              }
              <div class="fb-hero-vignette"></div>
            </div>
            <div class="fb-hero-inner">
              <div class="fb-hero-badge-row">
                ${
                  isLiveNow
                    ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
                    : `<span class="match-schedule-chip">${escapeHtml(tInfo.label)}</span>`
                }
                <span class="fb-hero-league">${escapeHtml(m.leagueName || 'Futebol')}</span>
              </div>

              <div class="fb-hero-arena">
                <div class="fb-hero-team">
                  ${buildCrestHtml(art.homeBadge, art.homeName, 'fb-hero-crest')}
                  <span class="fb-hero-team-name">${escapeHtml(art.homeName)}</span>
                </div>
                ${centerHtml}
                <div class="fb-hero-team">
                  ${buildCrestHtml(art.awayBadge, art.awayName, 'fb-hero-crest')}
                  <span class="fb-hero-team-name">${escapeHtml(art.awayName)}</span>
                </div>
              </div>

              <div class="fb-hero-meta-footer">
                ${
                  sourcesList.length > 1
                    ? `<div class="hero-sources-pills fb-hero-sources-center">
                         ${sourcesList
                           .map((src, sIdx) => {
                             const lbl =
                               m.matchMode === 'rights' && src._slotLabel
                                 ? src._slotLabel
                                 : extractQualityBadge(src.name);
                             return `<button type="button" class="source-pill ${sIdx === pickedSrcIdx ? 'active' : ''}" data-hero-pick="${idx}:${sIdx}" data-focusable="true">${escapeHtml(lbl === 'STD' ? `F${sIdx + 1}` : lbl)}</button>`;
                           })
                           .join('')}
                       </div>`
                    : primaryCh
                    ? `<div class="fb-hero-single-ch" data-hero-ch-label="${idx}">${escapeHtml(primaryCh.name)}</div>`
                    : ''
                }

                ${
                  primaryCh
                    ? `<button type="button" class="pill-primary-btn fb-hero-cta" data-hero-watch="${idx}" data-focusable="true">
                         ${PLAY_SVG}<span>${isLiveNow ? 'Ver Agora' : 'Abrir Canal'}</span>
                       </button>`
                    : `<button type="button" class="pill-glass-btn fb-hero-cta" data-home-action="open-games" data-focusable="true">
                         Ver Jogos
                       </button>`
                }
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    const dotsHtml =
      heroMatches.length > 1
        ? `<div class="hero-dots" id="hero-carousel-dots">
             <button type="button" class="tv-hero-nav-btn" data-hero-step="-1" data-focusable="true" aria-label="Jogo anterior">&lsaquo;</button>
             ${heroMatches
               .map(
                 (_m, idx) =>
                   `<button type="button" class="hero-dot${idx === 0 ? ' active' : ''}" data-hero-dot="${idx}" aria-label="Jogo ${idx + 1}"></button>`
               )
               .join('')}
             <button type="button" class="tv-hero-nav-btn" data-hero-step="1" data-focusable="true" aria-label="Jogo seguinte">&rsaquo;</button>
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
    const initials = escapeHtml((heroChannel.name || 'TV').slice(0, 3).toUpperCase());
    heroSectionHtml = `
      <section class="fb-hero-carousel-wrap">
        <article class="fb-hero-slide fb-hero-fallback">
          <div class="fb-hero-backdrop" aria-hidden="true"></div>
          <div class="fb-hero-inner">
            <div class="hero-ch-content">
              <div class="hero-ch-logo">
                ${
                  heroChannel.logo
                    ? `<img src="${escapeHtml(heroChannel.logo)}" alt="${escapeHtml(heroChannel.name)}" loading="lazy" referrerpolicy="no-referrer"
                            onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />
                       <span class="crest-fallback" style="display:none">${initials}</span>`
                    : `<span class="crest-fallback">${initials}</span>`
                }
              </div>
              <div class="hero-ch-meta">
                <span class="match-live-chip" style="align-self:flex-start;margin-bottom:4px;"><span class="live-dot"></span>ÚLTIMO CANAL</span>
                <h2 class="hero-ch-title">${escapeHtml(heroChannel.name)}</h2>
                <p class="hero-ch-epg">${escapeHtml(
                  epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : 'Emissão em direto'
                )}</p>
              </div>
            </div>
            <div class="fb-hero-meta-footer">
              <button type="button" class="pill-primary-btn fb-hero-cta" data-home-action="watch-hero-ch" data-focusable="true">
                ${PLAY_SVG}<span>Retomar Canal</span>
              </button>
              <button type="button" class="pill-glass-btn" data-home-action="open-channels" data-focusable="true">
                Explorar Canais
              </button>
            </div>
          </div>
        </article>
      </section>
    `;
  } else {
    heroSectionHtml = `
      <section class="fb-hero-carousel-wrap">
        <article class="fb-hero-slide fb-hero-fallback">
          <div class="fb-hero-backdrop" aria-hidden="true"></div>
          <div class="fb-hero-inner">
            <div class="hero-welcome-body">
              <img src="assets/vorta-logo.png" alt="VORTA" class="hero-welcome-emblem" />
              <div>
                <h2 class="hero-ch-title">VORTA · TV em Direto</h2>
                <p class="hero-ch-epg">Os teus canais de televisão e jogos de futebol num só lugar.</p>
              </div>
            </div>
            <div class="fb-hero-meta-footer">
              <button type="button" class="pill-primary-btn fb-hero-cta" data-home-action="open-channels" data-focusable="true">
                ${PLAY_SVG}<span>Explorar Canais</span>
              </button>
              <button type="button" class="pill-glass-btn" data-home-action="open-sports-prefs" data-focusable="true">
                O Meu Futebol
              </button>
            </div>
          </div>
        </article>
      </section>
    `;
  }

  // 2. Faixas horizontais abaixo do Hero
  const recentsHtml =
    recents.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Continuar a Ver</h3>
            <button type="button" class="home-rail-arrow" data-home-action="open-recents" data-focusable="true" aria-label="Ver recentes">
              ${ARROW_RIGHT_SVG}
            </button>
          </div>
          <div class="home-rail-track" data-scroll-id="recents">
            ${recents
              .map((ch, idx) =>
                buildHomeChannelCardHtml(
                  ch,
                  idx,
                  'recents',
                  getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs),
                  ch.id === playingChannelId
                )
              )
              .join('')}
          </div>
        </section>
      `
      : '';


  const featuredHtml =
    featured.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Canais em Destaque</h3>
            <button type="button" class="home-rail-arrow" data-home-action="open-channels" data-focusable="true" aria-label="Ver todos os canais">
              ${ARROW_RIGHT_SVG}
            </button>
          </div>
          <div class="home-rail-track" data-scroll-id="featured">
            ${featured
              .map((ch, idx) =>
                buildHomeChannelCardHtml(
                  ch,
                  idx,
                  'featured',
                  getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs),
                  ch.id === playingChannelId
                )
              )
              .join('')}
          </div>
        </section>
      `
      : '';

  const favoritesHtml =
    favorites.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Favoritos</h3>
            <button type="button" class="home-rail-arrow" data-home-action="open-favs" data-focusable="true" aria-label="Ver favoritos">
              ${ARROW_RIGHT_SVG}
            </button>
          </div>
          <div class="home-rail-track" data-scroll-id="favorites">
            ${favorites
              .map((ch, idx) =>
                buildHomeChannelCardHtml(
                  ch,
                  idx,
                  'favorites',
                  getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs),
                  ch.id === playingChannelId
                )
              )
              .join('')}
          </div>
        </section>
      `
      : '';

  const quickCatsHtml =
    quickCats.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Explorar Canais</h3>
            <button type="button" class="home-rail-arrow" data-home-action="open-channels" data-focusable="true" aria-label="Todos os canais">
              ${ARROW_RIGHT_SVG}
            </button>
          </div>
          <div class="home-cats-chips" data-scroll-id="cats">
            ${quickCats
              .map(
                (cat, idx) =>
                  `<button type="button" class="home-cat-chip" data-home-cat-idx="${idx}" data-focusable="true">${escapeHtml(cat.name)}</button>`
              )
              .join('')}
          </div>
        </section>
      `
      : '';

  containerEl.innerHTML = `
    <div class="home-stage home-stage-fullbleed">
      ${heroSectionHtml}
      <div class="home-rails-body">
        ${recentsHtml}
        ${featuredHtml}
        ${favoritesHtml}
        ${quickCatsHtml}
      </div>
    </div>
  `;

  if (savedScrollTop > 0) containerEl.scrollTop = savedScrollTop;
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    const sl = savedRailsScroll[el.dataset.scrollId];
    if (sl) el.scrollLeft = sl;
  });

  // Sincronizar pontos indicadores com o scroll horizontal do carrossel Hero (via rAF)
  const heroTrack = containerEl.querySelector('#hero-carousel-track');
  const heroDotsWrap = containerEl.querySelector('#hero-carousel-dots');
  if (heroTrack && heroDotsWrap) {
    let dotRaf = null;
    const syncDots = () => {
      dotRaf = null;
      const w = heroTrack.clientWidth || 1;
      const activeIdx = Math.max(0, Math.min(heroMatches.length - 1, Math.round(heroTrack.scrollLeft / w)));
      heroDotsWrap.querySelectorAll('.hero-dot').forEach((d, idx) => {
        d.classList.toggle('active', idx === activeIdx);
      });
    };
    heroTrack.addEventListener(
      'scroll',
      () => {
        if (dotRaf === null) dotRaf = requestAnimationFrame(syncDots);
      },
      { passive: true }
    );
    syncDots();
  }

  homeStateMap.set(containerEl, {
    sig,
    heroMatches,
    heroChannel,
    heroSourceByMatchId,
    recents,
    featured,
    favorites,
    quickCats,
    callbacks: { onWatchChannel, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs }
  });

  if (!containerEl._vortaHomeDelegated) {
    containerEl._vortaHomeDelegated = true;
    containerEl.addEventListener('click', (event) => {
      const st = homeStateMap.get(containerEl);
      if (!st) return;

      const stepBtn = event.target.closest('[data-hero-step]');
      if (stepBtn) {
        const track = containerEl.querySelector('#hero-carousel-track');
        if (track && st.heroMatches.length > 1) {
          const w = track.clientWidth || 1;
          const curIdx = Math.round(track.scrollLeft / w);
          const nextIdx = (curIdx + Number(stepBtn.dataset.heroStep) + st.heroMatches.length) % st.heroMatches.length;
          track.scrollTo({ left: nextIdx * w, behavior: 'smooth' });
        }
        return;
      }

      const dotBtn = event.target.closest('[data-hero-dot]');
      if (dotBtn) {
        const track = containerEl.querySelector('#hero-carousel-track');
        if (track) {
          const idx = Number(dotBtn.dataset.heroDot);
          track.scrollTo({ left: idx * track.clientWidth, behavior: 'smooth' });
        }
        return;
      }

      const pickBtn = event.target.closest('[data-hero-pick]');
      if (pickBtn) {
        const [mIdxStr, sIdxStr] = pickBtn.dataset.heroPick.split(':');
        const mIdx = Number(mIdxStr);
        const sIdx = Number(sIdxStr);
        const match = st.heroMatches?.[mIdx];
        const chosen = match?.sources?.[sIdx];
        if (!match || !chosen) return;
        st.heroSourceByMatchId.set(match.id, sIdx);
        const slide = containerEl.querySelector(`[data-hero-slide="${mIdx}"]`);
        slide?.querySelectorAll('[data-hero-pick]').forEach((b) => {
          b.classList.toggle('active', b === pickBtn);
        });
        const lbl = slide?.querySelector(`[data-hero-ch-label="${mIdx}"]`);
        if (lbl) lbl.textContent = chosen.name;
        return;
      }

      const watchBtn = event.target.closest('[data-hero-watch]');
      if (watchBtn) {
        const mIdx = Number(watchBtn.dataset.heroWatch);
        const match = st.heroMatches?.[mIdx];
        if (!match) return;
        const sIdx = st.heroSourceByMatchId.get(match.id) || 0;
        const ch = match.sources?.[sIdx] || match.sources?.[0];
        if (ch) st.callbacks.onWatchChannel?.(ch, match.sources);
        return;
      }

      const actionBtn = event.target.closest('[data-home-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.homeAction;
        if (act === 'watch-hero-ch' && st.heroChannel) {
          st.callbacks.onWatchChannel?.(st.heroChannel, st.recents);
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
        const rail = chCard.dataset.homeRail;
        const idx = Number(chCard.dataset.homeIdx);
        const list = rail === 'recents' ? st.recents : rail === 'featured' ? st.featured : st.favorites;
        const ch = list?.[idx];
        if (ch) st.callbacks.onWatchChannel?.(ch, list);
        return;
      }

      const catChip = event.target.closest('[data-home-cat-idx]');
      if (catChip) {
        const cat = st.quickCats?.[Number(catChip.dataset.homeCatIdx)];
        if (cat) st.callbacks.onOpenCategory?.(cat);
      }
    });
  }
}

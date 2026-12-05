/**
 * Ecrã Principal "Início" VORTA (v1.7 — Liquid Obsidian Glass)
 * - Hero dinâmico (Jogo em Destaque com emblemas/placar OU Último Canal Visto)
 * - Faixas horizontais: Continuar a Ver, Jogos Hoje, Favoritos e Atalhos de Categorias
 * - Atualização in-place (zero flicker, preserva scroll e foco D-Pad) + Event Delegation única
 */

import { getEpgNowNext } from '../../providers/epg-importer.js';
import { extractQualityBadge, formatMatchCountdown } from '../../providers/sports-matcher.js';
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
const CHEVRON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

function pickHeroMatch(matches, nowTs) {
  if (!matches || matches.length === 0) return null;
  const horizon36h = nowTs + 36 * 3600 * 1000;
  const activePool = matches.filter(
    (m) => !m.isFinished && (m.isNow || m.artwork?.liveScore?.state === 'in' || m.startTs <= horizon36h)
  );
  if (activePool.length === 0) return null;

  // Prioridade: 1) Jogo ao vivo com equipa preferida -> 2) Jogo ao vivo -> 3) Próximo jogo de equipa preferida -> 4) Próximo jogo
  const liveTeam = activePool.find((m) => (m.isNow || m.artwork?.liveScore?.state === 'in') && m.hasTeamMatch);
  if (liveTeam) return liveTeam;
  const liveAny = activePool.find((m) => m.isNow || m.artwork?.liveScore?.state === 'in');
  if (liveAny) return liveAny;
  const nextTeam = activePool.find((m) => m.hasTeamMatch);
  if (nextTeam) return nextTeam;
  return activePool[0];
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
  const epgTitle = epg?.current?.title || epg?.next?.title || 'Emissão em direto';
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
        <div class="home-ch-epg" data-home-epg>${escapeHtml(epgTitle)}</div>
      </div>
      <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}" data-home-prog-wrap>
        <div class="ch-edge-progress-fill" data-home-prog-fill style="width:${progressPct}%"></div>
      </div>
    </button>
  `;
}

function computeHomeSignature({ heroType, heroId, heroSourceId, recents, railMatches, favorites, quickCats, playingChannelId }) {
  const recKey = recents.map((c) => c.id).join(',');
  const matKey = railMatches.map((m) => `${m.id}:${m.sources?.[0]?.id || ''}:${m.artwork?.liveScore ? 1 : 0}`).join(',');
  const favKey = favorites.map((c) => c.id).join(',');
  const catKey = quickCats.map((c) => c.id).join(',');
  return `${heroType}|${heroId}|${heroSourceId}|${playingChannelId || ''}|${recKey}|${matKey}|${favKey}|${catKey}`;
}

const homeStateMap = new WeakMap();

export function renderHomeView(containerEl, {
  matches,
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
  const favorites = (favoriteChannels || []).slice(0, 12);
  const quickCats = pickQuickCategories(categories);

  const heroMatch = pickHeroMatch(matches, nowTs);
  const heroChannel = !heroMatch && recents.length > 0 ? recents[0] : null;
  const heroType = heroMatch ? 'match' : heroChannel ? 'channel' : 'welcome';
  const heroId = heroMatch ? heroMatch.id : heroChannel ? heroChannel.id : 'welcome';

  const next48h = nowTs + 48 * 3600 * 1000;
  const upcomingMatches = (matches || [])
    .filter((m) => !m.isFinished && (m.isNow || m.artwork?.liveScore?.state === 'in' || m.startTs <= next48h))
    .slice(0, 10);

  // Se houver vários jogos, mostrar os restantes na faixa Jogos Hoje (se houver só 1, já está no Hero)
  const railMatches =
    heroMatch && upcomingMatches.length > 1
      ? upcomingMatches.filter((m) => m.id !== heroMatch.id)
      : heroMatch
      ? []
      : upcomingMatches;

  const prevState = homeStateMap.get(containerEl);
  const pickedHeroSrcIdx = heroMatch
    ? Math.min(prevState?.heroSourceIdx || 0, Math.max(0, (heroMatch.sources?.length || 1) - 1))
    : 0;
  const heroPrimaryCh = heroMatch ? heroMatch.sources?.[pickedHeroSrcIdx] || null : heroChannel;

  const sig = computeHomeSignature({
    heroType,
    heroId,
    heroSourceId: heroPrimaryCh?.id || '',
    recents,
    railMatches,
    favorites,
    quickCats,
    playingChannelId
  });

  // Fast-path in-place update: atualiza placares, minutos e barras EPG sem recriar imagens nem perder scroll
  if (prevState && prevState.sig === sig && containerEl.querySelector('.home-stage')) {
    prevState.heroMatch = heroMatch;
    prevState.heroChannel = heroChannel;
    prevState.recents = recents;
    prevState.railMatches = railMatches;
    prevState.favorites = favorites;
    prevState.quickCats = quickCats;
    prevState.callbacks = { onWatchChannel, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs };

    if (heroMatch) {
      const score = heroMatch.artwork?.liveScore;
      const tInfo = formatMatchCountdown(heroMatch.startTs, heroMatch.endTs, nowTs);
      const sbH = containerEl.querySelector('[data-hero-score-home]');
      const sbA = containerEl.querySelector('[data-hero-score-away]');
      if (sbH && sbA && score) {
        sbH.textContent = score.home;
        sbA.textContent = score.away;
      }
      const clk = containerEl.querySelector('[data-hero-clock]');
      if (clk) {
        clk.textContent = score ? score.clock || '' : tInfo.isLive ? tInfo.label : tInfo.sub;
      }
    } else if (heroChannel) {
      const epg = getEpgNowNext(epgMap, heroChannel.tvgKey, shiftHours, nowTs);
      const epgEl = containerEl.querySelector('[data-hero-ch-epg]');
      if (epgEl) {
        epgEl.textContent = epg?.current
          ? `${epg.current.timeRange} · ${epg.current.title}`
          : 'Emissão em direto';
      }
      const fillEl = containerEl.querySelector('[data-hero-ch-fill]');
      if (fillEl && epg?.current) {
        fillEl.style.width = `${epg.current.progressPct}%`;
      }
    }

    // Atualizar EPG nas faixas de canais (Continuar a Ver + Favoritos)
    const updateChannelRailInPlace = (list, railKey) => {
      for (let i = 0; i < list.length; i++) {
        const ch = list[i];
        const card = containerEl.querySelector(`[data-home-rail="${railKey}"][data-home-idx="${i}"]`);
        if (!card) continue;
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        const epgEl = card.querySelector('[data-home-epg]');
        if (epgEl) epgEl.textContent = epg?.current?.title || epg?.next?.title || 'Emissão em direto';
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
    updateChannelRailInPlace(favorites, 'favorites');

    // Atualizar scores/horas na faixa Jogos Hoje
    for (let i = 0; i < railMatches.length; i++) {
      const m = railMatches[i];
      const card = containerEl.querySelector(`[data-home-match-idx="${i}"]`);
      if (!card) continue;
      const score = m.artwork?.liveScore;
      const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const sEl = card.querySelector('[data-hm-score]');
      if (sEl && score) sEl.textContent = `${score.home} : ${score.away}`;
      const cEl = card.querySelector('[data-hm-clock]');
      if (cEl) cEl.textContent = score ? score.clock || '' : tInfo.label;
    }
    return;
  }

  // Preservar posições de scroll antes do render completo
  const savedScrollTop = containerEl.scrollTop;
  const savedRailsScroll = {};
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    savedRailsScroll[el.dataset.scrollId] = el.scrollLeft;
  });

  // 1. Construir Cartão Hero
  let heroHtml = '';
  if (heroMatch) {
    const art = heroMatch.artwork || {};
    const score = art.liveScore;
    const tInfo = formatMatchCountdown(heroMatch.startTs, heroMatch.endTs, nowTs);
    const isLiveNow = Boolean(heroMatch.isNow || score?.state === 'in');
    const homeGlow = hexToRgba(art.homeColor, 0.34);
    const awayGlow = hexToRgba(art.awayColor, 0.34);
    const dStart = new Date(heroMatch.startTs);
    const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
    const heroSources = (heroMatch.sources || []).slice(0, 4);

    const centerHeroHtml = score
      ? `<div class="hero-center-block">
           <div class="hero-score">
             <span data-hero-score-home>${escapeHtml(score.home)}</span>
             <span class="hero-score-sep">:</span>
             <span data-hero-score-away>${escapeHtml(score.away)}</span>
           </div>
           <div class="hero-clock ${score.state === 'in' ? 'is-live' : ''}" data-hero-clock>${escapeHtml(score.clock || '')}</div>
         </div>`
      : `<div class="hero-center-block">
           <div class="hero-kickoff">${escapeHtml(kickoffTime)}</div>
           <div class="hero-clock" data-hero-clock>${escapeHtml(isLiveNow ? tInfo.label : tInfo.sub)}</div>
         </div>`;

    heroHtml = `
      <section class="home-hero-card has-hero-glow${isLiveNow ? ' is-live' : ''}" style="--home-glow:${homeGlow};--away-glow:${awayGlow};">
        <div class="hero-top-bar">
          ${
            isLiveNow
              ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
              : `<span class="match-schedule-chip">${escapeHtml(tInfo.label)}</span>`
          }
          <span class="subtle-tag">${escapeHtml(heroMatch.leagueName || 'Futebol')}</span>
        </div>

        <div class="hero-match-arena">
          <div class="hero-team-col">
            ${buildCrestHtml(art.homeBadge, art.homeName, 'hero-crest')}
            <span class="hero-team-name">${escapeHtml(art.homeName)}</span>
          </div>

          ${centerHeroHtml}

          <div class="hero-team-col">
            ${buildCrestHtml(art.awayBadge, art.awayName, 'hero-crest')}
            <span class="hero-team-name">${escapeHtml(art.awayName)}</span>
          </div>
        </div>

        <div class="hero-bottom-bar">
          ${
            heroPrimaryCh
              ? `<div class="hero-channel-info">
                   <span class="hero-channel-name" data-hero-ch-label>${escapeHtml(heroPrimaryCh.name)}</span>
                   ${
                     heroSources.length > 1
                       ? `<div class="hero-sources-pills">
                            ${heroSources
                              .map((src, sIdx) => {
                                const lbl =
                                  heroMatch.matchMode === 'rights' && src._slotLabel
                                    ? src._slotLabel
                                    : extractQualityBadge(src.name);
                                return `<button type="button" class="source-pill ${sIdx === pickedHeroSrcIdx ? 'active' : ''}" data-hero-src="${sIdx}" data-focusable="true">${escapeHtml(lbl === 'STD' ? `Fonte ${sIdx + 1}` : lbl)}</button>`;
                              })
                              .join('')}
                          </div>`
                       : ''
                   }
                 </div>
                 <button type="button" class="pill-primary-btn hero-cta-btn" data-home-action="watch-hero" data-focusable="true">
                   ${PLAY_SVG}<span>${isLiveNow ? 'Ver Agora' : 'Abrir Canal'}</span>
                 </button>`
              : `<button type="button" class="pill-glass-btn hero-cta-btn" data-home-action="open-games" data-focusable="true">
                   Ver todos os jogos
                 </button>`
          }
        </div>
      </section>
    `;
  } else if (heroChannel) {
    const epg = getEpgNowNext(epgMap, heroChannel.tvgKey, shiftHours, nowTs);
    const initials = escapeHtml((heroChannel.name || 'TV').slice(0, 3).toUpperCase());
    heroHtml = `
      <section class="home-hero-card home-hero-channel">
        <div class="hero-top-bar">
          <span class="match-live-chip"><span class="live-dot"></span>EM DIRETO</span>
          <span class="subtle-tag">Último Canal Visto</span>
        </div>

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
            <h2 class="hero-ch-title">${escapeHtml(heroChannel.name)}</h2>
            <p class="hero-ch-epg" data-hero-ch-epg>${escapeHtml(
              epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : 'Emissão em direto'
            )}</p>
            ${
              epg?.current
                ? `<div class="epg-track hero-epg-track"><div class="epg-fill" data-hero-ch-fill style="width:${epg.current.progressPct}%"></div></div>`
                : ''
            }
          </div>
        </div>

        <div class="hero-bottom-bar">
          <button type="button" class="pill-primary-btn hero-cta-btn" data-home-action="watch-hero" data-focusable="true">
            ${PLAY_SVG}<span>Retomar Canal</span>
          </button>
          <button type="button" class="pill-glass-btn" data-home-action="open-channels" data-focusable="true">
            Todos os Canais
          </button>
        </div>
      </section>
    `;
  } else {
    heroHtml = `
      <section class="home-hero-card home-hero-welcome">
        <div class="hero-welcome-body">
          <img src="assets/vorta-logo.svg" alt="VORTA" class="hero-welcome-emblem" />
          <div>
            <h2 class="hero-ch-title">Bem-vindo à VORTA</h2>
            <p class="hero-ch-epg">Os teus canais de TV em direto e jogos de futebol num só ecrã.</p>
          </div>
        </div>
        <div class="hero-bottom-bar">
          <button type="button" class="pill-primary-btn hero-cta-btn" data-home-action="open-channels" data-focusable="true">
            ${PLAY_SVG}<span>Explorar Canais</span>
          </button>
          <button type="button" class="pill-glass-btn" data-home-action="open-sports-prefs" data-focusable="true">
            O Meu Futebol
          </button>
        </div>
      </section>
    `;
  }

  // 2. Faixa Continuar a Ver
  const recentsHtml =
    recents.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Continuar a Ver</h3>
            <button type="button" class="home-rail-more" data-home-action="open-recents" data-focusable="true">
              <span>Ver todos</span>${CHEVRON_SVG}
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

  // 3. Faixa Jogos Hoje
  const gamesRailHtml =
    railMatches.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Jogos Hoje &amp; Próximos</h3>
            <div class="home-rail-head-actions">
              <button type="button" class="home-rail-more" data-home-action="open-sports-prefs" data-focusable="true">
                <span>Equipas</span>
              </button>
              <button type="button" class="home-rail-more" data-home-action="open-games" data-focusable="true">
                <span>Ver todos (${(matches || []).length})</span>${CHEVRON_SVG}
              </button>
            </div>
          </div>
          <div class="home-rail-track" data-scroll-id="games">
            ${railMatches
              .map((m, idx) => {
                const art = m.artwork || {};
                const score = art.liveScore;
                const tInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
                const isLiveNow = Boolean(m.isNow || score?.state === 'in');
                const dStart = new Date(m.startTs);
                const hhmm = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
                const glowStyle = `--home-glow:${hexToRgba(art.homeColor, 0.22)};--away-glow:${hexToRgba(art.awayColor, 0.22)};`;

                return `
                  <button type="button" class="home-match-tile has-club-glow${isLiveNow ? ' is-live' : ''}" style="${glowStyle}" data-home-match-idx="${idx}" data-focusable="true">
                    <div class="home-match-top">
                      ${
                        isLiveNow
                          ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
                          : `<span class="home-match-day" data-hm-clock>${escapeHtml(tInfo.label)}</span>`
                      }
                      <span class="home-match-league">${escapeHtml(m.leagueName || 'Futebol')}</span>
                    </div>
                    <div class="home-match-crests">
                      <div class="home-match-team">
                        ${buildCrestHtml(art.homeBadge, art.homeName, 'mini-crest')}
                        <span>${escapeHtml(art.homeName)}</span>
                      </div>
                      <div class="home-match-mid">
                        ${
                          score
                            ? `<span class="home-match-score" data-hm-score>${escapeHtml(score.home)} : ${escapeHtml(score.away)}</span>
                               <span class="home-match-sub ${score.state === 'in' ? 'is-live' : ''}" data-hm-clock>${escapeHtml(score.clock || '')}</span>`
                            : `<span class="home-match-time">${escapeHtml(hhmm)}</span>`
                        }
                      </div>
                      <div class="home-match-team">
                        ${buildCrestHtml(art.awayBadge, art.awayName, 'mini-crest')}
                        <span>${escapeHtml(art.awayName)}</span>
                      </div>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </section>
      `
      : '';

  // 4. Faixa Favoritos
  const favoritesHtml =
    favorites.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Favoritos</h3>
            <button type="button" class="home-rail-more" data-home-action="open-favs" data-focusable="true">
              <span>Ver todos</span>${CHEVRON_SVG}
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

  // 5. Atalhos rápidos de categorias
  const quickCatsHtml =
    quickCats.length > 0
      ? `
        <section class="home-rail-section">
          <div class="home-rail-head">
            <h3 class="home-rail-title">Explorar por Categoria</h3>
            <button type="button" class="home-rail-more" data-home-action="open-channels" data-focusable="true">
              <span>Todos os canais</span>${CHEVRON_SVG}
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
    <div class="home-stage">
      ${heroHtml}
      ${recentsHtml}
      ${gamesRailHtml}
      ${favoritesHtml}
      ${quickCatsHtml}
    </div>
  `;

  // Restaurar posições de scroll
  if (savedScrollTop > 0) containerEl.scrollTop = savedScrollTop;
  containerEl.querySelectorAll('[data-scroll-id]').forEach((el) => {
    const sl = savedRailsScroll[el.dataset.scrollId];
    if (sl) el.scrollLeft = sl;
  });

  homeStateMap.set(containerEl, {
    sig,
    heroMatch,
    heroChannel,
    heroSourceIdx: pickedHeroSrcIdx,
    recents,
    railMatches,
    favorites,
    quickCats,
    callbacks: { onWatchChannel, onOpenTab, onOpenCategory, onOpenSpecial, onOpenSportsPrefs }
  });

  // Event Delegation única para todo o ecrã Início
  if (!containerEl._vortaHomeDelegated) {
    containerEl._vortaHomeDelegated = true;
    containerEl.addEventListener('click', (event) => {
      const st = homeStateMap.get(containerEl);
      if (!st) return;

      const heroSrcBtn = event.target.closest('[data-hero-src]');
      if (heroSrcBtn && st.heroMatch) {
        const sIdx = Number(heroSrcBtn.dataset.heroSrc);
        const chosen = st.heroMatch.sources?.[sIdx];
        if (!chosen) return;
        st.heroSourceIdx = sIdx;
        containerEl.querySelectorAll('[data-hero-src]').forEach((b) => {
          b.classList.toggle('active', b === heroSrcBtn);
        });
        const lbl = containerEl.querySelector('[data-hero-ch-label]');
        if (lbl) lbl.textContent = chosen.name;
        return;
      }

      const actionBtn = event.target.closest('[data-home-action]');
      if (actionBtn) {
        const act = actionBtn.dataset.homeAction;
        if (act === 'watch-hero') {
          if (st.heroMatch) {
            const ch = st.heroMatch.sources?.[st.heroSourceIdx] || st.heroMatch.sources?.[0];
            if (ch) st.callbacks.onWatchChannel?.(ch, st.heroMatch.sources);
          } else if (st.heroChannel) {
            st.callbacks.onWatchChannel?.(st.heroChannel, st.recents);
          }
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
        const list = rail === 'recents' ? st.recents : st.favorites;
        const ch = list?.[idx];
        if (ch) st.callbacks.onWatchChannel?.(ch, list);
        return;
      }

      const matchCard = event.target.closest('[data-home-match-idx]');
      if (matchCard) {
        const m = st.railMatches?.[Number(matchCard.dataset.homeMatchIdx)];
        if (m?.sources?.[0]) {
          st.callbacks.onWatchChannel?.(m.sources[0], m.sources);
        } else {
          st.callbacks.onOpenTab?.('games');
        }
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

/**
 * Hub de Jogos & Seletor "O Meu Futebol" (VORTA — Liquid Obsidian Glass)
 * - Confronto visual com emblemas oficiais das equipas (Casa vs Fora)
 * - Brilho subtil das cores dos clubes por trás do vidro fumado
 * - Resultado e minuto em direto (ESPN Scoreboard) + contagem decrescente
 * - Botão direto "Ver Jogo" e seletor de qualidade (4K / FHD / HD)
 */

import {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  extractQualityBadge,
  formatMatchCountdown,
  getSportsPrefs,
  normalizeText
} from '../../providers/sports-matcher.js';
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

function buildBadgeHtml(badgeUrl, teamName, sizeClass = 'team-crest') {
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

function buildGlassGlowStyle(artwork) {
  if (!artwork) return '';
  const homeGlow = hexToRgba(artwork.homeColor, 0.22);
  const awayGlow = hexToRgba(artwork.awayColor, 0.22);
  return `--home-glow:${homeGlow};--away-glow:${awayGlow};`;
}

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const TUNE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>`;

/**
 * Faixa horizontal compacta "Os Teus Jogos" no topo do ecrã de canais.
 */
export function renderMatchesStrip(stripEl, matches, { onWatchChannel, onOpenAllMatches, onOpenPrefs }) {
  const nowTs = Date.now();
  const next24h = nowTs + 24 * 3600 * 1000;
  const relevant = (matches || []).filter((m) => m.isNow || m.startTs <= next24h).slice(0, 10);

  if (relevant.length === 0) {
    stripEl.innerHTML = '';
    stripEl.classList.add('hidden');
    return;
  }

  stripEl.classList.remove('hidden');
  stripEl.innerHTML = `
    <div class="matches-strip-head">
      <div class="matches-strip-title">
        <span class="live-dot"></span>
        <span>Os Teus Jogos</span>
      </div>
      <div class="matches-strip-actions">
        <button type="button" class="strip-link-btn" data-strip-action="prefs" data-focusable="true">Equipas</button>
        <button type="button" class="strip-link-btn" data-strip-action="all" data-focusable="true">Ver todos (${matches.length})</button>
      </div>
    </div>
    <div class="matches-strip-rail">
      ${relevant
        .map((m, idx) => {
          const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
          const primaryCh = m.sources[0];
          const qBadge = extractQualityBadge(primaryCh?.name);
          const art = m.artwork || {};
          const hasMatchup = Boolean(art.homeName && art.awayName);
          const score = art.liveScore;
          const isLiveScore = score?.state === 'in' || timeInfo.isLive;
          const glowStyle = buildGlassGlowStyle(art);

          const centerHtml = score
            ? `<div class="mini-score-box">
                 <span class="mini-score">${escapeHtml(score.home)}<span class="score-sep">-</span>${escapeHtml(score.away)}</span>
                 ${score.clock ? `<span class="mini-clock ${score.state === 'in' ? 'is-live' : ''}">${escapeHtml(score.clock)}</span>` : ''}
               </div>`
            : `<div class="mini-vs">${timeInfo.isLive ? 'A DAR' : 'VS'}</div>`;

          return `
            <button type="button" class="match-mini-card has-club-glow ${isLiveScore ? 'is-live' : ''}" style="${glowStyle}" data-mini-idx="${idx}" data-focusable="true">
              <div class="mini-card-top">
                ${
                  isLiveScore
                    ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
                    : `<span class="mini-time-chip">${escapeHtml(timeInfo.label)}</span>`
                }
                <span class="mini-tag">${escapeHtml(m.matchedLeagues[0] || m.matchedTeams[0] || m.matchedCustom[0] || 'Futebol')}</span>
              </div>

              ${
                hasMatchup
                  ? `<div class="mini-matchup">
                       <div class="mini-team">
                         ${buildBadgeHtml(art.homeBadge, art.homeName, 'mini-crest')}
                         <span class="mini-team-name">${escapeHtml(art.homeName)}</span>
                       </div>
                       ${centerHtml}
                       <div class="mini-team">
                         ${buildBadgeHtml(art.awayBadge, art.awayName, 'mini-crest')}
                         <span class="mini-team-name">${escapeHtml(art.awayName)}</span>
                       </div>
                     </div>`
                  : `<div class="mini-title">${escapeHtml(m.title)}</div>`
              }

              <div class="mini-bottom">
                <span class="mini-channel">${escapeHtml(primaryCh?.name || '')}</span>
                <span class="mini-play-pill">${PLAY_SVG}<span>${qBadge !== 'STD' ? qBadge : 'Ver'}</span></span>
              </div>
              ${
                isLiveScore
                  ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct || 50}%"></div></div>`
                  : ''
              }
            </button>
          `;
        })
        .join('')}
    </div>
  `;

  stripEl.querySelector('[data-strip-action="prefs"]')?.addEventListener('click', onOpenPrefs);
  stripEl.querySelector('[data-strip-action="all"]')?.addEventListener('click', onOpenAllMatches);

  stripEl.querySelectorAll('[data-mini-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = relevant[Number(btn.dataset.miniIdx)];
      if (m?.sources?.[0]) {
        onWatchChannel(m.sources[0], m.sources);
      }
    });
  });
}

/**
 * Vista completa da secção "Jogos" com emblemas oficiais, cores no vidro e resultado em direto.
 */
export function renderMatchesSection(containerEl, {
  matches,
  profile,
  hasEpg,
  isSyncing,
  filter = 'all',
  onFilterChange,
  onWatchChannel,
  onOpenPrefs,
  onSyncEpg
}) {
  const prefs = getSportsPrefs(profile);
  const nowTs = Date.now();
  const hasSelection = prefs.leagues.length > 0 || prefs.teams.length > 0 || prefs.customTerms.length > 0;

  let filtered = matches || [];
  if (filter === 'live') {
    filtered = filtered.filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in');
  } else if (filter === 'teams') {
    filtered = filtered.filter((m) => m.hasTeamMatch);
  }

  const liveCount = (matches || []).filter((m) => m.isNow || m.artwork?.liveScore?.state === 'in').length;

  containerEl.innerHTML = `
    <div class="matches-view">
      <div class="matches-toolbar">
        <div class="matches-filter-pills">
          <button type="button" class="filter-chip ${filter === 'all' ? 'active' : ''}" data-mfilter="all" data-focusable="true">
            Todos (${(matches || []).length})
          </button>
          <button type="button" class="filter-chip ${filter === 'live' ? 'active' : ''}" data-mfilter="live" data-focusable="true">
            <span class="live-dot"></span>A Dar (${liveCount})
          </button>
          <button type="button" class="filter-chip ${filter === 'teams' ? 'active' : ''}" data-mfilter="teams" data-focusable="true">
            As Minhas Equipas
          </button>
        </div>

        <button type="button" class="pill-glass-btn" data-matches-action="prefs" data-focusable="true">
          ${TUNE_SVG}<span>Equipas e Ligas</span>
        </button>
      </div>

      <div id="matches-cards-grid" class="matches-grid"></div>
    </div>
  `;

  containerEl.querySelectorAll('[data-mfilter]').forEach((btn) => {
    btn.addEventListener('click', () => onFilterChange(btn.dataset.mfilter));
  });
  containerEl.querySelector('[data-matches-action="prefs"]')?.addEventListener('click', onOpenPrefs);

  const gridEl = containerEl.querySelector('#matches-cards-grid');

  if (!hasSelection) {
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>Escolhe as tuas equipas e ligas</h3>
        <p class="muted-sm">A VORTA cruza o guia EPG com os teus canais, emblemas e resultados em direto.</p>
        <button type="button" class="pill-primary-btn" data-empty-prefs="true" data-focusable="true">
          ${TUNE_SVG}<span>Configurar O Meu Futebol</span>
        </button>
      </div>
    `;
    gridEl.querySelector('[data-empty-prefs]')?.addEventListener('click', onOpenPrefs);
    return;
  }

  if (!hasEpg) {
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>${isSyncing ? 'A sincronizar programação EPG...' : 'Guia EPG ainda não carregado'}</h3>
        <p class="muted-sm">Os cards de jogos são gerados automaticamente a partir do guia XMLTV da tua conta.</p>
        ${
          !isSyncing
            ? `<button type="button" class="pill-primary-btn" data-empty-epg="true" data-focusable="true">Atualizar Guia EPG</button>`
            : ''
        }
      </div>
    `;
    gridEl.querySelector('[data-empty-epg]')?.addEventListener('click', onSyncEpg);
    return;
  }

  if (filtered.length === 0) {
    gridEl.innerHTML = `
      <div class="matches-empty-glass">
        <h3>Sem jogos encontrados nas próximas 48h</h3>
        <p class="muted-sm">Não há transmissões previstas no EPG para os filtros atuais. Podes adicionar mais ligas ou equipas.</p>
        <div class="matches-empty-btns">
          <button type="button" class="pill-glass-btn" data-empty-epg="true" data-focusable="true">Atualizar EPG</button>
          <button type="button" class="pill-primary-btn" data-empty-prefs="true" data-focusable="true">Editar Equipas e Ligas</button>
        </div>
      </div>
    `;
    gridEl.querySelector('[data-empty-prefs]')?.addEventListener('click', onOpenPrefs);
    gridEl.querySelector('[data-empty-epg]')?.addEventListener('click', onSyncEpg);
    return;
  }

  const selectedSourceIdx = new Map();

  gridEl.innerHTML = filtered
    .map((m, idx) => {
      const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const primary = m.sources[0];
      const art = m.artwork || {};
      const hasMatchup = Boolean(art.homeName && art.awayName);
      const score = art.liveScore;
      const isLiveNow = timeInfo.isLive || score?.state === 'in';
      const glowStyle = buildGlassGlowStyle(art);
      const leagueTag = m.matchedLeagues[0] || m.matchedCustom[0] || m.matchedTeams[0] || '';
      const hasMultipleSources = m.sources.length > 1;

      const dStart = new Date(m.startTs);
      const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

      const centerArenaHtml = score
        ? `<div class="arena-center">
             <div class="arena-scoreboard">
               <span>${escapeHtml(score.home)}</span>
               <span class="score-sep">:</span>
               <span>${escapeHtml(score.away)}</span>
             </div>
             ${score.clock ? `<span class="arena-clock ${score.state === 'in' ? 'is-live' : ''}">${escapeHtml(score.clock)}</span>` : ''}
           </div>`
        : `<div class="arena-center">
             <div class="arena-kickoff">${escapeHtml(kickoffTime)}</div>
             <span class="arena-countdown">${escapeHtml(isLiveNow ? timeInfo.label : timeInfo.sub)}</span>
           </div>`;

      return `
        <article class="match-glass-card has-club-glow ${isLiveNow ? 'is-live' : ''}" style="${glowStyle}" data-match-idx="${idx}">
          ${
            !hasMatchup && art.epgIcon
              ? `<img class="match-bg-poster" src="${escapeHtml(art.epgIcon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
              : ''
          }

          <div class="match-card-top">
            <div class="match-time-wrap">
              ${
                isLiveNow
                  ? `<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>`
                  : `<span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>`
              }
            </div>
            ${leagueTag ? `<span class="subtle-tag">${escapeHtml(leagueTag)}</span>` : ''}
          </div>

          ${
            hasMatchup
              ? `<div class="match-arena">
                   <div class="arena-side">
                     ${buildBadgeHtml(art.homeBadge, art.homeName, 'team-crest')}
                     <span class="arena-team-name">${escapeHtml(art.homeName)}</span>
                   </div>
                   ${centerArenaHtml}
                   <div class="arena-side">
                     ${buildBadgeHtml(art.awayBadge, art.awayName, 'team-crest')}
                     <span class="arena-team-name">${escapeHtml(art.awayName)}</span>
                   </div>
                 </div>`
              : `<div class="match-card-body">
                   <h3 class="match-card-title">${escapeHtml(m.title)}</h3>
                   ${m.desc ? `<p class="match-card-desc">${escapeHtml(m.desc)}</p>` : ''}
                 </div>`
          }

          <div class="match-card-channel">
            <div class="match-ch-logo">
              ${
                primary?.logo
                  ? `<img src="${escapeHtml(primary.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
                  : escapeHtml((primary?.name || 'TV').slice(0, 2).toUpperCase())
              }
            </div>
            <div class="match-ch-meta">
              <div class="match-ch-name" data-ch-label="${idx}">${escapeHtml(primary?.name || 'Canal')}</div>
              ${
                hasMultipleSources
                  ? `<div class="match-sources-row">
                      ${(() => {
                        const sliced = m.sources.slice(0, 4);
                        const qCounts = {};
                        for (const s of sliced) {
                          const q = extractQualityBadge(s.name);
                          qCounts[q] = (qCounts[q] || 0) + 1;
                        }
                        return sliced
                          .map((src, sIdx) => {
                            const q = extractQualityBadge(src.name);
                            const shortCh = String(src.name || '')
                              .replace(/^(?:PT|UK|ES|FR|IT|DE|VIP)\s*[:|\-]\s*/i, '')
                              .replace(/\b(?:4K|UHD|FHD|HD|SD|HEVC|RAW|50FPS)\b/gi, '')
                              .replace(/\s+/g, ' ')
                              .trim()
                              .slice(0, 14);
                            const lbl =
                              q === 'STD'
                                ? shortCh || `Fonte ${sIdx + 1}`
                                : qCounts[q] > 1 && shortCh
                                ? `${q} · ${shortCh}`
                                : q;
                            return `<button type="button" class="source-pill ${sIdx === 0 ? 'active' : ''}" data-pick-source="${idx}:${sIdx}" data-focusable="true">${escapeHtml(lbl)}</button>`;
                          })
                          .join('');
                      })()}
                    </div>`
                  : ''
              }
            </div>
          </div>

          <div class="match-card-footer">
            <button type="button" class="pill-primary-btn match-watch-btn" data-watch-idx="${idx}" data-focusable="true">
              ${PLAY_SVG}<span>${isLiveNow ? 'Ver Jogo' : 'Abrir Canal'}</span>
            </button>
          </div>

          ${
            isLiveNow
              ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct || 50}%"></div></div>`
              : ''
          }
        </article>
      `;
    })
    .join('');

  gridEl.querySelectorAll('[data-pick-source]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [mIdxStr, sIdxStr] = btn.dataset.pickSource.split(':');
      const mIdx = Number(mIdxStr);
      const sIdx = Number(sIdxStr);
      const match = filtered[mIdx];
      if (!match || !match.sources[sIdx]) return;

      selectedSourceIdx.set(mIdx, sIdx);
      const card = gridEl.querySelector(`[data-match-idx="${mIdx}"]`);
      card?.querySelectorAll('[data-pick-source]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      const labelEl = card?.querySelector(`[data-ch-label="${mIdx}"]`);
      if (labelEl) labelEl.textContent = match.sources[sIdx].name;
    });
  });

  gridEl.querySelectorAll('[data-watch-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mIdx = Number(btn.dataset.watchIdx);
      const match = filtered[mIdx];
      if (!match) return;
      const sIdx = selectedSourceIdx.get(mIdx) || 0;
      const chosen = match.sources[sIdx] || match.sources[0];
      if (chosen) {
        onWatchChannel(chosen, match.sources);
      }
    });
  });
}

/**
 * Controlador do modal "O Meu Futebol" (escolha de ligas, equipas e termos livres)
 */
export function createSportsPrefsModal(modalEl) {
  const btnClose = modalEl.querySelector('#btn-sports-close');
  const searchInput = modalEl.querySelector('#sports-filter-input');
  const leaguesWrap = modalEl.querySelector('#sports-leagues-chips');
  const teamsWrap = modalEl.querySelector('#sports-teams-chips');
  const customInput = modalEl.querySelector('#sports-custom-input');
  const btnAddCustom = modalEl.querySelector('#btn-sports-add-custom');
  const customList = modalEl.querySelector('#sports-custom-chips');
  const btnSave = modalEl.querySelector('#btn-sports-save');

  let draft = { leagues: new Set(), teams: new Set(), customTerms: [] };
  let onSaveCb = null;

  function close() {
    if (modalEl.classList.contains('hidden')) return false;
    modalEl.classList.add('hidden');
    onSaveCb = null;
    return true;
  }

  function paintChips() {
    const q = normalizeText(searchInput.value);

    const visibleLeagues = LEAGUE_CATALOG.filter(
      (l) => !q || normalizeText(l.name).includes(q) || l.aliases.some((a) => normalizeText(a).includes(q))
    );
    leaguesWrap.innerHTML = visibleLeagues
      .map(
        (l) =>
          `<button type="button" class="select-chip ${draft.leagues.has(l.id) ? 'active' : ''}" data-league-id="${l.id}" data-focusable="true">${escapeHtml(l.name)}</button>`
      )
      .join('');

    leaguesWrap.querySelectorAll('[data-league-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.leagueId;
        if (draft.leagues.has(id)) draft.leagues.delete(id);
        else draft.leagues.add(id);
        btn.classList.toggle('active', draft.leagues.has(id));
      });
    });

    const visibleTeams = TEAM_CATALOG.filter(
      (t) => !q || normalizeText(t.name).includes(q) || t.aliases.some((a) => normalizeText(a).includes(q))
    );
    teamsWrap.innerHTML = visibleTeams
      .map(
        (t) =>
          `<button type="button" class="select-chip ${draft.teams.has(t.id) ? 'active' : ''}" data-team-id="${t.id}" data-focusable="true">${escapeHtml(t.name)}</button>`
      )
      .join('');

    teamsWrap.querySelectorAll('[data-team-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.teamId;
        if (draft.teams.has(id)) draft.teams.delete(id);
        else draft.teams.add(id);
        btn.classList.toggle('active', draft.teams.has(id));
      });
    });

    customList.innerHTML = draft.customTerms
      .map(
        (term, idx) =>
          `<button type="button" class="select-chip active" data-remove-custom="${idx}" data-focusable="true">${escapeHtml(term)} &times;</button>`
      )
      .join('');

    customList.querySelectorAll('[data-remove-custom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        draft.customTerms.splice(Number(btn.dataset.removeCustom), 1);
        paintChips();
      });
    });
  }

  function addCustomTerm() {
    const val = customInput.value.trim();
    if (!val) return;
    if (!draft.customTerms.some((t) => t.toLowerCase() === val.toLowerCase())) {
      draft.customTerms.push(val);
    }
    customInput.value = '';
    paintChips();
  }

  searchInput.addEventListener('input', paintChips);
  btnAddCustom.addEventListener('click', addCustomTerm);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCustomTerm();
    }
  });

  btnClose.addEventListener('click', close);
  btnSave.addEventListener('click', async () => {
    const result = {
      leagues: Array.from(draft.leagues),
      teams: Array.from(draft.teams),
      customTerms: [...draft.customTerms]
    };
    const cb = onSaveCb;
    close();
    if (cb) await cb(result);
  });

  return {
    open(currentPrefs, onSave) {
      draft = {
        leagues: new Set(currentPrefs?.leagues || []),
        teams: new Set(currentPrefs?.teams || []),
        customTerms: [...(currentPrefs?.customTerms || [])]
      };
      onSaveCb = onSave;
      searchInput.value = '';
      customInput.value = '';
      paintChips();
      modalEl.classList.remove('hidden');
      btnSave.focus();
    },
    close,
    isOpen: () => !modalEl.classList.contains('hidden')
  };
}

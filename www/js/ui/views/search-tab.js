import { clampPct, escapeHtml, sanitizeMediaUrl } from '../../core/utils.js';
/**
 * Separador "Pesquisa Global" VORTA (Android Mobile, Tablets e Android TV 10-Foot UI)
 * - Campo no topo + sugestões rápidas (Sport TV, DAZN, Benfica, Sporting, Porto...)
 * - Pesquisa unificada em Canais + EPG atual, Jogos do calendário e atalho direto para Cinema
 */

import { getEpgNowNext } from '../../providers/epg-importer.js';

const QUICK_TERMS = [
  'Sport TV',
  'DAZN',
  'Benfica',
  'Sporting',
  'Porto',
  'RTP',
  'SIC',
  'TVI',
  'Canal 11',
  'Cinema',
  'Notícias'
];


export function renderSearchTab(containerEl, {
  allChannels,
  matches = [],
  epgMap,
  profile,
  initialQuery = '',
  onWatchChannel,
  onOpenMatchDetail,
  onSearchCinema
}) {
  const shiftHours = profile?.preferences?.epgShiftHours || 0;
  const hasCinema = Boolean(profile?.tmdbToken);
  let currentQuery = initialQuery;
  let lastResults = [];
  let lastMatchedGames = [];

  containerEl.innerHTML = `
    <div class="tv-search-stage">
      <div class="tv-search-header">
        <div class="field-box tv-search-input-wrap">
          <svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>
          <input id="tv-search-input" type="search" value="${escapeHtml(currentQuery)}" placeholder="Canais, programas, jogos ou equipas..." autocomplete="off" data-focusable="true" />
          <button id="tv-search-clear" type="button" class="btn btn-ghost btn-compact ${currentQuery ? '' : 'hidden'}" data-focusable="true">Limpar</button>
        </div>

        <div class="tv-search-chips" id="tv-search-chips">
          ${QUICK_TERMS.map((term) => {
            const on = currentQuery.toLowerCase() === term.toLowerCase();
            return `<button type="button" class="choice-item is-subtle${on ? ' active' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-suggest="${escapeHtml(term)}" data-focusable="true">${escapeHtml(term)}</button>`;
          }).join('')}
        </div>
      </div>

      <div id="tv-search-games-wrap" class="tv-search-games-wrap hidden">
        <div class="section-label">Jogos encontrados</div>
        <div id="tv-search-games" class="tv-search-games-list"></div>
      </div>

      <div class="tv-search-status-row">
        <div id="tv-search-status" class="tv-search-status"></div>
        <button id="tv-search-cinema-btn" type="button" class="btn btn-secondary btn-compact hidden" data-focusable="true"></button>
      </div>
      <div id="tv-search-grid" class="tv-search-grid"></div>
    </div>
  `;

  const inputEl = containerEl.querySelector('#tv-search-input');
  const clearBtn = containerEl.querySelector('#tv-search-clear');
  const chipsEl = containerEl.querySelector('#tv-search-chips');
  const gamesWrapEl = containerEl.querySelector('#tv-search-games-wrap');
  const gamesListEl = containerEl.querySelector('#tv-search-games');
  const statusEl = containerEl.querySelector('#tv-search-status');
  const cinemaBtnEl = containerEl.querySelector('#tv-search-cinema-btn');
  const gridEl = containerEl.querySelector('#tv-search-grid');

  function runFilter(q) {
    currentQuery = String(q || '').trim();
    clearBtn.classList.toggle('hidden', !currentQuery);

    chipsEl.querySelectorAll('[data-suggest]').forEach((b) => {
      const on = b.dataset.suggest.toLowerCase() === currentQuery.toLowerCase();
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    if (cinemaBtnEl) {
      const showCin = Boolean(hasCinema && onSearchCinema && currentQuery.length >= 2);
      cinemaBtnEl.classList.toggle('hidden', !showCin);
      if (showCin) {
        cinemaBtnEl.textContent = `Procurar "${currentQuery}" no Cinema`;
      }
    }

    if (!currentQuery) {
      lastResults = [];
      lastMatchedGames = [];
      gamesWrapEl.classList.add('hidden');
      gamesListEl.replaceChildren();
      statusEl.textContent = 'Escolhe uma sugestão rápida ou pesquisa canais, programas e jogos.';
      gridEl.replaceChildren();
      return;
    }

    const needle = currentQuery.toLowerCase();
    const nowTs = Date.now();

    // 1. Pesquisar jogos (equipas, competição ou título)
    const foundGames = [];
    const gamesSrc = Array.isArray(matches) ? matches : [];
    for (let i = 0; i < gamesSrc.length && foundGames.length < 8; i++) {
      const m = gamesSrc[i];
      if (!m) continue;
      const hay = `${m.title || ''} ${m.leagueName || ''} ${m.artwork?.homeName || ''} ${m.artwork?.awayName || ''}`.toLowerCase();
      if (hay.includes(needle)) {
        foundGames.push(m);
      }
    }
    lastMatchedGames = foundGames;

    if (foundGames.length > 0) {
      gamesWrapEl.classList.remove('hidden');
      gamesListEl.innerHTML = foundGames
        .map((m, idx) => {
          const home = m.artwork?.homeName || m.title || 'Jogo';
          const away = m.artwork?.awayName || '';
          const titleLabel = away ? `${home} vs ${away}` : home;
          const isLive = Boolean(m.isNow || m.artwork?.liveScore?.state === 'in');
          const subLabel = isLive
            ? `AO VIVO · ${m.leagueName || 'Futebol'}`
            : `${m.timeLabel || ''} · ${m.leagueName || 'Futebol'}`.replace(/^\s*·\s*/, '');
          return `
            <button type="button" class="tv-search-game-pill${isLive ? ' is-live' : ''}" data-search-game-idx="${idx}" data-focusable="true">
              <span class="tv-search-game-title">${escapeHtml(titleLabel)}</span>
              <span class="tv-search-game-sub">${escapeHtml(subLabel)}</span>
            </button>
          `;
        })
        .join('');
    } else {
      gamesWrapEl.classList.add('hidden');
      gamesListEl.replaceChildren();
    }

    // 2. Pesquisar canais (nome + programa atual no EPG)
    const found = [];
    const src = allChannels || [];
    for (let i = 0; i < src.length && found.length < 120; i++) {
      const ch = src[i];
      if (!ch) continue;
      if (ch.nameLower && ch.nameLower.includes(needle)) {
        found.push(ch);
        continue;
      }
      if (needle.length >= 3 && epgMap && ch.tvgKey) {
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        if (epg?.current?.title && epg.current.title.toLowerCase().includes(needle)) {
          found.push(ch);
        }
      }
    }
    lastResults = found;

    if (found.length === 0) {
      statusEl.textContent =
        foundGames.length > 0
          ? `Sem canais diretos para "${currentQuery}".`
          : `Sem resultados para "${currentQuery}".`;
      gridEl.replaceChildren();
      return;
    }

    statusEl.textContent = `${found.length} canal${found.length === 1 ? '' : 'is'} encontrado${found.length === 1 ? '' : 's'} para "${currentQuery}"`;

    gridEl.innerHTML = found
      .map((ch, idx) => {
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        const epgTitle = epg?.current?.title || epg?.next?.title || '';
        const initials = escapeHtml((ch.name || 'TV').slice(0, 3).toUpperCase());
        const safeLogo = sanitizeMediaUrl(ch.logo);
        return `
          <button type="button" class="home-ch-card tv-search-card" data-search-idx="${idx}" data-focusable="true">
            <span class="home-ch-visual">
              ${
                safeLogo
                  ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(ch.name)}" loading="lazy" referrerpolicy="no-referrer"
                          data-img-fallback="next" />
                     <span class="home-ch-fallback" style="display:none">${initials}</span>`
                  : `<span class="home-ch-fallback">${initials}</span>`
              }
            </span>
            <span class="home-ch-info">
              <span class="home-ch-name">${escapeHtml(ch.name)}</span>
              <span class="home-ch-epg${epgTitle ? '' : ' hidden'}">${escapeHtml(epgTitle)}</span>
            </span>
            <span class="ch-edge-progress${epg?.current ? '' : ' hidden'}">
              <span class="ch-edge-progress-fill" style="width:${epg?.current ? clampPct(epg.current.progressPct) : 0}%"></span>
            </span>
          </button>
        `;
      })
      .join('');
  }

  let debounceTimer = null;
  inputEl.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => runFilter(inputEl.value), 160);
  });

  clearBtn.addEventListener('click', () => {
    inputEl.value = '';
    runFilter('');
    inputEl.focus();
  });

  cinemaBtnEl?.addEventListener('click', () => {
    if (currentQuery) onSearchCinema?.(currentQuery);
  });

  chipsEl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-suggest]');
    if (!btn) return;
    inputEl.value = btn.dataset.suggest;
    runFilter(btn.dataset.suggest);
    const firstCard = gridEl.querySelector('[data-search-idx="0"]');
    if (firstCard && document.body.classList.contains('tv-layout')) firstCard.focus();
  });

  gamesListEl.addEventListener('click', (event) => {
    const pill = event.target.closest('[data-search-game-idx]');
    if (!pill) return;
    const game = lastMatchedGames[Number(pill.dataset.searchGameIdx)];
    if (game) onOpenMatchDetail?.(game);
  });

  gridEl.addEventListener('click', (event) => {
    const card = event.target.closest('[data-search-idx]');
    if (!card) return;
    const ch = lastResults[Number(card.dataset.searchIdx)];
    if (ch) onWatchChannel?.(ch, lastResults);
  });

  runFilter(currentQuery);

  return {
    focusInput: ({ isMobile = false } = {}) => {
      if (isMobile) {
        inputEl.focus();
        return;
      }
      const firstChip = chipsEl.querySelector('[data-suggest]');
      if (firstChip) firstChip.focus();
      else inputEl.focus();
    }
  };
}

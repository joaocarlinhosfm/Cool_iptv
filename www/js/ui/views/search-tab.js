/**
 * Separador "Pesquisar" dedicado para Android TV (10-foot UI)
 * - Campo grande no topo + chips de sugestões rápidas (Sport TV, DAZN, Benfica, Sporting, Porto...)
 * - Resultados em grelha 16:9 navegáveis com D-Pad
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

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderSearchTab(containerEl, {
  allChannels,
  epgMap,
  profile,
  initialQuery = '',
  onWatchChannel
}) {
  const shiftHours = profile?.preferences?.epgShiftHours || 0;
  let currentQuery = initialQuery;
  let lastResults = [];

  containerEl.innerHTML = `
    <div class="tv-search-stage">
      <div class="tv-search-header">
        <div class="tv-search-input-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="11" cy="11" r="6.5"/><line x1="16" y1="16" x2="20.5" y2="20.5"/>
          </svg>
          <input id="tv-search-input" type="search" value="${escapeHtml(currentQuery)}" placeholder="Pesquisar canais de TV, desporto, cinema..." autocomplete="off" data-focusable="true" />
          <button id="tv-search-clear" type="button" class="pill-glass-btn ${currentQuery ? '' : 'hidden'}" data-focusable="true">Limpar</button>
        </div>

        <div class="tv-search-chips" id="tv-search-chips">
          ${QUICK_TERMS.map(
            (term) =>
              `<button type="button" class="tv-suggest-chip${currentQuery.toLowerCase() === term.toLowerCase() ? ' active' : ''}" data-suggest="${escapeHtml(term)}" data-focusable="true">${escapeHtml(term)}</button>`
          ).join('')}
        </div>
      </div>

      <div id="tv-search-status" class="tv-search-status"></div>
      <div id="tv-search-grid" class="tv-search-grid"></div>
    </div>
  `;

  const inputEl = containerEl.querySelector('#tv-search-input');
  const clearBtn = containerEl.querySelector('#tv-search-clear');
  const chipsEl = containerEl.querySelector('#tv-search-chips');
  const statusEl = containerEl.querySelector('#tv-search-status');
  const gridEl = containerEl.querySelector('#tv-search-grid');

  function runFilter(q) {
    currentQuery = String(q || '').trim();
    clearBtn.classList.toggle('hidden', !currentQuery);

    chipsEl.querySelectorAll('[data-suggest]').forEach((b) => {
      b.classList.toggle('active', b.dataset.suggest.toLowerCase() === currentQuery.toLowerCase());
    });

    if (!currentQuery) {
      lastResults = [];
      statusEl.textContent = 'Escolhe uma sugestão rápida ou escreve o nome de um canal.';
      gridEl.innerHTML = '';
      return;
    }

    const needle = currentQuery.toLowerCase();
    const found = [];
    const src = allChannels || [];
    for (let i = 0; i < src.length && found.length < 120; i++) {
      const ch = src[i];
      if (ch && ch.nameLower && ch.nameLower.includes(needle)) {
        found.push(ch);
      }
    }
    lastResults = found;

    if (found.length === 0) {
      statusEl.textContent = `Sem resultados para "${currentQuery}".`;
      gridEl.innerHTML = '';
      return;
    }

    const nowTs = Date.now();
    statusEl.textContent = `${found.length} canal${found.length === 1 ? '' : 'is'} encontrado${found.length === 1 ? '' : 's'} para "${currentQuery}"`;

    gridEl.innerHTML = found
      .map((ch, idx) => {
        const epg = getEpgNowNext(epgMap, ch.tvgKey, shiftHours, nowTs);
        const epgTitle = epg?.current?.title || epg?.next?.title || '';
        const initials = escapeHtml((ch.name || 'TV').slice(0, 3).toUpperCase());
        return `
          <button type="button" class="home-ch-card tv-search-card" data-search-idx="${idx}" data-focusable="true">
            <div class="home-ch-visual">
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
              <div class="home-ch-epg${epgTitle ? '' : ' hidden'}">${escapeHtml(epgTitle)}</div>
            </div>
            <div class="ch-edge-progress${epg?.current ? '' : ' hidden'}">
              <div class="ch-edge-progress-fill" style="width:${epg?.current ? epg.current.progressPct : 0}%"></div>
            </div>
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

  chipsEl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-suggest]');
    if (!btn) return;
    inputEl.value = btn.dataset.suggest;
    runFilter(btn.dataset.suggest);
    const firstCard = gridEl.querySelector('[data-search-idx="0"]');
    if (firstCard) firstCard.focus();
  });

  gridEl.addEventListener('click', (event) => {
    const card = event.target.closest('[data-search-idx]');
    if (!card) return;
    const ch = lastResults[Number(card.dataset.searchIdx)];
    if (ch) onWatchChannel?.(ch, lastResults);
  });

  runFilter(currentQuery);

  return {
    focusInput: () => {
      const firstChip = chipsEl.querySelector('[data-suggest]');
      if (firstChip) firstChip.focus();
      else inputEl.focus();
    }
  };
}

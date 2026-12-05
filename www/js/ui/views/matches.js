/**
 * Hub de Jogos & Seletor "O Meu Futebol" (VORTA — Liquid Obsidian Glass)
 * - Cards com estado "A DAR", contagem decrescente, progresso, seletor de qualidade e botão direto "Ver Jogo"
 * - Faixa horizontal compacta para o topo da vista de canais em dias de jogo
 * - Modal em vidro fumado para escolher ligas, equipas e termos personalizados
 */

import {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  extractQualityBadge,
  formatMatchCountdown,
  getSportsPrefs,
  normalizeText
} from '../../providers/sports-matcher.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const TUNE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="currentColor"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="currentColor"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>`;

/**
 * Renderiza a faixa compacta "Jogos Hoje" no topo do palco de canais.
 * Oculta-se automaticamente quando não existem jogos a dar ou nas próximas 24h.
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
          const tag = m.matchedTeams[0] || m.matchedCustom[0] || m.matchedLeagues[0] || 'Futebol';
          return `
            <button type="button" class="match-mini-card ${timeInfo.isLive ? 'is-live' : ''}" data-mini-idx="${idx}" data-focusable="true">
              <div class="mini-card-top">
                ${
                  timeInfo.isLive
                    ? '<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>'
                    : `<span class="mini-time-chip">${escapeHtml(timeInfo.label)}</span>`
                }
                <span class="mini-tag">${escapeHtml(tag)}</span>
              </div>
              <div class="mini-title">${escapeHtml(m.title)}</div>
              <div class="mini-bottom">
                <span class="mini-channel">${escapeHtml(primaryCh?.name || '')}</span>
                <span class="mini-play-pill">${PLAY_SVG}<span>${qBadge !== 'STD' ? qBadge : 'Ver'}</span></span>
              </div>
              ${
                timeInfo.isLive
                  ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct}%"></div></div>`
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
 * Renderiza a vista completa da secção "Jogos" dentro do palco principal.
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
    filtered = filtered.filter((m) => m.isNow);
  } else if (filter === 'teams') {
    filtered = filtered.filter((m) => m.hasTeamMatch);
  }

  const liveCount = (matches || []).filter((m) => m.isNow).length;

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
        <p class="muted-sm">A VORTA cruza automaticamente o guia EPG com os teus canais para abrir o jogo num clique.</p>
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

  // Guardar fonte selecionada por card (permite alternar entre 4K / FHD / HD diretamente no card)
  const selectedSourceIdx = new Map();

  gridEl.innerHTML = filtered
    .map((m, idx) => {
      const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
      const primary = m.sources[0];
      const tags = [...m.matchedTeams, ...m.matchedCustom, ...m.matchedLeagues].slice(0, 2);
      const hasMultipleSources = m.sources.length > 1;

      return `
        <article class="match-glass-card ${timeInfo.isLive ? 'is-live' : ''}" data-match-idx="${idx}">
          <div class="match-card-top">
            <div class="match-time-wrap">
              ${
                timeInfo.isLive
                  ? `<span class="match-live-chip"><span class="live-dot"></span>A DAR</span>`
                  : `<span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>`
              }
              <span class="match-sub-time">${escapeHtml(timeInfo.isLive ? timeInfo.label : timeInfo.sub)}</span>
            </div>
            <div class="match-tags">
              ${tags.map((t) => `<span class="subtle-tag">${escapeHtml(t)}</span>`).join('')}
            </div>
          </div>

          <div class="match-card-body">
            <h3 class="match-card-title">${escapeHtml(m.title)}</h3>
            ${m.desc ? `<p class="match-card-desc">${escapeHtml(m.desc)}</p>` : ''}
          </div>

          <div class="match-card-channel">
            <div class="match-ch-logo">
              ${
                primary?.logo
                  ? `<img src="${escapeHtml(primary.logo)}" alt="" loading="lazy" onerror="this.remove()" />`
                  : escapeHtml((primary?.name || 'TV').slice(0, 2).toUpperCase())
              }
            </div>
            <div class="match-ch-meta">
              <div class="match-ch-name" data-ch-label="${idx}">${escapeHtml(primary?.name || 'Canal')}</div>
              ${
                hasMultipleSources
                  ? `<div class="match-sources-row">
                      ${m.sources
                        .slice(0, 4)
                        .map((src, sIdx) => {
                          const q = extractQualityBadge(src.name);
                          return `<button type="button" class="source-pill ${sIdx === 0 ? 'active' : ''}" data-pick-source="${idx}:${sIdx}" data-focusable="true">${escapeHtml(q === 'STD' ? `Fonte ${sIdx + 1}` : q)}</button>`;
                        })
                        .join('')}
                    </div>`
                  : ''
              }
            </div>
          </div>

          <div class="match-card-footer">
            <button type="button" class="pill-primary-btn match-watch-btn" data-watch-idx="${idx}" data-focusable="true">
              ${PLAY_SVG}<span>${timeInfo.isLive ? 'Ver Jogo' : 'Abrir Canal'}</span>
            </button>
          </div>

          ${
            timeInfo.isLive
              ? `<div class="ch-edge-progress"><div class="ch-edge-progress-fill" style="width:${timeInfo.progressPct}%"></div></div>`
              : ''
          }
        </article>
      `;
    })
    .join('');

  // Troca de fonte/qualidade no card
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

  // Botão direto "Ver Jogo"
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

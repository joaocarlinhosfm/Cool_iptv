/**
 * Separador "Perfil" VORTA (Broadcast Nórdico)
 */

import { APP_VERSION, CLOSE_SVG, MORE_SVG, escapeHtml } from '../../core/utils.js';
import { getSportsPrefs } from '../../providers/sports-matcher.js';
import { VORTA_THEMES, getSavedThemeId, normalizeThemeId } from '../../core/themes.js';
import { extractWireGuardEndpoint, normalizeNetworkConfig } from '../../core/network.js';
import { normalizeAddonUrls } from '../../providers/cinema-engine.js';

function formatShiftLabel(val) {
  if (val === 0) return 'Automático (0h)';
  return val > 0 ? `+${val} hora${val > 1 ? 's' : ''}` : `${val} hora${val < -1 ? 's' : ''}`;
}

export function renderProfileTab(containerEl, {
  profile,
  epgCount = 0,
  isSyncingEpg = false,
  wgStatus = { connected: false, endpoint: '' },
  onCloseProfile,
  onManageLists,
  onOpenSportsPrefs,
  onChangeTheme,
  onSaveSettings,
  onSyncEpg,
  onSaveNetwork,
  onToggleWireGuard,
  onTestNetwork,
  onCheckUpdates,
  onOpenDiagnostics
}) {
  const isXtream = profile?.type === 'xtream';
  const sports = getSportsPrefs(profile);
  let activeSubView = '';
  let lastOpenedRowKey = '';

  let draftShift = Number(profile?.preferences?.epgShiftHours ?? 0) || 0;
  let draftFormat = profile?.preferences?.liveFormat === 'ts' ? 'ts' : 'm3u8';
  let draftTheme = normalizeThemeId(profile?.preferences?.theme || getSavedThemeId());
  let draftEpgUrl = String(profile?.epgUrl || '');
  let draftTmdbToken = String(profile?.tmdbToken || '');
  let draftRdAddonsText = (profile?.rdAddons || []).join('\n');
  let draftNet = normalizeNetworkConfig(profile?.network);
  let liveWgStatus = { connected: Boolean(wgStatus?.connected), endpoint: String(wgStatus?.endpoint || '') };

  const typeLabel = isXtream ? 'Xtream Codes' : profile?.type === 'm3u_url' ? 'Link M3U' : 'Ficheiro M3U';
  const accountInitial = (String(profile?.name || 'V').trim()[0] || 'V').toUpperCase();
  const sportsSummary = `${sports.leagues.length} liga${sports.leagues.length === 1 ? '' : 's'} · ${sports.teams.length} equipa${sports.teams.length === 1 ? '' : 's'}`;
  const addonCount = normalizeAddonUrls(profile?.rdAddons || []).length;
  const cinemaSummary =
    addonCount > 0
      ? `${addonCount} addon${addonCount === 1 ? '' : 's'} ativo${addonCount === 1 ? '' : 's'}`
      : 'Catálogo ativo · Sem addons';
  const epgSummary =
    epgCount > 0
      ? `${epgCount} canais ativos`
      : draftEpgUrl
      ? 'XMLTV configurado'
      : 'XMLTV';
  const playbackSummary = isXtream ? (draftFormat === 'ts' ? 'MPEG-TS (.ts)' : 'HLS (.m3u8)') : typeLabel;

  function buildNetworkSummary() {
    if (liveWgStatus.connected) return 'Ativa';
    if (draftNet.wgConfig) return 'Configurada';
    return 'Desativada';
  }

  function buildSettingsPatch() {
    const prefs = { epgShiftHours: draftShift, theme: draftTheme };
    if (isXtream) prefs.liveFormat = draftFormat;
    const rdAddons = String(draftRdAddonsText || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      epgUrl: String(draftEpgUrl || '').trim(),
      tmdbToken: String(draftTmdbToken || '').trim(),
      rdAddons,
      preferences: prefs
    };
  }

  function paintMain() {
    activeSubView = '';
    const themeBtnsHtml = VORTA_THEMES.map((t) => {
      const checked = t.id === draftTheme;
      return `
        <button type="button" class="segmented-btn" role="radio" aria-checked="${checked ? 'true' : 'false'}" data-pick-theme="${escapeHtml(t.id)}" data-focusable="true">
          ${escapeHtml(t.name)}
        </button>
      `;
    }).join('');

    containerEl.innerHTML = `
      <div class="screen profile">
        <div class="profile-sheet-top">
          <button id="pt-close-btn" type="button" class="icon-btn profile-circle-btn" data-focusable="true" aria-label="Fechar perfil" title="Fechar">
            ${CLOSE_SVG}
          </button>
          <div class="profile-more-wrap">
            <button id="pt-more-btn" type="button" class="icon-btn profile-circle-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="pt-more-menu" data-focusable="true" aria-label="Mais opções" title="Mais opções">
              ${MORE_SVG}
            </button>
            <div id="pt-more-menu" class="profile-more-menu hidden" role="menu">
              <button id="pt-manage-lists" type="button" class="section-menu-item" role="menuitem" data-pt-action="manage-lists" data-focusable="true">
                <span>Trocar perfil</span>
              </button>
              <button id="pt-more-logs" type="button" class="section-menu-item" role="menuitem" data-pt-action="diagnostics" data-focusable="true">
                <span>Diagnóstico</span>
              </button>
            </div>
          </div>
        </div>

        <div class="profile-side">
          <section class="profile-identity" aria-label="Conta">
            <div class="avatar profile-squircle-avatar" aria-hidden="true">${escapeHtml(accountInitial)}</div>
            <div class="account-meta">
              <p class="account-name">${escapeHtml(profile?.name || 'Perfil')}</p>
              <p class="account-sub">${escapeHtml(typeLabel)}</p>
            </div>
            <button type="button" class="btn btn-secondary profile-tv-switch-btn" data-pt-action="manage-lists" data-focusable="true">Trocar perfil</button>
          </section>

          <section class="card profile-group-card" aria-label="Aparência">
            <h2 class="profile-group-title">Aparência</h2>
            <div id="pt-theme-segmented" class="segmented" role="radiogroup" aria-label="Tema">
              ${themeBtnsHtml}
            </div>
          </section>
        </div>

        <div class="profile-groups-col">
          <section class="card profile-group-card" aria-labelledby="pt-grp-content">
            <h2 class="profile-group-title" id="pt-grp-content">Conteúdo</h2>
            <ul class="profile-group-list">
              <li>
                <button type="button" class="row" data-pt-row="sports" data-focusable="true">
                  <span>O Meu Futebol</span>
                  <span class="row-value">${escapeHtml(sportsSummary)}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
              <li>
                <button type="button" class="row" data-pt-row="cinema" data-focusable="true">
                  <span>Cinema e Séries</span>
                  <span class="row-value">${escapeHtml(cinemaSummary)}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
              <li>
                <button type="button" class="row" data-pt-row="epg" data-focusable="true">
                  <span>Guia EPG</span>
                  <span class="row-value">${escapeHtml(epgSummary)}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
              <li>
                <button type="button" class="row" data-pt-row="playback" data-focusable="true">
                  <span>Reprodução em direto</span>
                  <span class="row-value">${escapeHtml(playbackSummary)}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
            </ul>
          </section>

          <section class="card profile-group-card" aria-labelledby="pt-grp-app">
            <h2 class="profile-group-title" id="pt-grp-app">Rede e Aplicação</h2>
            <ul class="profile-group-list">
              <li>
                <button type="button" class="row" data-pt-row="network" data-focusable="true">
                  <span>VPN</span>
                  <span class="row-value">${escapeHtml(buildNetworkSummary())}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
              <li>
                <button type="button" class="row" data-pt-row="updates" data-focusable="true">
                  <span>Atualizações da app</span>
                  <span class="row-value">v${escapeHtml(APP_VERSION)}</span>
                  <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
                </button>
              </li>
            </ul>
          </section>
        </div>
      </div>
    `;

    const moreBtn = containerEl.querySelector('#pt-more-btn');
    const moreMenu = containerEl.querySelector('#pt-more-menu');
    const closeMoreMenu = () => {
      if (!moreMenu || !moreBtn) return;
      moreMenu.classList.add('hidden');
      moreBtn.setAttribute('aria-expanded', 'false');
    };

    containerEl.querySelector('#pt-close-btn')?.addEventListener('click', () => onCloseProfile?.());
    moreBtn?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = moreMenu?.classList.contains('hidden');
      moreMenu?.classList.toggle('hidden', !willOpen);
      moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    containerEl.querySelector('.profile')?.addEventListener('click', (ev) => {
      if (!ev.target.closest('.profile-more-wrap')) closeMoreMenu();
    });
    containerEl.querySelectorAll('[data-pt-action="manage-lists"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeMoreMenu();
        onManageLists?.();
      });
    });
    containerEl.querySelector('[data-pt-action="diagnostics"]')?.addEventListener('click', () => {
      closeMoreMenu();
      onOpenDiagnostics?.();
    });

    const segEl = containerEl.querySelector('#pt-theme-segmented');
    segEl.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-pick-theme]');
      if (!btn) return;
      const nextTheme = normalizeThemeId(btn.dataset.pickTheme);
      draftTheme = nextTheme;
      segEl.querySelectorAll('[data-pick-theme]').forEach((el) => {
        el.setAttribute('aria-checked', el === btn ? 'true' : 'false');
      });
      onChangeTheme?.(nextTheme);
    });

    containerEl.querySelectorAll('[data-pt-row]').forEach((rowBtn) => {
      rowBtn.addEventListener('click', () => {
        closeMoreMenu();
        const key = rowBtn.dataset.ptRow;
        lastOpenedRowKey = key;
        if (key === 'sports') {
          onOpenSportsPrefs?.();
        } else {
          paintSubView(key);
        }
      });
    });

    if (lastOpenedRowKey) {
      const safeRowKey =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(lastOpenedRowKey)
          : String(lastOpenedRowKey).replace(/["\\]/g, '\\$&');
      const targetRow = containerEl.querySelector(`[data-pt-row="${safeRowKey}"]`);
      if (targetRow) targetRow.focus({ preventScroll: true });
    }
  }

  function paintSubView(viewKey) {
    activeSubView = viewKey;
    containerEl.scrollTop = 0;

    if (viewKey === 'cinema') {
      containerEl.innerHTML = `
        <div class="screen split">
          <div class="split-aside">
            <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
            </button>
            <h1 class="title">Cinema e Séries</h1>
            <p class="lead">O catálogo está pronto. Cola os links dos teus addons para reproduzir (guardados apenas neste dispositivo).</p>
            <p class="hint">OK para editar · Voltar para sair</p>
          </div>
          <form class="form split-main" id="pt-sub-cinema-form">
            <div class="field">
              <label for="pt-rd-addons">URLs dos Addons Stremio / Real-Debrid (1 por linha)</label>
              <div class="field-box">
                <textarea id="pt-rd-addons" rows="4" placeholder="https://torrentio.strem.fun/realdebrid=API_KEY/manifest.json" data-focusable="true">${escapeHtml(draftRdAddonsText)}</textarea>
              </div>
            </div>
            <div class="field">
              <label for="pt-tmdb-token">Token TMDB Pessoal (Opcional · sinopses em PT)</label>
              <div class="field-box">
                <input id="pt-tmdb-token" type="password" value="${escapeHtml(draftTmdbToken)}" placeholder="Opcional — deixa vazio para usar o catálogo integrado" data-focusable="true" />
              </div>
            </div>
            <button type="submit" id="pt-save-cinema" class="btn btn-primary btn-block" data-focusable="true">Guardar Cinema</button>
          </form>
        </div>
      `;

      containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);
      containerEl.querySelector('#pt-sub-cinema-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = containerEl.querySelector('#pt-save-cinema');
        if (btn?.disabled) return;
        if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
        draftTmdbToken = containerEl.querySelector('#pt-tmdb-token').value.trim();
        draftRdAddonsText = containerEl.querySelector('#pt-rd-addons').value;
        try { await onSaveSettings?.(buildSettingsPatch()); }
        finally { if (btn?.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); } }
      });
      containerEl.querySelector('#pt-rd-addons')?.focus({ preventScroll: true });
      return;
    }

    if (viewKey === 'epg') {
      containerEl.innerHTML = `
        <div class="screen split">
          <div class="split-aside">
            <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
            </button>
            <h1 class="title">Guia EPG (XMLTV)</h1>
            <p class="lead">${escapeHtml(epgSummary)}. Configura o endereço XMLTV e o ajuste de fuso horário.</p>
            <p class="hint">OK para editar · Voltar para sair</p>
          </div>
          <form class="form split-main" id="pt-sub-epg-form">
            <div class="field">
              <label for="pt-epg-url">URL XMLTV</label>
              <div class="field-box">
                <input id="pt-epg-url" type="url" value="${escapeHtml(draftEpgUrl)}" placeholder="http://servidor/xmltv.php" autocapitalize="off" autocorrect="off" spellcheck="false" data-focusable="true" />
              </div>
            </div>
            <div class="field">
              <span class="field-label">Ajuste de fuso horário</span>
              <div class="stepper-inline">
                <button id="pt-shift-dec" type="button" class="icon-btn" data-focusable="true" aria-label="Diminuir hora">&minus;</button>
                <span id="pt-shift-label" class="stepper-inline-val">${escapeHtml(formatShiftLabel(draftShift))}</span>
                <button id="pt-shift-inc" type="button" class="icon-btn" data-focusable="true" aria-label="Aumentar hora">+</button>
              </div>
            </div>
            <div class="subview-actions">
              <button type="submit" id="pt-save-epg" class="btn btn-primary btn-block" data-focusable="true">Guardar Guia EPG</button>
              <button id="pt-sync-epg" type="button" class="btn btn-secondary" ${isSyncingEpg ? 'disabled aria-busy="true"' : ''} data-focusable="true">
                ${isSyncingEpg ? 'A atualizar...' : 'Atualizar EPG'}
              </button>
            </div>
          </form>
        </div>
      `;

      const shiftLbl = containerEl.querySelector('#pt-shift-label');
      containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);
      containerEl.querySelector('#pt-shift-dec').addEventListener('click', () => {
        draftShift = Math.max(-6, draftShift - 1);
        shiftLbl.textContent = formatShiftLabel(draftShift);
      });
      containerEl.querySelector('#pt-shift-inc').addEventListener('click', () => {
        draftShift = Math.min(6, draftShift + 1);
        shiftLbl.textContent = formatShiftLabel(draftShift);
      });
      containerEl.querySelector('#pt-sync-epg').addEventListener('click', () => {
        draftEpgUrl = containerEl.querySelector('#pt-epg-url').value.trim();
        onSyncEpg?.(buildSettingsPatch());
      });
      containerEl.querySelector('#pt-sub-epg-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = containerEl.querySelector('#pt-save-epg');
        if (btn?.disabled) return;
        if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
        draftEpgUrl = containerEl.querySelector('#pt-epg-url').value.trim();
        try { await onSaveSettings?.(buildSettingsPatch()); }
        finally { if (btn?.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); } }
      });
      containerEl.querySelector('#pt-epg-url')?.focus({ preventScroll: true });
      return;
    }

    if (viewKey === 'playback') {
      containerEl.innerHTML = `
        <div class="screen split">
          <div class="split-aside">
            <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
            </button>
            <h1 class="title">Reprodução em direto</h1>
            <p class="lead">${
              isXtream
                ? 'Escolhe o protocolo de transmissão para a tua conta Xtream Codes.'
                : 'A aplicação escolhe automaticamente o melhor formato de vídeo e áudio para cada canal.'
            }</p>
            <p class="hint">OK para selecionar · Voltar para sair</p>
          </div>
          <div class="form split-main">
            ${
              isXtream
                ? `
                <div class="field">
                  <span class="field-label">Protocolo Xtream</span>
                  <div id="pt-format-segment" class="segmented" role="radiogroup">
                    <button type="button" class="segmented-btn" role="radio" aria-checked="${draftFormat === 'm3u8' ? 'true' : 'false'}" data-pt-fmt="m3u8" data-focusable="true">HLS (.m3u8)</button>
                    <button type="button" class="segmented-btn" role="radio" aria-checked="${draftFormat === 'ts' ? 'true' : 'false'}" data-pt-fmt="ts" data-focusable="true">MPEG-TS (.ts)</button>
                  </div>
                </div>
                <button id="pt-save-playback" type="button" class="btn btn-primary btn-block" data-focusable="true">Guardar formato</button>
              `
                : `
                <div class="card account">
                  <div class="account-meta">
                    <p class="account-name">Reprodução automática</p>
                    <p class="account-sub">Seleção automática da melhor qualidade de vídeo e áudio.</p>
                  </div>
                </div>
              `
            }
          </div>
        </div>
      `;

      containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);
      const fmtSeg = containerEl.querySelector('#pt-format-segment');
      if (fmtSeg) {
        fmtSeg.addEventListener('click', (event) => {
          const btn = event.target.closest('[data-pt-fmt]');
          if (!btn) return;
          draftFormat = btn.dataset.ptFmt === 'ts' ? 'ts' : 'm3u8';
          fmtSeg.querySelectorAll('[data-pt-fmt]').forEach((b) => {
            b.setAttribute('aria-checked', b === btn ? 'true' : 'false');
          });
        });
        const savePbBtn = containerEl.querySelector('#pt-save-playback');
        savePbBtn.addEventListener('click', async () => {
          if (savePbBtn.disabled) return;
          savePbBtn.disabled = true;
          savePbBtn.setAttribute('aria-busy', 'true');
          try { await onSaveSettings?.(buildSettingsPatch()); }
          finally { if (savePbBtn.isConnected) { savePbBtn.disabled = false; savePbBtn.removeAttribute('aria-busy'); } }
        });
        fmtSeg.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
      } else {
        containerEl.querySelector('[data-pt-back]')?.focus({ preventScroll: true });
      }
      return;
    }

    if (viewKey === 'network') {
      const hasWgConf = Boolean(draftNet.wgConfig);
      const wgEndpoint = liveWgStatus.endpoint || extractWireGuardEndpoint(draftNet.wgConfig);
      const statusHtml = liveWgStatus.connected
        ? `<p class="meta-live" id="pt-net-status"><span class="live-dot"></span>VPN ativa${wgEndpoint ? ` · ${escapeHtml(wgEndpoint)}` : ''}</p>`
        : hasWgConf
        ? `<p class="meta-live" id="pt-net-status"><span class="live-dot"></span>Configuração ativa · Desligada</p>`
        : `<p class="meta-line" id="pt-net-status">Ligação direta</p>`;

      const wgConfigBlockHtml = hasWgConf
        ? `
          <div class="card wg-active-card" id="pt-wg-active-card">
            <div class="wg-active-head">
              <span class="meta-live"><span class="live-dot"></span>${liveWgStatus.connected ? 'VPN ativa · Ligada' : 'Configuração ativa'}</span>
            </div>
            <p class="wg-active-name">${escapeHtml(draftNet.wgFileName || 'Ficheiro WireGuard (.conf)')}</p>
            ${wgEndpoint ? `<p class="wg-active-sub">Servidor: ${escapeHtml(wgEndpoint)}</p>` : ''}
            <label id="pt-wg-replace" class="btn btn-secondary btn-block" for="pt-wg-file" tabindex="0" data-focusable="true">
              Alterar ficheiro .conf
            </label>
            <input class="sr-only" id="pt-wg-file" type="file" accept=".conf,.txt,text/plain" />
          </div>
        `
        : `
          <div class="field">
            <label class="dropzone" for="pt-wg-file" tabindex="0" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg>
              <span class="dropzone-title" id="pt-wg-file-label">Importar ficheiro .conf</span>
              <span class="dropzone-sub" id="pt-wg-file-sub">Proton VPN, Mullvad ou servidor próprio</span>
              <input class="sr-only" id="pt-wg-file" type="file" accept=".conf,.txt,text/plain" />
            </label>
          </div>

          <div class="field">
            <label for="pt-wg-text">Conteúdo .conf (opcional: colar manualmente)</label>
            <div class="field-box">
              <textarea id="pt-wg-text" rows="4" placeholder="[Interface]&#10;PrivateKey = ...&#10;Address = 10.2.0.2/32&#10;&#10;[Peer]&#10;PublicKey = ...&#10;Endpoint = ...:51820" autocapitalize="off" autocorrect="off" spellcheck="false" data-focusable="true"></textarea>
            </div>
          </div>
        `;

      containerEl.innerHTML = `
        <div class="screen split">
          <div class="split-aside">
            <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
            </button>
            <h1 class="title">VPN</h1>
            <p class="lead">Importa um ficheiro WireGuard (.conf). Os dados ficam protegidos apenas neste dispositivo.</p>
            <div class="pt-net-status-wrap">${statusHtml}</div>
            <p class="hint">OK para editar · Voltar para sair</p>
          </div>

          <div class="form split-main">
            <section class="form" aria-labelledby="wg-sec-h">
              <h2 class="section-label" id="wg-sec-h">Túnel WireGuard</h2>

              ${wgConfigBlockHtml}

              <div class="field">
                <span class="field-label">Alcance do túnel</span>
                <div id="pt-wg-scope" class="segmented segmented-full" role="radiogroup" aria-label="Alcance WireGuard">
                  <button type="button" class="segmented-btn${draftNet.wgAppOnly ? ' active' : ''}" role="radio" aria-checked="${draftNet.wgAppOnly ? 'true' : 'false'}" data-wg-scope="app" data-focusable="true">Só na VORTA</button>
                  <button type="button" class="segmented-btn${!draftNet.wgAppOnly ? ' active' : ''}" role="radio" aria-checked="${!draftNet.wgAppOnly ? 'true' : 'false'}" data-wg-scope="all" data-focusable="true">Dispositivo todo</button>
                </div>
              </div>

              <div class="subview-actions">
                <button id="pt-wg-toggle" type="button" class="btn ${liveWgStatus.connected ? 'btn-danger' : 'btn-primary'} btn-block" data-focusable="true">
                  ${liveWgStatus.connected ? 'Desligar WireGuard' : 'Ligar WireGuard'}
                </button>
                <button id="pt-net-test" type="button" class="btn btn-secondary" data-focusable="true">Testar ligação</button>
                ${
                  hasWgConf
                    ? `<button id="pt-wg-clear" type="button" class="btn btn-ghost" data-focusable="true">Remover</button>`
                    : ''
                }
              </div>
            </section>
          </div>
        </div>
      `;

      const wgFileInput = containerEl.querySelector('#pt-wg-file');
      const wgTextEl = containerEl.querySelector('#pt-wg-text');
      const wgFileSub = containerEl.querySelector('#pt-wg-file-sub');
      const wgScopeEl = containerEl.querySelector('#pt-wg-scope');
      const wgToggleBtn = containerEl.querySelector('#pt-wg-toggle');
      const wgClearBtn = containerEl.querySelector('#pt-wg-clear');
      const testBtn = containerEl.querySelector('#pt-net-test');
      const fileLabelTrigger = containerEl.querySelector('label[for="pt-wg-file"]');

      function readDraftNetworkFromForm() {
        draftNet = normalizeNetworkConfig({
          ...draftNet,
          wgConfig: wgTextEl ? wgTextEl.value : draftNet.wgConfig
        });
        return draftNet;
      }

      containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);

      fileLabelTrigger?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          wgFileInput?.click();
        }
      });

      if (wgFileInput) {
        wgFileInput.addEventListener('change', async () => {
          const f = wgFileInput.files?.[0];
          if (!f) return;
          try {
            const content = (await f.text()).trim();
            if (!content) return;
            if (liveWgStatus.connected) {
              await onToggleWireGuard?.({ connect: false, network: draftNet });
              liveWgStatus = { connected: false, endpoint: '' };
            }
            draftNet = normalizeNetworkConfig({
              ...draftNet,
              wgConfig: content,
              wgFileName: f.name
            });
            await onSaveNetwork?.(draftNet, { silent: false });
            paintSubView('network');
          } catch {
            if (wgFileSub) wgFileSub.textContent = 'Não foi possível ler o ficheiro.';
          }
        });
      }

      wgScopeEl?.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-wg-scope]');
        if (!btn) return;
        draftNet.wgAppOnly = btn.dataset.wgScope !== 'all';
        wgScopeEl.querySelectorAll('[data-wg-scope]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        if (draftNet.wgConfig) {
          onSaveNetwork?.(draftNet, { silent: true });
        }
      });

      wgToggleBtn?.addEventListener('click', async () => {
        const nextNet = readDraftNetworkFromForm();
        wgToggleBtn.disabled = true;
        wgToggleBtn.setAttribute('aria-busy', 'true');
        try {
          const res = await onToggleWireGuard?.({
            connect: !liveWgStatus.connected,
            network: nextNet
          });
          if (res) {
            liveWgStatus = { connected: Boolean(res.connected), endpoint: String(res.endpoint || '') };
          }
        } finally {
          paintSubView('network');
        }
      });

      wgClearBtn?.addEventListener('click', async () => {
        if (liveWgStatus.connected) {
          await onToggleWireGuard?.({ connect: false, network: draftNet });
          liveWgStatus = { connected: false, endpoint: '' };
        }
        draftNet = normalizeNetworkConfig({ wgAppOnly: draftNet.wgAppOnly });
        await onSaveNetwork?.(draftNet, { silent: false });
        paintSubView('network');
      });

      testBtn?.addEventListener('click', async () => {
        testBtn.disabled = true;
        testBtn.setAttribute('aria-busy', 'true');
        testBtn.textContent = 'A testar...';
        try {
          await onTestNetwork?.();
        } finally {
          testBtn.disabled = false;
          testBtn.removeAttribute('aria-busy');
          testBtn.textContent = 'Testar ligação';
        }
      });

      wgToggleBtn?.focus({ preventScroll: true });
      return;
    }

    containerEl.innerHTML = `
      <div class="screen split">
        <div class="split-aside">
          <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
            <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
          </button>
          <h1 class="title">Atualizações da app</h1>
          <p class="lead">VORTA v${escapeHtml(APP_VERSION)} · Atualizações diretas da aplicação.</p>
          <p class="hint">OK para confirmar · Voltar para sair</p>
        </div>
        <div class="form split-main">
          <button id="pt-check-ota" type="button" class="btn btn-primary btn-block" data-focusable="true">
            Procurar atualizações
          </button>
          <button id="pt-open-logs" type="button" class="row" data-focusable="true">
            <span>Diagnóstico</span>
            <span class="row-value">Registos da app</span>
            <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
          </button>
        </div>
      </div>
    `;

    containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);
    const checkOtaBtn = containerEl.querySelector('#pt-check-ota');
    checkOtaBtn.addEventListener('click', async () => {
      if (checkOtaBtn.disabled) return;
      checkOtaBtn.disabled = true;
      checkOtaBtn.setAttribute('aria-busy', 'true');
      checkOtaBtn.textContent = 'A procurar...';
      try {
        await onCheckUpdates?.();
      } finally {
        if (checkOtaBtn.isConnected) {
          checkOtaBtn.disabled = false;
          checkOtaBtn.removeAttribute('aria-busy');
          checkOtaBtn.textContent = 'Procurar atualizações';
        }
      }
    });
    containerEl.querySelector('#pt-open-logs').addEventListener('click', () => onOpenDiagnostics?.());
    containerEl.querySelector('#pt-check-ota')?.focus({ preventScroll: true });
  }

  paintMain();

  return {
    isSubViewOpen: () => Boolean(activeSubView),
    openSubView: (viewKey) => {
      if (viewKey) paintSubView(viewKey);
    },
    closeSubView: () => {
      if (!activeSubView) return false;
      paintMain();
      return true;
    }
  };
}

/**
 * Separador "Perfil" VORTA (v2.20.0 — Redesign Minimalista)
 */

import { APP_VERSION, escapeHtml } from '../../core/utils.js';
import { getSportsPrefs } from '../../providers/sports-matcher.js';
import { VORTA_THEMES, getSavedThemeId, normalizeThemeId } from '../../core/themes.js';

function formatShiftLabel(val) {
  if (val === 0) return 'Automático (0h)';
  return val > 0 ? `+${val} hora${val > 1 ? 's' : ''}` : `${val} hora${val < -1 ? 's' : ''}`;
}

export function renderProfileTab(containerEl, {
  profile,
  epgCount = 0,
  isSyncingEpg = false,
  onManageLists,
  onOpenSportsPrefs,
  onChangeTheme,
  onSaveSettings,
  onSyncEpg,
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

  const typeLabel = isXtream ? 'Xtream Codes' : profile?.type === 'm3u_url' ? 'Link M3U' : 'Ficheiro M3U';
  const accountInitial = (String(profile?.name || 'V').trim()[0] || 'V').toUpperCase();
  const sportsSummary = `${sports.leagues.length} liga${sports.leagues.length === 1 ? '' : 's'} · ${sports.teams.length} equipa${sports.teams.length === 1 ? '' : 's'}`;
  const cinemaSummary = draftTmdbToken ? 'TMDB Ativo' : 'TMDB · Real-Debrid';
  const epgSummary =
    epgCount > 0
      ? `${epgCount} canais ativos`
      : draftEpgUrl
      ? 'XMLTV configurado'
      : 'XMLTV';
  const playbackSummary = isXtream ? (draftFormat === 'ts' ? 'MPEG-TS (.ts)' : 'HLS (.m3u8)') : typeLabel;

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
        <button type="button" class="segmented-btn" role="radio" aria-checked="${checked ? 'true' : 'false'}" data-pick-theme="${t.id}" data-focusable="true">
          ${escapeHtml(t.name)}
        </button>
      `;
    }).join('');

    containerEl.innerHTML = `
      <div class="screen profile">
        <h1 class="title">Perfil</h1>
        <div class="profile-side">
          <section class="card account" aria-label="Conta">
            <div class="avatar" aria-hidden="true">${escapeHtml(accountInitial)}</div>
            <div class="account-meta">
              <p class="account-name">${escapeHtml(profile?.name || 'Perfil')}</p>
              <p class="account-sub">${escapeHtml(typeLabel)}</p>
            </div>
            <button id="pt-manage-lists" type="button" class="btn btn-secondary" data-focusable="true">Trocar perfil</button>
          </section>

          <fieldset class="theme-fieldset">
            <legend class="section-label">Tema</legend>
            <div id="pt-theme-segmented" class="segmented" role="radiogroup" aria-label="Tema">
              ${themeBtnsHtml}
            </div>
          </fieldset>
        </div>

        <section aria-labelledby="def">
          <h2 class="section-label" id="def">Definições</h2>
          <ul>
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
    `;

    containerEl.querySelector('#pt-manage-lists').addEventListener('click', () => onManageLists?.());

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
      const targetRow = containerEl.querySelector(`[data-pt-row="${lastOpenedRowKey}"]`);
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
            <p class="lead">Chaves TMDB e addons Real-Debrid guardados com encriptação Android KeyStore.</p>
            <p class="hint">OK para editar · Voltar para sair</p>
          </div>
          <form class="form split-main" id="pt-sub-cinema-form">
            <div class="field">
              <label for="pt-tmdb-token">TMDB Read Access Token (Bearer)</label>
              <div class="field-box">
                <input id="pt-tmdb-token" type="password" value="${escapeHtml(draftTmdbToken)}" placeholder="eyJhbGciOiJIUzI1NiJ9..." data-focusable="true" />
              </div>
            </div>
            <div class="field">
              <label for="pt-rd-addons">URLs dos Addons Real-Debrid (1 por linha)</label>
              <div class="field-box">
                <textarea id="pt-rd-addons" rows="3" placeholder="https://torrentio.strem.fun/realdebrid=API_KEY/manifest.json" data-focusable="true">${escapeHtml(draftRdAddonsText)}</textarea>
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-block" data-focusable="true">Guardar</button>
          </form>
        </div>
      `;

      containerEl.querySelector('[data-pt-back]').addEventListener('click', paintMain);
      containerEl.querySelector('#pt-sub-cinema-form').addEventListener('submit', (e) => {
        e.preventDefault();
        draftTmdbToken = containerEl.querySelector('#pt-tmdb-token').value.trim();
        draftRdAddonsText = containerEl.querySelector('#pt-rd-addons').value;
        onSaveSettings?.(buildSettingsPatch());
      });
      containerEl.querySelector('#pt-tmdb-token')?.focus({ preventScroll: true });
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
              <button type="submit" class="btn btn-primary btn-block" data-focusable="true">Guardar</button>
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
      containerEl.querySelector('#pt-sub-epg-form').addEventListener('submit', (e) => {
        e.preventDefault();
        draftEpgUrl = containerEl.querySelector('#pt-epg-url').value.trim();
        onSaveSettings?.(buildSettingsPatch());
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
                : 'Listas M3U usam automaticamente o formato de cada canal com aceleração Media3 + FFmpeg.'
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
                <button id="pt-save-playback" type="button" class="btn btn-primary btn-block" data-focusable="true">Guardar</button>
              `
                : `
                <div class="card account">
                  <div class="account-meta">
                    <p class="account-name">Media3 + FFmpeg</p>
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
        containerEl.querySelector('#pt-save-playback').addEventListener('click', () => {
          onSaveSettings?.(buildSettingsPatch());
        });
        fmtSeg.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
      } else {
        containerEl.querySelector('[data-pt-back]')?.focus({ preventScroll: true });
      }
      return;
    }

    containerEl.innerHTML = `
      <div class="screen split">
        <div class="split-aside">
          <button type="button" class="btn-back" data-pt-back="true" data-focusable="true">
            <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Perfil
          </button>
          <h1 class="title">Atualizações da app</h1>
          <p class="lead">VORTA v${escapeHtml(APP_VERSION)} · Media3 + FFmpeg · Atualizações OTA com verificação SHA-256.</p>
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
    containerEl.querySelector('#pt-check-ota').addEventListener('click', () => onCheckUpdates?.());
    containerEl.querySelector('#pt-open-logs').addEventListener('click', () => onOpenDiagnostics?.());
    containerEl.querySelector('#pt-check-ota')?.focus({ preventScroll: true });
  }

  paintMain();

  return {
    isSubViewOpen: () => Boolean(activeSubView),
    closeSubView: () => {
      if (!activeSubView) return false;
      paintMain();
      return true;
    }
  };
}

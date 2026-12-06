import { APP_VERSION, escapeHtml } from '../../core/utils.js';
/**
 * Separador "Perfil" VORTA (v2.0) — Centraliza conta ativa, listas, O Meu Futebol, EPG e reprodução.
 */

import { getSportsPrefs } from '../../providers/sports-matcher.js';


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
  onSaveSettings,
  onSyncEpg,
  onCheckUpdates,
  onOpenDiagnostics
}) {
  const isXtream = profile?.type === 'xtream';
  const sports = getSportsPrefs(profile);
  let draftShift = Number(profile?.preferences?.epgShiftHours ?? 0) || 0;
  let draftFormat = profile?.preferences?.liveFormat === 'ts' ? 'ts' : 'm3u8';

  const typeLabel = isXtream ? 'Xtream Codes' : profile?.type === 'm3u_url' ? 'M3U (Link)' : 'M3U (Ficheiro)';
  const expText = profile?.expiresAt
    ? `Válida até ${new Date(profile.expiresAt).toLocaleDateString('pt-PT')}`
    : typeLabel;
  const sportsSummary = `${sports.leagues.length} liga${sports.leagues.length === 1 ? '' : 's'} · ${sports.teams.length} equipa${sports.teams.length === 1 ? '' : 's'}`;
  const epgSummary =
    epgCount > 0
      ? `${epgCount} canais com guia ativo`
      : profile?.epgUrl
      ? 'Guia configurado (por atualizar)'
      : 'Sem URL EPG configurado';

  containerEl.innerHTML = `
    <div class="profile-tab-stage">
      <!-- Cartão da Conta Ativa -->
      <section class="profile-hub-card profile-account-card">
        <div class="profile-account-head">
          <div class="profile-avatar-badge">
            <img decoding="async" src="assets/vorta-logo.webp" alt="VORTA" />
          </div>
          <div class="profile-account-meta">
            <h2 class="profile-account-name">${escapeHtml(profile?.name || 'Perfil')}</h2>
            <p class="muted-sm">${escapeHtml(expText)}</p>
          </div>
          <span class="subtle-tag">${escapeHtml(typeLabel)}</span>
        </div>

        <div class="profile-account-actions">
          <button id="pt-manage-lists" type="button" class="pill-glass-btn" data-focusable="true">
            Gerir ou Trocar Listas
          </button>
        </div>
      </section>

      <!-- O Meu Futebol -->
      <section class="profile-hub-card">
        <div class="profile-row-between">
          <div>
            <h3>O Meu Futebol</h3>
            <p class="muted-sm">${escapeHtml(sportsSummary)}</p>
          </div>
          <button id="pt-open-sports" type="button" class="pill-glass-btn" data-focusable="true">
            Editar
          </button>
        </div>
      </section>

      <!-- Guia EPG (XMLTV) -->
      <section class="profile-hub-card">
        <div class="profile-row-between">
          <div>
            <h3>Guia EPG (XMLTV)</h3>
            <p class="muted-sm">${escapeHtml(epgSummary)}</p>
          </div>
          <button id="pt-sync-epg" type="button" class="pill-glass-btn ${isSyncingEpg ? 'is-syncing' : ''}" data-focusable="true">
            ${isSyncingEpg ? 'A atualizar...' : 'Atualizar EPG'}
          </button>
        </div>

        <div class="form-stack" style="margin-top: 6px;">
          <div class="glass-field">
            <label for="pt-epg-url">URL XMLTV</label>
            <input id="pt-epg-url" type="url" value="${escapeHtml(profile?.epgUrl || '')}" placeholder="http://servidor/xmltv.php" />
          </div>

          <div class="glass-field">
            <label>Ajuste de fuso horário</label>
            <div class="glass-stepper">
              <button id="pt-shift-dec" type="button" class="stepper-btn" data-focusable="true" aria-label="Diminuir hora">&minus;</button>
              <span id="pt-shift-label" class="stepper-value">${escapeHtml(formatShiftLabel(draftShift))}</span>
              <button id="pt-shift-inc" type="button" class="stepper-btn" data-focusable="true" aria-label="Aumentar hora">+</button>
            </div>
          </div>
        </div>
      </section>

      ${
        isXtream
          ? `
        <!-- Protocolo de Reprodução -->
        <section class="profile-hub-card">
          <h3>Reprodução em Direto</h3>
          <div class="glass-field">
            <label>Protocolo Xtream</label>
            <div id="pt-format-segment" class="glass-tabs">
              <button type="button" class="glass-tab ${draftFormat === 'm3u8' ? 'active' : ''}" data-pt-fmt="m3u8" data-focusable="true">HLS (.m3u8)</button>
              <button type="button" class="glass-tab ${draftFormat === 'ts' ? 'active' : ''}" data-pt-fmt="ts" data-focusable="true">MPEG-TS (.ts)</button>
            </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- Botão Guardar -->
      <div class="profile-save-bar">
        <button id="pt-save-settings" type="button" class="pill-primary-btn profile-save-btn" data-focusable="true">
          Guardar Definições
        </button>
      </div>

      <!-- Atualizações Over-the-Air -->
      <section class="profile-hub-card">
        <div class="profile-row-between">
          <div>
            <h3>Atualizações da App (OTA)</h3>
            <p class="muted-sm">VORTA v${APP_VERSION} · Media3 + FFmpeg</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="pt-open-logs" type="button" class="pill-glass-btn" data-focusable="true">
              Diagnóstico
            </button>
            <button id="pt-check-ota" type="button" class="pill-glass-btn" data-focusable="true">
              Procurar
            </button>
          </div>
        </div>
      </section>
    </div>
  `;

  const epgUrlInput = containerEl.querySelector('#pt-epg-url');
  const shiftLabel = containerEl.querySelector('#pt-shift-label');
  const btnDec = containerEl.querySelector('#pt-shift-dec');
  const btnInc = containerEl.querySelector('#pt-shift-inc');
  const fmtSeg = containerEl.querySelector('#pt-format-segment');

  function buildSettingsPatch() {
    const prefs = { epgShiftHours: draftShift };
    if (isXtream) prefs.liveFormat = draftFormat;
    return {
      epgUrl: epgUrlInput.value.trim(),
      preferences: prefs
    };
  }

  btnDec.addEventListener('click', () => {
    draftShift = Math.max(-6, draftShift - 1);
    shiftLabel.textContent = formatShiftLabel(draftShift);
  });

  btnInc.addEventListener('click', () => {
    draftShift = Math.min(6, draftShift + 1);
    shiftLabel.textContent = formatShiftLabel(draftShift);
  });

  if (fmtSeg) {
    fmtSeg.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-pt-fmt]');
      if (!btn) return;
      draftFormat = btn.dataset.ptFmt === 'ts' ? 'ts' : 'm3u8';
      fmtSeg.querySelectorAll('[data-pt-fmt]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });
  }

  containerEl.querySelector('#pt-manage-lists').addEventListener('click', () => onManageLists?.());
  containerEl.querySelector('#pt-open-sports').addEventListener('click', () => onOpenSportsPrefs?.());
  containerEl.querySelector('#pt-save-settings').addEventListener('click', () => onSaveSettings?.(buildSettingsPatch()));
  containerEl.querySelector('#pt-sync-epg').addEventListener('click', () => onSyncEpg?.(buildSettingsPatch()));
  containerEl.querySelector('#pt-check-ota').addEventListener('click', () => onCheckUpdates?.());
  containerEl.querySelector('#pt-open-logs').addEventListener('click', () => onOpenDiagnostics?.());
}

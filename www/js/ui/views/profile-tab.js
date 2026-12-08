import { APP_VERSION, escapeHtml } from '../../core/utils.js';
/**
 * Separador "Perfil" VORTA (v2.12.0) — Centraliza conta ativa, Aparência & Tema (6 estilos),
 * O Meu Futebol, EPG, reprodução e diagnóstico OTA.
 */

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
  let draftShift = Number(profile?.preferences?.epgShiftHours ?? 0) || 0;
  let draftFormat = profile?.preferences?.liveFormat === 'ts' ? 'ts' : 'm3u8';
  let draftTheme = normalizeThemeId(profile?.preferences?.theme || getSavedThemeId());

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

  const themesGridHtml = VORTA_THEMES.map((t) => {
    const isActive = t.id === draftTheme;
    const [bg, acc1, acc2] = t.swatches;
    return `
      <button type="button" class="theme-option-card ${isActive ? 'active' : ''}" data-pick-theme="${t.id}" data-focusable="true" ${isActive ? 'data-group-default="true"' : ''}>
        <div class="theme-preview-bar" style="background:${bg};border-radius:${t.previewRadius};border-left:${t.id === 'emerald' ? `3px solid ${acc2}` : '1px solid rgba(255,255,255,0.12)'};">
          <div class="theme-preview-left">
            <span class="theme-preview-pill" style="background:linear-gradient(90deg, ${acc1}, ${acc2});border-radius:${t.previewRadius};"></span>
            <span class="theme-preview-line"></span>
          </div>
          <span class="theme-swatches">
            <span class="theme-swatch-dot" style="background:${bg}"></span>
            <span class="theme-swatch-dot" style="background:${acc1}"></span>
            <span class="theme-swatch-dot" style="background:${acc2}"></span>
          </span>
        </div>
        <div class="theme-option-head">
          <span class="theme-option-name">${escapeHtml(t.name)}</span>
          <span class="subtle-tag">${escapeHtml(t.badge)}</span>
        </div>
        <div class="theme-option-traits">${escapeHtml(t.traits)}</div>
      </button>
    `;
  }).join('');

  containerEl.innerHTML = `
    <div class="profile-tab-stage">
      <!-- Cartão da Conta Ativa -->
      <section class="profile-hub-card profile-account-card" tabindex="0" data-focus-group="true" data-focus-direct="true">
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
          <button id="pt-manage-lists" type="button" class="pill-glass-btn" data-focusable="true" data-group-default="true">
            Gerir ou Trocar Listas
          </button>
        </div>
      </section>

      <!-- Aparência & Tema (6 Estilos Completos) -->
      <section class="profile-hub-card profile-themes-card" tabindex="0" data-focus-group="true">
        <div class="profile-row-between">
          <div>
            <h3>Aparência & Tema</h3>
            <p class="muted-sm">Altera paleta OLED, geometria, materiais, barra e estilo de foco em tempo real.</p>
          </div>
        </div>
        <div id="pt-themes-grid" class="themes-grid">
          ${themesGridHtml}
        </div>
      </section>

      <!-- O Meu Futebol -->
      <section class="profile-hub-card" tabindex="0" data-focus-group="true" data-focus-direct="true">
        <div class="profile-row-between">
          <div>
            <h3>O Meu Futebol</h3>
            <p class="muted-sm">${escapeHtml(sportsSummary)}</p>
          </div>
          <button id="pt-open-sports" type="button" class="pill-glass-btn" data-focusable="true" data-group-default="true">
            Editar
          </button>
        </div>
      </section>

      <!-- Cinema & Séries (TMDB + Real-Debrid) -->
      <section class="profile-hub-card" tabindex="0" data-focus-group="true">
        <div class="profile-row-between">
          <div>
            <h3>Cinema & Séries (Real-Debrid)</h3>
            <p class="muted-sm">Chaves guardadas com encriptação Android KeyStore.</p>
          </div>
          <span class="subtle-tag">${profile?.tmdbToken ? 'TMDB Ativo' : 'Por configurar'}</span>
        </div>

        <div class="form-stack" style="margin-top: 6px;">
          <div class="glass-field">
            <label for="pt-tmdb-token">TMDB Read Access Token (Bearer)</label>
            <input id="pt-tmdb-token" type="password" value="${escapeHtml(profile?.tmdbToken || '')}" placeholder="eyJhbGciOiJIUzI1NiJ9..." data-focusable="true" data-group-default="true" />
          </div>

          <div class="glass-field">
            <label for="pt-rd-addons">URLs dos Addons Real-Debrid (1 por linha)</label>
            <textarea id="pt-rd-addons" rows="2" placeholder="https://torrentio.strem.fun/realdebrid=API_KEY/manifest.json" class="cin-addons-textarea" data-focusable="true">${escapeHtml((profile?.rdAddons || []).join('\n'))}</textarea>
          </div>
        </div>
      </section>

      <!-- Guia EPG (XMLTV) -->
      <section class="profile-hub-card" tabindex="0" data-focus-group="true">
        <div class="profile-row-between">
          <div>
            <h3>Guia EPG (XMLTV)</h3>
            <p class="muted-sm">${escapeHtml(epgSummary)}</p>
          </div>
          <button id="pt-sync-epg" type="button" class="pill-glass-btn ${isSyncingEpg ? 'is-syncing' : ''}" data-focusable="true" data-group-default="true">
            ${isSyncingEpg ? 'A atualizar...' : 'Atualizar EPG'}
          </button>
        </div>

        <div class="form-stack" style="margin-top: 6px;">
          <div class="glass-field">
            <label for="pt-epg-url">URL XMLTV</label>
            <input id="pt-epg-url" type="url" value="${escapeHtml(profile?.epgUrl || '')}" placeholder="http://servidor/xmltv.php" data-focusable="true" />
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
        <section class="profile-hub-card" tabindex="0" data-focus-group="true">
          <h3>Reprodução em Direto</h3>
          <div class="glass-field">
            <label>Protocolo Xtream</label>
            <div id="pt-format-segment" class="glass-tabs">
              <button type="button" class="glass-tab ${draftFormat === 'm3u8' ? 'active' : ''}" data-pt-fmt="m3u8" data-focusable="true" ${draftFormat === 'm3u8' ? 'data-group-default="true"' : ''}>HLS (.m3u8)</button>
              <button type="button" class="glass-tab ${draftFormat === 'ts' ? 'active' : ''}" data-pt-fmt="ts" data-focusable="true" ${draftFormat === 'ts' ? 'data-group-default="true"' : ''}>MPEG-TS (.ts)</button>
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
      <section class="profile-hub-card" tabindex="0" data-focus-group="true">
        <div class="profile-row-between">
          <div>
            <h3>Atualizações da App (OTA)</h3>
            <p class="muted-sm">VORTA v${APP_VERSION} · Media3 + FFmpeg</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="pt-open-logs" type="button" class="pill-glass-btn" data-focusable="true">
              Diagnóstico
            </button>
            <button id="pt-check-ota" type="button" class="pill-glass-btn" data-focusable="true" data-group-default="true">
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
  const themesGrid = containerEl.querySelector('#pt-themes-grid');
  const tmdbTokenInput = containerEl.querySelector('#pt-tmdb-token');
  const rdAddonsInput = containerEl.querySelector('#pt-rd-addons');

  function buildSettingsPatch() {
    const prefs = { epgShiftHours: draftShift, theme: draftTheme };
    if (isXtream) prefs.liveFormat = draftFormat;
    const rdAddons = String(rdAddonsInput?.value || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      epgUrl: epgUrlInput.value.trim(),
      tmdbToken: String(tmdbTokenInput?.value || '').trim(),
      rdAddons,
      preferences: prefs
    };
  }

  themesGrid.addEventListener('click', (event) => {
    const card = event.target.closest('[data-pick-theme]');
    if (!card) return;
    const nextTheme = normalizeThemeId(card.dataset.pickTheme);
    draftTheme = nextTheme;
    themesGrid.querySelectorAll('[data-pick-theme]').forEach((el) => {
      el.classList.toggle('active', el === card);
      if (el === card) el.setAttribute('data-group-default', 'true');
      else el.removeAttribute('data-group-default');
    });
    onChangeTheme?.(nextTheme);
  });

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

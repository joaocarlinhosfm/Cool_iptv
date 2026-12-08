import { escapeHtml } from '../../core/utils.js';
/**
 * Ecrã de Boas-Vindas & Seletor de Perfis VORTA (v2.10.0 — Liquid Obsidian Glass)
 * - Primeira entrada (0 perfis): Palco cinematográfico com estádio 1080p fundido em #04060A,
 *   3 cartões de ligação direta (Xtream Codes, Lista M3U Link, Ficheiro Local) e formulário contextual.
 * - Com perfis guardados: Seletor de perfis estilo streaming com avatares em vidro translúcido,
 *   estado da conta, cartão "+ Adicionar Lista" e ações rápidas (Sincronizar / Eliminar).
 * - Dual UI: Vertical ergonómico no Telemóvel e Split-Screen 16:9 10-Foot UI na Android TV.
 */

import { deleteProfile, getProfiles, saveProfile } from '../../core/db.js';
import { authenticateXtream, syncXtreamLiveCategories } from '../../providers/xtream-adapter.js';
import { importM3uFromFile, importM3uFromUrl } from '../../providers/m3u-importer.js';

function createId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatDate(ts) {
  if (!ts) return '';
  return `Válida até ${new Date(ts).toLocaleDateString('pt-PT')}`;
}

function getProfileInitials(name) {
  const words = String(name || 'TV')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name || 'TV').slice(0, 2).toUpperCase();
}

const XTREAM_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
const LINK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
const FOLDER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
const BACK_ARROW_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`;
const EYE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const PLUS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

function buildWelcomeBrandColumnHtml() {
  return `
    <div class="welcome-brand-col">
      <div class="welcome-stadium-bg" aria-hidden="true">
        <img decoding="async" src="assets/tv-stadium-bg.webp" alt="" />
        <div class="welcome-stadium-vignette"></div>
      </div>

      <div class="welcome-brand-content">
        <div class="welcome-logo-lockup">
          <img decoding="async" src="assets/vorta-logo.webp" alt="VORTA" class="welcome-logo-img" />
          <span class="welcome-wordmark">VORTA</span>
        </div>

        <h1 class="welcome-headline">Televisão em direto e futebol num só lugar.</h1>
        <p class="welcome-sub">
          Leitor nativo Media3 com aceleração FFmpeg, guia EPG instantâneo e interface desenhada para telemóvel e Android TV.
        </p>

        <div class="welcome-pills-row">
          <span class="welcome-feature-pill"><span class="live-dot"></span>Media3 + FFmpeg</span>
          <span class="welcome-feature-pill">EPG XMLTV</span>
          <span class="welcome-feature-pill">100% Local</span>
        </div>
      </div>
    </div>
  `;
}

function buildSourcePickerAndFormsHtml({ showBackButton = true } = {}) {
  return `
    <div class="welcome-flow-box">
      <!-- Passo 1: 3 Cartões de Ligação Direta -->
      <div id="source-method-picker" class="source-method-picker">
        <div class="welcome-step-head">
          <h2>Como queres ligar a tua TV?</h2>
          <p>Escolhe o formato da tua lista. Os teus dados ficam guardados apenas neste dispositivo.</p>
        </div>

        <div class="source-method-list">
          <button type="button" class="source-method-card is-recommended" data-pick-method="xtream" data-focusable="true">
            <span class="source-method-icon is-cobalt">${XTREAM_SVG}</span>
            <span class="source-method-body">
              <span class="source-method-title-row">
                <strong>Xtream Codes</strong>
                <span class="source-rec-badge">Recomendado</span>
              </span>
              <span class="source-method-desc">Servidor, utilizador e palavra-passe com EPG automático.</span>
            </span>
          </button>

          <button type="button" class="source-method-card" data-pick-method="m3u_url" data-focusable="true">
            <span class="source-method-icon is-cyan">${LINK_SVG}</span>
            <span class="source-method-body">
              <span class="source-method-title-row">
                <strong>Lista M3U (Link)</strong>
              </span>
              <span class="source-method-desc">Cola um URL remoto .m3u ou .m3u8 com guia EPG opcional.</span>
            </span>
          </button>

          <button type="button" class="source-method-card" data-pick-method="m3u_file" data-focusable="true">
            <span class="source-method-icon is-emerald">${FOLDER_SVG}</span>
            <span class="source-method-body">
              <span class="source-method-title-row">
                <strong>Ficheiro Local (.m3u)</strong>
              </span>
              <span class="source-method-desc">Importa a partir do telemóvel, armazenamento interno ou pen USB.</span>
            </span>
          </button>
        </div>
      </div>

      <!-- Passo 2: Formulário Contextual -->
      <div id="source-contextual-form" class="source-contextual-form hidden">
        ${
          showBackButton
            ? `<button type="button" id="btn-source-back" class="source-back-btn" data-focusable="true">
                 ${BACK_ARROW_SVG}<span>Escolher outro método</span>
               </button>`
            : ''
        }

        <!-- Form Xtream -->
        <form id="form-xtream" class="form-stack hidden">
          <div class="welcome-form-title">
            <h3>Ligar Conta Xtream Codes</h3>
            <p>O guia EPG XMLTV é configurado automaticamente.</p>
          </div>
          <div class="glass-field">
            <label for="xt-name">Nome do perfil</label>
            <input id="xt-name" type="text" placeholder="Ex.: Sala Principal" required />
          </div>
          <div class="glass-field">
            <label for="xt-server">URL do Servidor</label>
            <input id="xt-server" type="url" placeholder="http://servidor:8080" autocapitalize="off" autocorrect="off" spellcheck="false" required />
          </div>
          <div class="glass-field">
            <label for="xt-user">Utilizador</label>
            <input id="xt-user" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required />
          </div>
          <div class="glass-field">
            <label for="xt-pass">Palavra-passe</label>
            <div class="glass-pass-wrap">
              <input id="xt-pass" type="password" autocomplete="current-password" required />
              <button type="button" id="btn-toggle-xt-pass" class="glass-pass-eye" aria-label="Mostrar palavra-passe">
                ${EYE_SVG}
              </button>
            </div>
          </div>
          <button type="submit" class="pill-primary-btn welcome-submit-btn" data-focusable="true">
            Entrar na TV
          </button>
        </form>

        <!-- Form M3U (Link ou Ficheiro) -->
        <form id="form-m3u" class="form-stack hidden">
          <div class="welcome-form-title">
            <h3 id="m3u-form-heading">Importar Lista M3U</h3>
            <p id="m3u-form-sub">Apenas canais de TV em direto são importados.</p>
          </div>

          <div class="glass-field">
            <label for="m3u-name">Nome do perfil</label>
            <input id="m3u-name" type="text" placeholder="Ex.: Canais Portugal" required />
          </div>

          <div id="m3u-url-wrap" class="glass-field">
            <label for="m3u-url">Link da lista (.m3u / .m3u8)</label>
            <input id="m3u-url" type="url" placeholder="http://exemplo.com/lista.m3u" autocapitalize="off" autocorrect="off" spellcheck="false" />
          </div>

          <div id="m3u-file-wrap" class="glass-field hidden">
            <label>Ficheiro local (.m3u ou .m3u8)</label>
            <label for="m3u-file" class="file-dropzone" data-focusable="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
              <span id="m3u-file-label" class="dropzone-title">Tocar para escolher ficheiro</span>
              <span id="m3u-file-sub" class="dropzone-sub">Suporta .m3u e .m3u8</span>
              <input id="m3u-file" class="sr-only-input" type="file" accept=".m3u,.m3u8,text/plain,audio/x-mpegurl" />
            </label>
          </div>

          <div class="glass-field">
            <label for="m3u-epg">Guia EPG XMLTV (opcional)</label>
            <input id="m3u-epg" type="url" placeholder="http://exemplo.com/epg.xml" autocapitalize="off" autocorrect="off" spellcheck="false" />
          </div>

          <button type="submit" class="pill-primary-btn welcome-submit-btn" data-focusable="true">
            Importar e Abrir TV
          </button>
        </form>
      </div>
    </div>
  `;
}

function wireSourcePickerAndForms(scopeEl, ctx, { onDone, onStepChange } = {}) {
  const pickerEl = scopeEl.querySelector('#source-method-picker');
  const formWrapEl = scopeEl.querySelector('#source-contextual-form');
  const backBtn = scopeEl.querySelector('#btn-source-back');
  const formXtream = scopeEl.querySelector('#form-xtream');
  const formM3u = scopeEl.querySelector('#form-m3u');
  const urlWrap = scopeEl.querySelector('#m3u-url-wrap');
  const fileWrap = scopeEl.querySelector('#m3u-file-wrap');
  const m3uHeading = scopeEl.querySelector('#m3u-form-heading');
  const m3uSub = scopeEl.querySelector('#m3u-form-sub');
  const fileInputEl = scopeEl.querySelector('#m3u-file');
  const fileLabelEl = scopeEl.querySelector('#m3u-file-label');
  const fileSubEl = scopeEl.querySelector('#m3u-file-sub');
  const passInput = scopeEl.querySelector('#xt-pass');
  const togglePassBtn = scopeEl.querySelector('#btn-toggle-xt-pass');

  let selectedM3uMode = 'url';
  let inFormStep = false;

  function showPicker() {
    inFormStep = false;
    formWrapEl.classList.add('hidden');
    pickerEl.classList.remove('hidden');
    onStepChange?.(false);
    const firstCard = pickerEl.querySelector('[data-pick-method]');
    if (firstCard) firstCard.focus();
  }

  function openMethodForm(method) {
    inFormStep = true;
    pickerEl.classList.add('hidden');
    formWrapEl.classList.remove('hidden');
    onStepChange?.(true);

    if (method === 'xtream') {
      formXtream.classList.remove('hidden');
      formM3u.classList.add('hidden');
      const inp = formXtream.querySelector('input');
      if (inp) inp.focus();
    } else {
      selectedM3uMode = method === 'm3u_file' ? 'file' : 'url';
      formXtream.classList.add('hidden');
      formM3u.classList.remove('hidden');
      urlWrap.classList.toggle('hidden', selectedM3uMode === 'file');
      fileWrap.classList.toggle('hidden', selectedM3uMode !== 'file');
      m3uHeading.textContent = selectedM3uMode === 'file' ? 'Importar Ficheiro M3U' : 'Importar Lista M3U (Link)';
      m3uSub.textContent =
        selectedM3uMode === 'file'
          ? 'Seleciona um ficheiro .m3u ou .m3u8 guardado no dispositivo.'
          : 'Cola o endereço direto da tua lista IPTV.';
      const inp = formM3u.querySelector('input');
      if (inp) inp.focus();
    }
  }

  pickerEl.querySelectorAll('[data-pick-method]').forEach((btn) => {
    btn.addEventListener('click', () => openMethodForm(btn.dataset.pickMethod));
  });

  if (backBtn) {
    backBtn.addEventListener('click', showPicker);
  }

  if (togglePassBtn && passInput) {
    togglePassBtn.addEventListener('click', () => {
      const nextType = passInput.type === 'password' ? 'text' : 'password';
      passInput.type = nextType;
      togglePassBtn.classList.toggle('is-visible', nextType === 'text');
    });
  }

  fileInputEl.addEventListener('change', () => {
    const f = fileInputEl.files?.[0];
    if (f) {
      fileLabelEl.textContent = f.name;
      const mb = (f.size / (1024 * 1024)).toFixed(2);
      fileSubEl.textContent = `${mb} MB · Pronto a importar`;
    } else {
      fileLabelEl.textContent = 'Tocar para escolher ficheiro';
      fileSubEl.textContent = 'Suporta .m3u e .m3u8';
    }
  });

  formXtream.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = scopeEl.querySelector('#xt-name').value.trim();
    const serverUrl = scopeEl.querySelector('#xt-server').value.trim();
    const username = scopeEl.querySelector('#xt-user').value.trim();
    const password = scopeEl.querySelector('#xt-pass').value.trim();

    try {
      ctx.setLoading(true, {
        title: 'A ligar à conta',
        detail: 'A autenticar servidor Xtream...',
        percent: 15
      });

      const authInfo = await authenticateXtream(serverUrl, username, password);
      const profile = {
        id: createId('xt'),
        name,
        type: 'xtream',
        serverUrl: authInfo.serverUrl,
        username,
        password,
        epgUrl: authInfo.epgUrl,
        status: authInfo.status,
        expiresAt: authInfo.expiresAt,
        maxConnections: authInfo.maxConnections,
        preferences: { liveFormat: 'm3u8', epgShiftHours: 0 },
        createdAt: Date.now(),
        lastSync: null,
        epgLastSync: null,
        stats: null
      };

      await saveProfile(profile);
      const synced = await syncXtreamLiveCategories(profile, (p) => ctx.setLoading(true, p));

      ctx.setLoading(false);
      if (onDone) onDone();
      await ctx.openProfile(synced);
    } catch (err) {
      ctx.setLoading(false);
      ctx.toast(`Erro Xtream: ${err.message || err}`);
    }
  });

  formM3u.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = scopeEl.querySelector('#m3u-name').value.trim();
    const mode = selectedM3uMode;
    const m3uUrl = scopeEl.querySelector('#m3u-url').value.trim();
    const fileInput = scopeEl.querySelector('#m3u-file');
    const epgUrl = scopeEl.querySelector('#m3u-epg').value.trim();

    try {
      if (mode === 'url' && !m3uUrl) throw new Error('Indica o URL da lista M3U.');
      if (mode === 'file' && !fileInput.files?.[0]) throw new Error('Seleciona um ficheiro .m3u ou .m3u8.');

      const profile = {
        id: createId('m3u'),
        name,
        type: mode === 'url' ? 'm3u_url' : 'm3u_file',
        m3uUrl: mode === 'url' ? m3uUrl : '',
        fileName: mode === 'file' ? fileInput.files[0].name : '',
        epgUrl,
        status: 'Local',
        expiresAt: null,
        maxConnections: null,
        preferences: { epgShiftHours: 0 },
        createdAt: Date.now(),
        lastSync: null,
        epgLastSync: null,
        stats: null
      };

      await saveProfile(profile);

      const res =
        mode === 'url'
          ? await importM3uFromUrl(profile, (p) => ctx.setLoading(true, p))
          : await importM3uFromFile(profile, fileInput.files[0], (p) => ctx.setLoading(true, p));

      ctx.setLoading(false);
      if (onDone) onDone();
      ctx.toast(`${res.totalChannels.toLocaleString('pt-PT')} canais importados.`);
      await ctx.openProfile(res.profile);
    } catch (err) {
      ctx.setLoading(false);
      ctx.toast(`Erro M3U: ${err.message || err}`);
    }
  });

  return {
    isInFormStep: () => inFormStep,
    resetToPicker: showPicker
  };
}

export async function renderProfilesView(container, ctx) {
  let addModalEl = null;
  let onboardingCtrl = null;
  let modalCtrl = null;

  function closeAddModal() {
    if (!addModalEl || addModalEl.classList.contains('hidden')) return false;
    if (modalCtrl?.isInFormStep()) {
      modalCtrl.resetToPicker();
      return true;
    }
    addModalEl.classList.add('hidden');
    return true;
  }

  function handleBackStep() {
    if (closeAddModal()) return true;
    if (onboardingCtrl?.isInFormStep()) {
      onboardingCtrl.resetToPicker();
      return true;
    }
    return false;
  }

  async function render() {
    const profiles = await getProfiles();

    // Estado 1: Primeira utilização (0 listas) -> Ecrã de Boas-Vindas cinematográfico
    if (profiles.length === 0) {
      ctx.setAddSourceHandler(null);
      ctx.setHeaderContext('');
      container.innerHTML = `
        <section class="welcome-stage">
          <div class="welcome-shell">
            ${buildWelcomeBrandColumnHtml()}
            <div class="welcome-action-col" id="onboarding-flow-root">
              ${buildSourcePickerAndFormsHtml({ showBackButton: true })}
            </div>
          </div>
        </section>
      `;
      onboardingCtrl = wireSourcePickerAndForms(container.querySelector('#onboarding-flow-root'), ctx);
      const firstBtn = container.querySelector('[data-pick-method]');
      if (firstBtn) firstBtn.focus();
      return;
    }

    // Estado 2: Perfis Guardados -> Seletor estilo streaming + "+ Adicionar Lista"
    ctx.setHeaderContext('Listas');
    container.innerHTML = `
      <section class="profiles-hub">
        <div class="profiles-hub-head">
          <div>
            <h2>Quem vai ver TV?</h2>
            <p>Seleciona uma lista guardada ou adiciona uma nova fonte IPTV.</p>
          </div>
        </div>

        <div id="profiles-grid" class="profiles-selector-grid"></div>
      </section>

      <div id="add-source-modal" class="modal-scrim hidden" role="dialog" aria-modal="true">
        <div class="glass-modal welcome-add-modal">
          <div class="modal-header">
            <h3>Adicionar nova lista</h3>
            <button id="btn-close-add-modal" type="button" class="icon-glass-btn" data-focusable="true" aria-label="Fechar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </button>
          </div>
          <div id="modal-source-forms">${buildSourcePickerAndFormsHtml({ showBackButton: true })}</div>
        </div>
      </div>
    `;

    addModalEl = container.querySelector('#add-source-modal');
    container.querySelector('#btn-close-add-modal').addEventListener('click', () => {
      modalCtrl?.resetToPicker();
      addModalEl.classList.add('hidden');
    });

    modalCtrl = wireSourcePickerAndForms(container.querySelector('#modal-source-forms'), ctx, {
      onDone: () => {
        modalCtrl?.resetToPicker();
        addModalEl.classList.add('hidden');
      }
    });

    const openAddModal = () => {
      modalCtrl?.resetToPicker();
      addModalEl.classList.remove('hidden');
      const firstCard = addModalEl.querySelector('[data-pick-method]');
      if (firstCard) firstCard.focus();
    };

    ctx.setAddSourceHandler(openAddModal);

    const gridEl = container.querySelector('#profiles-grid');
    const profileCardsHtml = profiles
      .map((p, idx) => {
        const typeLabel = p.type === 'xtream' ? 'Xtream' : 'M3U';
        const cats = p.stats?.categories ?? 0;
        const chs = p.stats?.channels ?? 0;
        const metaParts = [];
        if (p.type === 'xtream') {
          if (cats) metaParts.push(`${cats} categorias`);
          if (p.expiresAt) metaParts.push(formatDate(p.expiresAt));
        } else if (chs) {
          metaParts.push(`${chs.toLocaleString('pt-PT')} canais`);
        }
        const accentCls = idx % 3 === 0 ? 'is-cobalt' : idx % 3 === 1 ? 'is-cyan' : 'is-emerald';

        return `
          <article class="profile-selector-card" data-id="${escapeHtml(p.id)}" tabindex="0" data-focus-group="true">
            <button type="button" class="profile-selector-main" data-action="open" data-focusable="true" data-group-default="true">
              <div class="profile-avatar-orb ${accentCls}">
                <span>${escapeHtml(getProfileInitials(p.name))}</span>
              </div>
              <div class="profile-selector-info">
                <div class="profile-selector-name-row">
                  <span class="profile-selector-name">${escapeHtml(p.name)}</span>
                  <span class="subtle-tag">${escapeHtml(typeLabel)}</span>
                </div>
                <div class="profile-selector-meta">${escapeHtml(metaParts.join(' · ') || 'TV em direto')}</div>
              </div>
            </button>

            <div class="profile-selector-actions">
              ${
                p.type !== 'm3u_file'
                  ? `<button type="button" class="icon-glass-btn" data-action="sync" data-focusable="true" title="Sincronizar">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
                      </svg>
                    </button>`
                  : ''
              }
              <button type="button" class="icon-glass-btn is-danger" data-action="delete" data-focusable="true" title="Eliminar">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>
                </svg>
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    const addTileHtml = `
      <button type="button" class="profile-add-tile" id="btn-grid-add-profile" data-focusable="true">
        <span class="profile-add-circle">${PLUS_SVG}</span>
        <span class="profile-add-title">Adicionar Lista</span>
        <span class="profile-add-sub">Xtream Codes ou M3U</span>
      </button>
    `;

    gridEl.innerHTML = profileCardsHtml + addTileHtml;
    gridEl.querySelector('#btn-grid-add-profile').addEventListener('click', openAddModal);

    gridEl.querySelectorAll('.profile-selector-card').forEach((card) => {
      const id = card.dataset.id;
      const profile = profiles.find((p) => p.id === id);

      card.querySelector('[data-action="open"]').addEventListener('click', () => {
        ctx.openProfile(profile);
      });

      const syncBtn = card.querySelector('[data-action="sync"]');
      if (syncBtn) {
        syncBtn.addEventListener('click', async () => {
          try {
            if (profile.type === 'xtream') {
              await syncXtreamLiveCategories(profile, (p) => ctx.setLoading(true, p));
            } else if (profile.type === 'm3u_url') {
              await importM3uFromUrl(profile, (p) => ctx.setLoading(true, p));
            }
            ctx.toast('Lista atualizada.');
            await render();
          } catch (err) {
            ctx.toast(`Erro: ${err.message || err}`);
          } finally {
            ctx.setLoading(false);
          }
        });
      }

      card.querySelector('[data-action="delete"]').addEventListener('click', async () => {
        const ok = await ctx.confirmAction({
          title: 'Eliminar lista',
          message: `Queres eliminar "${profile.name}" e todos os canais guardados localmente?`,
          okLabel: 'Eliminar'
        });
        if (!ok) return;
        await deleteProfile(profile.id);
        ctx.onProfileDeleted?.(profile.id);
        ctx.toast('Lista eliminada.');
        await render();
      });
    });

    const firstTarget = document.body.classList.contains('tv-layout')
      ? gridEl.querySelector('.profile-selector-card[data-focus-group="true"]') || gridEl.querySelector('#btn-grid-add-profile')
      : gridEl.querySelector('[data-action="open"]');
    if (firstTarget) firstTarget.focus();
  }

  await render();

  return {
    closeModal: handleBackStep,
    cleanup: () => {
      ctx.setAddSourceHandler(null);
    }
  };
}

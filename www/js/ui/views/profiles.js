/**
 * Ecrã de Perfis VORTA — Liquid Obsidian Glass
 * - Sem perfis: cartão centrado minimalista para ligar Xtream ou M3U
 * - Com perfis: galeria limpa de cartões em vidro + modal "+ Nova lista"
 * - Ao concluir a importação entra automaticamente nos canais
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

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSourceFormsHtml() {
  return `
    <div class="glass-tabs" role="tablist">
      <button type="button" class="glass-tab active" data-tab="xtream" data-focusable="true">Xtream Codes</button>
      <button type="button" class="glass-tab" data-tab="m3u" data-focusable="true">Lista M3U</button>
    </div>

    <form id="form-xtream" class="form-stack">
      <div class="glass-field">
        <label for="xt-name">Nome</label>
        <input id="xt-name" type="text" placeholder="Ex.: Sala" required />
      </div>
      <div class="glass-field">
        <label for="xt-server">Servidor</label>
        <input id="xt-server" type="url" placeholder="http://servidor:8080" required />
      </div>
      <div class="glass-field">
        <label for="xt-user">Utilizador</label>
        <input id="xt-user" type="text" autocomplete="username" required />
      </div>
      <div class="glass-field">
        <label for="xt-pass">Palavra-passe</label>
        <input id="xt-pass" type="password" autocomplete="current-password" required />
      </div>
      <button type="submit" class="pill-primary-btn" style="height:44px;margin-top:4px;" data-focusable="true">
        Entrar na TV
      </button>
    </form>

    <form id="form-m3u" class="form-stack hidden">
      <div class="glass-field">
        <label for="m3u-name">Nome</label>
        <input id="m3u-name" type="text" placeholder="Ex.: Canais PT" required />
      </div>

      <div class="glass-tabs m3u-mode-tabs" role="tablist">
        <button type="button" class="glass-tab active" data-m3u-mode="url" data-focusable="true">Link (URL)</button>
        <button type="button" class="glass-tab" data-m3u-mode="file" data-focusable="true">Ficheiro local</button>
      </div>

      <div id="m3u-url-wrap" class="glass-field">
        <label for="m3u-url">Link da lista</label>
        <input id="m3u-url" type="url" placeholder="http://exemplo.com/lista.m3u" />
      </div>

      <div id="m3u-file-wrap" class="glass-field hidden">
        <label>Ficheiro .m3u ou .m3u8</label>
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
        <label for="m3u-epg">EPG XMLTV (opcional)</label>
        <input id="m3u-epg" type="url" placeholder="http://exemplo.com/epg.xml" />
      </div>

      <button type="submit" class="pill-primary-btn" style="height:44px;margin-top:4px;" data-focusable="true">
        Importar e Abrir TV
      </button>
    </form>
  `;
}

function wireSourceForms(scopeEl, ctx, onDone) {
  const tabBtns = scopeEl.querySelectorAll('.glass-tab');
  const formXtream = scopeEl.querySelector('#form-xtream');
  const formM3u = scopeEl.querySelector('#form-m3u');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      formXtream.classList.toggle('hidden', tab !== 'xtream');
      formM3u.classList.toggle('hidden', tab !== 'm3u');
    });
  });

  const modeBtns = scopeEl.querySelectorAll('[data-m3u-mode]');
  const urlWrap = scopeEl.querySelector('#m3u-url-wrap');
  const fileWrap = scopeEl.querySelector('#m3u-file-wrap');
  const fileInputEl = scopeEl.querySelector('#m3u-file');
  const fileLabelEl = scopeEl.querySelector('#m3u-file-label');
  const fileSubEl = scopeEl.querySelector('#m3u-file-sub');
  let selectedM3uMode = 'url';

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedM3uMode = btn.dataset.m3uMode === 'file' ? 'file' : 'url';
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      urlWrap.classList.toggle('hidden', selectedM3uMode === 'file');
      fileWrap.classList.toggle('hidden', selectedM3uMode !== 'file');
    });
  });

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
}

export async function renderProfilesView(container, ctx) {
  let addModalEl = null;

  function closeAddModal() {
    if (!addModalEl || addModalEl.classList.contains('hidden')) return false;
    addModalEl.classList.add('hidden');
    return true;
  }

  async function render() {
    const profiles = await getProfiles();

    // Estado 1: Primeira utilização (sem listas) -> Onboarding limpo e centrado
    if (profiles.length === 0) {
      ctx.setAddSourceHandler(null);
      ctx.setHeaderContext('');
      container.innerHTML = `
        <section class="onboarding-wrap">
          <div class="onboarding-card">
            <div class="onboarding-brand">
              <img src="assets/vorta-logo.png" alt="VORTA" />
              <h1>VORTA</h1>
              <p>Adiciona a tua conta Xtream Codes ou lista M3U para começar.</p>
            </div>
            <div id="onboarding-forms">${buildSourceFormsHtml()}</div>
          </div>
        </section>
      `;
      wireSourceForms(container.querySelector('#onboarding-forms'), ctx);
      return;
    }

    // Estado 2: Galeria limpa de listas + Modal "+ Nova lista" no topo
    ctx.setHeaderContext('Listas');
    container.innerHTML = `
      <section class="profiles-stage">
        <div id="profiles-grid" class="profiles-grid"></div>
      </section>

      <div id="add-source-modal" class="modal-scrim hidden" role="dialog" aria-modal="true">
        <div class="glass-modal">
          <div class="modal-header">
            <h3>Nova lista de TV</h3>
            <button id="btn-close-add-modal" type="button" class="icon-glass-btn" data-focusable="true" aria-label="Fechar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </button>
          </div>
          <div id="modal-source-forms">${buildSourceFormsHtml()}</div>
        </div>
      </div>
    `;

    addModalEl = container.querySelector('#add-source-modal');
    container.querySelector('#btn-close-add-modal').addEventListener('click', closeAddModal);
    wireSourceForms(container.querySelector('#modal-source-forms'), ctx, closeAddModal);

    ctx.setAddSourceHandler(() => {
      addModalEl.classList.remove('hidden');
      const firstInput = addModalEl.querySelector('input');
      if (firstInput) firstInput.focus();
    });

    const gridEl = container.querySelector('#profiles-grid');
    gridEl.innerHTML = profiles
      .map((p) => {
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

        return `
          <article class="profile-glass-tile" data-id="${escapeHtml(p.id)}">
            <div class="profile-tile-top">
              <div>
                <div class="profile-tile-name">${escapeHtml(p.name)}</div>
                <div class="profile-tile-sub">${escapeHtml(metaParts.join(' · ') || 'TV em direto')}</div>
              </div>
              <span class="subtle-tag">${escapeHtml(typeLabel)}</span>
            </div>

            <div class="profile-tile-footer">
              <button type="button" class="pill-primary-btn" data-action="open" data-focusable="true">
                Abrir
              </button>
              <div class="profile-tile-tools">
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
            </div>
          </article>
        `;
      })
      .join('');

    gridEl.querySelectorAll('.profile-glass-tile').forEach((card) => {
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

    const firstOpen = gridEl.querySelector('[data-action="open"]');
    if (firstOpen) firstOpen.focus();
  }

  await render();

  return {
    closeModal: closeAddModal,
    cleanup: () => {
      ctx.setAddSourceHandler(null);
    }
  };
}

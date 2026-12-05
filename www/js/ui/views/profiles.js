/**
 * Ecrã de Gestão de Perfis (Xtream Codes + Listas M3U)
 */

import { deleteProfile, getProfiles, saveProfile } from '../../core/db.js';
import { authenticateXtream, syncXtreamCategories } from '../../providers/xtream-adapter.js';
import { importM3uFromFile, importM3uFromUrl } from '../../providers/m3u-importer.js';

function createId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatDate(ts) {
  if (!ts) return 'Sem limite / N/D';
  return new Date(ts).toLocaleDateString('pt-PT');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function renderProfilesView(container, ctx) {
  container.innerHTML = `
    <div class="grid-two">
      <section class="card">
        <div class="card-header">
          <h2>Perfis Guardados</h2>
          <span id="profiles-count" class="badge">0</span>
        </div>
        <div id="profiles-list" class="profile-list"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2>Adicionar Nova Fonte</h2>
        </div>

        <div class="tabs" role="tablist">
          <button type="button" class="tab-btn active" data-tab="xtream" data-focusable="true">Xtream Codes</button>
          <button type="button" class="tab-btn" data-tab="m3u" data-focusable="true">Lista M3U</button>
        </div>

        <form id="form-xtream" class="form-grid">
          <div class="field">
            <label for="xt-name">Nome do perfil</label>
            <input id="xt-name" type="text" placeholder="Ex.: Sala / Conta Principal" required />
          </div>
          <div class="field">
            <label for="xt-server">URL do servidor (com porta se aplicável)</label>
            <input id="xt-server" type="url" placeholder="http://servidor.exemplo:8080" required />
          </div>
          <div class="field">
            <label for="xt-user">Utilizador</label>
            <input id="xt-user" type="text" autocomplete="username" required />
          </div>
          <div class="field">
            <label for="xt-pass">Palavra-passe</label>
            <input id="xt-pass" type="password" autocomplete="current-password" required />
          </div>
          <button type="submit" data-focusable="true">Autenticar e Sincronizar</button>
        </form>

        <form id="form-m3u" class="form-grid hidden">
          <div class="field">
            <label for="m3u-name">Nome da lista</label>
            <input id="m3u-name" type="text" placeholder="Ex.: Lista M3U Portugal" required />
          </div>

          <div class="field">
            <label>Origem da lista</label>
            <div class="radio-row">
              <label class="radio-label">
                <input type="radio" name="m3u-mode" value="url" checked /> Link remoto (URL)
              </label>
              <label class="radio-label">
                <input type="radio" name="m3u-mode" value="file" /> Ficheiro local (.m3u / .m3u8)
              </label>
            </div>
          </div>

          <div id="m3u-url-wrap" class="field">
            <label for="m3u-url">Link da lista M3U</label>
            <input id="m3u-url" type="url" placeholder="http://exemplo.com/lista.m3u" />
          </div>

          <div id="m3u-file-wrap" class="field hidden">
            <label for="m3u-file">Selecionar ficheiro .m3u ou .m3u8</label>
            <input id="m3u-file" type="file" accept=".m3u,.m3u8,text/plain,audio/x-mpegurl" />
          </div>

          <div class="field">
            <label for="m3u-epg">Link EPG XMLTV (opcional)</label>
            <input id="m3u-epg" type="url" placeholder="http://exemplo.com/epg.xml" />
          </div>

          <button type="submit" data-focusable="true">Importar Lista M3U</button>
        </form>
      </section>
    </div>
  `;

  const tabBtns = container.querySelectorAll('.tab-btn');
  const formXtream = container.querySelector('#form-xtream');
  const formM3u = container.querySelector('#form-m3u');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      formXtream.classList.toggle('hidden', tab !== 'xtream');
      formM3u.classList.toggle('hidden', tab !== 'm3u');
    });
  });

  const modeRadios = container.querySelectorAll('input[name="m3u-mode"]');
  const urlWrap = container.querySelector('#m3u-url-wrap');
  const fileWrap = container.querySelector('#m3u-file-wrap');

  modeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      const isFile = radio.value === 'file' && radio.checked;
      urlWrap.classList.toggle('hidden', isFile);
      fileWrap.classList.toggle('hidden', !isFile);
    });
  });

  formXtream.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = container.querySelector('#xt-name').value.trim();
    const serverUrl = container.querySelector('#xt-server').value.trim();
    const username = container.querySelector('#xt-user').value.trim();
    const password = container.querySelector('#xt-pass').value.trim();

    try {
      ctx.setLoading(true, {
        title: 'Xtream Codes',
        detail: 'A validar credenciais no servidor...',
        percent: 10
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
        allowedFormats: authInfo.allowedFormats,
        preferences: { liveFormat: 'm3u8' },
        createdAt: Date.now(),
        lastSync: null,
        stats: null
      };

      await saveProfile(profile);
      await syncXtreamCategories(profile, (p) => ctx.setLoading(true, p));

      formXtream.reset();
      ctx.toast('Conta Xtream autenticada e categorias guardadas.');
      await paintList();
    } catch (err) {
      ctx.toast(`Erro Xtream: ${err.message || err}`);
    } finally {
      ctx.setLoading(false);
    }
  });

  formM3u.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = container.querySelector('#m3u-name').value.trim();
    const mode = container.querySelector('input[name="m3u-mode"]:checked').value;
    const m3uUrl = container.querySelector('#m3u-url').value.trim();
    const fileInput = container.querySelector('#m3u-file');
    const epgUrl = container.querySelector('#m3u-epg').value.trim();

    try {
      if (mode === 'url' && !m3uUrl) {
        throw new Error('Indica o URL da lista M3U.');
      }
      if (mode === 'file' && !fileInput.files?.[0]) {
        throw new Error('Seleciona um ficheiro .m3u ou .m3u8.');
      }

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
        preferences: {},
        createdAt: Date.now(),
        lastSync: null,
        stats: null
      };

      await saveProfile(profile);

      if (mode === 'url') {
        await importM3uFromUrl(profile, (p) => ctx.setLoading(true, p));
      } else {
        await importM3uFromFile(profile, fileInput.files[0], (p) => ctx.setLoading(true, p));
      }

      formM3u.reset();
      urlWrap.classList.remove('hidden');
      fileWrap.classList.add('hidden');
      ctx.toast('Lista M3U importada com sucesso.');
      await paintList();
    } catch (err) {
      ctx.toast(`Erro M3U: ${err.message || err}`);
    } finally {
      ctx.setLoading(false);
    }
  });

  async function paintList() {
    const listEl = container.querySelector('#profiles-list');
    const countEl = container.querySelector('#profiles-count');
    const profiles = await getProfiles();
    countEl.textContent = String(profiles.length);

    if (profiles.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          Ainda não existem perfis guardados. Adiciona uma conta Xtream Codes ou importa uma lista M3U ao lado.
        </div>
      `;
      return;
    }

    listEl.innerHTML = profiles
      .map((p) => {
        const typeLabel =
          p.type === 'xtream' ? 'Xtream Codes' : p.type === 'm3u_url' ? 'M3U (URL)' : 'M3U (Ficheiro)';
        const catLive = p.stats?.categories?.live ?? 0;
        const catMovie = p.stats?.categories?.movie ?? 0;
        const catSeries = p.stats?.categories?.series ?? 0;
        const totalItems =
          (p.stats?.items?.live ?? 0) + (p.stats?.items?.movie ?? 0) + (p.stats?.items?.series ?? 0);

        const summary =
          p.type === 'xtream'
            ? `Categorias: ${catLive} TV · ${catMovie} Filmes · ${catSeries} Séries`
            : `Importados: ${totalItems.toLocaleString('pt-PT')} itens (${catLive + catMovie + catSeries} grupos)`;

        return `
          <article class="profile-item" data-id="${escapeHtml(p.id)}">
            <div class="profile-head">
              <div>
                <div class="profile-title">${escapeHtml(p.name)}</div>
                <div class="muted" style="font-size:0.8rem;">${escapeHtml(summary)}</div>
              </div>
              <span class="badge ${p.type === 'xtream' ? 'badge-accent' : 'badge-success'}">
                ${escapeHtml(typeLabel)}
              </span>
            </div>

            <div class="profile-meta">
              ${p.type === 'xtream' ? `<span>Validade: ${escapeHtml(formatDate(p.expiresAt))}</span>` : ''}
              ${p.maxConnections ? `<span>Ligações máx.: ${p.maxConnections}</span>` : ''}
              <span>Última sincronização: ${p.lastSync ? new Date(p.lastSync).toLocaleString('pt-PT') : 'Nunca'}</span>
            </div>

            <div class="profile-actions">
              <button type="button" data-action="open" data-focusable="true">Abrir</button>
              ${
                p.type !== 'm3u_file'
                  ? '<button type="button" class="btn-secondary" data-action="sync" data-focusable="true">Sincronizar</button>'
                  : ''
              }
              <button type="button" class="btn-danger" data-action="delete" data-focusable="true">Eliminar</button>
            </div>
          </article>
        `;
      })
      .join('');

    listEl.querySelectorAll('.profile-item').forEach((card) => {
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
              await syncXtreamCategories(profile, (p) => ctx.setLoading(true, p));
            } else if (profile.type === 'm3u_url') {
              await importM3uFromUrl(profile, (p) => ctx.setLoading(true, p));
            }
            ctx.toast('Perfil sincronizado com sucesso.');
            await paintList();
          } catch (err) {
            ctx.toast(`Erro na sincronização: ${err.message || err}`);
          } finally {
            ctx.setLoading(false);
          }
        });
      }

      card.querySelector('[data-action="delete"]').addEventListener('click', async () => {
        if (!window.confirm(`Eliminar o perfil "${profile.name}" e todos os seus dados locais?`)) {
          return;
        }
        await deleteProfile(profile.id);
        ctx.toast('Perfil eliminado.');
        await paintList();
      });
    });

    const firstOpen = listEl.querySelector('[data-action="open"]');
    if (firstOpen) firstOpen.focus();
  }

  await paintList();
}

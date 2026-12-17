/**
 * Ecrã de Configuração Inicial, Perfis Guardados e Formulários (VORTA v2.36.0 — Configuração Inicial Guiada)
 */

import { deleteProfile, getProfiles, saveProfile } from '../../core/db.js';
import { escapeHtml } from '../../core/utils.js';
import { authenticateXtream, syncXtreamLiveCategories } from '../../providers/xtream-adapter.js';
import { importM3uFromFile, importM3uFromUrl } from '../../providers/m3u-importer.js';
import { buildOnboardingSportsPrefs, suggestLeaguesForTeams } from '../../providers/sports-matcher.js';
import {
  buildOnboardingDotsHtml,
  clearPendingOnboardingSports,
  readPendingOnboardingSports,
  renderOnboardingPickerStep,
  savePendingOnboardingSports
} from './onboarding.js';

function createId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatDate(isoStr) {
  if (!isoStr) return '';
  try {
    return new Date(isoStr).toLocaleDateString('pt-PT');
  } catch {
    return '';
  }
}

function getProfileInitial(name) {
  const clean = String(name || 'V').trim();
  return (clean[0] || 'V').toUpperCase();
}

function buildWelcomePickerHtml({ showBackToProfiles = false, isFirstRun = false } = {}) {
  return `
    <div class="screen welcome${isFirstRun ? ' is-guided-step' : ''}">
      ${isFirstRun ? buildOnboardingDotsHtml(3, 4) : ''}
      <div>
        ${
          showBackToProfiles
            ? `<button type="button" id="btn-welcome-back" class="btn-back" data-focusable="true" style="margin-bottom:16px">
                 <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Voltar aos perfis
               </button><br>`
            : isFirstRun
            ? `<button type="button" id="btn-welcome-back-ob" class="btn-back" data-focusable="true" style="margin-bottom:16px">
                 <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Competições
               </button><br>`
            : ''
        }
        <span class="brand">VORTA</span>
        <h1 class="title">Televisão em direto e futebol num só lugar.</h1>
        <p class="lead">Liga a tua lista para começar. Tudo fica guardado apenas no teu dispositivo.</p>
      </div>
      <section aria-labelledby="como">
        <h2 class="section-label" id="como">Como queres ligar a tua TV?</h2>
        <div class="methods">
          <button type="button" class="method is-recommended" data-pick-method="xtream" data-focusable="true">
            <span class="method-icon"><svg class="icon" aria-hidden="true"><use href="#i-server"/></svg></span>
            <span class="method-body">
              <span class="method-title">Xtream Codes</span>
              <span class="badge">Recomendado</span>
              <span class="method-desc">Servidor, utilizador e palavra-passe, com EPG automático.</span>
            </span>
            <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
          </button>

          <button type="button" class="method" data-pick-method="m3u_url" data-focusable="true">
            <span class="method-icon"><svg class="icon" aria-hidden="true"><use href="#i-link"/></svg></span>
            <span class="method-body">
              <span class="method-title">Link M3U</span>
              <span class="method-desc">Cola um URL .m3u ou .m3u8, com guia EPG opcional.</span>
            </span>
            <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
          </button>

          <button type="button" class="method" data-pick-method="m3u_file" data-focusable="true">
            <span class="method-icon"><svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg></span>
            <span class="method-body">
              <span class="method-title">Ficheiro local</span>
              <span class="method-desc">Importa do telemóvel, da memória interna ou de uma pen USB.</span>
            </span>
            <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
          </button>
        </div>
      </section>
    </div>
  `;
}

function buildXtreamFormHtml({ isFirstRun = false } = {}) {
  return `
    <div class="screen split${isFirstRun ? ' is-guided-step' : ''}">
      ${isFirstRun ? buildOnboardingDotsHtml(4, 4) : ''}
      <div class="split-aside">
        <button type="button" id="btn-source-back" class="btn-back" data-focusable="true">
          <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Voltar
        </button>
        <h1 class="title">Ligar conta Xtream Codes</h1>
        <p class="lead">Os dados ficam cifrados neste dispositivo. O guia EPG XMLTV é configurado automaticamente.</p>
        <p class="hint">OK para editar · Voltar para sair</p>
      </div>

      <form class="form split-main" id="form-xtream">
        <div class="field">
          <label for="xt-name">Nome do perfil</label>
          <div class="field-box">
            <input id="xt-name" name="xt-name" type="text" placeholder="Ex.: Sala Principal" required data-focusable="true" />
          </div>
        </div>
        <div class="field">
          <label for="xt-server">URL do servidor</label>
          <div class="field-box">
            <input id="xt-server" name="xt-server" type="url" placeholder="http://servidor:8080" autocapitalize="off" autocorrect="off" spellcheck="false" required data-focusable="true" />
          </div>
        </div>
        <div class="field">
          <label for="xt-user">Utilizador</label>
          <div class="field-box">
            <input id="xt-user" name="xt-user" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required data-focusable="true" />
          </div>
        </div>
        <div class="field">
          <label for="xt-pass">Palavra-passe</label>
          <div class="field-box">
            <input id="xt-pass" name="xt-pass" type="password" autocomplete="current-password" required data-focusable="true" />
            <button class="icon-btn" type="button" id="btn-toggle-xt-pass" aria-label="Mostrar palavra-passe" data-focusable="true">
              <svg class="icon" aria-hidden="true"><use href="#i-eye"/></svg>
            </button>
          </div>
        </div>
        <button class="btn btn-primary btn-block" type="submit" data-focusable="true">Ligar</button>
      </form>
    </div>
  `;
}

function buildM3uFormHtml(mode, { isFirstRun = false } = {}) {
  const isFile = mode === 'm3u_file';
  return `
    <div class="screen split${isFirstRun ? ' is-guided-step' : ''}">
      ${isFirstRun ? buildOnboardingDotsHtml(4, 4) : ''}
      <div class="split-aside">
        <button type="button" id="btn-source-back" class="btn-back" data-focusable="true">
          <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Voltar
        </button>
        <h1 class="title">${isFile ? 'Importar ficheiro local' : 'Importar lista M3U'}</h1>
        <p class="lead">${
          isFile
            ? 'Escolhe um ficheiro .m3u ou .m3u8 da memória interna ou de uma pen USB.'
            : 'A lista é lida e guardada neste dispositivo.'
        }</p>
        <p class="hint">OK para editar · Voltar para sair</p>
      </div>

      <form class="form split-main" id="form-m3u">
        <div class="field">
          <label for="m3u-name">Nome do perfil</label>
          <div class="field-box">
            <input id="m3u-name" name="m3u-name" type="text" placeholder="Ex.: Canais Portugal" required data-focusable="true" />
          </div>
        </div>

        ${
          isFile
            ? `
            <div class="field">
              <span class="field-label" id="dz-l">Ficheiro local (.m3u ou .m3u8)</span>
              <label class="dropzone" for="m3u-file" tabindex="0" data-focusable="true">
                <svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg>
                <span class="dropzone-title" id="m3u-file-label">Tocar para escolher ficheiro</span>
                <span class="dropzone-sub" id="m3u-file-sub">Suporta .m3u e .m3u8</span>
                <input class="sr-only" id="m3u-file" type="file" accept=".m3u,.m3u8,text/plain,audio/x-mpegurl" aria-labelledby="dz-l" />
              </label>
            </div>
          `
            : `
            <div class="field">
              <label for="m3u-url">Link da lista (.m3u / .m3u8)</label>
              <div class="field-box">
                <input id="m3u-url" name="m3u-url" type="url" placeholder="http://exemplo.com/lista.m3u" autocapitalize="off" autocorrect="off" spellcheck="false" required data-focusable="true" />
              </div>
            </div>
          `
        }

        <div class="field">
          <label for="m3u-epg">URL do guia EPG (opcional)</label>
          <div class="field-box">
            <input id="m3u-epg" name="m3u-epg" type="url" placeholder="http://exemplo.com/guia.xml" autocapitalize="off" autocorrect="off" spellcheck="false" data-focusable="true" />
          </div>
        </div>

        <button class="btn btn-primary btn-block" type="submit" data-focusable="true">Importar</button>
      </form>
    </div>
  `;
}

export async function renderProfilesView(container, ctx) {
  let step = 'list';
  let cachedProfiles = [];
  const pendingSaved = readPendingOnboardingSports();
  const onboardingTeams = new Set(pendingSaved?.teams || []);
  const onboardingLeagues = new Set(pendingSaved?.leagues || []);
  let leaguesInitializedFromTeams = Boolean(pendingSaved?.leagues?.length);
  let activeOnboardingHandle = null;

  function cleanupOnboardingStep() {
    if (activeOnboardingHandle?.cleanup) activeOnboardingHandle.cleanup();
    activeOnboardingHandle = null;
  }

  function getOnboardingSportsForNewProfile() {
    return buildOnboardingSportsPrefs({
      teams: Array.from(onboardingTeams),
      leagues: Array.from(onboardingLeagues)
    });
  }

  function persistOnboardingDraft() {
    savePendingOnboardingSports(getOnboardingSportsForNewProfile());
  }

  function paintOnboardingClubs() {
    cleanupOnboardingStep();
    step = 'onboarding_clubs';
    activeOnboardingHandle = renderOnboardingPickerStep(container, {
      mode: 'clubs',
      stepNumber: 1,
      totalSteps: 4,
      selectedTeams: onboardingTeams,
      selectedLeagues: onboardingLeagues,
      showBack: false,
      skipLabel: 'Saltar',
      ctaLabel: 'Continuar',
      onSkip: () => {
        persistOnboardingDraft();
        paintMethodPicker();
      },
      onContinue: () => {
        if (!leaguesInitializedFromTeams || onboardingLeagues.size === 0) {
          onboardingLeagues.clear();
          suggestLeaguesForTeams(Array.from(onboardingTeams)).forEach((lid) => onboardingLeagues.add(lid));
          leaguesInitializedFromTeams = true;
        } else {
          suggestLeaguesForTeams(Array.from(onboardingTeams)).forEach((lid) => onboardingLeagues.add(lid));
        }
        persistOnboardingDraft();
        paintOnboardingLeagues();
      }
    });
  }

  function paintOnboardingLeagues() {
    cleanupOnboardingStep();
    step = 'onboarding_leagues';
    activeOnboardingHandle = renderOnboardingPickerStep(container, {
      mode: 'leagues',
      stepNumber: 2,
      totalSteps: 4,
      selectedTeams: onboardingTeams,
      selectedLeagues: onboardingLeagues,
      showBack: true,
      skipLabel: 'Saltar',
      ctaLabel: 'Continuar',
      onBack: paintOnboardingClubs,
      onSkip: () => {
        persistOnboardingDraft();
        paintMethodPicker();
      },
      onContinue: () => {
        persistOnboardingDraft();
        paintMethodPicker();
      }
    });
  }

  function paintMethodPicker() {
    cleanupOnboardingStep();
    const hasProfiles = cachedProfiles.length > 0;
    const isFirstRun = !hasProfiles;
    step = 'picker';
    container.innerHTML = buildWelcomePickerHtml({
      showBackToProfiles: hasProfiles,
      isFirstRun
    });

    const backBtn = container.querySelector('#btn-welcome-back');
    if (backBtn) {
      backBtn.addEventListener('click', () => paintProfilesList());
    }
    const backObBtn = container.querySelector('#btn-welcome-back-ob');
    if (backObBtn) {
      backObBtn.addEventListener('click', () => paintOnboardingLeagues());
    }

    container.querySelectorAll('[data-pick-method]').forEach((btn) => {
      btn.addEventListener('click', () => paintForm(btn.dataset.pickMethod));
    });

    const firstBtn = container.querySelector('[data-pick-method]');
    if (firstBtn) firstBtn.focus({ preventScroll: true });
  }

  function paintForm(method) {
    step = method;
    const isFirstRun = cachedProfiles.length === 0;
    container.innerHTML = method === 'xtream' ? buildXtreamFormHtml({ isFirstRun }) : buildM3uFormHtml(method, { isFirstRun });

    const backBtn = container.querySelector('#btn-source-back');
    if (backBtn) {
      backBtn.addEventListener('click', () => paintMethodPicker());
    }

    if (method === 'xtream') {
      const formXtream = container.querySelector('#form-xtream');
      const passInput = container.querySelector('#xt-pass');
      const togglePassBtn = container.querySelector('#btn-toggle-xt-pass');

      if (togglePassBtn && passInput) {
        togglePassBtn.addEventListener('click', () => {
          const nextType = passInput.type === 'password' ? 'text' : 'password';
          passInput.type = nextType;
          togglePassBtn.classList.toggle('is-visible', nextType === 'text');
        });
      }

      formXtream.addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = container.querySelector('#xt-name').value.trim();
        const serverUrl = container.querySelector('#xt-server').value.trim();
        const username = container.querySelector('#xt-user').value.trim();
        const password = container.querySelector('#xt-pass').value.trim();

        if (!name || !serverUrl || !username || !password) {
          ctx.toast('Preenche todos os campos obrigatórios.');
          return;
        }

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
            preferences: cachedProfiles.length === 0 ? { liveFormat: 'm3u8', epgShiftHours: 0, sports: getOnboardingSportsForNewProfile() } : { liveFormat: 'm3u8', epgShiftHours: 0 },
            createdAt: Date.now(),
            lastSync: null,
            epgLastSync: null,
            stats: null
          };

          await saveProfile(profile);
          const synced = await syncXtreamLiveCategories(profile, (p) => ctx.setLoading(true, p));

          clearPendingOnboardingSports();
          ctx.setLoading(false);
          await ctx.openProfile(synced);
        } catch (err) {
          ctx.setLoading(false);
          ctx.toast(`Erro Xtream: ${err.message || err}`);
        }
      });

      container.querySelector('#xt-name')?.focus({ preventScroll: true });
      return;
    }

    const formM3u = container.querySelector('#form-m3u');
    const isFile = method === 'm3u_file';
    const fileInputEl = container.querySelector('#m3u-file');
    const fileLabelEl = container.querySelector('#m3u-file-label');
    const fileSubEl = container.querySelector('#m3u-file-sub');

    if (fileInputEl && fileLabelEl && fileSubEl) {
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
    }

    formM3u.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = container.querySelector('#m3u-name').value.trim();
      const m3uUrl = isFile ? '' : container.querySelector('#m3u-url').value.trim();
      const epgUrl = container.querySelector('#m3u-epg').value.trim();
      const pickedFile = isFile ? fileInputEl?.files?.[0] : null;

      try {
        if (!name) throw new Error('Indica um nome para o perfil.');
        if (!isFile && !m3uUrl) throw new Error('Indica o URL da lista M3U.');
        if (isFile && !pickedFile) throw new Error('Seleciona um ficheiro .m3u ou .m3u8.');

        const profile = {
          id: createId('m3u'),
          name,
          type: isFile ? 'm3u_file' : 'm3u_url',
          m3uUrl,
          fileName: pickedFile ? pickedFile.name : '',
          epgUrl,
          status: 'Local',
          expiresAt: null,
          maxConnections: null,
          preferences: cachedProfiles.length === 0 ? { epgShiftHours: 0, sports: getOnboardingSportsForNewProfile() } : { epgShiftHours: 0 },
          createdAt: Date.now(),
          lastSync: null,
          epgLastSync: null,
          stats: null
        };

        await saveProfile(profile);

        const res = isFile
          ? await importM3uFromFile(profile, pickedFile, (p) => ctx.setLoading(true, p))
          : await importM3uFromUrl(profile, (p) => ctx.setLoading(true, p));

        clearPendingOnboardingSports();
        ctx.setLoading(false);
        ctx.toast(`${res.totalChannels.toLocaleString('pt-PT')} canais importados.`);
        await ctx.openProfile(res.profile);
      } catch (err) {
        ctx.setLoading(false);
        ctx.toast(`Erro M3U: ${err.message || err}`);
      }
    });

    container.querySelector('#m3u-name')?.focus({ preventScroll: true });
  }

  function paintProfilesList() {
    cleanupOnboardingStep();
    step = 'list';
    const canReturnToTv = Boolean(ctx.hasLastProfile?.());

    const cardsHtml = cachedProfiles
      .map((p) => {
        const typeLabel = p.type === 'xtream' ? 'Xtream Codes' : p.type === 'm3u_url' ? 'Link M3U' : 'Ficheiro M3U';
        const cats = p.stats?.categories ?? 0;
        const chs = p.stats?.channels ?? 0;
        const metaParts = [typeLabel];
        if (p.type === 'xtream') {
          if (cats) metaParts.push(`${cats} categorias`);
          if (p.expiresAt) metaParts.push(formatDate(p.expiresAt));
        } else if (chs) {
          metaParts.push(`${chs.toLocaleString('pt-PT')} canais`);
        }

        return `
          <article class="profile-item-card" data-id="${escapeHtml(p.id)}" tabindex="0" data-focus-group="true">
            <button type="button" class="profile-item-main" data-action="open" data-focusable="true" data-group-default="true">
              <span class="avatar" aria-hidden="true">${escapeHtml(getProfileInitial(p.name))}</span>
              <span class="account-meta">
                <span class="account-name" style="display:block">${escapeHtml(p.name)}</span>
                <span class="account-sub" style="display:block">${escapeHtml(metaParts.join(' · '))}</span>
              </span>
            </button>

            <div class="profile-item-actions">
              ${
                p.type !== 'm3u_file'
                  ? `<button type="button" class="icon-btn" data-action="sync" data-focusable="true" aria-label="Sincronizar" title="Sincronizar">
                       <svg class="icon" aria-hidden="true"><use href="#i-sync"/></svg>
                     </button>`
                  : ''
              }
              <button type="button" class="icon-btn is-danger" data-action="delete" data-focusable="true" aria-label="Eliminar" title="Eliminar">
                <svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="screen split">
        <div class="split-aside">
          ${
            canReturnToTv
              ? `<button type="button" id="btn-profiles-back-tv" class="btn-back" data-focusable="true">
                   <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>Voltar à TV
                 </button>`
              : `<span class="brand">VORTA</span>`
          }
          <h1 class="title">Perfis</h1>
          <p class="lead">Seleciona uma lista guardada ou adiciona uma nova fonte IPTV.</p>
          <div style="margin-top:24px">
            <button type="button" class="btn btn-primary btn-block" id="btn-grid-add-profile" data-focusable="true">
              Adicionar lista
            </button>
          </div>
          <p class="hint">OK para abrir · Voltar para sair</p>
        </div>

        <section class="split-main" aria-labelledby="saved-lists-h">
          <h2 class="section-label" id="saved-lists-h">Listas guardadas</h2>
          <div id="profiles-grid" class="profiles-list">${cardsHtml}</div>
        </section>
      </div>
    `;

    container.querySelector('#btn-profiles-back-tv')?.addEventListener('click', () => {
      ctx.returnToLastProfile?.();
    });

    container.querySelector('#btn-grid-add-profile').addEventListener('click', () => {
      paintMethodPicker();
    });

    container.querySelectorAll('.profile-item-card').forEach((card) => {
      const id = card.dataset.id;
      const profile = cachedProfiles.find((p) => p.id === id);
      if (!profile) return;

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
      ? container.querySelector('.profile-item-card[data-focus-group="true"]') || container.querySelector('#btn-grid-add-profile')
      : container.querySelector('[data-action="open"]');
    if (firstTarget) firstTarget.focus({ preventScroll: true });
  }

  function handleBackStep() {
    if (step === 'xtream' || step === 'm3u_url' || step === 'm3u_file') {
      paintMethodPicker();
      return true;
    }
    if (step === 'picker') {
      if (cachedProfiles.length > 0) {
        paintProfilesList();
      } else {
        paintOnboardingLeagues();
      }
      return true;
    }
    if (step === 'onboarding_leagues') {
      paintOnboardingClubs();
      return true;
    }
    return false;
  }

  async function render() {
    cachedProfiles = await getProfiles();
    ctx.setHeaderContext('');
    if (cachedProfiles.length === 0) {
      paintOnboardingClubs();
    } else {
      paintProfilesList();
    }
  }

  await render();

  return {
    closeModal: handleBackStep,
    cleanup: () => cleanupOnboardingStep()
  };
}

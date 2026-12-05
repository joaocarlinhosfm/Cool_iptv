/**
 * Ponto de entrada VORTA — Liquid Obsidian Glass (v1.7)
 * - Entra automaticamente no ecrã principal "Início" do último perfil usado
 * - Navegação unificada Início / Jogos / Canais (topo na TV, dock inferior no telemóvel)
 */

import { getProfiles, openDatabase } from './core/db.js';
import { focusManager } from './core/focus.js';
import { PlayerOverlay } from './ui/player-overlay.js';
import { renderProfilesView } from './ui/views/profiles.js';
import { renderWorkspaceView } from './ui/views/workspace.js';
import { createSportsPrefsModal } from './ui/views/matches.js';

const LAST_PROFILE_KEY = 'vorta_last_profile_id';

const viewEl = document.getElementById('app-view');
const sidebarToggleBtn = document.getElementById('btn-sidebar-toggle');
const headerDivider = document.getElementById('header-divider');
const headerContext = document.getElementById('header-context');
const headerNavPills = document.getElementById('header-nav-pills');
const mobileBottomDock = document.getElementById('mobile-bottom-dock');
const dockGamesDot = document.getElementById('dock-games-dot');
const searchWrap = document.getElementById('header-search-wrap');
const searchInput = document.getElementById('ws-search');
const glassHeader = document.querySelector('.glass-header');
const btnSearchToggle = document.getElementById('btn-search-toggle');
const btnSearchClose = document.getElementById('btn-search-close');
const btnSettings = document.getElementById('btn-ws-settings');
const btnNavProfiles = document.getElementById('btn-nav-profiles');
const btnBackTv = document.getElementById('btn-back-tv');
const btnOpenAddSource = document.getElementById('btn-open-add-source');

const overlayEl = document.getElementById('loading-overlay');
const loadingTitleEl = document.getElementById('loading-title');
const loadingDetailEl = document.getElementById('loading-detail');
const loadingBarEl = document.getElementById('loading-bar');
const loadingPctEl = document.getElementById('loading-percent');
const toastEl = document.getElementById('toast');

const settingsModal = document.getElementById('settings-modal');
const sportsModal = createSportsPrefsModal(document.getElementById('sports-modal'));
const btnSettingsClose = document.getElementById('btn-settings-close');
const setEpgUrl = document.getElementById('set-epg-url');
const btnShiftDec = document.getElementById('btn-shift-dec');
const btnShiftInc = document.getElementById('btn-shift-inc');
const setEpgShiftLabel = document.getElementById('set-epg-shift-label');
const setFormatWrap = document.getElementById('set-format-wrap');
const setFormatSegment = document.getElementById('set-format-segment');
const confirmModal = document.getElementById('confirm-modal');
const confirmTitleEl = document.getElementById('confirm-title');
const confirmMsgEl = document.getElementById('confirm-message');
const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
const btnConfirmOk = document.getElementById('btn-confirm-ok');
const btnSettingsSyncEpg = document.getElementById('btn-settings-sync-epg');
const btnSettingsSave = document.getElementById('btn-settings-save');

let currentView = 'profiles';
let lastActiveProfile = null;
let viewController = null;
let workspaceHandlers = null;
let addSourceHandler = null;
let settingsCallbacks = null;
let settingsProfileRef = null;
let searchDebounce = null;
let toastTimer = null;
let lastBackPressTs = 0;
let draftEpgShift = 0;
let draftLiveFormat = 'm3u8';
let confirmResolver = null;

function toast(message, durationMs = 2800) {
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, durationMs);
}

function setLoading(visible, { title = 'A processar...', detail = '', percent = 0 } = {}) {
  overlayEl.classList.toggle('hidden', !visible);
  if (visible) {
    loadingTitleEl.textContent = title;
    loadingDetailEl.textContent = detail;
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    loadingBarEl.style.width = `${clamped}%`;
    loadingPctEl.textContent = `${clamped}%`;
  }
}

function saveLastProfileId(id) {
  try {
    if (id) localStorage.setItem(LAST_PROFILE_KEY, id);
    else localStorage.removeItem(LAST_PROFILE_KEY);
  } catch {}
}

function getLastProfileId() {
  try {
    return localStorage.getItem(LAST_PROFILE_KEY) || '';
  } catch {
    return '';
  }
}

function closeSettingsModal() {
  if (settingsModal.classList.contains('hidden')) return false;
  settingsModal.classList.add('hidden');
  settingsCallbacks = null;
  settingsProfileRef = null;
  return true;
}


function paintSettingsControls() {
  setEpgShiftLabel.textContent =
    draftEpgShift === 0
      ? 'Automático (0h)'
      : draftEpgShift > 0
      ? `+${draftEpgShift} hora${draftEpgShift > 1 ? 's' : ''}`
      : `${draftEpgShift} hora${draftEpgShift < -1 ? 's' : ''}`;
  setFormatSegment.querySelectorAll('[data-fmt]').forEach((b) => {
    b.classList.toggle('active', b.dataset.fmt === draftLiveFormat);
  });
}

btnShiftDec.addEventListener('click', () => {
  draftEpgShift = Math.max(-6, draftEpgShift - 1);
  paintSettingsControls();
});

btnShiftInc.addEventListener('click', () => {
  draftEpgShift = Math.min(6, draftEpgShift + 1);
  paintSettingsControls();
});

setFormatSegment.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-fmt]');
  if (!btn) return;
  draftLiveFormat = btn.dataset.fmt === 'ts' ? 'ts' : 'm3u8';
  paintSettingsControls();
});

function closeConfirmModal(answer = false) {
  if (confirmModal.classList.contains('hidden')) return false;
  confirmModal.classList.add('hidden');
  const res = confirmResolver;
  confirmResolver = null;
  if (res) res(answer);
  return true;
}

btnConfirmCancel.addEventListener('click', () => closeConfirmModal(false));
btnConfirmOk.addEventListener('click', () => closeConfirmModal(true));

function confirmAction({ title = 'Confirmar', message = '', okLabel = 'Eliminar' } = {}) {
  return new Promise((resolve) => {
    confirmResolver = resolve;
    confirmTitleEl.textContent = title;
    confirmMsgEl.textContent = message;
    btnConfirmOk.textContent = okLabel;
    confirmModal.classList.remove('hidden');
    btnConfirmCancel.focus();
  });
}

function setMobileSearchOpen(open) {
  glassHeader.classList.toggle('search-expanded', open);
  if (open) {
    setTimeout(() => searchInput.focus(), 40);
  } else if (searchInput.value) {
    searchInput.value = '';
    workspaceHandlers?.onSearch?.('');
  }
}

btnSearchToggle.addEventListener('click', () => setMobileSearchOpen(true));
btnSearchClose.addEventListener('click', () => setMobileSearchOpen(false));

function buildUpdatedProfileFromModal() {
  if (!settingsProfileRef) return null;
  const prefs = {
    ...(settingsProfileRef.preferences || {}),
    epgShiftHours: draftEpgShift
  };
  if (settingsProfileRef.type === 'xtream') {
    prefs.liveFormat = draftLiveFormat;
  }
  return {
    ...settingsProfileRef,
    epgUrl: setEpgUrl.value.trim(),
    preferences: prefs
  };
}

btnSettingsClose.addEventListener('click', closeSettingsModal);

btnSettingsSave.addEventListener('click', async () => {
  const updated = buildUpdatedProfileFromModal();
  const cb = settingsCallbacks?.onSave;
  closeSettingsModal();
  if (updated) {
    lastActiveProfile = updated;
    if (cb) await cb(updated);
  }
});

btnSettingsSyncEpg.addEventListener('click', async () => {
  const updated = buildUpdatedProfileFromModal();
  const cb = settingsCallbacks?.onSyncEpg;
  closeSettingsModal();
  if (updated) {
    lastActiveProfile = updated;
    if (cb) await cb(updated);
  }
});

sidebarToggleBtn.addEventListener('click', () => workspaceHandlers?.onToggleSidebar?.());
btnSettings.addEventListener('click', () => workspaceHandlers?.onOpenSettings?.());

// Navegação unificada Início / Jogos / Canais (topo + dock móvel)
function handleNavClick(event) {
  const btn = event.target.closest('[data-nav-tab]');
  if (!btn) return;
  const tab = btn.dataset.navTab;
  if (searchInput.value) searchInput.value = '';
  workspaceHandlers?.onSelectTab?.(tab);
}
headerNavPills.addEventListener('click', handleNavClick);
mobileBottomDock.addEventListener('click', handleNavClick);

searchInput.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    workspaceHandlers?.onSearch?.(searchInput.value);
  }, 180);
});

btnNavProfiles.addEventListener('click', () => appContext.openProfiles());
btnBackTv.addEventListener('click', () => {
  if (lastActiveProfile) appContext.openProfile(lastActiveProfile);
});
btnOpenAddSource.addEventListener('click', () => addSourceHandler?.());

const appContext = {
  toast,
  setLoading,
  player: null,
  confirmAction,
  isModalOpen: () =>
    !confirmModal.classList.contains('hidden') ||
    !settingsModal.classList.contains('hidden') ||
    sportsModal.isOpen() ||
    Boolean(document.querySelector('#add-source-modal:not(.hidden)')),

  setHeaderContext: (label) => {
    const hasLabel = Boolean(label);
    headerDivider.classList.toggle('hidden', !hasLabel);
    headerContext.classList.toggle('hidden', !hasLabel);
    headerContext.textContent = label || '';
  },

  setActiveNavTab: (tab) => {
    headerNavPills.querySelectorAll('[data-nav-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.navTab === tab);
    });
    mobileBottomDock.querySelectorAll('[data-nav-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.navTab === tab);
    });
    // Mostrar botão de categorias (☰) apenas quando o separador Canais está ativo
    sidebarToggleBtn.classList.toggle('hidden', tab !== 'channels');
  },

  setLiveGamesIndicator: (hasLive) => {
    dockGamesDot.classList.toggle('hidden', !hasLive);
  },

  setEpgActive: () => {},
  setEpgSyncing: (syncing) => {
    btnSettings.classList.toggle('is-syncing', Boolean(syncing));
  },

  openSportsPrefs: (currentPrefs, onSave) => {
    sportsModal.open(currentPrefs, onSave);
  },

  setAddSourceHandler: (fn) => {
    addSourceHandler = fn;
    btnOpenAddSource.classList.toggle('hidden', !fn);
  },

  bindWorkspaceHeader: (handlers) => {
    workspaceHandlers = handlers;
    searchInput.value = '';
    headerNavPills.classList.remove('hidden');
    mobileBottomDock.classList.remove('hidden');
    document.body.classList.add('has-bottom-dock');
    btnSearchToggle.classList.remove('hidden');
    searchWrap.classList.remove('hidden');
    btnSettings.classList.remove('hidden');
    btnNavProfiles.classList.remove('hidden');
    btnBackTv.classList.add('hidden');
    btnOpenAddSource.classList.add('hidden');
    appContext.setEpgActive(handlers.epgActive);
    appContext.setActiveNavTab(handlers.initialTab || 'home');
  },

  unbindWorkspaceHeader: () => {
    workspaceHandlers = null;
    sidebarToggleBtn.classList.add('hidden');
    headerNavPills.classList.add('hidden');
    mobileBottomDock.classList.add('hidden');
    document.body.classList.remove('has-bottom-dock');
    dockGamesDot.classList.add('hidden');
    glassHeader.classList.remove('search-expanded');
    btnSearchToggle.classList.add('hidden');
    searchWrap.classList.add('hidden');
    btnSettings.classList.add('hidden');
    btnNavProfiles.classList.add('hidden');
  },

  onProfileDeleted: (deletedId) => {
    if (getLastProfileId() === deletedId) {
      saveLastProfileId(null);
    }
    if (lastActiveProfile && lastActiveProfile.id === deletedId) {
      lastActiveProfile = null;
      btnBackTv.classList.add('hidden');
    }
  },

  openProfileSettings: (profile, callbacks) => {
    settingsProfileRef = profile;
    settingsCallbacks = callbacks;
    setEpgUrl.value = profile.epgUrl || '';
    draftEpgShift = Number(profile.preferences?.epgShiftHours ?? 0) || 0;
    const isXtream = profile.type === 'xtream';
    setFormatWrap.classList.toggle('hidden', !isXtream);
    draftLiveFormat = profile.preferences?.liveFormat === 'ts' ? 'ts' : 'm3u8';
    paintSettingsControls();
    settingsModal.classList.remove('hidden');
    btnSettingsSave.focus();
  },

  openProfile: async (profile) => {
    if (viewController?.cleanup) viewController.cleanup();
    viewController = null;

    currentView = 'workspace';
    lastActiveProfile = profile;
    saveLastProfileId(profile.id);
    viewController = await renderWorkspaceView(viewEl, profile, appContext);
  },

  openProfiles: async () => {
    closeSettingsModal();
    sportsModal.close();
    if (appContext.player?.isOpen) appContext.player.close();
    if (viewController?.cleanup) viewController.cleanup();
    viewController = null;

    currentView = 'profiles';
    appContext.unbindWorkspaceHeader();
    btnBackTv.classList.toggle('hidden', !lastActiveProfile);

    viewController = await renderProfilesView(viewEl, appContext);
  }
};

async function bootstrap() {
  focusManager.init();
  appContext.player = new PlayerOverlay(appContext);

  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === 'function') {
    capApp.addListener('backButton', () => {
      if (closeConfirmModal(false)) return;
      if (glassHeader.classList.contains('search-expanded')) { setMobileSearchOpen(false); return; }
      if (sportsModal.close()) return;
      if (closeSettingsModal()) return;
      if (viewController?.closeModal && viewController.closeModal()) return;
      if (appContext.player.handleBackAction()) return;

      if (currentView === 'profiles') {
        if (lastActiveProfile) {
          appContext.openProfile(lastActiveProfile);
        } else {
          capApp.exitApp();
        }
        return;
      }

      if (viewController?.isSidebarOpenMobile && viewController.isSidebarOpenMobile()) {
        viewController.closeSidebar();
        return;
      }

      // Se estiver em Jogos ou Canais, Voltar regressa primeiro ao Início
      if (viewController?.getActiveTab && viewController.getActiveTab() !== 'home') {
        viewController.selectTab('home');
        return;
      }

      const now = Date.now();
      if (now - lastBackPressTs < 2000) {
        capApp.exitApp();
      } else {
        lastBackPressTs = now;
        toast('Prime Voltar novamente para sair', 2000);
      }
    });
  }

  try {
    await openDatabase();
    const profiles = await getProfiles();

    if (profiles.length > 0) {
      const savedId = getLastProfileId();
      const target = profiles.find((p) => p.id === savedId) || profiles[0];
      await appContext.openProfile(target);
    } else {
      await appContext.openProfiles();
    }
  } catch (err) {
    viewEl.innerHTML = `<div class="empty-state">Erro ao iniciar base de dados: ${err.message}</div>`;
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);

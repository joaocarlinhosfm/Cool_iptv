/**
 * Ponto de entrada VORTA — 100% TV em Direto
 */

import { openDatabase } from './core/db.js';
import { focusManager } from './core/focus.js';
import { PlayerOverlay } from './ui/player-overlay.js';
import { renderProfilesView } from './ui/views/profiles.js';
import { renderWorkspaceView } from './ui/views/workspace.js';

const viewEl = document.getElementById('app-view');
const sidebarToggleBtn = document.getElementById('btn-sidebar-toggle');
const backBtn = document.getElementById('btn-nav-back');
const activePill = document.getElementById('active-profile-pill');
const epgPill = document.getElementById('epg-status-pill');

const overlayEl = document.getElementById('loading-overlay');
const loadingTitleEl = document.getElementById('loading-title');
const loadingDetailEl = document.getElementById('loading-detail');
const loadingBarEl = document.getElementById('loading-bar');
const loadingPctEl = document.getElementById('loading-percent');
const toastEl = document.getElementById('toast');

const settingsModal = document.getElementById('settings-modal');
const btnSettingsClose = document.getElementById('btn-settings-close');
const setEpgUrl = document.getElementById('set-epg-url');
const setEpgShift = document.getElementById('set-epg-shift');
const setFormatWrap = document.getElementById('set-format-wrap');
const setLiveFormat = document.getElementById('set-live-format');
const btnSettingsSyncEpg = document.getElementById('btn-settings-sync-epg');
const btnSettingsSave = document.getElementById('btn-settings-save');

let currentView = 'profiles';
let cleanupView = null;
let sidebarToggleHandler = null;
let settingsCallbacks = null;
let settingsProfileRef = null;
let toastTimer = null;

function toast(message, durationMs = 3000) {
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

function closeSettingsModal() {
  if (settingsModal.classList.contains('hidden')) return false;
  settingsModal.classList.add('hidden');
  settingsCallbacks = null;
  settingsProfileRef = null;
  return true;
}

function buildUpdatedProfileFromModal() {
  if (!settingsProfileRef) return null;
  const prefs = {
    ...(settingsProfileRef.preferences || {}),
    epgShiftHours: Number(setEpgShift.value) || 0
  };
  if (settingsProfileRef.type === 'xtream') {
    prefs.liveFormat = setLiveFormat.value === 'ts' ? 'ts' : 'm3u8';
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
  if (updated && cb) await cb(updated);
});

btnSettingsSyncEpg.addEventListener('click', async () => {
  const updated = buildUpdatedProfileFromModal();
  const cb = settingsCallbacks?.onSyncEpg;
  closeSettingsModal();
  if (updated && cb) await cb(updated);
});

sidebarToggleBtn.addEventListener('click', () => {
  if (sidebarToggleHandler) sidebarToggleHandler();
});

const appContext = {
  toast,
  setLoading,
  player: null,
  isModalOpen: () => !settingsModal.classList.contains('hidden'),
  setSidebarToggleHandler: (fn) => {
    sidebarToggleHandler = fn;
    sidebarToggleBtn.classList.toggle('hidden', !fn);
  },
  setEpgPill: (label, active = false, hide = false) => {
    epgPill.classList.toggle('hidden', hide);
    if (!hide) {
      epgPill.textContent = label;
      epgPill.classList.toggle('pill-live', active);
    }
  },
  openProfileSettings: (profile, callbacks) => {
    settingsProfileRef = profile;
    settingsCallbacks = callbacks;
    setEpgUrl.value = profile.epgUrl || '';
    setEpgShift.value = String(profile.preferences?.epgShiftHours ?? 0);
    const isXtream = profile.type === 'xtream';
    setFormatWrap.classList.toggle('hidden', !isXtream);
    if (isXtream) {
      setLiveFormat.value = profile.preferences?.liveFormat || 'm3u8';
    }
    settingsModal.classList.remove('hidden');
    btnSettingsSave.focus();
  },
  openProfile: async (profile) => {
    if (cleanupView) {
      cleanupView();
      cleanupView = null;
    }
    currentView = 'workspace';
    backBtn.classList.remove('hidden');
    activePill.textContent = profile.name;
    activePill.classList.remove('hidden');
    cleanupView = await renderWorkspaceView(viewEl, profile, appContext);
  },
  openProfiles: async () => {
    closeSettingsModal();
    if (appContext.player?.isOpen) {
      appContext.player.close();
    }
    if (cleanupView) {
      cleanupView();
      cleanupView = null;
    }
    currentView = 'profiles';
    backBtn.classList.add('hidden');
    activePill.classList.add('hidden');
    sidebarToggleBtn.classList.add('hidden');
    epgPill.classList.add('hidden');
    await renderProfilesView(viewEl, appContext);
  }
};

backBtn.addEventListener('click', () => {
  appContext.openProfiles();
});

async function bootstrap() {
  focusManager.init();
  appContext.player = new PlayerOverlay(appContext);

  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === 'function') {
    capApp.addListener('backButton', () => {
      if (closeSettingsModal()) return;
      if (appContext.player.handleBackAction()) return;
      if (currentView !== 'profiles') {
        appContext.openProfiles();
      } else {
        capApp.exitApp();
      }
    });
  }

  try {
    await openDatabase();
    await appContext.openProfiles();
  } catch (err) {
    viewEl.innerHTML = `<div class="card"><h2>Erro ao iniciar base de dados</h2><p class="muted">${err.message}</p></div>`;
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);

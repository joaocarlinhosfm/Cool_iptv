/**
 * Ponto de entrada da aplicação IPTV Player (Etapa 3)
 */

import { openDatabase } from './core/db.js';
import { getPlatformName, isNativePlatform } from './core/http.js';
import { focusManager } from './core/focus.js';
import { PlayerOverlay } from './ui/player-overlay.js';
import { renderProfilesView } from './ui/views/profiles.js';
import { renderWorkspaceView } from './ui/views/workspace.js';

const viewEl = document.getElementById('app-view');
const backBtn = document.getElementById('btn-nav-back');
const activePill = document.getElementById('active-profile-pill');
const envBadge = document.getElementById('env-badge');

const overlayEl = document.getElementById('loading-overlay');
const loadingTitleEl = document.getElementById('loading-title');
const loadingDetailEl = document.getElementById('loading-detail');
const loadingBarEl = document.getElementById('loading-bar');
const loadingPctEl = document.getElementById('loading-percent');
const toastEl = document.getElementById('toast');

let currentView = 'profiles';
let cleanupView = null;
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

const appContext = {
  toast,
  setLoading,
  player: null,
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
    await renderProfilesView(viewEl, appContext);
  }
};

backBtn.addEventListener('click', () => {
  appContext.openProfiles();
});

async function bootstrap() {
  const native = isNativePlatform();
  envBadge.textContent = native ? `APK (${getPlatformName()})` : 'Browser';

  focusManager.init();
  appContext.player = new PlayerOverlay(appContext);

  // Botão Voltar físico do Android / comando TV
  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === 'function') {
    capApp.addListener('backButton', () => {
      if (appContext.player.handleBackAction()) {
        return;
      }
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

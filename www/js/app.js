/**
 * Ponto de entrada da aplicação IPTV Player (Etapa 2)
 */

import { openDatabase } from './core/db.js';
import { getPlatformName, isNativePlatform } from './core/http.js';
import { renderProfilesView } from './ui/views/profiles.js';
import { renderCatalogPreviewView } from './ui/views/catalog-preview.js';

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
let toastTimer = null;

function toast(message, durationMs = 3200) {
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
  openProfile: async (profile) => {
    currentView = 'catalog';
    backBtn.classList.remove('hidden');
    activePill.textContent = profile.name;
    activePill.classList.remove('hidden');
    await renderCatalogPreviewView(viewEl, profile, appContext);
  },
  openProfiles: async () => {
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

  // Botão Voltar físico do Android / comando TV
  const capApp = window.Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === 'function') {
    capApp.addListener('backButton', () => {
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

/**
 * Ponto de entrada VORTA (Broadcast Nórdico — Mobile, Tablets e Android TV)
 * - Navegação unificada (#app-nav) com 5 separadores (Início · Jogos · Cinema · Canais · Perfil)
 * - Barra inferior no telemóvel (< 900px) e barra de topo na Android TV (>= 900px)
 */

import { getProfiles, openDatabase } from './core/db.js';
import { clearLogs, formatLogsText, logWarn } from './core/logger.js';
import { checkForOtaUpdate, downloadAndInstallOta } from './core/ota-updater.js';
import { focusManager } from './core/focus.js';
import { applyNativeSafeInsets, applyTheme, getSavedThemeId, syncNativeSystemBars, triggerHapticTap } from './core/themes.js';
import { escapeHtml, sanitizeMediaUrl } from './core/utils.js';
import { PlayerOverlay } from './ui/player-overlay.js';
import { renderProfilesView } from './ui/views/profiles.js';
import { syncPillIndicator } from './ui/motion.js';
import { renderWorkspaceView } from './ui/views/workspace.js';
import { createSportsPrefsModal } from './ui/views/matches.js';

const LAST_PROFILE_KEY = 'vorta_last_profile_id';

const appShell = document.getElementById('app-shell');
const viewEl = document.getElementById('app-view');
const glassHeader = document.querySelector('.glass-header');
const sidebarToggleBtn = document.getElementById('btn-sidebar-toggle');
const btnSectionSwitcher = document.getElementById('btn-section-switcher');
const sectionSwitcherLabel = document.getElementById('section-switcher-label');
const btnMobileSearch = document.getElementById('btn-mobile-search');
const btnMobileProfile = document.getElementById('btn-mobile-profile');
const mobileSectionMenu = document.getElementById('mobile-section-menu');
const SECTION_LABELS = {
  home: 'Início',
  games: 'Jogos',
  channels: 'Canais',
  cinema: 'Cinema',
  series: 'Séries',
  search: 'Pesquisa',
  profile: 'Perfil'
};
let lastNonProfileTab = 'home';

function isSectionMenuOpen() {
  return Boolean(mobileSectionMenu && !mobileSectionMenu.classList.contains('hidden'));
}

function setSectionMenuOpen(open) {
  if (!mobileSectionMenu || !btnSectionSwitcher) return;
  const next = Boolean(open);
  mobileSectionMenu.classList.toggle('hidden', !next);
  btnSectionSwitcher.classList.toggle('is-open', next);
  btnSectionSwitcher.setAttribute('aria-expanded', next ? 'true' : 'false');
}
const appNav = document.getElementById('app-nav');
const navGamesDot = document.getElementById('nav-games-dot');
const tvClockEl = document.getElementById('tv-clock');
const btnTvSearch = document.getElementById('btn-tv-search');

const overlayEl = document.getElementById('loading-overlay');
const loadingTitleEl = document.getElementById('loading-title');
const loadingDetailEl = document.getElementById('loading-detail');
const loadingBarEl = document.getElementById('loading-bar');
const loadingPctEl = document.getElementById('loading-percent');
const toastEl = document.getElementById('toast');

const sportsModal = createSportsPrefsModal(document.getElementById('sports-modal'));
const confirmModal = document.getElementById('confirm-modal');
const confirmTitleEl = document.getElementById('confirm-title');
const confirmMsgEl = document.getElementById('confirm-message');
const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
const btnConfirmOk = document.getElementById('btn-confirm-ok');
const matchChannelModal = document.getElementById('match-channel-modal');
const matchChannelTitleEl = document.getElementById('match-channel-title');
const matchChannelSubEl = document.getElementById('match-channel-subtitle');
const matchChannelListEl = document.getElementById('match-channel-list');
const btnMatchChannelClose = document.getElementById('btn-match-channel-close');
const btnMatchChannelCancel = document.getElementById('btn-match-channel-cancel');

let currentView = 'profiles';
let lastActiveProfile = null;
let viewController = null;
let workspaceHandlers = null;
let toastTimer = null;
let lastBackPressTs = 0;
let confirmResolver = null;
let confirmOpenerEl = null;
let matchChannelResolver = null;
let matchChannelOpenerEl = null;
let matchChannelOptions = [];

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
    loadingBarEl.style.transform = `scaleX(${clamped / 100})`;
    loadingPctEl.textContent = `${clamped}%`;
  }
}

function saveLastProfileId(id) {
  try {
    if (id) localStorage.setItem(LAST_PROFILE_KEY, id);
    else localStorage.removeItem(LAST_PROFILE_KEY);
  } catch (err) { logWarn('app', err); }
}

function getLastProfileId() {
  try {
    return localStorage.getItem(LAST_PROFILE_KEY) || '';
  } catch {
    return '';
  }
}

function closeConfirmModal(answer = false) {
  if (confirmModal.classList.contains('hidden')) return false;
  confirmModal.classList.add('hidden');
  const res = confirmResolver;
  confirmResolver = null;
  const opener = confirmOpenerEl;
  confirmOpenerEl = null;
  if (!answer && opener && opener.isConnected && !opener.closest('.hidden')) {
    opener.focus({ preventScroll: true });
  }
  if (res) res(answer);
  return true;
}

btnConfirmCancel.addEventListener('click', () => closeConfirmModal(false));
btnConfirmOk.addEventListener('click', () => closeConfirmModal(true));
confirmModal.addEventListener('click', (event) => {
  if (event.target === confirmModal) closeConfirmModal(false);
});

function confirmAction({
  title = 'Confirmar',
  message = '',
  okLabel = 'Eliminar',
  variant = 'danger',
  focusOk = false
} = {}) {
  return new Promise((resolve) => {
    confirmOpenerEl =
      document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    confirmResolver = resolve;
    confirmTitleEl.textContent = title;
    confirmMsgEl.textContent = message;
    btnConfirmOk.textContent = okLabel;
    const isPrimary = variant === 'primary';
    btnConfirmOk.classList.toggle('btn-primary', isPrimary);
    btnConfirmOk.classList.toggle('btn-danger', !isPrimary);
    confirmModal.classList.remove('hidden');
    if (focusOk) btnConfirmOk.focus({ preventScroll: true });
    else btnConfirmCancel.focus({ preventScroll: true });
  });
}

function closeMatchChannelModal(selectedOption = null) {
  if (matchChannelModal.classList.contains('hidden')) return false;
  matchChannelModal.classList.add('hidden');
  matchChannelListEl.replaceChildren();
  matchChannelOptions = [];
  const res = matchChannelResolver;
  matchChannelResolver = null;
  const opener = matchChannelOpenerEl;
  matchChannelOpenerEl = null;
  if (!selectedOption && opener && opener.isConnected && !opener.closest('.hidden')) {
    opener.focus({ preventScroll: true });
    focusManager.syncGroupForElement(opener);
  }
  if (res) res(selectedOption);
  return true;
}

btnMatchChannelClose.addEventListener('click', () => closeMatchChannelModal(null));
btnMatchChannelCancel.addEventListener('click', () => closeMatchChannelModal(null));
matchChannelModal.addEventListener('click', (event) => {
  if (event.target === matchChannelModal) {
    closeMatchChannelModal(null);
    return;
  }
  const optBtn = event.target.closest('[data-pick-ch-idx]');
  if (optBtn) {
    const idx = Number(optBtn.dataset.pickChIdx);
    const chosen = matchChannelOptions[idx] || null;
    closeMatchChannelModal(chosen);
  }
});

function pickMatchChannel({ title = 'Escolher Canal', subtitle = 'Este jogo dá em mais do que um canal. Escolhe onde queres ver:', options = [] } = {}) {
  if (!Array.isArray(options) || options.length === 0) return Promise.resolve(null);
  if (options.length === 1) return Promise.resolve(options[0]);

  if (!matchChannelModal.classList.contains('hidden')) {
    closeMatchChannelModal(null);
  }

  return new Promise((resolve) => {
    matchChannelOpenerEl =
      document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    matchChannelResolver = resolve;
    matchChannelOptions = options;
    matchChannelTitleEl.textContent = title || 'Escolher Canal';
    matchChannelSubEl.textContent = subtitle;

    matchChannelListEl.innerHTML = options
      .map((opt, idx) => {
        const ch = opt.best || {};
        const label = opt.label || ch.name || `Canal ${idx + 1}`;
        const initials = escapeHtml(label.slice(0, 2).toUpperCase());
        const safeLogo = sanitizeMediaUrl(ch.logo);
        return `
          <button type="button" class="row match-channel-option" data-pick-ch-idx="${idx}" data-focusable="true">
            <span class="match-channel-opt-logo">
              ${
                safeLogo
                  ? `<img decoding="async" src="${escapeHtml(safeLogo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-fallback="next" />
                     <span style="display:none">${initials}</span>`
                  : `<span>${initials}</span>`
              }
            </span>
            <span class="match-channel-opt-meta">
              <strong>${escapeHtml(label)}</strong>
              <span>Melhor qualidade automática</span>
            </span>
            <svg class="icon icon-chev" aria-hidden="true"><use href="#i-chev"/></svg>
          </button>
        `;
      })
      .join('');

    matchChannelModal.classList.remove('hidden');
    const firstBtn = matchChannelListEl.querySelector('.match-channel-option') || btnMatchChannelCancel;
    firstBtn.focus({ preventScroll: true });
  });
}

btnSectionSwitcher?.addEventListener('click', (event) => {
  event.stopPropagation();
  triggerHapticTap();
  setSectionMenuOpen(!isSectionMenuOpen());
});
btnMobileSearch?.addEventListener('click', () => {
  triggerHapticTap();
  setSectionMenuOpen(false);
  workspaceHandlers?.onSelectTab?.('search');
});
btnMobileProfile?.addEventListener('click', () => {
  triggerHapticTap();
  setSectionMenuOpen(false);
  if (document.body.classList.contains('in-profile-tab')) {
    workspaceHandlers?.onSelectTab?.(lastNonProfileTab || 'home');
  } else {
    workspaceHandlers?.onSelectTab?.('profile');
  }
});
mobileSectionMenu?.addEventListener('click', (event) => {
  const item = event.target.closest('[data-mobile-shortcut]');
  if (!item) return;
  triggerHapticTap();
  setSectionMenuOpen(false);
  workspaceHandlers?.onMobileShortcut?.(item.dataset.mobileShortcut);
});
document.addEventListener('click', (event) => {
  if (!isSectionMenuOpen()) return;
  if (event.target.closest('#mobile-section-menu, #btn-section-switcher')) return;
  setSectionMenuOpen(false);
});
sidebarToggleBtn.addEventListener('click', () => workspaceHandlers?.onToggleSidebar?.());

// Gesto nativo mobile: arrastar Bottom Sheet para baixo para fechar
(function initBottomSheetSwipeDismiss() {
  let dragCard = null;
  let dragScrim = null;
  let startY = 0;
  let startX = 0;
  let currentDy = 0;
  let tracking = false;

  document.addEventListener(
    'touchstart',
    (ev) => {
      if (document.body.classList.contains('tv-layout') || window.innerWidth >= 860) return;
      if (ev.touches.length !== 1) return;
      const card = ev.target.closest('.modal-scrim:not(#loading-overlay):not(.hidden) .glass-modal');
      if (!card) return;
      const scrollChild = ev.target.closest('.sports-scroll-area, .match-channel-list, .mcat-sheet-list');
      if (scrollChild && scrollChild.scrollTop > 2) return;
      dragCard = card;
      dragScrim = card.closest('.modal-scrim');
      startY = ev.touches[0].clientY;
      startX = ev.touches[0].clientX;
      currentDy = 0;
      tracking = true;
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (ev) => {
      if (!tracking || !dragCard || ev.touches.length !== 1) return;
      const dy = ev.touches[0].clientY - startY;
      const dx = Math.abs(ev.touches[0].clientX - startX);
      if (dy < 0 || (dx > dy && currentDy === 0)) {
        if (dy < -8) {
          dragCard.style.transform = '';
          tracking = false;
        }
        return;
      }
      if (dy > 6) {
        currentDy = dy;
        dragCard.style.transition = 'none';
        dragCard.style.transform = `translateY(${Math.round(dy)}px)`;
      }
    },
    { passive: true }
  );

  const finishDrag = () => {
    if (!dragCard) return;
    const card = dragCard;
    const scrim = dragScrim;
    const dy = currentDy;
    dragCard = null;
    dragScrim = null;
    currentDy = 0;
    tracking = false;
    card.style.transition = '';
    card.style.transform = '';

    if (dy > 72 && scrim) {
      triggerHapticTap();
      if (scrim === confirmModal) closeConfirmModal(false);
      else if (scrim === matchChannelModal) closeMatchChannelModal(null);
      else if (scrim.id === 'sports-modal') sportsModal.close();
      else scrim.dispatchEvent(new CustomEvent('vorta:sheet-dismiss'));
    }
  };

  document.addEventListener('touchend', finishDrag, { passive: true });
  document.addEventListener('touchcancel', finishDrag, { passive: true });
})();

function handleNavClick(event) {
  const btn = event.target.closest('[data-nav-tab]');
  if (!btn) return;
  const tab = btn.dataset.navTab;
  triggerHapticTap();
  workspaceHandlers?.onSelectTab?.(tab);
}
appNav.addEventListener('click', handleNavClick);




async function runOtaCheck({ silent = true } = {}) {
  try {
    const res = await checkForOtaUpdate();
    if (!res.supported) {
      if (!silent) toast('Atualizações OTA disponíveis apenas em builds do GitHub.');
      return;
    }
    if (!res.hasUpdate) {
      if (!silent) toast(`Já tens a versão mais recente (v${res.installed.versionName}).`);
      return;
    }
    const ok = await confirmAction({
      title: `Atualização v${res.remote.versionName || 'nova'}`,
      message: `${res.remote.notes} (Build #${res.remote.versionCode})`,
      okLabel: 'Atualizar agora',
      variant: 'primary',
      focusOk: true
    });
    if (ok) {
      await downloadAndInstallOta(res.remote, { setLoading, toast });
    }
  } catch (err) {
    if (!silent) toast(`Não foi possível verificar atualizações: ${err?.message || err}`);
  }
}

const appContext = {
  toast,
  setLoading,
  confirmAction,
  pickMatchChannel,
  checkForUpdates: () => runOtaCheck({ silent: false }),
  openDiagnostics: async () => {
    const text = formatLogsText();
    const shouldClear = await confirmAction({
      title: 'Diagnóstico VORTA',
      message: text.slice(0, 1400),
      okLabel: 'Limpar Logs'
    });
    if (shouldClear) {
      clearLogs();
      toast('Registos de diagnóstico limpos.');
    }
  },
  player: null,
  isModalOpen: () =>
    !confirmModal.classList.contains('hidden') ||
    !matchChannelModal.classList.contains('hidden') ||
    sportsModal.isOpen() ||
    Boolean(document.querySelector('#ws-match-detail:not(.hidden)')) ||
    Boolean(document.querySelector('#ws-cinema-detail:not(.hidden)')),

  setHeaderContext: () => {},

  setActiveMobileShortcut: (key) => {
    if (sectionSwitcherLabel && SECTION_LABELS[key]) {
      sectionSwitcherLabel.textContent = SECTION_LABELS[key];
    }
    mobileSectionMenu?.querySelectorAll('[data-mobile-shortcut]').forEach((b) => {
      const isCurrent = b.dataset.mobileShortcut === key;
      b.classList.toggle('active', isCurrent);
      b.setAttribute('aria-checked', isCurrent ? 'true' : 'false');
      const useEl = b.querySelector('use');
      const base = b.dataset.iconBase;
      if (useEl && base) useEl.setAttribute('href', `#${isCurrent ? `${base}-filled` : base}`);
    });
  },

  setActiveNavTab: (tab) => {
    const syncIconWeight = (rootEl, filled) => {
      const useEl = rootEl?.querySelector?.('use');
      const host = rootEl?.dataset?.iconBase ? rootEl : rootEl?.querySelector?.('[data-icon-base]');
      const base = host?.dataset?.iconBase;
      if (useEl && base) useEl.setAttribute('href', `#${filled ? `${base}-filled` : base}`);
    };
    appNav.querySelectorAll('[data-nav-tab]').forEach((b) => {
      const isCurrent = b.dataset.navTab === tab || (tab === 'search' && b.dataset.navTab === 'channels');
      b.classList.toggle('active', isCurrent);
      if (isCurrent) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
      syncIconWeight(b, isCurrent);
    });
    if (tab !== 'profile' && tab !== 'search') {
      lastNonProfileTab = tab;
    }
    setSectionMenuOpen(false);
    appContext.setActiveMobileShortcut(tab);
    btnMobileProfile?.classList.toggle('is-active-tab', tab === 'profile');
    syncIconWeight(btnMobileProfile, tab === 'profile');
    btnMobileSearch?.classList.toggle('is-active-tab', tab === 'search');
    btnMobileSearch?.classList.toggle('hidden', tab === 'profile');
    btnSectionSwitcher?.classList.toggle('hidden', tab === 'profile');
    sidebarToggleBtn.classList.toggle('hidden', tab !== 'channels');
    appShell.classList.toggle('is-home-hero', tab === 'home' || tab === 'cinema');
    document.body.classList.toggle('in-profile-tab', tab === 'profile');
    appNav.classList.remove('is-scrolled');
    glassHeader.classList.remove('is-scrolled');
    requestAnimationFrame(() => {
      syncPillIndicator(appNav.querySelector('.nav-links'), '.nav-tab.active');
    });
  },

  setNavScrolled: (scrolled) => {
    appNav.classList.toggle('is-scrolled', Boolean(scrolled));
    glassHeader.classList.toggle('is-scrolled', Boolean(scrolled));
  },

  setLiveGamesIndicator: (hasLive) => {
    navGamesDot.classList.toggle('hidden', !hasLive);
  },

  openSportsPrefs: (currentPrefs, onSave) => {
    sportsModal.open(currentPrefs, onSave);
  },

  hasLastProfile: () => Boolean(lastActiveProfile),

  returnToLastProfile: () => {
    if (lastActiveProfile) appContext.openProfile(lastActiveProfile);
  },

  bindWorkspaceHeader: (handlers) => {
    workspaceHandlers = handlers;
    appNav.classList.remove('hidden');
    tvClockEl.classList.remove('hidden');
    btnTvSearch?.classList.remove('hidden');
    document.body.classList.remove('in-profiles-view');
    document.body.classList.add('has-bottom-dock');
    btnSectionSwitcher?.classList.remove('hidden');
    btnMobileSearch?.classList.remove('hidden');
    btnMobileProfile?.classList.remove('hidden');
    setSectionMenuOpen(false);
    appContext.setActiveNavTab(handlers.initialTab || 'home');
  },

  unbindWorkspaceHeader: () => {
    workspaceHandlers = null;
    appShell.classList.remove('is-home-hero');
    document.body.classList.remove('in-profile-tab');
    glassHeader.classList.remove('is-scrolled');
    appNav.classList.add('hidden');
    tvClockEl.classList.add('hidden');
    btnTvSearch?.classList.add('hidden');
    document.body.classList.add('in-profiles-view');
    sidebarToggleBtn.classList.add('hidden');
    document.body.classList.remove('has-bottom-dock');
    navGamesDot.classList.add('hidden');
    btnSectionSwitcher?.classList.add('hidden');
    btnMobileSearch?.classList.add('hidden');
    btnMobileProfile?.classList.add('hidden');
    setSectionMenuOpen(false);
  },

  onProfileDeleted: (deletedId) => {
    if (getLastProfileId() === deletedId) {
      saveLastProfileId(null);
    }
    if (lastActiveProfile && lastActiveProfile.id === deletedId) {
      lastActiveProfile = null;
    }
  },

  openProfile: async (profile) => {
    focusManager.clearFocusGroup();
    if (profile?.preferences?.theme) applyTheme(profile.preferences.theme);
    if (viewController?.cleanup) viewController.cleanup();
    viewController = null;

    currentView = 'workspace';
    lastActiveProfile = profile;
    saveLastProfileId(profile.id);
    viewController = await renderWorkspaceView(viewEl, profile, appContext);
  },

  openProfiles: async () => {
    sportsModal.close();
    if (appContext.player?.isOpen) appContext.player.close();
    if (viewController?.cleanup) viewController.cleanup();
    viewController = null;

    currentView = 'profiles';
    appContext.unbindWorkspaceHeader();

    viewController = await renderProfilesView(viewEl, appContext);
  }
};


let tvClockTimer = null;
function startTvClock() {
  if (tvClockTimer) {
    clearInterval(tvClockTimer);
    tvClockTimer = null;
  }
  const tick = () => {
    const d = new Date();
    tvClockEl.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  tick();
  tvClockTimer = setInterval(tick, 15000);
}

async function detectTvEnvironment() {
  let isTv = false;
  try {
    if (localStorage.getItem('vorta_force_tv') === '1') {
      isTv = true;
    } else {
      const np = window.Capacitor?.Plugins?.NativePlayer;
      if (np && typeof np.getDeviceInfo === 'function') {
        const info = await np.getDeviceInfo();
        isTv = Boolean(info?.isTv);
        if (!isTv) applyNativeSafeInsets(info);
      } else if (window.innerWidth >= 1024 && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        isTv = true;
      }
    }
  } catch (err) { logWarn('app', err); }

  document.body.classList.toggle('tv-layout', isTv);
  if (isTv) {
    document.body.classList.add('tv-mode');
    startTvClock();
  }
  return isTv;
}

async function bootstrap() {
  try {
  applyTheme(getSavedThemeId(), { persist: false });
  await detectTvEnvironment();
  syncNativeSystemBars();
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onSchemeChange = () => syncNativeSystemBars();
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSchemeChange);
  }
  focusManager.init();
  focusManager.syncTvInputGuard();
  const capApp = window.Capacitor?.Plugins?.App;
  appContext.player = new PlayerOverlay(appContext);

  function handleGlobalBackAction({ fromNativeBack = false } = {}) {
    if (isSectionMenuOpen()) { setSectionMenuOpen(false); return true; }
    if (focusManager.endActiveInputEdit()) return true;
    if (closeConfirmModal(false)) return true;
    if (closeMatchChannelModal(null)) return true;
    if (sportsModal.close()) return true;
    if (viewController?.handleSportsWizardBack && viewController.handleSportsWizardBack()) return true;
    if (viewController?.isCinemaDetailOpen && viewController.isCinemaDetailOpen()) {
      viewController.closeCinemaDetail();
      return true;
    }
    if (viewController?.isMatchDetailOpen && viewController.isMatchDetailOpen()) {
      viewController.closeMatchDetail();
      return true;
    }
    if (viewController?.closeProfileSubView && viewController.closeProfileSubView()) return true;
    if (viewController?.closeModal && viewController.closeModal()) return true;
    if (appContext.player?.handleBackAction()) return true;
    if (focusManager.exitFocusGroup({ restoreFocus: true })) return true;

    if (currentView === 'profiles') {
      if (lastActiveProfile) {
        appContext.openProfile(lastActiveProfile);
        return true;
      }
      if (fromNativeBack && capApp?.exitApp) {
        capApp.exitApp();
        return true;
      }
      return false;
    }

    if (viewController?.isSidebarOpenMobile && viewController.isSidebarOpenMobile()) {
      viewController.closeSidebar();
      return true;
    }

    if (viewController?.getActiveTab && viewController.getActiveTab() !== 'home') {
      viewController.selectTab('home');
      return true;
    }

    if (fromNativeBack && capApp?.exitApp) {
      const now = Date.now();
      if (now - lastBackPressTs < 2000) {
        capApp.exitApp();
      } else {
        lastBackPressTs = now;
        toast('Prime Voltar novamente para sair', 2000);
      }
      return true;
    }

    return false;
  }

  focusManager.registerHandler((event) => {
    const k = event.key;
    if (k === 'Escape' || k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack' || event.keyCode === 4) {
      if (handleGlobalBackAction({ fromNativeBack: false })) {
        event.preventDefault();
        return true;
      }
    }
    return false;
  });

  if (capApp && typeof capApp.addListener === 'function') {
    capApp.addListener('backButton', () => {
      handleGlobalBackAction({ fromNativeBack: true });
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
    setTimeout(() => runOtaCheck({ silent: true }), 3500);
  } catch (err) {
    viewEl.innerHTML = `<div class="empty-state">Erro ao iniciar base de dados: ${escapeHtml(err?.message || String(err))}</div>`;
  }
  } catch (fatalErr) {
    if (viewEl) {
      viewEl.innerHTML = `<div class="empty-state">Erro ao iniciar VORTA: ${escapeHtml(fatalErr?.message || String(fatalErr))}</div>`;
    }
  }
}


// Handler delegado global para fallback de imagens (elimina atributos inline onerror e unsafe-inline na CSP)
document.addEventListener(
  'error',
  (event) => {
    const img = event.target;
    if (!img || img.tagName !== 'IMG') return;
    const mode = img.dataset?.imgFallback;
    if (!mode) return;
    if (mode === 'cascade') {
      const nextSrc = sanitizeMediaUrl(img.dataset?.fallbackSrc || '');
      const extraRaw = String(img.dataset?.fallbackExtra || '').trim();
      const extraQueue = extraRaw
        ? extraRaw
            .split('||')
            .map((u) => sanitizeMediaUrl(u))
            .filter(Boolean)
        : [];
      if (nextSrc && img.src !== nextSrc) {
        if (extraQueue.length > 0) {
          img.setAttribute('data-fallback-src', extraQueue[0]);
          if (extraQueue.length > 1) {
            img.setAttribute('data-fallback-extra', extraQueue.slice(1).join('||'));
          } else {
            img.removeAttribute('data-fallback-extra');
          }
        } else {
          img.removeAttribute('data-fallback-src');
          img.removeAttribute('data-fallback-extra');
          img.setAttribute('data-img-fallback', 'next');
        }
        img.src = nextSrc;
        return;
      }
      img.removeAttribute('data-fallback-src');
      img.removeAttribute('data-fallback-extra');
      img.removeAttribute('data-img-fallback');
      img.style.display = 'none';
      if (img.nextElementSibling) img.nextElementSibling.style.display = 'flex';
      return;
    }
    img.removeAttribute('data-img-fallback');
    if (mode === 'next') {
      img.style.display = 'none';
      if (img.nextElementSibling) img.nextElementSibling.style.display = 'flex';
    } else if (mode === 'remove') {
      img.remove();
    } else if (mode === 'stadium') {
      img.src = 'assets/tv-stadium-bg.webp';
    }
  },
  true
);

document.addEventListener('DOMContentLoaded', bootstrap);

window.addEventListener('resize', () => {
  syncPillIndicator(appNav?.querySelector('.nav-links'), '.nav-tab.active');
});

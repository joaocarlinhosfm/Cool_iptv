/**
 * Assistente Guiado de Clubes e Competições Favoritas (VORTA v2.36.0 — Broadcast Nórdico)
 * - Passo 1: Escolhe o teu clube (grelha 2 cols mobile / 3–4 cols TV, emblema + país + pesquisa em tempo real)
 * - Passo 2: Competições favoritas (emblema oficial + país/região + pré-seleção inteligente dos clubes escolhidos)
 * - Reutilizado tanto no primeiro arranque (4 passos com ligação IPTV) como em Perfil / Jogos (2 passos)
 */

import { escapeHtml, sanitizeMediaUrl, teamInitials } from '../../core/utils.js';
import {
  LEAGUE_CATALOG,
  TOP_LEAGUE_IDS,
  buildOnboardingSportsPrefs,
  getOnboardingTeams,
  normalizeText,
  suggestLeaguesForTeams
} from '../../providers/sports-matcher.js';

const PENDING_SPORTS_KEY = 'vorta_onboarding_sports_v1';

const CHECK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
const TROPHY_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`;

export function readPendingOnboardingSports() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PENDING_SPORTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return buildOnboardingSportsPrefs(parsed);
  } catch {
    return null;
  }
}

export function savePendingOnboardingSports(prefs) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PENDING_SPORTS_KEY, JSON.stringify(buildOnboardingSportsPrefs(prefs)));
  } catch {
    // Ignorar falhas de quota ou modo privado
  }
}

export function clearPendingOnboardingSports() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(PENDING_SPORTS_KEY);
  } catch {
    // Ignorar
  }
}

export function buildOnboardingDotsHtml(activeStep, totalSteps = 4) {
  const dots = [];
  for (let i = 1; i <= totalSteps; i++) {
    dots.push(`<span class="ob-dot${i === activeStep ? ' is-active' : i < activeStep ? ' is-done' : ''}" aria-hidden="true"></span>`);
  }
  return `<div class="ob-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${totalSteps}" aria-valuenow="${activeStep}" aria-label="Passo ${activeStep} de ${totalSteps}">${dots.join('')}</div>`;
}

function buildItemEmblemHtml(logoUrl, name, isLeague = false) {
  const initials = escapeHtml(teamInitials(name, isLeague ? 'FT' : 'FC'));
  const safeLogo = sanitizeMediaUrl(logoUrl);
  if (safeLogo) {
    return `
      <span class="ob-emblem">
        <img decoding="async" src="${escapeHtml(safeLogo)}" alt="" loading="lazy" referrerpolicy="no-referrer"
             data-img-fallback="next" />
        <span class="ob-emblem-fallback" style="display:none">${initials}</span>
      </span>
    `;
  }
  return `
    <span class="ob-emblem is-icon">
      ${isLeague ? TROPHY_SVG : `<span class="ob-emblem-fallback">${initials}</span>`}
    </span>
  `;
}

/**
 * Renderiza o ecrã guiado de seleção de Clubes (mode='clubs') ou Competições (mode='leagues').
 */
export function renderOnboardingPickerStep(containerEl, {
  mode = 'clubs',
  stepNumber = 1,
  totalSteps = 4,
  selectedTeams = new Set(),
  selectedLeagues = new Set(),
  showBack = false,
  skipLabel = 'Saltar',
  ctaLabel = 'Continuar',
  showCustomLink = false,
  onBack = null,
  onSkip = null,
  onContinue = null,
  onOpenCustomModal = null
}) {
  const isClubs = mode === 'clubs';
  const catalog = isClubs ? getOnboardingTeams() : LEAGUE_CATALOG;
  const selectedSet = isClubs ? selectedTeams : selectedLeagues;

  const titleText = isClubs ? 'Escolhe o teu clube' : 'Competições favoritas';
  const searchPlaceholder = isClubs ? 'Encontra o teu clube' : 'Encontra uma competição';

  containerEl.innerHTML = `
    <div class="ob-shell">
      ${buildOnboardingDotsHtml(stepNumber, totalSteps)}

      <header class="ob-header">
        ${
          showBack
            ? `<button type="button" id="ob-btn-back" class="ob-back-btn" data-focusable="true" aria-label="Voltar">
                 <svg class="icon" aria-hidden="true"><use href="#i-back"/></svg>
               </button>`
            : `<span class="ob-header-spacer" aria-hidden="true"></span>`
        }
        <h1 class="ob-title">${escapeHtml(titleText)}</h1>
        ${
          skipLabel
            ? `<button type="button" id="ob-btn-skip" class="btn-link ob-skip-btn" data-focusable="true">${escapeHtml(skipLabel)}</button>`
            : `<span class="ob-header-spacer" aria-hidden="true"></span>`
        }
      </header>

      <div class="ob-search-wrap">
        <div class="field-box ob-search-box">
          <svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>
          <input id="ob-search-input" type="search" placeholder="${escapeHtml(searchPlaceholder)}" autocomplete="off" data-focusable="true" />
        </div>
        ${
          !isClubs
            ? `<button type="button" id="ob-btn-top-leagues" class="btn-link ob-custom-link" data-focusable="true">Principais</button>`
            : ''
        }
        ${
          showCustomLink
            ? `<button type="button" id="ob-btn-custom" class="btn-link ob-custom-link" data-focusable="true">Outras modalidades</button>`
            : ''
        }
      </div>

      <div id="ob-cards-grid" class="ob-grid" role="group" aria-label="${escapeHtml(titleText)}"></div>

      <div class="ob-footer">
        <button type="button" id="ob-btn-continue" class="btn btn-primary btn-pill btn-block ob-cta" data-focusable="true">
          ${escapeHtml(ctaLabel)}
        </button>
      </div>
    </div>
  `;

  const gridEl = containerEl.querySelector('#ob-cards-grid');
  const searchInput = containerEl.querySelector('#ob-search-input');
  const btnBack = containerEl.querySelector('#ob-btn-back');
  const btnSkip = containerEl.querySelector('#ob-btn-skip');
  const btnContinue = containerEl.querySelector('#ob-btn-continue');
  const btnCustom = containerEl.querySelector('#ob-btn-custom');
  const btnTopLeagues = containerEl.querySelector('#ob-btn-top-leagues');

  function updateCtaLabel() {
    if (!btnContinue) return;
    const count = selectedSet.size;
    btnContinue.textContent = count > 0 ? `${ctaLabel} (${count})` : ctaLabel;
  }

  function paintCards() {
    const q = normalizeText(searchInput?.value || '');
    const filtered = catalog.filter((item) => {
      if (!q) return true;
      if (normalizeText(item.name).includes(q)) return true;
      if (normalizeText(item.country || item.group || '').includes(q)) return true;
      return Array.isArray(item.aliases) && item.aliases.some((a) => normalizeText(a).includes(q));
    });

    if (filtered.length === 0) {
      gridEl.innerHTML = `<div class="ob-empty">Nenhum resultado para "${escapeHtml(searchInput?.value?.trim() || '')}".</div>`;
      return;
    }

    gridEl.innerHTML = filtered
      .map((item) => {
        const isSelected = selectedSet.has(item.id);
        const sub = item.country || item.group || '';
        return `
          <button type="button" class="ob-card${isSelected ? ' is-selected' : ''}" data-ob-id="${escapeHtml(item.id)}" aria-pressed="${isSelected ? 'true' : 'false'}" data-focusable="true">
            <span class="ob-card-top">
              ${buildItemEmblemHtml(item.logoUrl || '', item.name, !isClubs)}
              <span class="ob-check" aria-hidden="true">${isSelected ? CHECK_SVG : ''}</span>
            </span>
            <span class="ob-card-meta">
              <span class="ob-card-name">${escapeHtml(item.name)}</span>
              ${sub ? `<span class="ob-card-sub">${escapeHtml(sub)}</span>` : ''}
            </span>
          </button>
        `;
      })
      .join('');
  }

  gridEl.addEventListener('click', (event) => {
    const card = event.target.closest('[data-ob-id]');
    if (!card) return;
    const id = card.dataset.obId;
    if (selectedSet.has(id)) selectedSet.delete(id);
    else selectedSet.add(id);
    const on = selectedSet.has(id);
    card.classList.toggle('is-selected', on);
    card.setAttribute('aria-pressed', on ? 'true' : 'false');
    const checkEl = card.querySelector('.ob-check');
    if (checkEl) checkEl.innerHTML = on ? CHECK_SVG : '';
    updateCtaLabel();
  });

  let filterTimer = null;
  searchInput?.addEventListener('input', () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(paintCards, 120);
  });

  btnBack?.addEventListener('click', () => onBack?.());
  btnSkip?.addEventListener('click', () => onSkip?.());
  btnContinue?.addEventListener('click', () => onContinue?.());
  btnTopLeagues?.addEventListener('click', () => {
    TOP_LEAGUE_IDS.forEach((lid) => selectedSet.add(lid));
    paintCards();
    updateCtaLabel();
  });
  btnCustom?.addEventListener('click', () => onOpenCustomModal?.());

  paintCards();
  updateCtaLabel();

  const firstCard = gridEl.querySelector('.ob-card');
  if (firstCard && document.body.classList.contains('tv-layout')) {
    firstCard.focus({ preventScroll: true });
  }

  return {
    cleanup: () => {
      clearTimeout(filterTimer);
      filterTimer = null;
    }
  };
}

/**
 * Controlador de sobreposição em 2 passos (Clubes -> Competições) para utilizadores já autenticados
 * acederem ao novo seletor visual a partir de Perfil -> O Meu Futebol ou Jogos -> Gerir equipas.
 */
export function createSportsWizardOverlay(hostEl, { onOpenLegacyCustom } = {}) {
  const overlayEl = document.createElement('section');
  overlayEl.id = 'ws-sports-wizard';
  overlayEl.className = 'ob-overlay hidden';
  overlayEl.setAttribute('role', 'dialog');
  overlayEl.setAttribute('aria-modal', 'true');
  overlayEl.setAttribute('aria-label', 'Escolher clube e competições');
  hostEl.appendChild(overlayEl);

  let step = 'clubs';
  let initialTeamsSet = new Set();
  let teamsSet = new Set();
  let leaguesSet = new Set();
  let preservedCustomTerms = [];
  let onSaveCb = null;
  let openerEl = null;
  let stepHandle = null;

  function cleanupStep() {
    if (stepHandle?.cleanup) stepHandle.cleanup();
    stepHandle = null;
  }

  function close() {
    cleanupStep();
    if (overlayEl.classList.contains('hidden')) return false;
    overlayEl.classList.add('hidden');
    overlayEl.replaceChildren();
    onSaveCb = null;
    const toFocus = openerEl;
    openerEl = null;
    if (toFocus && toFocus.isConnected && !toFocus.closest('.hidden')) {
      toFocus.focus({ preventScroll: true });
    }
    return true;
  }

  function handleBack() {
    if (overlayEl.classList.contains('hidden')) return false;
    if (step === 'leagues') {
      paintClubs();
      return true;
    }
    return close();
  }

  async function finishSave() {
    const result = buildOnboardingSportsPrefs({
      teams: Array.from(teamsSet),
      leagues: Array.from(leaguesSet),
      customTerms: preservedCustomTerms
    });
    const cb = onSaveCb;
    close();
    if (cb) await cb(result);
  }

  function paintLeagues() {
    cleanupStep();
    step = 'leagues';
    stepHandle = renderOnboardingPickerStep(overlayEl, {
      mode: 'leagues',
      stepNumber: 2,
      totalSteps: 2,
      selectedTeams: teamsSet,
      selectedLeagues: leaguesSet,
      showBack: true,
      skipLabel: 'Fechar',
      ctaLabel: 'Guardar',
      showCustomLink: Boolean(onOpenLegacyCustom),
      onBack: paintClubs,
      onSkip: close,
      onContinue: finishSave,
      onOpenCustomModal: () => {
        const snapshot = buildOnboardingSportsPrefs({
          teams: Array.from(teamsSet),
          leagues: Array.from(leaguesSet),
          customTerms: preservedCustomTerms
        });
        const cb = onSaveCb;
        close();
        onOpenLegacyCustom?.(snapshot, cb);
      }
    });
  }

  function paintClubs() {
    cleanupStep();
    step = 'clubs';
    stepHandle = renderOnboardingPickerStep(overlayEl, {
      mode: 'clubs',
      stepNumber: 1,
      totalSteps: 2,
      selectedTeams: teamsSet,
      selectedLeagues: leaguesSet,
      showBack: true,
      skipLabel: 'Fechar',
      ctaLabel: 'Continuar',
      showCustomLink: false,
      onBack: close,
      onSkip: close,
      onContinue: () => {
        if (leaguesSet.size === 0) {
          suggestLeaguesForTeams(Array.from(teamsSet)).forEach((lid) => leaguesSet.add(lid));
        } else {
          const addedTeams = Array.from(teamsSet).filter((id) => !initialTeamsSet.has(id));
          if (addedTeams.length > 0) {
            suggestLeaguesForTeams(addedTeams).forEach((lid) => leaguesSet.add(lid));
          }
        }
        paintLeagues();
      }
    });
  }

  return {
    open(currentPrefs, onSave) {
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      initialTeamsSet = new Set(currentPrefs?.teams || []);
      teamsSet = new Set(currentPrefs?.teams || []);
      leaguesSet = new Set(currentPrefs?.leagues || []);
      preservedCustomTerms = [...(currentPrefs?.customTerms || [])];
      onSaveCb = onSave;
      overlayEl.classList.remove('hidden');
      overlayEl.scrollTop = 0;
      paintClubs();
    },
    close,
    handleBack,
    isOpen: () => !overlayEl.classList.contains('hidden'),
    destroy: () => {
      cleanupStep();
      overlayEl.remove();
    }
  };
}

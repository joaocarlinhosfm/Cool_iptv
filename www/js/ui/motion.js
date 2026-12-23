/**
 * VORTA Motion & Visual Craft Engine (v3.0.0)
 * - Liquid Sliding Glass Pill Indicator para navegação superior
 * - Scroll Parallax acelerado por GPU nos Heroes (Início e Cinema/Séries)
 * - Transição Shared-Element FLIP ao abrir detalhes de Filmes, Séries e Jogos
 * - Scroll-Reveal escalonado em rails e cartões
 * - Cor ambiente dinâmica por título na secção Cinema & Séries
 * - Micro-interações elásticas (Spring Pop) em favoritos e lista
 */

export function isReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const CINEMA_AMBIENT_PALETTE = [
  'rgba(56, 189, 248, 0.24)',  // Broadcast Cyan
  'rgba(99, 102, 241, 0.26)',  // Deep Indigo
  'rgba(245, 158, 11, 0.22)',  // Cinema Gold
  'rgba(239, 68, 68, 0.22)',   // Velvet Crimson
  'rgba(20, 184, 166, 0.24)',  // Nordic Emerald
  'rgba(168, 85, 247, 0.24)'   // Nocturne Violet
];

export function pickCinemaAmbientGlow(item) {
  const seed = String(item?.tmdbId || item?.imdbId || item?.title || '');
  if (!seed) return CINEMA_AMBIENT_PALETTE[0];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return CINEMA_AMBIENT_PALETTE[Math.abs(hash) % CINEMA_AMBIENT_PALETTE.length];
}

export function applyCinemaAmbientGlow(panelEl, item) {
  const stage = panelEl?.querySelector?.('.cin-stage') || panelEl;
  if (!stage?.style) return;
  if (!item) {
    stage.style.removeProperty('--cin-ambient-glow');
    return;
  }
  stage.style.setProperty('--cin-ambient-glow', pickCinemaAmbientGlow(item));
}

export function syncPillIndicator(containerEl, activeSelector) {
  if (!containerEl || typeof window === 'undefined') return;
  const activeEl = containerEl.querySelector(activeSelector);
  let ind = containerEl.querySelector(':scope > .vorta-pill-indicator');

  if (!activeEl || activeEl.offsetWidth === 0) {
    if (ind) ind.style.opacity = '0';
    return;
  }

  if (!ind) {
    ind = document.createElement('span');
    ind.className = 'vorta-pill-indicator';
    ind.setAttribute('aria-hidden', 'true');
    containerEl.insertBefore(ind, containerEl.firstChild);
    containerEl.classList.add('has-pill-indicator');
  }

  const x = activeEl.offsetLeft;
  const w = activeEl.offsetWidth;
  const h = activeEl.offsetHeight;
  const y = activeEl.offsetTop;

  ind.style.width = `${w}px`;
  ind.style.height = `${h}px`;
  ind.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  ind.style.opacity = '1';
}

export function bindHeroParallax(scrollEl, { imgSelector, contentSelector, maxShift = 54 } = {}) {
  if (!scrollEl || typeof window === 'undefined') return () => {};
  let rafId = null;

  const update = () => {
    rafId = null;
    if (isReducedMotion()) return;
    const st = Math.max(0, scrollEl.scrollTop || 0);
    const clamped = Math.min(st, 320);
    const ratio = clamped / 320;

    if (imgSelector) {
      const imgs = scrollEl.querySelectorAll(imgSelector);
      const y = (ratio * maxShift).toFixed(1);
      const sc = (1 + ratio * 0.065).toFixed(4);
      for (let i = 0; i < imgs.length; i++) {
        imgs[i].style.transform = `translate3d(0, ${y}px, 0) scale(${sc})`;
      }
    }

    if (contentSelector) {
      const nodes = scrollEl.querySelectorAll(contentSelector);
      const lift = (-ratio * 18).toFixed(1);
      const op = Math.max(0.15, 1 - ratio * 0.92).toFixed(3);
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].style.transform = `translate3d(0, ${lift}px, 0)`;
        nodes[i].style.opacity = op;
      }
    }
  };

  const onScroll = () => {
    if (rafId === null) rafId = requestAnimationFrame(update);
  };

  scrollEl.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    scrollEl.removeEventListener('scroll', onScroll);
    if (rafId !== null) cancelAnimationFrame(rafId);
  };
}

export function triggerTabReveal(panelEl) {
  if (!panelEl || isReducedMotion()) return;
  panelEl.classList.remove('vorta-tab-enter');
  void panelEl.offsetWidth;
  panelEl.classList.add('vorta-tab-enter');
}

export function triggerSpringPop(el) {
  if (!el || isReducedMotion()) return;
  el.classList.remove('vorta-spring-pop');
  void el.offsetWidth;
  el.classList.add('vorta-spring-pop');
}

const revealObservers = new WeakMap();

export function observeScrollReveals(rootEl, selector) {
  if (!rootEl || !selector) return;
  const targets = Array.from(rootEl.querySelectorAll(selector));
  if (!targets.length) return;

  const prevObs = revealObservers.get(rootEl);
  if (prevObs) prevObs.disconnect();

  const isTv = typeof document !== 'undefined' && document.body.classList.contains('tv-layout');
  if (isReducedMotion() || isTv || typeof IntersectionObserver !== 'function') {
    targets.forEach((el) => el.classList.add('vorta-reveal-in'));
    return;
  }

  const obs = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('vorta-reveal-in');
        obs.unobserve(entry.target);
      });
    },
    { root: rootEl, rootMargin: '48px 0px 48px 0px', threshold: 0.04 }
  );

  targets.forEach((el, idx) => {
    if (idx === 0) {
      el.classList.add('vorta-reveal-in');
      return;
    }
    el.classList.add('vorta-reveal-ready');
    el.style.setProperty('--reveal-delay', `${Math.min(idx, 5) * 45}ms`);
    obs.observe(el);
  });

  revealObservers.set(rootEl, obs);
}

export function animateSharedElementToOverlay(sourceEl, overlayEl, { imgUrl = '' } = {}) {
  if (!overlayEl || isReducedMotion() || typeof document === 'undefined') return;

  overlayEl.classList.remove('vorta-overlay-morph-in');
  void overlayEl.offsetWidth;
  overlayEl.classList.add('vorta-overlay-morph-in');

  if (!sourceEl || typeof sourceEl.getBoundingClientRect !== 'function') return;
  const rect = sourceEl.getBoundingClientRect();
  if (!rect || rect.width < 24 || rect.height < 24) return;

  const ghost = document.createElement('div');
  ghost.className = 'vorta-flip-ghost';
  ghost.style.left = `${Math.round(rect.left)}px`;
  ghost.style.top = `${Math.round(rect.top)}px`;
  ghost.style.width = `${Math.round(rect.width)}px`;
  ghost.style.height = `${Math.round(rect.height)}px`;

  if (imgUrl) {
    const img = document.createElement('img');
    img.src = imgUrl;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    ghost.appendChild(img);
  }

  document.body.appendChild(ghost);

  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const targetW = Math.min(vw, 960);
  const targetH = Math.min(Math.round(vh * 0.44), 420);
  const targetX = Math.round((vw - targetW) / 2);
  const dx = targetX - rect.left;
  const dy = -rect.top;
  const sx = targetW / Math.max(1, rect.width);
  const sy = targetH / Math.max(1, rect.height);

  requestAnimationFrame(() => {
    ghost.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    ghost.style.opacity = '0';
  });

  setTimeout(() => {
    ghost.remove();
  }, 340);
}

/**
 * Controlador principal do Centro de Jogo VORTA
 * Sub-módulos de renderização: ./match-detail-tabs.js e ./match-detail-pitch-videos.js
 */

import { BACK_SVG, PLAY_SVG, REFRESH_SVG, escapeHtml } from '../../core/utils.js';
import { formatCleanChannelDisplayName, formatMatchCountdown, groupMatchSourcesByChannel } from '../../providers/sports-matcher.js';
import { fetchMatchSummary, getLastSummaryError } from '../../providers/sports-artwork.js';
import { fetchSquadPhotosForMatch } from '../../providers/player-photos.js';
import { fetchMatchVideos } from '../../providers/match-videos.js';
import {
  buildCrestHtml,
  buildInspectorReadoutInnerHtml,
  buildStatsTabHtml,
  buildTimelineTabHtml,
  resolveSelectedMinute
} from './match-detail-tabs.js';
import { buildInfoTabHtml, buildLineupsTabHtml, buildVideosTabHtml } from './match-detail-pitch-videos.js';
import { animateSharedElementToOverlay } from '../motion.js';

function safeCssEscape(val) {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(val)
    : String(val).replace(/["\\]/g, '\\$&');
}

export function createMatchDetailController(hostEl, { onWatchMatch }) {
  const overlayEl = document.createElement('section');
  overlayEl.id = 'ws-match-detail';
  overlayEl.className = 'match-center-overlay hidden';
  overlayEl.setAttribute('aria-label', 'Centro de Jogo');
  hostEl.appendChild(overlayEl);

  let activeMatch = null;
  let activeSummary = null;
  let activeTab = 'summary'; // 'summary' | 'stats' | 'lineups' | 'videos' | 'info'
  let lineupPitchMode = 'full';
  let activeVideos = [];
  let loadedVideoIds = new Set();
  let isLoadingSummary = false;
  let summaryLoadFailed = false;
  let livePollTimer = null;
  let closeAnimTimer = null;
  let openToken = 0;
  let openerEl = null;
  let selectedActivityMinute = null;

  function stopPolling() {
    if (livePollTimer) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  }

  function finishClose() {
    clearTimeout(closeAnimTimer);
    closeAnimTimer = null;
    overlayEl.classList.remove('is-closing');
    overlayEl.classList.add('hidden');
    overlayEl.replaceChildren();
    activeMatch = null;
    activeSummary = null;
    selectedActivityMinute = null;
    const toFocus = openerEl;
    openerEl = null;
    if (toFocus && toFocus.isConnected && !toFocus.closest('.hidden')) {
      toFocus.focus({ preventScroll: true });
    }
  }

  function close() {
    if (overlayEl.classList.contains('hidden') || overlayEl.classList.contains('is-closing')) return false;
    openToken += 1;
    stopPolling();
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      finishClose();
      return true;
    }
    overlayEl.classList.add('is-closing');
    closeAnimTimer = setTimeout(finishClose, 150);
    return true;
  }

  function getLiveScoreView(m) {
    const art = m.artwork || {};
    if (activeSummary?.state && activeSummary.state !== 'pre') {
      return {
        home: activeSummary.homeScore || art.liveScore?.home || '0',
        away: activeSummary.awayScore || art.liveScore?.away || '0',
        state: activeSummary.state,
        clock: activeSummary.clock || art.liveScore?.clock || ''
      };
    }
    return art.liveScore || null;
  }

  function buildScoreSlotHtml(m) {
    const nowTs = Date.now();
    const timeInfo = formatMatchCountdown(m.startTs, m.endTs, nowTs);
    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean((activeSummary ? activeSummary.state === 'in' : m.isNow) || liveScore?.state === 'in');
    const isFinished = Boolean((activeSummary ? activeSummary.completed || activeSummary.state === 'post' : m.isFinished) || liveScore?.state === 'post');
    const dStart = new Date(m.startTs);
    const kickoffTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

    if (liveScore) {
      return `
        <div class="mc-score-val">${escapeHtml(liveScore.home)} <span>:</span> ${escapeHtml(liveScore.away)}</div>
        <span class="${isLiveNow ? 'match-live-chip' : 'subtle-tag'}">
          ${isLiveNow ? '<span class="live-dot"></span>' : ''}${escapeHtml(liveScore.clock || (isFinished ? 'Final' : timeInfo.label))}
        </span>
      `;
    }
    return `
      <div class="mc-score-val is-time">${escapeHtml(kickoffTime)}</div>
      <span class="match-schedule-chip">${escapeHtml(timeInfo.label)}</span>
    `;
  }

  function buildBodyHtml(m) {
    if (isLoadingSummary && !activeSummary) {
      return `
        <div class="mc-card mc-loading-box">
          <div class="spinner-ring"></div>
          <span>A carregar estatísticas, eventos e onzes...</span>
        </div>
      `;
    }
    if (summaryLoadFailed && !activeSummary) {
      return `
        <div class="mc-card mc-loading-box">
          <span>Não foi possível carregar as estatísticas e eventos deste jogo.</span>
          ${getLastSummaryError() ? `<span class="muted-sm">${escapeHtml(getLastSummaryError())}</span>` : ''}
          <button type="button" class="btn btn-secondary btn-compact" data-mc-action="refresh" data-focusable="true">
            ${REFRESH_SVG}<span>Tentar novamente</span>
          </button>
        </div>
      `;
    }
    if (activeTab === 'stats') return buildStatsTabHtml(activeSummary, m);
    if (activeTab === 'lineups') return buildLineupsTabHtml(activeSummary, m, lineupPitchMode);
    if (activeTab === 'videos') return buildVideosTabHtml(activeVideos, loadedVideoIds);
    if (activeTab === 'info') return buildInfoTabHtml(activeSummary, m);
    return buildTimelineTabHtml(activeSummary, m, selectedActivityMinute, activeVideos);
  }

  function mountShell() {
    if (!activeMatch) return;
    const m = activeMatch;
    const art = m.artwork || {};
    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean(m.isNow || liveScore?.state === 'in');
    const homeReds = Number(m.homeRedCards) || 0;
    const awayReds = Number(m.awayRedCards) || 0;

    const channelOptions =
      Array.isArray(m.channelOptions) && m.channelOptions.length > 0
        ? m.channelOptions
        : groupMatchSourcesByChannel(m.sources || []);
    const chosenCh = channelOptions[0]?.best || m.sources?.[0] || null;
    const channelLabel =
      channelOptions.length > 2
        ? `${channelOptions[0].label} +${channelOptions.length - 1} canais`
        : channelOptions.length === 2
        ? `${channelOptions[0].label} · ${channelOptions[1].label}`
        : chosenCh
        ? formatCleanChannelDisplayName(chosenCh)
        : '';

    overlayEl.innerHTML = `
      <div class="mc-shell">
        <header class="mc-hero">

          <div class="mc-hero-top">
            <button type="button" class="btn-back" data-mc-action="close" data-focusable="true">
              ${BACK_SVG}<span>Jogos</span>
            </button>
            <span class="meta-line">${escapeHtml(m.leagueName || 'Futebol')}</span>
            <button type="button" id="mc-refresh-btn" class="icon-btn ${isLoadingSummary ? 'is-syncing' : ''}" data-mc-action="refresh" data-focusable="true" aria-label="Atualizar dados" title="Atualizar dados">
              ${REFRESH_SVG}
            </button>
          </div>

          <div class="mc-hero-arena">
            <div class="mc-team-col">
              ${buildCrestHtml(art.homeBadge, art.homeName || m.homeTeam)}
              <strong class="mc-team-name">${escapeHtml(art.homeName || m.homeTeam)}</strong>
              ${homeReds > 0 ? `<span class="mc-red-pill">🟥 ${homeReds}</span>` : ''}
            </div>

            <div class="mc-score-col" id="mc-score-slot">
              ${buildScoreSlotHtml(m)}
            </div>

            <div class="mc-team-col">
              ${buildCrestHtml(art.awayBadge, art.awayName || m.awayTeam)}
              <strong class="mc-team-name">${escapeHtml(art.awayName || m.awayTeam)}</strong>
              ${awayReds > 0 ? `<span class="mc-red-pill">🟥 ${awayReds}</span>` : ''}
            </div>
          </div>

          ${
            chosenCh
              ? `<div class="mc-stream-bar">
                   <div class="mc-stream-info">
                     <span class="mc-stream-ch" id="mc-stream-ch">${escapeHtml(channelLabel)}</span>
                   </div>
                   <button type="button" class="btn btn-primary btn-compact btn-pill mc-watch-cta" data-mc-action="watch" data-focusable="true">
                     ${PLAY_SVG}<span id="mc-watch-label">${isLiveNow ? 'Ver em direto' : 'Abrir canal'}</span>
                   </button>
                 </div>`
              : ''
          }
        </header>

        <nav class="tabs-strip mc-tabs-strip" role="tablist" aria-label="Secções do jogo">
          <button type="button" class="tab-item ${activeTab === 'summary' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'summary' ? 'true' : 'false'}" data-mc-tab="summary" data-focusable="true">Resumo</button>
          <button type="button" class="tab-item ${activeTab === 'stats' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'stats' ? 'true' : 'false'}" data-mc-tab="stats" data-focusable="true">Estatísticas</button>
          <button type="button" class="tab-item ${activeTab === 'lineups' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'lineups' ? 'true' : 'false'}" data-mc-tab="lineups" data-focusable="true">11 Inicial</button>
          <button type="button" class="tab-item${activeTab === 'videos' ? ' active' : ''}${activeVideos.length === 0 ? ' hidden' : ''}" role="tab" aria-selected="${activeTab === 'videos' ? 'true' : 'false'}" data-mc-tab="videos" data-focusable="true">Golos / Resumo</button>
          <button type="button" class="tab-item ${activeTab === 'info' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'info' ? 'true' : 'false'}" data-mc-tab="info" data-focusable="true">Info</button>
        </nav>

        <div class="mc-body" id="mc-body">
          ${buildBodyHtml(m)}
        </div>
      </div>
    `;
  }

  /**
   * Atualização incremental in-place: mantém cabeçalho, botões e separadores no DOM
   * para nunca destruir o foco D-Pad na Android TV nem perder o scroll.
   */
  function patchDynamicRegions() {
    if (!activeMatch) return;
    const m = activeMatch;
    const scoreSlot = overlayEl.querySelector('#mc-score-slot');
    if (scoreSlot) {
      scoreSlot.innerHTML = buildScoreSlotHtml(m);
    }

    const refreshBtn = overlayEl.querySelector('#mc-refresh-btn');
    if (refreshBtn) {
      refreshBtn.classList.toggle('is-syncing', Boolean(isLoadingSummary));
    }

    const liveScore = getLiveScoreView(m);
    const isLiveNow = Boolean((activeSummary ? activeSummary.state === 'in' : m.isNow) || liveScore?.state === 'in');
    const watchLbl = overlayEl.querySelector('#mc-watch-label');
    if (watchLbl) {
      watchLbl.textContent = isLiveNow ? 'Ver em direto' : 'Abrir canal';
    }

    const hasLineups = !activeSummary || Boolean(activeSummary?.lineups?.available);
    const hasVideos = activeVideos.length > 0;
    if (!hasLineups && activeTab === 'lineups') {
      activeTab = 'summary';
      lineupPitchMode = 'full';
      activeVideos = [];
      loadedVideoIds = new Set();
    }
    if (!hasVideos && activeTab === 'videos') {
      activeTab = 'summary';
    }
    overlayEl.querySelectorAll('[data-mc-tab]').forEach((btn) => {
      if (btn.dataset.mcTab === 'lineups') {
        btn.classList.toggle('hidden', !hasLineups);
      } else if (btn.dataset.mcTab === 'videos') {
        btn.classList.toggle('hidden', !hasVideos);
      }
      const sel = btn.dataset.mcTab === activeTab;
      btn.classList.toggle('active', sel);
      btn.setAttribute('aria-selected', sel ? 'true' : 'false');
    });

    const bodyEl = overlayEl.querySelector('#mc-body');
    if (bodyEl) {
      const focusedNav =
        document.activeElement && bodyEl.contains(document.activeElement)
          ? document.activeElement.dataset?.actNav || ''
          : '';
      if (activeSummary?.activity) {
        selectedActivityMinute = resolveSelectedMinute(activeSummary.activity, selectedActivityMinute);
      }
      bodyEl.innerHTML = buildBodyHtml(m);
      if (focusedNav) {
        const nextBtn = bodyEl.querySelector(`[data-act-nav="${safeCssEscape(focusedNav)}"]`);
        if (nextBtn) nextBtn.focus({ preventScroll: true });
      }
    }
  }

  async function loadSummary(force = false) {
    if (!activeMatch || !activeMatch.leagueSlug || String(activeMatch.id).startsWith('custom:')) {
      isLoadingSummary = false;
      patchDynamicRegions();
      return;
    }
    const token = openToken;
    isLoadingSummary = true;
    summaryLoadFailed = false;
    patchDynamicRegions();

    const data = await fetchMatchSummary(activeMatch.leagueSlug, activeMatch.id, { force });
    if (token !== openToken) return;
    isLoadingSummary = false;
    if (data) {
      activeSummary = data;
      summaryLoadFailed = false;
      if (data.state === 'post' || data.completed) {
        stopPolling();
      }
      if (data.lineups?.available) {
        const hTeam = activeMatch.artwork?.homeName || activeMatch.homeTeam || data.lineups.home?.teamName || '';
        const aTeam = activeMatch.artwork?.awayName || activeMatch.awayTeam || data.lineups.away?.teamName || '';
        const hPlayers = [
          ...(data.lineups.home?.starters || []),
          ...(data.lineups.home?.bench || []).filter((p) => p?.subbedIn || Number(p?.events?.subInMinute) > 0),
          ...(data.lineups.home?.bench || [])
        ];
        const aPlayers = [
          ...(data.lineups.away?.starters || []),
          ...(data.lineups.away?.bench || []).filter((p) => p?.subbedIn || Number(p?.events?.subInMinute) > 0),
          ...(data.lineups.away?.bench || [])
        ];
        fetchSquadPhotosForMatch(
          hTeam,
          aTeam,
          () => {
            if (token === openToken && !overlayEl.classList.contains('hidden') && activeTab === 'lineups') {
              patchDynamicRegions();
            }
          },
          { homePlayers: hPlayers, awayPlayers: aPlayers, force }
        );
      }
      if (data.state !== 'pre') {
        fetchMatchVideos(activeMatch, data, { force })
          .then((vids) => {
            if (token !== openToken || overlayEl.classList.contains('hidden')) return;
            const prevKey = activeVideos.map((v) => v.id).join(',');
            const nextKey = (vids || []).map((v) => v.id).join(',');
            if (prevKey !== nextKey) {
              activeVideos = vids || [];
              patchDynamicRegions();
            }
          })
          .catch(() => {});
      }
    } else if (!activeSummary) {
      summaryLoadFailed = true;
    }
    patchDynamicRegions();
  }

  overlayEl.addEventListener('click', (event) => {
    const actBtn = event.target.closest('[data-mc-action]');
    if (actBtn) {
      const act = actBtn.dataset.mcAction;
      if (act === 'close') close();
      else if (act === 'refresh') loadSummary(true);
      else if (act === 'watch' && activeMatch?.sources?.length) {
        onWatchMatch?.(activeMatch);
      }
      return;
    }

    const tabBtn = event.target.closest('[data-mc-tab]');
    if (tabBtn) {
      activeTab = tabBtn.dataset.mcTab;
      patchDynamicRegions();
      return;
    }

    const pitchBtn = event.target.closest('[data-mc-pitch]');
    if (pitchBtn) {
      lineupPitchMode = pitchBtn.dataset.mcPitch || 'full';
      patchDynamicRegions();
      return;
    }

    const playGoalBtn = event.target.closest('[data-mc-play-video]');
    if (playGoalBtn) {
      const vidId = playGoalBtn.dataset.mcPlayVideo;
      if (vidId) {
        loadedVideoIds.add(vidId);
        activeTab = 'videos';
        patchDynamicRegions();
        const card = overlayEl.querySelector(`[data-vid-card="${safeCssEscape(vidId)}"]`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }

    const loadVidBtn = event.target.closest('[data-mc-load-video]');
    if (loadVidBtn) {
      const vidId = loadVidBtn.dataset.mcLoadVideo;
      if (vidId) {
        loadedVideoIds.add(vidId);
        patchDynamicRegions();
      }
      return;
    }

    const extVidBtn = event.target.closest('[data-mc-ext-video]');
    if (extVidBtn) {
      const url = extVidBtn.dataset.mcExtVideo || '';
      if (/^https?:\/\//i.test(url)) {
        const np = window.Capacitor?.Plugins?.NativePlayer;
        if (np && typeof np.openExternal === 'function') {
          np.openExternal({ url, isWeb: true, title: activeMatch?.title || 'VORTA' }).catch(() => {});
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      }
      return;
    }

    const navBtn = event.target.closest('[data-act-nav]');
    if (navBtn && activeSummary?.activity?.activeMinutes?.length) {
      const mins = activeSummary.activity.activeMinutes;
      const cur = resolveSelectedMinute(activeSummary.activity, selectedActivityMinute);
      const curIdx = Math.max(0, mins.indexOf(cur));
      const delta = navBtn.dataset.actNav === 'prev' ? -1 : 1;
      const nextIdx = (curIdx + delta + mins.length) % mins.length;
      updateActivitySelection(mins[nextIdx]);
      return;
    }

    const barTarget = event.target.closest('[data-act-min]');
    if (barTarget && activeSummary?.activity) {
      const minVal = Number(barTarget.dataset.actMin) || 0;
      if (minVal > 0) updateActivitySelection(minVal);
    }
  });

  function updateActivitySelection(nextMin) {
    if (!activeMatch || !activeSummary?.activity) return;
    const chosen = resolveSelectedMinute(activeSummary.activity, nextMin);
    if (!chosen) return;
    selectedActivityMinute = chosen;

    const readoutEl = overlayEl.querySelector('#mc-mom-readout');
    if (readoutEl) {
      readoutEl.innerHTML = buildInspectorReadoutInnerHtml(activeSummary.activity, chosen, activeMatch);
    }

    const svgEl = overlayEl.querySelector('.mc-mom-svg');
    if (svgEl) {
      const maxMin = Number(svgEl.dataset.maxMin) || 90;
      const padX = 8;
      const stepX = (640 - padX * 2) / maxMin;
      const selBand = svgEl.querySelector('#mc-mom-sel-band');
      if (selBand) {
        selBand.setAttribute('x', (padX + (chosen - 1) * stepX - 1).toFixed(1));
      }
      svgEl.querySelectorAll('[data-bar-min]').forEach((rect) => {
        rect.classList.toggle('is-selected', Number(rect.dataset.barMin) === chosen);
      });
    }
  }

  return {
    async open(match, sourceEl = null) {
      if (!match) return;
      openerEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      openToken += 1;
      const token = openToken;
      stopPolling();
      activeMatch = match;
      activeSummary = null;
      summaryLoadFailed = false;
      isLoadingSummary = Boolean(match.leagueSlug && !String(match.id).startsWith('custom:'));
      selectedActivityMinute = null;
      activeTab = 'summary';
      mountShell();
      clearTimeout(closeAnimTimer);
      closeAnimTimer = null;
      overlayEl.classList.remove('is-closing');
      overlayEl.classList.remove('hidden');
      overlayEl.scrollTop = 0;
      animateSharedElementToOverlay(sourceEl, overlayEl);

      // Focar elemento inicial para D-Pad na Android TV
      const initialFocus =
        overlayEl.querySelector('.mc-watch-cta') ||
        overlayEl.querySelector('.tab-item.active') ||
        overlayEl.querySelector('.btn-back');
      if (initialFocus) initialFocus.focus({ preventScroll: true });

      await loadSummary(false);

      // Validar se o overlay ainda está aberto para o mesmo jogo antes de criar o polling
      if (token !== openToken || overlayEl.classList.contains('hidden')) return;

      const isStillLive = activeSummary
        ? activeSummary.state === 'in' && !activeSummary.completed
        : Boolean(match.isNow || match.artwork?.liveScore?.state === 'in');

      if (isStillLive) {
        livePollTimer = setInterval(() => {
          if (token !== openToken || overlayEl.classList.contains('hidden')) {
            stopPolling();
            return;
          }
          loadSummary(true);
        }, 30000);
      }
    },
    close,
    isOpen: () => !overlayEl.classList.contains('hidden'),
    destroy: () => {
      openToken += 1;
      clearTimeout(closeAnimTimer);
      stopPolling();
      overlayEl.remove();
    }
  };
}

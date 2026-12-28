/**
 * Ponte do Leitor VORTA:
 * - No Android / Android TV lança o Media3 (ExoPlayer) + FFmpeg com OSD Broadcast Nórdico e EPG
 * - No browser usa o fallback HTML5 integrado
 */

import { PlayerManager } from '../player/player-manager.js';
import { buildChannelCatchupUrl, buildXtreamLiveUrl, resolveChannelUrl } from '../providers/xtream-adapter.js';
import { getEpgNowNext } from '../providers/epg-importer.js';
import { patchProfile, recordWatchHistory, toggleFavorite } from '../core/db.js';
import { logWarn } from '../core/logger.js';
import { focusManager } from '../core/focus.js';

const ASPECT_MODES = [
  { key: 'fit-contain', label: 'Original' },
  { key: 'fit-cover', label: 'Preencher' },
  { key: 'fit-fill', label: 'Esticar' }
];

export class PlayerOverlay {
  constructor(ctx) {
    this.ctx = ctx;
    this.isOpen = false;
    this.profile = null;
    this.playlist = [];
    this.epgMap = null;
    this.currentIndex = -1;
    this.currentChannel = null;
    this.currentUrl = '';
    this.aspectIdx = 0;
    this.osdTimer = null;
    this.unlockTimer = null;
    this.vodTickTimer = null;
    this.isVodMode = false;
    this.isLocked = false;
    this.isBuffering = false;
    this.bufferingText = '';
    this.webAudioDelayMs = 0;
    this.favoritesSet = new Set();
    this.onStateChange = () => {};

    this.els = {
      overlay: document.getElementById('player-overlay'),
      video: document.getElementById('video-element'),
      idleSpinner: document.getElementById('player-idle-spinner'),
      status: document.getElementById('player-status'),
      statusText: document.getElementById('player-status-text'),
      errorActions: document.getElementById('player-error-actions'),
      btnErrRetry: document.getElementById('btn-err-retry'),
      btnErrFormat: document.getElementById('btn-err-format'),
      btnErrExternal: document.getElementById('btn-err-external'),
      osd: document.getElementById('player-osd'),
      liveDot: document.getElementById('osd-live-dot'),
      title: document.getElementById('osd-title'),
      centerCluster: document.getElementById('osd-center-cluster'),
      centerLoader: document.getElementById('web-center-loader'),
      centerStatus: document.getElementById('osd-center-status'),
      engineBadge: document.getElementById('osd-engine-badge'),
      btnClose: document.getElementById('btn-player-close'),
      btnFav: document.getElementById('btn-player-fav'),
      btnLock: document.getElementById('btn-player-lock'),
      btnOptions: document.getElementById('btn-player-options'),
      lockOverlay: document.getElementById('player-lock-overlay'),
      btnUnlock: document.getElementById('btn-player-unlock'),
      settingsScrim: document.getElementById('player-settings-scrim'),
      btnSettingsClose: document.getElementById('btn-settings-close'),
      lblFormatVal: document.getElementById('lbl-format-val'),
      brightSlider: document.getElementById('web-bright-slider'),
      brightFill: document.getElementById('web-bright-fill'),
      volSlider: document.getElementById('web-vol-slider'),
      volFill: document.getElementById('web-vol-fill'),
      epgBlock: document.getElementById('osd-epg-block'),
      scrubPreview: document.getElementById('osd-scrub-preview'),
      scrubTime: document.getElementById('osd-scrub-time'),
      scrubRem: document.getElementById('osd-scrub-rem'),
      epgNow: document.getElementById('osd-epg-now'),
      timeRem: document.getElementById('osd-time-rem'),
      epgNext: document.getElementById('osd-epg-next'),
      epgFill: document.getElementById('osd-epg-fill'),
      vodSeek: document.getElementById('osd-vod-seek'),
      btnWebDelayMinus: document.getElementById('btn-web-delay-minus'),
      lblWebDelayVal: document.getElementById('lbl-web-delay-val'),
      btnWebDelayPlus: document.getElementById('btn-web-delay-plus'),
      btnPrev: document.getElementById('btn-ch-prev'),
      btnPlayPause: document.getElementById('btn-play-pause'),
      btnNext: document.getElementById('btn-ch-next'),
      btnDrawerOpen: document.getElementById('btn-drawer-open'),
      btnDrawerLabel: document.getElementById('btn-drawer-label'),
      btnAspect: document.getElementById('btn-aspect'),
      btnAspectLabel: document.getElementById('btn-aspect-label'),
      btnFormatToggle: document.getElementById('btn-format-toggle'),
      btnExternal: document.getElementById('btn-external'),
      drawer: document.getElementById('player-drawer'),
      drawerClose: document.getElementById('btn-drawer-close'),
      drawerList: document.getElementById('player-drawer-list')
    };

    this.manager = new PlayerManager(this.els.video, {
      onState: (st) => this.handlePlayerState(st),
      onEngine: (label) => {
        this.els.engineBadge.textContent = label;
      },
      onError: (msg) => this.showError(msg)
    });

    this.bindUi();
    this.unregisterKeys = focusManager.registerHandler((e) => this.handleKeyDown(e));
  }

  setPlayPauseIcon(isPlaying) {
    this.els.btnPlayPause.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${isPlaying ? 'i-pause' : 'i-play'}"/></svg>`;
  }

  formatTimeSec(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  updateWebVodProgress() {
    if (!this.isVodMode || !this.isOpen) return;
    const pos = Math.max(0, Number(this.els.video?.currentTime) || 0);
    const rawDur = Number(this.els.video?.duration);
    const dur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
    this.els.epgNow.textContent = this.formatTimeSec(pos);
    if (this.els.timeRem) {
      if (dur > 0) {
        this.els.timeRem.textContent = `-${this.formatTimeSec(Math.max(0, dur - pos))}`;
        this.els.timeRem.classList.remove('hidden');
      } else {
        this.els.timeRem.classList.add('hidden');
      }
    }
    const ratio = dur > 0 ? Math.max(0, Math.min(1, pos / dur)) : 0;
    this.els.epgFill.style.transform = `scaleX(${ratio})`;
    if (this.els.vodSeek) {
      this.els.vodSeek.value = String(Math.round(ratio * 1000));
    }
  }

  syncWebRails() {
    if (this.els.volSlider && this.els.volFill) {
      const volPct = Math.round((this.els.video.muted ? 0 : this.els.video.volume) * 100);
      this.els.volSlider.value = String(volPct);
      this.els.volFill.style.transform = `scaleY(${volPct / 100})`;
    }
    if (this.els.brightSlider && this.els.brightFill) {
      const bVal = Number(this.els.brightSlider.value) || 100;
      const frac = Math.max(0, Math.min(1, (bVal - 35) / 95));
      this.els.brightFill.style.transform = `scaleY(${frac})`;
    }
  }

  setLocked(locked) {
    this.isLocked = Boolean(locked);
    clearTimeout(this.unlockTimer);
    if (this.isLocked) {
      this.closeSettings();
      this.closeDrawer();
      this.hideOsd();
      this.els.lockOverlay.classList.remove('hidden');
      this.revealUnlockTemp();
    } else {
      this.els.lockOverlay.classList.add('hidden');
      this.showOsd();
    }
  }

  revealUnlockTemp() {
    if (!this.isLocked) return;
    this.els.btnUnlock.classList.remove('hidden');
    clearTimeout(this.unlockTimer);
    this.unlockTimer = setTimeout(() => {
      if (this.isLocked) this.els.btnUnlock.classList.add('hidden');
    }, 3000);
  }

  openSettings() {
    this.updateFormatButton();
    this.els.settingsScrim.classList.remove('hidden');
    clearTimeout(this.osdTimer);
    const first = this.els.settingsScrim.querySelector('.row:not(.hidden)') || this.els.btnSettingsClose;
    first?.focus();
  }

  closeSettings() {
    if (!this.els.settingsScrim || this.els.settingsScrim.classList.contains('hidden')) return false;
    this.els.settingsScrim.classList.add('hidden');
    this.showOsd();
    this.els.btnOptions?.focus();
    return true;
  }

  bindUi() {
    this.els.video.addEventListener('click', () => {
      if (this.isLocked) {
        this.revealUnlockTemp();
        return;
      }
      if (!this.els.settingsScrim.classList.contains('hidden')) {
        this.closeSettings();
        return;
      }
      if (!this.els.drawer.classList.contains('hidden')) {
        this.closeDrawer();
        return;
      }
      if (this.els.osd.classList.contains('osd-hidden')) {
        this.showOsd();
      } else {
        this.hideOsd();
      }
    });

    this.els.osd.addEventListener('pointerdown', () => this.bumpOsdTimer(), { passive: true });

    this.els.btnClose.addEventListener('click', () => this.close());
    this.els.btnPrev.addEventListener('click', () => {
      if (this.isVodMode) {
        this.els.video.currentTime = Math.max(0, (this.els.video.currentTime || 0) - 10);
        this.updateWebVodProgress();
        this.bumpOsdTimer();
      } else {
        this.zap(-1);
      }
    });
    this.els.btnNext.addEventListener('click', () => {
      if (this.isVodMode) {
        const dur = Number.isFinite(this.els.video.duration) ? this.els.video.duration : Infinity;
        this.els.video.currentTime = Math.min(dur, (this.els.video.currentTime || 0) + 10);
        this.updateWebVodProgress();
        this.bumpOsdTimer();
      } else {
        this.zap(1);
      }
    });

    this.els.btnPlayPause.addEventListener('click', () => {
      const playing = this.manager.togglePlayPause();
      this.setPlayPauseIcon(playing);
      this.bumpOsdTimer();
    });

    this.els.btnAspect.addEventListener('click', () => {
      this.aspectIdx = (this.aspectIdx + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[this.aspectIdx];
      this.els.video.className = `video-surface ${mode.key}`;
      this.els.btnAspectLabel.textContent = `Proporção · ${mode.label}`;
      this.bumpOsdTimer();
    });

    this.els.btnLock?.addEventListener('click', () => this.setLocked(true));
    this.els.lockOverlay?.addEventListener('click', () => this.revealUnlockTemp());
    this.els.btnUnlock?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setLocked(false);
    });

    this.els.btnOptions?.addEventListener('click', () => this.openSettings());
    this.els.btnSettingsClose?.addEventListener('click', () => this.closeSettings());
    this.els.settingsScrim?.addEventListener('click', (e) => {
      if (e.target === this.els.settingsScrim) this.closeSettings();
    });

    this.els.brightSlider?.addEventListener('input', () => {
      const val = Number(this.els.brightSlider.value) || 100;
      this.els.video.style.filter = val === 100 ? '' : `brightness(${val / 100})`;
      this.syncWebRails();
      this.bumpOsdTimer();
    });

    this.els.volSlider?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, Number(this.els.volSlider.value) || 0));
      this.els.video.muted = pct === 0;
      this.els.video.volume = pct / 100;
      this.syncWebRails();
      this.bumpOsdTimer();
    });

    const hideWebScrub = () => this.els.scrubPreview?.classList.add('hidden');
    this.els.vodSeek?.addEventListener('input', () => {
      if (!this.isVodMode) return;
      const dur = Number(this.els.video?.duration);
      if (Number.isFinite(dur) && dur > 0) {
        const ratio = Math.max(0, Math.min(1, Number(this.els.vodSeek.value) / 1000));
        const targetSec = dur * ratio;
        this.els.video.currentTime = targetSec;
        this.updateWebVodProgress();
        if (this.els.scrubPreview) {
          this.els.scrubTime.textContent = this.formatTimeSec(targetSec);
          this.els.scrubRem.textContent = `-${this.formatTimeSec(Math.max(0, dur - targetSec))}`;
          const pct = Math.max(12, Math.min(88, Math.round(ratio * 100)));
          this.els.scrubPreview.style.left = `${pct}%`;
          this.els.scrubPreview.classList.remove('hidden');
        }
      }
      this.bumpOsdTimer();
    });
    this.els.vodSeek?.addEventListener('change', hideWebScrub);
    this.els.vodSeek?.addEventListener('pointerup', hideWebScrub);

    const stepWebDelay = (delta) => {
      this.webAudioDelayMs = Math.max(-2000, Math.min(2000, this.webAudioDelayMs + delta));
      if (this.els.lblWebDelayVal) {
        this.els.lblWebDelayVal.textContent = this.webAudioDelayMs === 0 ? '0 ms' : `${this.webAudioDelayMs > 0 ? '+' : ''}${this.webAudioDelayMs} ms`;
      }
    };
    this.els.btnWebDelayMinus?.addEventListener('click', () => stepWebDelay(-50));
    this.els.btnWebDelayPlus?.addEventListener('click', () => stepWebDelay(50));

    this.els.btnFav.addEventListener('click', async () => {
      if (!this.profile || !this.currentChannel) return;
      const isFav = await toggleFavorite(this.profile.id, this.currentChannel);
      if (isFav) this.favoritesSet.add(this.currentChannel.id);
      else this.favoritesSet.delete(this.currentChannel.id);
      this.updateFavButton();
      this.onStateChange({ type: 'favorite', channelId: this.currentChannel.id, isFav });
      this.ctx.toast(isFav ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
    });

    const toggleXtreamFormat = async () => {
      if (!this.profile || this.profile.type !== 'xtream' || !this.currentChannel) return;
      const cur = this.profile.preferences?.liveFormat || 'm3u8';
      const next = cur === 'm3u8' ? 'ts' : 'm3u8';
      this.profile = await patchProfile(
        this.profile.id,
        { preferences: { liveFormat: next } },
        this.profile
      );
      this.onStateChange({ type: 'profileUpdated', profile: this.profile });
      this.updateFormatButton();
      this.closeSettings();
      this.ctx.toast(`Protocolo alterado para ${next.toUpperCase()}.`);
      this.playIndex(this.currentIndex);
    };

    this.els.btnFormatToggle.addEventListener('click', toggleXtreamFormat);
    this.els.btnErrFormat.addEventListener('click', toggleXtreamFormat);

    const launchExternal = async () => {
      if (!this.currentUrl) return;
      this.closeSettings();
      try {
        this.manager.stop();
        await PlayerManager.openExternal(this.currentUrl, this.currentChannel?.name || '');
      } catch (err) {
        this.ctx.toast(err.message || 'Erro ao abrir leitor externo.');
      }
    };

    this.els.btnExternal.addEventListener('click', launchExternal);
    this.els.btnErrExternal.addEventListener('click', launchExternal);

    this.els.btnErrRetry.addEventListener('click', () => {
      if (this.currentIndex >= 0) this.playIndex(this.currentIndex);
    });

    this.els.btnDrawerOpen.addEventListener('click', () => this.openDrawer());
    this.els.drawerClose.addEventListener('click', () => this.closeDrawer());
  }

  async open({ profile, playlist, startIndex, favoritesSet, epgMap, liveMatches = [], onStateChange }) {
    this.profile = profile;
    this.playlist = playlist || [];
    this.favoritesSet = favoritesSet || new Set();
    this.epgMap = epgMap || null;
    this.liveMatches = Array.isArray(liveMatches) ? liveMatches : [];
    this.onStateChange = onStateChange || (() => {});

    const nativePlugin = window.Capacitor?.Plugins?.NativePlayer;
    if (nativePlugin && typeof nativePlugin.play === 'function') {
      await this.openNativeMedia3(nativePlugin, startIndex);
      return;
    }

    this.isOpen = true;
    this.els.overlay.classList.remove('hidden');
    this.playIndex(startIndex);
    this.showOsd();
  }

  async openNativeMedia3(nativePlugin, startIndex) {
    try {
      const isXtream = this.profile.type === 'xtream';
      const liveFormat = this.profile.preferences?.liveFormat || 'm3u8';
      const shiftHours = this.profile.preferences?.epgShiftHours || 0;
      const nowTs = Date.now();

      // Janela centrada de até 400 canais para serialização rápida na ponte JS -> Android
      const MAX_NATIVE_WINDOW = 400;
      const total = this.playlist.length;
      const winStart =
        total > MAX_NATIVE_WINDOW
          ? Math.max(0, Math.min(startIndex - 150, total - MAX_NATIVE_WINDOW))
          : 0;
      const winEnd = Math.min(total, winStart + MAX_NATIVE_WINDOW);
      const localStartIndex = Math.max(0, startIndex - winStart);

      // Mapa de fontes alternativas do mesmo jogo em direto para failover automático no leitor nativo
      const matchAltByChannelId = new Map();
      const serializeAltSource = (altCh) => {
        const altEntry = {
          id: altCh.id,
          name: altCh.name,
          url: resolveChannelUrl(this.profile, altCh, liveFormat)
        };
        if (isXtream && altCh.streamId) {
          altEntry.hlsUrl = buildXtreamLiveUrl(this.profile, altCh.streamId, 'm3u8');
          altEntry.tsUrl = buildXtreamLiveUrl(this.profile, altCh.streamId, 'ts');
        }
        if (altCh.headers) altEntry.headers = altCh.headers;
        if (altCh.drm) altEntry.drm = altCh.drm;
        return altEntry;
      };

      for (let i = 0; i < this.liveMatches.length; i++) {
        const m = this.liveMatches[i];
        const srcs = Array.isArray(m?.sources) ? m.sources.filter(Boolean) : [];
        if (srcs.length <= 1) continue;
        for (let s = 0; s < srcs.length; s++) {
          const curSrc = srcs[s];
          if (!curSrc?.id || matchAltByChannelId.has(curSrc.id)) continue;
          const alts = [];
          for (let k = 0; k < srcs.length && alts.length < 5; k++) {
            if (srcs[k]?.id && srcs[k].id !== curSrc.id) {
              alts.push(serializeAltSource(srcs[k]));
            }
          }
          if (alts.length > 0) matchAltByChannelId.set(curSrc.id, alts);
        }
      }

      const nativePlaylist = new Array(winEnd - winStart);
      for (let i = winStart; i < winEnd; i++) {
        const ch = this.playlist[i];
        const epg = getEpgNowNext(this.epgMap, ch.tvgKey, shiftHours, nowTs);
        const startTs = epg?.current?.startTs || 0;
        const endTs = epg?.current?.endTs || 0;
        const catchupUrl = startTs > 0
          ? buildChannelCatchupUrl(this.profile, ch, startTs, endTs, nowTs)
          : '';
        const entry = {
          id: ch.id,
          name: ch.name,
          url: resolveChannelUrl(this.profile, ch, liveFormat),
          isFav: this.favoritesSet.has(ch.id),
          epgNow: epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : '',
          epgNext: epg?.next ? `${epg.next.time} ${epg.next.title}` : '',
          epgStartMs: startTs,
          epgEndMs: endTs
        };
        if (isXtream) {
          entry.hlsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'm3u8');
          entry.tsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'ts');
        }
        if (ch.headers) entry.headers = ch.headers;
        if (ch.drm) entry.drm = ch.drm;
        if (catchupUrl) {
          entry.catchupUrl = catchupUrl;
          entry.catchupTitle = epg?.current?.title || ch.name;
        }
        const matchAlts = matchAltByChannelId.get(ch.id);
        if (matchAlts) {
          entry.altSources = matchAlts;
        }
        nativePlaylist[i - winStart] = entry;
      }

      const initialCh = this.playlist[startIndex];
      if (initialCh) {
        recordWatchHistory(this.profile.id, initialCh).catch((err) => logWarn('player.history', err));
        this.onStateChange({ type: 'playing', channel: initialCh, index: startIndex });
      }

      const nativeLiveMatches = [];
      for (let i = 0; i < this.liveMatches.length; i++) {
        const m = this.liveMatches[i];
        const ch = m?.sources?.[0];
        if (!ch) continue;
        const epg = getEpgNowNext(this.epgMap, ch.tvgKey, shiftHours, nowTs);
        const sc = m.artwork?.liveScore;
        const entry = {
          title: m.title || ch.name,
          score: sc ? `${sc.home}-${sc.away}` : '',
          clock: sc?.clock || '',
          channelId: ch.id,
          channelName: ch.name,
          url: resolveChannelUrl(this.profile, ch, liveFormat),
          isFav: this.favoritesSet.has(ch.id),
          epgNow: epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : (m.title || ''),
          epgNext: epg?.next ? `${epg.next.time} ${epg.next.title}` : '',
          epgStartMs: epg?.current?.startTs || m.startTs || 0,
          epgEndMs: epg?.current?.endTs || m.endTs || 0
        };
        if (isXtream) {
          entry.hlsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'm3u8');
          entry.tsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'ts');
        }
        if (ch.headers) entry.headers = ch.headers;
        if (ch.drm) entry.drm = ch.drm;
        const matchAlts = matchAltByChannelId.get(ch.id);
        if (matchAlts) entry.altSources = matchAlts;
        nativeLiveMatches.push(entry);
      }

      const result = await nativePlugin.play({
        playlist: nativePlaylist,
        liveMatches: nativeLiveMatches,
        startIndex: localStartIndex,
        isXtream,
        liveFormat
      });

      if (result && !result.cancelled) {
        if (isXtream && result.liveFormat && result.liveFormat !== liveFormat) {
          this.profile = await patchProfile(
            this.profile.id,
            { preferences: { liveFormat: result.liveFormat } },
            this.profile
          );
          this.onStateChange({ type: 'profileUpdated', profile: this.profile });
        }

        const favChanges = Array.isArray(result.favoriteChanges) ? result.favoriteChanges : [];
        for (const change of favChanges) {
          const target = this.playlist.find((c) => c.id === change.id);
          if (!target) continue;
          const currentlyFav = this.favoritesSet.has(target.id);
          if (Boolean(change.isFav) !== currentlyFav) {
            await toggleFavorite(this.profile.id, target);
            if (change.isFav) this.favoritesSet.add(target.id);
            else this.favoritesSet.delete(target.id);
            this.onStateChange({ type: 'favorite', channelId: target.id, isFav: Boolean(change.isFav) });
          }
        }

        const localLastIdx = typeof result.lastIndex === 'number' ? result.lastIndex : localStartIndex;
        const globalLastIdx = Math.max(0, Math.min(total - 1, winStart + localLastIdx));
        let lastCh = null;
        if (result.lastChannelId) {
          lastCh =
            this.playlist.find((c) => c.id === result.lastChannelId) ||
            this.liveMatches.map((m) => m.sources?.[0]).find((c) => c && c.id === result.lastChannelId) ||
            null;
        }
        if (!lastCh) lastCh = this.playlist[globalLastIdx];
        if (lastCh) {
          await recordWatchHistory(this.profile.id, lastCh);
          this.onStateChange({ type: 'playing', channel: lastCh, index: globalLastIdx });
        }
      }

      this.onStateChange({ type: 'closed', channel: this.playlist[startIndex] });
    } catch (err) {
      this.ctx.toast(`Erro Media3: ${err?.message || err}`);
    }
  }

  async openVod({
    profile,
    item,
    season = null,
    episode = null,
    streams = [],
    selectedStreamIdx = 0,
    subtitles = [],
    startPositionMs = 0,
    onProgress
  }) {
    const chosen = streams[selectedStreamIdx] || streams[0];
    if (!chosen) return;

    const epTag = season && episode ? ` · T${season}:E${episode}` : '';
    const vodTitle = `${item.title}${epTag}`;
    const vodMeta = [chosen.resolution, chosen.hdr, chosen.audio, chosen.sizeLabel].filter(Boolean).join(' · ');

    const nativePlugin = window.Capacitor?.Plugins?.NativePlayer;
    if (nativePlugin && typeof nativePlugin.play === 'function') {
      try {
        const nativePlaylist = streams.map((st, idx) => ({
          id: `${item.type}_${item.tmdbId}_${idx}`,
          name: vodTitle,
          filename: st.filename || '',
          url: st.url,
          isVod: true,
          vodMeta: [st.resolution, st.hdr, st.audio, st.sizeLabel].filter(Boolean).join(' · '),
          startPositionMs: idx === selectedStreamIdx ? startPositionMs : 0,
          subtitles
        }));

        const result = await nativePlugin.play({
          playlist: nativePlaylist,
          liveMatches: [],
          startIndex: selectedStreamIdx,
          isXtream: false,
          liveFormat: 'm3u8'
        });

        if (result && !result.cancelled && result.isVod) {
          await onProgress?.({
            positionMs: Number(result.positionMs) || 0,
            durationMs: Number(result.durationMs) || 0
          });
        }
      } catch (err) {
        this.ctx.toast(`Erro Media3 VOD: ${err?.message || err}`);
      }
      return;
    }

    this.profile = profile;
    this.playlist = [{ id: `${item.type}_${item.tmdbId}`, name: vodTitle, url: chosen.url }];
    this.currentIndex = 0;
    this.currentChannel = this.playlist[0];
    this.currentUrl = chosen.url;
    this.isOpen = true;
    this.isVodMode = true;
    this.isLocked = false;
    this.els.lockOverlay.classList.add('hidden');

    this.els.overlay.classList.remove('hidden');
    this.els.overlay.classList.add('is-vod');
    this.els.liveDot.classList.add('hidden');
    this.els.btnFav.classList.add('hidden');
    this.els.title.textContent = vodTitle;
    this.els.epgBlock.classList.remove('hidden');
    this.els.epgNext.textContent = vodMeta || '';
    this.els.epgNext.classList.toggle('hidden', !vodMeta);
    this.els.vodSeek.classList.remove('hidden');
    this.els.btnPrev.classList.remove('hidden');
    this.els.btnNext.classList.remove('hidden');
    this.els.btnDrawerOpen.classList.add('hidden');
    this.els.btnFormatToggle.classList.add('hidden');
    this.setPlayPauseIcon(true);
    this.syncWebRails();
    clearInterval(this.vodTickTimer);
    this.vodTickTimer = setInterval(() => this.updateWebVodProgress(), 1000);
    this.updateWebVodProgress();
    this.showOsd();

    if (this._vodMetaCleanup) {
      this._vodMetaCleanup();
      this._vodMetaCleanup = null;
    }
    const onLoadedMeta = () => {
      if (startPositionMs > 5000 && this.els.video.duration > 0) {
        this.els.video.currentTime = startPositionMs / 1000;
      }
      this.els.video.removeEventListener('loadedmetadata', onLoadedMeta);
      this._vodMetaCleanup = null;
    };
    this._vodMetaCleanup = () => this.els.video.removeEventListener('loadedmetadata', onLoadedMeta);
    this.els.video.addEventListener('loadedmetadata', onLoadedMeta);

    this.onStateChange = async (ev) => {
      if (ev.type === 'closed') {
        const posMs = Number(ev.positionMs) || 0;
        const durMs = Number(ev.durationMs) || 0;
        this.onStateChange = () => {};
        await onProgress?.({ positionMs: posMs, durationMs: durMs });
      }
    };

    this.manager.play(chosen.url);
  }

  close() {
    if (!this.isOpen) return false;
    const rawPos = Number(this.els.video?.currentTime) || 0;
    const rawDur = Number(this.els.video?.duration);
    const positionMs = Math.floor(rawPos * 1000);
    const durationMs = Number.isFinite(rawDur) && rawDur > 0 ? Math.floor(rawDur * 1000) : 0;

    if (this._vodMetaCleanup) {
      this._vodMetaCleanup();
      this._vodMetaCleanup = null;
    }

    this.closeSettings();
    this.closeDrawer();
    this.manager.stop();
    clearTimeout(this.osdTimer);
    clearTimeout(this.unlockTimer);
    clearInterval(this.vodTickTimer);
    this.isVodMode = false;
    this.isLocked = false;
    this.isBuffering = false;
    this.bufferingText = '';
    this.els.idleSpinner?.classList.add('hidden');
    this.els.lockOverlay.classList.add('hidden');
    this.els.video.style.filter = '';

    this.isOpen = false;
    this.els.overlay.classList.remove('is-vod');
    this.els.timeRem?.classList.add('hidden');
    this.els.scrubPreview?.classList.add('hidden');
    this.els.overlay.classList.add('hidden');
    this.onStateChange({ type: 'closed', channel: this.currentChannel, positionMs, durationMs });
    return true;
  }

  playIndex(index) {
    if (!this.playlist.length) return;
    const bounded = ((index % this.playlist.length) + this.playlist.length) % this.playlist.length;
    this.currentIndex = bounded;
    this.currentChannel = this.playlist[bounded];
    this.currentUrl = resolveChannelUrl(this.profile, this.currentChannel);

    this.isVodMode = false;
    this.els.overlay.classList.remove('is-vod');
    this.els.timeRem?.classList.add('hidden');
    this.els.scrubPreview?.classList.add('hidden');
    clearInterval(this.vodTickTimer);
    this.els.liveDot.classList.remove('hidden');
    this.els.btnFav.classList.remove('hidden');
    this.els.vodSeek.classList.add('hidden');
    this.els.title.textContent = `${bounded + 1} · ${this.currentChannel.name}`;
    this.els.btnPrev.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnNext.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnDrawerOpen.classList.remove('hidden');
    this.els.btnDrawerLabel.textContent = 'Lista de canais';
    this.setPlayPauseIcon(true);
    this.syncWebRails();

    const shiftHours = this.profile?.preferences?.epgShiftHours || 0;
    const epg = getEpgNowNext(this.epgMap, this.currentChannel.tvgKey, shiftHours);
    this.els.epgBlock.classList.remove('hidden');
    if (epg?.current) {
      this.els.epgNow.textContent = `Agora: ${epg.current.title}`;
      this.els.epgNext.textContent = epg.next ? `Próximo: ${epg.next.time} · ${epg.next.title}` : '';
      this.els.epgNext.classList.toggle('hidden', !epg.next);
      this.els.epgFill.style.transform = `scaleX(${Math.max(0, Math.min(100, Number(epg.current.progressPct) || 0)) / 100})`;
    } else {
      this.els.epgNow.textContent = 'Agora: Emissão em direto';
      this.els.epgNext.textContent = '';
      this.els.epgNext.classList.add('hidden');
      this.els.epgFill.style.transform = 'scaleX(1)';
    }

    this.updateFavButton();
    this.updateFormatButton();
    this.showOsd();

    recordWatchHistory(this.profile.id, this.currentChannel).catch(() => {});
    this.onStateChange({ type: 'playing', channel: this.currentChannel, index: bounded });
    this.manager.play(this.currentUrl);
  }

  zap(delta) {
    if (this.playlist.length <= 1) return;
    this.playIndex(this.currentIndex + delta);
  }

  syncWebLoadingUi() {
    const hasError = !this.els.status.classList.contains('hidden');
    const osdVisible = !this.els.osd.classList.contains('osd-hidden');

    if (hasError) {
      this.els.idleSpinner?.classList.add('hidden');
      this.els.centerCluster?.classList.add('is-hidden-slot');
      this.els.centerLoader?.classList.add('hidden');
      this.els.centerStatus?.classList.add('hidden');
      return;
    }

    this.els.centerCluster?.classList.remove('is-hidden-slot');

    if (this.isBuffering) {
      if (osdVisible) {
        this.els.idleSpinner?.classList.add('hidden');
        this.els.btnPlayPause.classList.add('is-hidden-slot');
        this.els.btnPlayPause.disabled = true;
        this.els.centerLoader?.classList.remove('hidden');
        if (this.els.centerStatus) {
          this.els.centerStatus.textContent = this.bufferingText || 'A carregar...';
          this.els.centerStatus.classList.remove('hidden');
        }
      } else {
        this.els.centerLoader?.classList.add('hidden');
        this.els.centerStatus?.classList.add('hidden');
        this.els.btnPlayPause.classList.remove('is-hidden-slot');
        this.els.btnPlayPause.disabled = false;
        this.els.idleSpinner?.classList.remove('hidden');
      }
    } else {
      this.els.idleSpinner?.classList.add('hidden');
      this.els.centerLoader?.classList.add('hidden');
      this.els.centerStatus?.classList.add('hidden');
      this.els.btnPlayPause.classList.remove('is-hidden-slot');
      this.els.btnPlayPause.disabled = false;
    }
  }

  handlePlayerState({ status, text }) {
    if (status === 'loading' || status === 'reconnecting') {
      this.els.status.classList.add('hidden');
      this.isBuffering = true;
      this.bufferingText = text || 'A sintonizar...';
      this.syncWebLoadingUi();
    } else if (status === 'playing') {
      this.isBuffering = false;
      this.bufferingText = '';
      this.els.status.classList.add('hidden');
      this.setPlayPauseIcon(true);
      this.syncWebLoadingUi();
      this.bumpOsdTimer();
    } else if (status === 'paused') {
      this.isBuffering = false;
      this.setPlayPauseIcon(false);
      this.syncWebLoadingUi();
      this.showOsd(false);
    } else if (status === 'idle') {
      this.isBuffering = false;
      this.bufferingText = '';
      this.els.status.classList.add('hidden');
      this.syncWebLoadingUi();
    }
  }

  showError(message) {
    this.isBuffering = false;
    this.bufferingText = '';
    this.els.status.classList.remove('hidden');
    this.els.statusText.textContent = message;
    this.els.errorActions.classList.remove('hidden');
    this.els.btnErrFormat.classList.toggle('hidden', this.profile?.type !== 'xtream');
    this.showOsd(false);
    this.syncWebLoadingUi();
    this.els.btnErrRetry.focus();
  }

  updateFavButton() {
    const active = Boolean(this.currentChannel && this.favoritesSet.has(this.currentChannel.id));
    this.els.btnFav.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${active ? 'i-star-filled' : 'i-star'}"/></svg>`;
    this.els.btnFav.classList.toggle('is-fav', active);
  }

  updateFormatButton() {
    const show = this.profile?.type === 'xtream';
    this.els.btnFormatToggle.classList.toggle('hidden', !show);
    if (show) {
      const fmt = (this.profile.preferences?.liveFormat || 'm3u8').toUpperCase();
      if (this.els.lblFormatVal) this.els.lblFormatVal.textContent = fmt === 'M3U8' ? 'HLS (.m3u8)' : 'MPEG-TS (.ts)';
    }
  }

  openDrawer() {
    this.els.drawer.classList.remove('hidden');
    clearTimeout(this.osdTimer);

    const start = Math.max(0, this.currentIndex - 40);
    const end = Math.min(this.playlist.length, start + 200);
    this.els.drawerList.replaceChildren();

    for (let i = start; i < end; i++) {
      const ch = this.playlist[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `menu-item${i === this.currentIndex ? ' active' : ''}`;
      btn.dataset.focusable = 'true';
      btn.textContent = `${i + 1}. ${ch.name}`;
      btn.addEventListener('click', () => {
        this.playIndex(i);
        this.closeDrawer();
      });
      this.els.drawerList.appendChild(btn);
    }

    const activeBtn = this.els.drawerList.querySelector('.menu-item.active') || this.els.drawerList.firstElementChild;
    if (activeBtn) {
      activeBtn.focus();
      activeBtn.scrollIntoView({ block: 'center' });
    }
  }

  closeDrawer() {
    if (this.els.drawer.classList.contains('hidden')) return false;
    this.els.drawer.classList.add('hidden');
    this.showOsd();
    this.els.btnDrawerOpen.focus();
    return true;
  }

  showOsd(autoHide = true) {
    this.els.osd.classList.remove('osd-hidden');
    this.syncWebLoadingUi();
    clearTimeout(this.osdTimer);
    if (autoHide) this.bumpOsdTimer();
  }

  hideOsd() {
    clearTimeout(this.osdTimer);
    this.els.osd.classList.add('osd-hidden');
    this.syncWebLoadingUi();
  }

  bumpOsdTimer() {
    clearTimeout(this.osdTimer);
    this.osdTimer = setTimeout(() => {
      if (this.els.drawer.classList.contains('hidden') && this.els.settingsScrim.classList.contains('hidden') && this.els.status.classList.contains('hidden')) {
        this.els.osd.classList.add('osd-hidden');
        this.syncWebLoadingUi();
      }
    }, 4000);
  }

  handleBackAction() {
    if (!this.isOpen) return false;
    if (this.isLocked) { this.setLocked(false); return true; }
    if (this.closeSettings()) return true;
    if (this.closeDrawer()) return true;
    return this.close();
  }

  handleKeyDown(event) {
    if (!this.isOpen) return false;
    const key = event.key;

    if (key === 'Escape' || key === 'Backspace') {
      event.preventDefault();
      this.handleBackAction();
      return true;
    }

    if (!this.els.drawer.classList.contains('hidden')) return false;

    const osdHidden = this.els.osd.classList.contains('osd-hidden');
    if (key === 'ChannelUp' || key === 'PageUp' || (osdHidden && key === 'ArrowUp')) {
      event.preventDefault();
      this.zap(1);
      return true;
    }
    if (key === 'ChannelDown' || key === 'PageDown' || (osdHidden && key === 'ArrowDown')) {
      event.preventDefault();
      this.zap(-1);
      return true;
    }
    if (osdHidden && (key === 'Enter' || key === 'ArrowLeft' || key === 'ArrowRight')) {
      event.preventDefault();
      this.showOsd();
      this.els.btnPlayPause.focus();
      return true;
    }

    this.bumpOsdTimer();
    return false;
  }
}

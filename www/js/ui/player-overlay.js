/**
 * Ponte do Leitor VORTA:
 * - No Android / Android TV lança o Media3 (ExoPlayer) + FFmpeg com OSD minimalista e EPG
 * - No browser usa o fallback HTML5 minimalista
 */

import { PlayerManager } from '../player/player-manager.js';
import { buildXtreamLiveUrl, resolveChannelUrl } from '../providers/xtream-adapter.js';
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
    this.favoritesSet = new Set();
    this.onStateChange = () => {};

    this.els = {
      overlay: document.getElementById('player-overlay'),
      video: document.getElementById('video-element'),
      status: document.getElementById('player-status'),
      spinner: document.getElementById('player-spinner'),
      statusText: document.getElementById('player-status-text'),
      errorActions: document.getElementById('player-error-actions'),
      btnErrRetry: document.getElementById('btn-err-retry'),
      btnErrFormat: document.getElementById('btn-err-format'),
      btnErrExternal: document.getElementById('btn-err-external'),
      osd: document.getElementById('player-osd'),
      title: document.getElementById('osd-title'),
      subtitle: document.getElementById('osd-subtitle'),
      engineBadge: document.getElementById('osd-engine-badge'),
      btnClose: document.getElementById('btn-player-close'),
      btnFav: document.getElementById('btn-player-fav'),
      epgBlock: document.getElementById('osd-epg-block'),
      epgNow: document.getElementById('osd-epg-now'),
      epgNext: document.getElementById('osd-epg-next'),
      epgFill: document.getElementById('osd-epg-fill'),
      btnPrev: document.getElementById('btn-ch-prev'),
      btnPlayPause: document.getElementById('btn-play-pause'),
      btnNext: document.getElementById('btn-ch-next'),
      btnDrawerOpen: document.getElementById('btn-drawer-open'),
      btnAspect: document.getElementById('btn-aspect'),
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

  bindUi() {
    this.els.video.addEventListener('click', () => {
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
    this.els.btnPrev.addEventListener('click', () => this.zap(-1));
    this.els.btnNext.addEventListener('click', () => this.zap(1));

    this.els.btnPlayPause.addEventListener('click', () => {
      const playing = this.manager.togglePlayPause();
      this.els.btnPlayPause.textContent = playing ? 'Pausa' : 'Retomar';
      this.bumpOsdTimer();
    });

    this.els.btnAspect.addEventListener('click', () => {
      this.aspectIdx = (this.aspectIdx + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[this.aspectIdx];
      this.els.video.className = `video-surface ${mode.key}`;
      this.els.btnAspect.textContent = mode.label;
      this.bumpOsdTimer();
    });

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
      this.ctx.toast(`Protocolo alterado para ${next.toUpperCase()}.`);
      this.playIndex(this.currentIndex);
    };

    this.els.btnFormatToggle.addEventListener('click', toggleXtreamFormat);
    this.els.btnErrFormat.addEventListener('click', toggleXtreamFormat);

    const launchExternal = async () => {
      if (!this.currentUrl) return;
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

      const nativePlaylist = new Array(winEnd - winStart);
      for (let i = winStart; i < winEnd; i++) {
        const ch = this.playlist[i];
        const epg = getEpgNowNext(this.epgMap, ch.tvgKey, shiftHours, nowTs);
        const entry = {
          id: ch.id,
          name: ch.name,
          url: resolveChannelUrl(this.profile, ch, liveFormat),
          isFav: this.favoritesSet.has(ch.id),
          epgNow: epg?.current ? `${epg.current.timeRange} · ${epg.current.title}` : '',
          epgNext: epg?.next ? `${epg.next.time} ${epg.next.title}` : '',
          epgStartMs: epg?.current?.startTs || 0,
          epgEndMs: epg?.current?.endTs || 0
        };
        if (isXtream) {
          entry.hlsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'm3u8');
          entry.tsUrl = buildXtreamLiveUrl(this.profile, ch.streamId, 'ts');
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

    this.els.overlay.classList.remove('hidden');
    this.els.title.textContent = vodTitle;
    this.els.subtitle.textContent = vodMeta || 'Real-Debrid VOD';
    this.els.epgBlock.classList.add('hidden');
    this.els.btnPrev.classList.add('hidden');
    this.els.btnNext.classList.add('hidden');
    this.els.btnDrawerOpen.classList.add('hidden');
    this.els.btnFormatToggle.classList.add('hidden');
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

    this.closeDrawer();
    this.manager.stop();
    clearTimeout(this.osdTimer);

    this.isOpen = false;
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

    this.els.title.textContent = this.currentChannel.name;
    this.els.subtitle.textContent = `Canal ${bounded + 1}/${this.playlist.length}`;
    this.els.btnPrev.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnNext.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnDrawerOpen.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnPlayPause.textContent = 'Pausa';

    const shiftHours = this.profile?.preferences?.epgShiftHours || 0;
    const epg = getEpgNowNext(this.epgMap, this.currentChannel.tvgKey, shiftHours);
    if (epg?.current) {
      this.els.epgBlock.classList.remove('hidden');
      this.els.epgNow.textContent = `${epg.current.timeRange} · ${epg.current.title}`;
      this.els.epgNext.textContent = epg.next ? `A seguir: ${epg.next.time} ${epg.next.title}` : '';
      this.els.epgFill.style.transform = `scaleX(${Math.max(0, Math.min(100, Number(epg.current.progressPct) || 0)) / 100})`;
    } else {
      this.els.epgBlock.classList.add('hidden');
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

  handlePlayerState({ status, text }) {
    if (status === 'loading' || status === 'reconnecting') {
      this.els.status.classList.remove('hidden');
      this.els.spinner.classList.remove('hidden');
      this.els.errorActions.classList.add('hidden');
      this.els.statusText.textContent = text || 'A sintonizar...';
    } else if (status === 'playing') {
      this.els.status.classList.add('hidden');
      this.els.btnPlayPause.textContent = 'Pausa';
      this.bumpOsdTimer();
    } else if (status === 'paused') {
      this.els.btnPlayPause.textContent = 'Retomar';
      this.showOsd(false);
    } else if (status === 'idle') {
      this.els.status.classList.add('hidden');
    }
  }

  showError(message) {
    this.els.status.classList.remove('hidden');
    this.els.spinner.classList.add('hidden');
    this.els.statusText.textContent = message;
    this.els.errorActions.classList.remove('hidden');
    this.els.btnErrFormat.classList.toggle('hidden', this.profile?.type !== 'xtream');
    this.showOsd(false);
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
      this.els.btnFormatToggle.textContent = fmt === 'M3U8' ? 'HLS' : 'TS';
    }
  }

  openDrawer() {
    this.els.drawer.classList.remove('hidden');
    clearTimeout(this.osdTimer);

    const start = Math.max(0, this.currentIndex - 40);
    const end = Math.min(this.playlist.length, start + 200);
    this.els.drawerList.innerHTML = '';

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
    clearTimeout(this.osdTimer);
    if (autoHide) this.bumpOsdTimer();
  }

  hideOsd() {
    clearTimeout(this.osdTimer);
    this.els.osd.classList.add('osd-hidden');
  }

  bumpOsdTimer() {
    clearTimeout(this.osdTimer);
    this.osdTimer = setTimeout(() => {
      if (this.els.drawer.classList.contains('hidden') && this.els.status.classList.contains('hidden')) {
        this.els.osd.classList.add('osd-hidden');
      }
    }, 4000);
  }

  handleBackAction() {
    if (!this.isOpen) return false;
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

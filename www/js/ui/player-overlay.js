/**
 * Interface de Leitor em Ecrã Inteiro:
 * - No APK Android/TV abre diretamente o motor nativo Media3 (ExoPlayer) + FFmpeg Áudio
 * - No browser usa o overlay HTML5 (hls.js / mpegts.js) para desenvolvimento rápido
 */

import { PlayerManager } from '../player/player-manager.js';
import { buildXtreamStreamUrl, resolvePlayableUrl } from '../providers/xtream-adapter.js';
import { getUserStates, recordWatchHistory, saveProfile, toggleFavorite } from '../core/db.js';
import { focusManager } from '../core/focus.js';

const ASPECT_MODES = [
  { key: 'fit-contain', label: 'Original' },
  { key: 'fit-cover', label: 'Preencher' },
  { key: 'fit-fill', label: 'Esticar' }
];

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

export class PlayerOverlay {
  constructor(ctx) {
    this.ctx = ctx;
    this.isOpen = false;
    this.profile = null;
    this.playlist = [];
    this.currentIndex = -1;
    this.currentItem = null;
    this.currentUrl = '';
    this.aspectIdx = 0;
    this.landscape = false;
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
      seekRow: document.getElementById('osd-seek-row'),
      seek: document.getElementById('osd-seek'),
      timeCur: document.getElementById('osd-time-cur'),
      timeDur: document.getElementById('osd-time-dur'),
      btnPrev: document.getElementById('btn-ch-prev'),
      btnPlayPause: document.getElementById('btn-play-pause'),
      btnNext: document.getElementById('btn-ch-next'),
      btnDrawerOpen: document.getElementById('btn-drawer-open'),
      btnMute: document.getElementById('btn-mute'),
      btnAspect: document.getElementById('btn-aspect'),
      selAudio: document.getElementById('sel-audio'),
      selSubs: document.getElementById('sel-subs'),
      btnFormatToggle: document.getElementById('btn-format-toggle'),
      btnRotate: document.getElementById('btn-rotate'),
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
      onTracks: (tracks) => this.populateTracks(tracks),
      onTime: ({ currentTime, duration }) => this.updateSeekUi(currentTime, duration),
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
      this.els.btnPlayPause.textContent = playing ? 'Pausa' : 'Reproduzir';
      this.bumpOsdTimer();
    });

    this.els.btnMute.addEventListener('click', () => {
      const muted = this.manager.toggleMute();
      this.els.btnMute.textContent = muted ? 'Sem som' : 'Som';
      this.bumpOsdTimer();
    });

    this.els.btnAspect.addEventListener('click', () => {
      this.aspectIdx = (this.aspectIdx + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[this.aspectIdx];
      this.els.video.className = `video-surface ${mode.key}`;
      this.els.btnAspect.textContent = `Ajuste: ${mode.label}`;
      this.bumpOsdTimer();
    });

    this.els.selAudio.addEventListener('change', () => {
      this.manager.setAudioTrack(this.els.selAudio.value);
      this.bumpOsdTimer();
    });

    this.els.selSubs.addEventListener('change', () => {
      this.manager.setSubtitleTrack(this.els.selSubs.value);
      this.bumpOsdTimer();
    });

    this.els.seek.addEventListener('input', () => {
      this.manager.seekTo(Number(this.els.seek.value));
      this.bumpOsdTimer();
    });

    this.els.btnFav.addEventListener('click', async () => {
      if (!this.profile || !this.currentItem) return;
      const isFav = await toggleFavorite(this.profile.id, this.currentItem);
      if (isFav) this.favoritesSet.add(this.currentItem.id);
      else this.favoritesSet.delete(this.currentItem.id);
      this.updateFavButton();
      this.onStateChange({ type: 'favorite', itemId: this.currentItem.id, isFav });
      this.ctx.toast(isFav ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
    });

    const toggleXtreamFormat = async () => {
      if (!this.profile || this.profile.type !== 'xtream' || !this.currentItem) return;
      const cur = this.profile.preferences?.liveFormat || 'm3u8';
      const next = cur === 'm3u8' ? 'ts' : 'm3u8';
      this.profile.preferences = { ...(this.profile.preferences || {}), liveFormat: next };
      await saveProfile(this.profile);
      this.updateFormatButton();
      this.ctx.toast(`Formato Xtream alterado para ${next.toUpperCase()}.`);
      this.playIndex(this.currentIndex);
    };

    this.els.btnFormatToggle.addEventListener('click', toggleXtreamFormat);
    this.els.btnErrFormat.addEventListener('click', toggleXtreamFormat);

    this.els.btnRotate.addEventListener('click', async () => {
      this.landscape = !this.landscape;
      await PlayerManager.setFullscreen(true, this.landscape);
      this.ctx.toast(this.landscape ? 'Orientação horizontal ativa.' : 'Orientação automática.');
      this.bumpOsdTimer();
    });

    const launchExternal = async () => {
      if (!this.currentUrl) return;
      try {
        this.manager.stop();
        await PlayerManager.openExternal(this.currentUrl, this.currentItem?.name || '');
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

  async open({ profile, playlist, startIndex, favoritesSet, onStateChange }) {
    this.profile = profile;
    this.playlist = playlist || [];
    this.favoritesSet = favoritesSet || new Set();
    this.onStateChange = onStateChange || (() => {});

    // No APK Android/TV: usar motor nativo Media3 (ExoPlayer) + FFmpeg Áudio
    const nativePlugin = window.Capacitor?.Plugins?.NativePlayer;
    if (nativePlugin && typeof nativePlugin.play === 'function') {
      await this.openNativeMedia3(nativePlugin, startIndex);
      return;
    }

    // Fallback Web (Browser / Codespaces)
    this.isOpen = true;
    this.els.overlay.classList.remove('hidden');
    PlayerManager.setKeepAwake(true);
    PlayerManager.setFullscreen(true, false);

    this.playIndex(startIndex);
    this.showOsd();
  }

  async openNativeMedia3(nativePlugin, startIndex) {
    try {
      const states = await getUserStates(this.profile.id);
      const resumeMap = new Map();
      for (const st of states) {
        if (st.resumeSec > 0) resumeMap.set(st.itemId, st.resumeSec * 1000);
      }

      const isXtream = this.profile.type === 'xtream';
      const liveFormat = this.profile.preferences?.liveFormat || 'm3u8';

      const nativePlaylist = this.playlist.map((item) => {
        const entry = {
          id: item.id,
          name: item.name,
          section: item.section,
          url: resolvePlayableUrl(this.profile, item, liveFormat),
          isFav: this.favoritesSet.has(item.id),
          resumeMs: resumeMap.get(item.id) || 0
        };
        if (isXtream && item.section === 'live') {
          entry.hlsUrl = buildXtreamStreamUrl(this.profile, 'live', item.streamId, item.containerExt, 'm3u8');
          entry.tsUrl = buildXtreamStreamUrl(this.profile, 'live', item.streamId, item.containerExt, 'ts');
        }
        return entry;
      });

      const initialItem = this.playlist[startIndex];
      if (initialItem) {
        recordWatchHistory(this.profile.id, initialItem).catch(() => {});
        this.onStateChange({ type: 'playing', item: initialItem, index: startIndex });
      }

      const result = await nativePlugin.play({
        playlist: nativePlaylist,
        startIndex,
        isXtream,
        liveFormat
      });

      // Sincronizar alterações feitas dentro do leitor nativo
      if (result) {
        if (isXtream && result.liveFormat && result.liveFormat !== liveFormat) {
          this.profile.preferences = { ...(this.profile.preferences || {}), liveFormat: result.liveFormat };
          await saveProfile(this.profile);
        }

        const favChanges = Array.isArray(result.favoriteChanges) ? result.favoriteChanges : [];
        for (const change of favChanges) {
          const target = this.playlist.find((it) => it.id === change.id);
          if (!target) continue;
          const currentlyFav = this.favoritesSet.has(target.id);
          if (Boolean(change.isFav) !== currentlyFav) {
            await toggleFavorite(this.profile.id, target);
            if (change.isFav) this.favoritesSet.add(target.id);
            else this.favoritesSet.delete(target.id);
            this.onStateChange({ type: 'favorite', itemId: target.id, isFav: Boolean(change.isFav) });
          }
        }

        const lastIdx = typeof result.lastIndex === 'number' ? result.lastIndex : startIndex;
        const lastItem = this.playlist[lastIdx];
        if (lastItem) {
          const resumeSec = Math.floor((result.lastPositionMs || 0) / 1000);
          const durationSec = Math.floor((result.durationMs || 0) / 1000);
          await recordWatchHistory(this.profile.id, lastItem, resumeSec, durationSec);
          this.onStateChange({ type: 'playing', item: lastItem, index: lastIdx });
        }
      }

      this.onStateChange({ type: 'closed', item: this.playlist[startIndex] });
    } catch (err) {
      this.ctx.toast(`Erro no leitor Media3: ${err?.message || err}`);
    }
  }

  close() {
    if (!this.isOpen) return false;
    this.closeDrawer();
    this.manager.stop();
    clearTimeout(this.osdTimer);

    this.isOpen = false;
    this.landscape = false;
    this.els.overlay.classList.add('hidden');
    PlayerManager.setKeepAwake(false);
    PlayerManager.setFullscreen(false, false);

    this.onStateChange({ type: 'closed', item: this.currentItem });
    return true;
  }

  playIndex(index) {
    if (!this.playlist.length) return;
    const bounded = ((index % this.playlist.length) + this.playlist.length) % this.playlist.length;
    this.currentIndex = bounded;
    this.currentItem = this.playlist[bounded];

    const isLive = this.currentItem.section === 'live';
    this.currentUrl = resolvePlayableUrl(this.profile, this.currentItem);

    this.els.title.textContent = this.currentItem.name;
    this.els.subtitle.textContent = isLive
      ? `Canal ${bounded + 1} de ${this.playlist.length}`
      : `${this.currentItem.section.toUpperCase()} · ${this.currentItem.containerExt || ''}`;

    this.els.seekRow.classList.toggle('hidden', isLive);
    this.els.btnPrev.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnNext.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnDrawerOpen.classList.toggle('hidden', this.playlist.length <= 1);
    this.els.btnPlayPause.textContent = 'Pausa';

    this.updateFavButton();
    this.updateFormatButton();
    this.showOsd();

    recordWatchHistory(this.profile.id, this.currentItem).catch(() => {});
    this.onStateChange({ type: 'playing', item: this.currentItem, index: bounded });

    this.manager.play(this.currentUrl, { isLive });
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
      this.els.statusText.textContent = text || 'A carregar...';
    } else if (status === 'playing') {
      this.els.status.classList.add('hidden');
      this.els.btnPlayPause.textContent = 'Pausa';
      this.bumpOsdTimer();
    } else if (status === 'paused') {
      this.els.btnPlayPause.textContent = 'Reproduzir';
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

    const canToggleFmt = this.profile?.type === 'xtream' && this.currentItem?.section === 'live';
    this.els.btnErrFormat.classList.toggle('hidden', !canToggleFmt);
    this.showOsd(false);
    this.els.btnErrRetry.focus();
  }

  updateFavButton() {
    const active = Boolean(this.currentItem && this.favoritesSet.has(this.currentItem.id));
    this.els.btnFav.innerHTML = active ? '&#9733;' : '&#9734;';
    this.els.btnFav.classList.toggle('is-fav', active);
  }

  updateFormatButton() {
    const show = this.profile?.type === 'xtream' && this.currentItem?.section === 'live';
    this.els.btnFormatToggle.classList.toggle('hidden', !show);
    if (show) {
      const fmt = (this.profile.preferences?.liveFormat || 'm3u8').toUpperCase();
      this.els.btnFormatToggle.textContent = fmt === 'M3U8' ? 'HLS' : 'TS';
    }
  }

  populateTracks({ audio, subtitles }) {
    if (audio && audio.length > 1) {
      this.els.selAudio.classList.remove('hidden');
      this.els.selAudio.innerHTML = audio
        .map((t) => `<option value="${t.index}" ${t.active ? 'selected' : ''}>${t.label}</option>`)
        .join('');
    } else {
      this.els.selAudio.classList.add('hidden');
    }

    if (subtitles && subtitles.length > 0) {
      this.els.selSubs.classList.remove('hidden');
      this.els.selSubs.innerHTML =
        '<option value="-1">Sem legendas</option>' +
        subtitles
          .map((t) => `<option value="${t.index}" ${t.active ? 'selected' : ''}>${t.label}</option>`)
          .join('');
    } else {
      this.els.selSubs.classList.add('hidden');
    }
  }

  updateSeekUi(currentTime, duration) {
    if (this.els.seekRow.classList.contains('hidden')) return;
    if (duration > 0) {
      this.els.seek.max = String(Math.floor(duration));
      this.els.seek.value = String(Math.floor(currentTime));
      this.els.timeCur.textContent = formatTime(currentTime);
      this.els.timeDur.textContent = formatTime(duration);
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
      btn.className = `drawer-item${i === this.currentIndex ? ' active' : ''}`;
      btn.dataset.focusable = 'true';
      btn.textContent = `${i + 1}. ${ch.name}`;
      btn.addEventListener('click', () => {
        this.playIndex(i);
        this.closeDrawer();
      });
      this.els.drawerList.appendChild(btn);
    }

    const activeBtn = this.els.drawerList.querySelector('.drawer-item.active') || this.els.drawerList.firstElementChild;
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
    if (autoHide) {
      this.bumpOsdTimer();
    }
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
    }, 4500);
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

    if (!this.els.drawer.classList.contains('hidden')) {
      return false;
    }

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

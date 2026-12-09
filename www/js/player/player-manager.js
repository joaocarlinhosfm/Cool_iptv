/**
 * Motor Web Fallback VORTA (usado apenas no browser; no Android APK corre Media3 + FFmpeg)
 * Carrega hls.js e mpegts.js sob demanda apenas no browser (zero downloads CDN no APK).
 */

import { isNativePlatform } from '../core/http.js';
import { logWarn } from '../core/logger.js';

const RECONNECT_DELAYS = [2000, 4000, 6000];
const HLS_CDN = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
const MPEGTS_CDN = 'https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.js';
const ALLOWED_CDN_SCRIPTS = new Set([HLS_CDN, MPEGTS_CDN]);

const loadedScripts = new Map();
function loadExternalScriptOnce(src) {
  if (!ALLOWED_CDN_SCRIPTS.has(src)) return Promise.resolve(false);
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const promise = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.referrerPolicy = 'no-referrer';
    s.onload = () => resolve(true);
    s.onerror = () => {
      loadedScripts.delete(src);
      s.remove();
      resolve(false);
    };
    document.head.appendChild(s);
  });
  loadedScripts.set(src, promise);
  return promise;
}

export class PlayerManager {
  constructor(videoEl, callbacks = {}) {
    this.video = videoEl;
    this.cb = {
      onState: callbacks.onState || (() => {}),
      onEngine: callbacks.onEngine || (() => {}),
      onError: callbacks.onError || (() => {})
    };

    this.hls = null;
    this.mpegts = null;
    this.playToken = 0;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.currentUrl = '';
    this.triedNativeFallback = false;

    this.bindVideoEvents();
  }

  bindVideoEvents() {
    this.video.addEventListener('playing', () => {
      this.reconnectAttempt = 0;
      this.cb.onState({ status: 'playing', text: '' });
    });

    this.video.addEventListener('waiting', () => {
      if (this.currentUrl) {
        this.cb.onState({ status: 'loading', text: 'A carregar buffer...' });
      }
    });

    this.video.addEventListener('pause', () => {
      if (this.currentUrl && !this.video.ended) {
        this.cb.onState({ status: 'paused', text: '' });
      }
    });

    this.video.addEventListener('error', () => {
      if (!this.currentUrl) return;
      this.handleFatalFailure('Falha ao reproduzir canal no browser.');
    });
  }

  stop() {
    this.playToken += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.currentUrl = '';
    this.triedNativeFallback = false;

    this.destroyEngines();
    this.cb.onState({ status: 'idle', text: '' });
  }

  destroyEngines() {
    if (this.hls) {
      try {
        this.hls.stopLoad();
        this.hls.detachMedia();
        this.hls.destroy();
      } catch (err) { logWarn('webPlayer', err); }
      this.hls = null;
    }

    if (this.mpegts) {
      try {
        this.mpegts.pause();
        this.mpegts.unload();
        this.mpegts.detachMediaElement();
        this.mpegts.destroy();
      } catch (err) { logWarn('webPlayer', err); }
      this.mpegts = null;
    }

    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch (err) { logWarn('webPlayer', err); }
  }

  async play(url, { forceNative = false } = {}) {
    const token = ++this.playToken;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.triedNativeFallback = forceNative;

    this.destroyEngines();
    this.currentUrl = url;
    this.cb.onState({ status: 'loading', text: 'A sintonizar canal...' });

    await new Promise((r) => setTimeout(r, 90));
    if (token !== this.playToken) return;

    await this.startEngine(url, token, { forceNative });
  }

  async startEngine(url, token, { forceNative }) {
    if (token !== this.playToken) return;

    const lower = url.toLowerCase();
    const isHls = lower.includes('.m3u8') || lower.includes('output=m3u8');
    const isTs = !isHls && (lower.includes('.ts') || lower.includes('output=ts'));

    // Carregamento sob demanda de hls.js / mpegts.js apenas fora do APK nativo
    if (!forceNative && !isNativePlatform()) {
      if (isHls && !window.Hls) {
        await loadExternalScriptOnce(HLS_CDN);
        if (token !== this.playToken) return;
      } else if (isTs && !window.mpegts) {
        await loadExternalScriptOnce(MPEGTS_CDN);
        if (token !== this.playToken) return;
      }
    }

    if (!forceNative && isHls && window.Hls && window.Hls.isSupported()) {
      this.cb.onEngine('HLS.js');
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 20,
        maxBufferLength: 30
      });

      this.hls = hls;
      hls.loadSource(url);
      hls.attachMedia(this.video);

      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (token !== this.playToken) return;
        this.video.play().catch(() => {});
      });

      hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (token !== this.playToken || !data.fatal) return;

        if (!this.triedNativeFallback) {
          this.triedNativeFallback = true;
          this.destroyEngines();
          this.startEngine(url, token, { forceNative: true });
          return;
        }

        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }

        this.handleFatalFailure(`Erro HLS (${data.details || data.type}).`);
      });
      return;
    }

    if (!forceNative && isTs && window.mpegts && window.mpegts.isSupported()) {
      this.cb.onEngine('MPEG-TS');
      const player = window.mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url },
        { enableWorker: true, autoCleanupSourceBuffer: true }
      );

      this.mpegts = player;
      player.attachMediaElement(this.video);
      player.load();
      player.play().catch(() => {});

      player.on(window.mpegts.Events.ERROR, (errType, errDetail) => {
        if (token !== this.playToken) return;
        this.handleFatalFailure(`Erro MPEG-TS (${errDetail || errType}).`);
      });
      return;
    }

    this.cb.onEngine('Web');
    this.video.src = url;
    this.video.play().catch(() => {});
  }

  handleFatalFailure(reason) {
    const url = this.currentUrl;
    const token = this.playToken;

    if (this.reconnectAttempt < RECONNECT_DELAYS.length) {
      const delay = RECONNECT_DELAYS[this.reconnectAttempt];
      this.reconnectAttempt += 1;
      this.cb.onState({
        status: 'reconnecting',
        text: `Sinal instável. A reconectar (${this.reconnectAttempt}/${RECONNECT_DELAYS.length})...`
      });

      this.destroyEngines();
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (token !== this.playToken || !url) return;
        this.startEngine(url, token, { forceNative: this.triedNativeFallback });
      }, delay);
      return;
    }

    this.destroyEngines();
    this.cb.onError(reason);
  }

  togglePlayPause() {
    if (this.video.paused) {
      this.video.play().catch(() => {});
      return true;
    }
    this.video.pause();
    return false;
  }

  static async openExternal(url, title = '', { isWeb = false } = {}) {
    const plugin = window.Capacitor?.Plugins?.NativePlayer;
    if (plugin && typeof plugin.openExternal === 'function') {
      await plugin.openExternal({ url, title, isWeb });
      return true;
    }
    window.open(url, '_blank', 'noopener');
    return false;
  }
}

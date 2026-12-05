/**
 * Motor de Reprodução Unificado (PlayerManager)
 * - Destruição obrigatória do stream anterior antes de abrir o seguinte (evita erro 403/458 no zapping)
 * - Debounce de zapping por token para impedir sockets órfãos em trocas rápidas de canal
 * - Estratégia multi-motor: hls.js -> fallback nativo <video> (contorna CORS em WebView) -> mpegts.js -> leitor externo
 * - Reconexão automática em direto (2s, 4s, 6s)
 */

const RECONNECT_DELAYS = [2000, 4000, 6000];

export class PlayerManager {
  constructor(videoEl, callbacks = {}) {
    this.video = videoEl;
    this.cb = {
      onState: callbacks.onState || (() => {}),
      onEngine: callbacks.onEngine || (() => {}),
      onTracks: callbacks.onTracks || (() => {}),
      onTime: callbacks.onTime || (() => {}),
      onError: callbacks.onError || (() => {})
    };

    this.hls = null;
    this.mpegts = null;
    this.playToken = 0;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.currentUrl = '';
    this.currentMode = 'live';
    this.triedNativeFallback = false;

    this.bindVideoEvents();
  }

  bindVideoEvents() {
    this.video.addEventListener('playing', () => {
      this.reconnectAttempt = 0;
      this.cb.onState({ status: 'playing', text: '' });
      this.emitNativeTracks();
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

    this.video.addEventListener('timeupdate', () => {
      this.cb.onTime({
        currentTime: this.video.currentTime || 0,
        duration: Number.isFinite(this.video.duration) ? this.video.duration : 0
      });
    });

    this.video.addEventListener('error', () => {
      if (!this.currentUrl) return;
      this.handleFatalFailure('Falha na reprodução do stream de vídeo.');
    });
  }

  /**
   * Destrói completamente qualquer ligação ativa antes de abrir outro stream.
   */
  stop() {
    this.playToken += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.currentUrl = '';
    this.triedNativeFallback = false;

    this.destroyEngines();
    this.cb.onState({ status: 'idle', text: '' });
    this.cb.onTracks({ audio: [], subtitles: [] });
  }

  destroyEngines() {
    if (this.hls) {
      try {
        this.hls.stopLoad();
        this.hls.detachMedia();
        this.hls.destroy();
      } catch {}
      this.hls = null;
    }

    if (this.mpegts) {
      try {
        this.mpegts.pause();
        this.mpegts.unload();
        this.mpegts.detachMediaElement();
        this.mpegts.destroy();
      } catch {}
      this.mpegts = null;
    }

    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {}
  }

  async play(url, { isLive = true, forceNative = false } = {}) {
    const token = ++this.playToken;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.triedNativeFallback = forceNative;

    // 1. Libertar imediatamente a ligação anterior
    this.destroyEngines();
    this.currentUrl = url;
    this.currentMode = isLive ? 'live' : 'vod';
    this.cb.onState({ status: 'loading', text: 'A ligar ao stream...' });
    this.cb.onTracks({ audio: [], subtitles: [] });

    // 2. Pequena pausa (120 ms) para o servidor encerrar o socket anterior no zapping rápido
    await new Promise((r) => setTimeout(r, 120));
    if (token !== this.playToken) return;

    this.startEngine(url, token, { isLive, forceNative });
  }

  startEngine(url, token, { isLive, forceNative }) {
    if (token !== this.playToken) return;

    const lower = url.toLowerCase();
    const isHls = lower.includes('.m3u8') || lower.includes('output=m3u8');
    const isTs = !isHls && (lower.includes('.ts') || lower.includes('output=ts'));

    // Motor 1: hls.js para HLS (permite seleção de faixas e controlo fino de buffer)
    if (!forceNative && isHls && window.Hls && window.Hls.isSupported()) {
      this.cb.onEngine('HLS.js');
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 20,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        manifestLoadingTimeOut: 15000,
        levelLoadingTimeOut: 15000,
        fragLoadingTimeOut: 20000
      });

      this.hls = hls;
      hls.loadSource(url);
      hls.attachMedia(this.video);

      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (token !== this.playToken) return;
        this.emitHlsTracks();
        this.video.play().catch(() => {});
      });

      hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => this.emitHlsTracks());
      hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, () => this.emitHlsTracks());

      hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (token !== this.playToken || !data.fatal) return;

        // Se falhar rede/CORS no hls.js, tentar fallback para <video src> nativo do Android WebView
        if (!this.triedNativeFallback) {
          this.triedNativeFallback = true;
          this.destroyEngines();
          this.startEngine(url, token, { isLive, forceNative: true });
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

    // Motor 2: mpegts.js para fluxos MPEG-TS (.ts)
    if (!forceNative && isTs && window.mpegts && window.mpegts.isSupported()) {
      this.cb.onEngine('MPEG-TS');
      const player = window.mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive,
          url
        },
        {
          enableWorker: true,
          liveBufferLatencyChasing: false,
          autoCleanupSourceBuffer: true
        }
      );

      this.mpegts = player;
      player.attachMediaElement(this.video);
      player.load();
      player.play().catch(() => {});

      player.on(window.mpegts.Events.ERROR, (errType, errDetail) => {
        if (token !== this.playToken) return;
        this.handleFatalFailure(`Erro MPEG-TS (${errDetail || errType}). Experimenta alternar para HLS ou abrir no leitor externo.`);
      });

      return;
    }

    // Motor 3: Reprodutor Nativo da WebView (<video src="..."> - sem bloqueio CORS em Android)
    this.cb.onEngine(forceNative ? 'Nativo (Fallback)' : 'Nativo');
    this.video.src = url;
    this.video.play().catch(() => {});
  }

  handleFatalFailure(reason) {
    const url = this.currentUrl;
    const token = this.playToken;

    if (this.currentMode === 'live' && this.reconnectAttempt < RECONNECT_DELAYS.length) {
      const delay = RECONNECT_DELAYS[this.reconnectAttempt];
      this.reconnectAttempt += 1;
      this.cb.onState({
        status: 'reconnecting',
        text: `Ligação perdida. A reconectar (${this.reconnectAttempt}/${RECONNECT_DELAYS.length})...`
      });

      this.destroyEngines();
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (token !== this.playToken || !url) return;
        this.startEngine(url, token, { isLive: true, forceNative: this.triedNativeFallback });
      }, delay);
      return;
    }

    this.destroyEngines();
    this.cb.onError(reason);
  }

  emitHlsTracks() {
    if (!this.hls) return;
    const audio = (this.hls.audioTracks || []).map((t, i) => ({
      index: i,
      label: t.name || t.lang || `Áudio ${i + 1}`,
      active: i === this.hls.audioTrack
    }));
    const subtitles = (this.hls.subtitleTracks || []).map((t, i) => ({
      index: i,
      label: t.name || t.lang || `Legenda ${i + 1}`,
      active: i === this.hls.subtitleTrack
    }));
    this.cb.onTracks({ audio, subtitles });
  }

  emitNativeTracks() {
    if (this.hls) return;
    const audio = [];
    if (this.video.audioTracks && this.video.audioTracks.length > 1) {
      for (let i = 0; i < this.video.audioTracks.length; i++) {
        const t = this.video.audioTracks[i];
        audio.push({ index: i, label: t.label || t.language || `Áudio ${i + 1}`, active: t.enabled });
      }
    }
    const subtitles = [];
    if (this.video.textTracks && this.video.textTracks.length > 0) {
      for (let i = 0; i < this.video.textTracks.length; i++) {
        const t = this.video.textTracks[i];
        subtitles.push({
          index: i,
          label: t.label || t.language || `Legenda ${i + 1}`,
          active: t.mode === 'showing'
        });
      }
    }
    this.cb.onTracks({ audio, subtitles });
  }

  setAudioTrack(index) {
    if (this.hls) {
      this.hls.audioTrack = Number(index);
      return;
    }
    if (this.video.audioTracks) {
      for (let i = 0; i < this.video.audioTracks.length; i++) {
        this.video.audioTracks[i].enabled = i === Number(index);
      }
    }
  }

  setSubtitleTrack(index) {
    const idx = Number(index);
    if (this.hls) {
      this.hls.subtitleTrack = idx;
      return;
    }
    if (this.video.textTracks) {
      for (let i = 0; i < this.video.textTracks.length; i++) {
        this.video.textTracks[i].mode = i === idx ? 'showing' : 'disabled';
      }
    }
  }

  togglePlayPause() {
    if (this.video.paused) {
      this.video.play().catch(() => {});
      return true;
    }
    this.video.pause();
    return false;
  }

  toggleMute() {
    this.video.muted = !this.video.muted;
    return this.video.muted;
  }

  seekTo(seconds) {
    if (Number.isFinite(seconds) && Number.isFinite(this.video.duration)) {
      this.video.currentTime = Math.max(0, Math.min(this.video.duration, seconds));
    }
  }

  static async openExternal(url, title = '') {
    const plugin = window.Capacitor?.Plugins?.NativePlayer;
    if (plugin && typeof plugin.openExternal === 'function') {
      await plugin.openExternal({ url, title });
      return true;
    }
    window.open(url, '_blank', 'noopener');
    return false;
  }

  static async setKeepAwake(enabled) {
    const plugin = window.Capacitor?.Plugins?.NativePlayer;
    if (plugin && typeof plugin.setKeepAwake === 'function') {
      try {
        await plugin.setKeepAwake({ enabled });
      } catch {}
    }
  }

  static async setFullscreen(enabled, landscape = false) {
    const plugin = window.Capacitor?.Plugins?.NativePlayer;
    if (plugin && typeof plugin.setFullscreen === 'function') {
      try {
        await plugin.setFullscreen({ enabled, landscape });
      } catch {}
    }
  }
}

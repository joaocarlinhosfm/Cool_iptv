# VORTA — Arquitetura Técnica (`v3.7.0`)

## 1. Visão Geral das Camadas
A aplicação é uma SPA Vanilla ES Modules executada dentro de uma WebView Capacitor 6, comunicando com um plugin nativo Android (`NativePlayerPlugin`) para reprodução Media3 1.9.2 / FFmpeg 1.9.0+1, Live Preview Android TV com handoff contínuo, encriptação no `AndroidKeyStore`, atualizações OTA, feedback háptico e sincronização de barras/insets de sistema.

```text
www/index.html + www/js/theme-init.js
  └── www/js/app.js (Shell, Navegação #app-nav, Modais, Back Unificado, OTA)
        ├── www/js/core/
        │     ├── db.js          (IndexedDB vorta_db v3 + ponte KeyStore sem fallback plaintext)
        │     ├── focus.js       (Motor D-Pad 5-vias com normalização DPAD, confinamento horizontal, isolamento #app-nav, inert e guarda de teclado TV)
        │     ├── http.js        (OkHttp DoH nativo + download streaming p/ cache + fallback fetch)
        │     ├── themes.js      (Automático/Claro/Escuro/OLED Broadcast Nórdico + barras nativas, safe-areas e haptics)
        │     ├── network.js     (Ponte WireGuard .conf e teste de ligação)
        │     ├── cinema-config.js (Token TMDB opcional injetado no CI/CD via secret VORTA_TMDB_TOKEN)
        │     ├── ota-config.js  (Metadados de repositório e versão injetados no CI/CD)
        │     ├── ota-updater.js (Verificação version.json + SHA-256 OTA)
        │     ├── utils.js       (APP_VERSION, escapeHtml, sanitizeMediaUrl/CssColor, concorrência e ícones SVG)
        │     └── logger.js      (Buffer circular de diagnóstico em memória)
        ├── www/js/providers/
        │     ├── m3u-importer.js  + m3u-worker.js   (Importação M3U streaming off-main-thread + DRM/headers/catchup)
        │     ├── epg-importer.js  + epg-worker.js   (Scanner XMLTV streaming off-main-thread)
        │     ├── xtream-adapter.js                  (Auth, categorias, streams Xtream e URLs Catch-up timeshift)
        │     ├── sports-artwork.js                  (ESPN intervalo YYYYMMDD-YYYYMMDD, summary, unicidade 11 Inicial, cache 12h)
        │     ├── sports-stadiums.js                 (Resolução e cache de fotos de estádios para o Hero do Início)
        │     ├── sports-activity.js                 (Motor puro de cronologia e atividade minuto-a-minuto)
        │     ├── formations.js                      (Coordenadas táticas 10 formações + fallback dinâmico)
        │     ├── player-photos.js                   (Cascata 4 níveis: TheSportsDB, ESPN, Wikimedia e ESPN ID)
        │     ├── match-videos.js                    (Golos ao vivo e resumos oficiais: 12 canais YouTube RSS + ScoreBat, embed lazy)
        │     ├── sports-catalog.js                  (Catálogo 21 competições, 41 clubes, prioridades e preferências)
        │     ├── sports-matcher.js                  (Motor de cruzamento ESPN <-> EPG XMLTV + direitos PT)
        │     └── cinema-engine.js                   (Catálogo Híbrido TMDB + fallback Cinemeta + Addons Stremio/RD + OpenSubtitles)
        └── www/js/ui/
              ├── player-overlay.js + player/player-manager.js (Ponte nativa + Fallback Web)
              ├── virtual-channels.js                          (Lista/grelha virtualizada 60fps: Mobile, TV 3 colunas, Tablet/Desktop)
              └── views/ (onboarding, profiles, workspace + workspace-profile-actions,
                          channels-panel, home, matches, match-detail + match-detail-tabs
                          + match-detail-pitch-videos, cinema, cinema-detail, profile-tab, search-tab)
```

## 2. Base de Dados Local (`vorta_db` v3)
- `profiles`: Metadados de contas (`password`, `m3uUrl`, `epgUrl` com credenciais, `tmdbToken`, `rdAddons`, e `network.wgConfig` cifrados no `AndroidKeyStore` sem fallback em texto simples; `allowBackup="false"` e `fullBackupContent="false"` protegem contra restauros sem chave).
- `categories` & `channels`: Índices `by_profile` e `by_profile_cat`.
- `epg`: Programas XMLTV indexados por `by_profile_tvg`.
- `user_state`: Favoritos e histórico de canais.
- `artwork_cache`: Cache persistente de agenda ESPN (`__espn_schedule_v10__`), fotos de estádios, plantéis, vídeos de jogos e observações de atividade.
- `cinema_state`: Lista pessoal e progresso de retoma VOD.

Os Web Workers (`m3u-worker.js` e `epg-worker.js`) abrem `indexedDB.open('vorta_db')` sem número de versão fixo depois de `openDatabase()` inicializar o esquema na thread principal, evitando `VersionError` entre migrações.

## 3. Ponte Nativa Android (`scripts/native-templates/` — 17 classes Java)
Injetada automaticamente no projeto Capacitor por `scripts/patch-android.js`:
- `MainActivity.java`: Regista `NativePlayerPlugin`, configura fundo Broadcast Nórdico `#0A0F18`, ativa edge-to-edge + safe-areas (`WindowInsetsCompat`) em mobile, restringe `SOFT_INPUT_STATE_ALWAYS_HIDDEN` à Android TV e liberta `TvPreviewOverlay` em `onPause()`.
- `AntiDpiSocketFactory.java`: `SocketFactory` nativa com `TCP_NODELAY` que fragmenta o primeiro pacote de cada ligação remota (SNI TLS e cabeçalho `Host:` HTTP/1.1) com bypass automático para `localhost`/LAN.
- `VortaWireGuardManager.java`: Gestor nativo `GoBackend` (`com.wireguard.android:tunnel`) com sanitização de `.conf` e *split-tunnel* (`IncludedApplications = com.vorta.tv`).
- `VortaHttpClient.java`: Pool único partilhado (`ROOT_CLIENT` + `ConnectionPool`) com **Cloudflare 1.1.1.1 DoH** + `AntiDpiSocketFactory` para streams/IPTV, `getPublicApiClient()` com `SYSTEM_FIRST_DNS` sem fragmentação para APIs públicas (ESPN, TMDB, Wikipedia, TheSportsDB, YouTube RSS, ScoreBat, OpenSubtitles, OTA) e **Proxy SOCKS5/HTTP** idempotente.
- `VortaKeyStore.java`: Encriptação AES-256-GCM sobre `AndroidKeyStore` + `SharedPreferences` com `ReadResult(value, found, failed)` e escrita síncrona `commit()`.
- `VortaOtaManager.java`: Transferências OTA sobre OkHttp com `AtomicBoolean`, allowlist GitHub, limite máximo `MAX_OTA_APK_BYTES` (150 MB), verificação **SHA-256** e *fallback* de permissões Android TV.
- `NativePlayerPlugin.java`: Ponte Capacitor com pools separados (`HTTP_EXECUTOR` 8 threads IPTV, `PUBLIC_API_EXECUTOR` 12 threads APIs públicas, `VPN_EXECUTOR`), `httpGet` (teto 16 MB), `downloadToCache`/`deleteCacheFile` (streaming 128 MB), `startChannelPreview`/`stopChannelPreview` com handoff 0-conexões, `hapticTap` e `showKeyboard`/`hideKeyboard` via `WindowInsetsControllerCompat`.
- `PlayerSession.java`: Transferência *thread-safe* e encapsulada da sessão de reprodução e `PreviewHandoff` para `ExoPlayerActivity`, deteção unificada de Android TV (`isTvDevice`) e registo de safe-insets.
- `PlayerEngineHelper.java`: Motor Media3 `1.9.2` com perfis de buffer (`Rápido`, `Equilibrado`, `Anti-corte`), DRM ClearKey (JWK inline / remoto) e Widevine, headers HTTP por canal, suporte RTSP/DASH/HLS/MPEG-TS, Auto Frame Rate `50/60 Hz` na Android TV e failover de fontes alternativas.
- `TvPreviewOverlay.java`: Mini-ExoPlayer nativo (com FFmpeg + non-IDR fast-zap + handoff contínuo `handoffIfMatchingUrl`) sem captura de foco para Live Preview sobre `#tv-preview-stage` no menu de Canais Android TV (3 colunas).
- `PlayerPipHelper.java`: Gestor de Picture-in-Picture (Android 8–15+) com `RemoteAction` (Play/Pausa, Seguinte/+10s) e `setAutoEnterEnabled` no Android 12+.
- `ExoPlayerActivity.java` + `PlayerOverlayController.java` + `PlayerTrackDiagnostics.java` + `PlayerAdapters.java` + `PlayerGestureController.java` + `VortaAudioDelayProcessor.java`: Leitor Media3 `1.9.2` + FFmpeg `1.9.0+1` com Passthrough HDMI (bitstream), atraso PCM ±2s, watchdog de stream congelado, Catch-up (*Ver do Início*), OSD animado, zapping numérico `0–9`, banner compacto 3,5 s e último canal na TV, seletor de faixas, HUD de diagnóstico, validação de esquema em `openInExternalPlayer()`, adaptadores ViewHolder, gestos táteis e `onNewIntent()`.

## 4. Sistema de Design CSS (`www/css/` — 14 folhas)
- `tokens.css`: Identidade **Broadcast Nórdico** (Escuro Noturno `#0A0F18`/`#111A28` + `#6EC6F0`, OLED `#000000`, Claro `#EEF2F6`/`#FFFFFF` + `#0369A1`, Automático), fonte `Inter` offline (`.woff2`), escala tipográfica de 3 degraus, safe-areas híbridas e escala semântica `--z-*`.
- `base.css`, `components.css`, `screens.css`: Reset, 5 primitivos de botão, controlos `.segmented`, `.tabs-strip`, `.menu-list`, assistente guiado `.ob-*`, navegação mobile limpa sem barra inferior (cabeçalho transparente flutuante com emblema + perfil + pílulas glass de atalho que desaparece ao scroll) e cápsula flutuante limpa sem linha divisória na Android TV/Tablets.
- `theme.css`, `layout.css`, `channels.css`, `player.css`, `home.css`, `matches.css`, `match-center.css`, `match-pitch-videos.css`, `cinema.css`, `tv-focus.css`: Folhas de estilo modulares por domínio (`<= 1.250` linhas cada), fonte única por seletor, tokens canónicos, escala 4-pt a 100%, HTML5 válido dentro de `<button>`, card hero vertical 56dvh com sombreado estilo Netflix em Mobile, hero full-bleed 84vh com barra flutuante na Android TV e Tablets (`>= 768px`) e anel de foco 10-Foot UI (zero `backdrop-filter`, zero `transition: all`).

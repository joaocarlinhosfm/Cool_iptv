# VORTA — Arquitetura Técnica (`v2.49.1`)

## 1. Visão Geral das Camadas
A aplicação é uma SPA Vanilla ES Modules executada dentro de uma WebView Capacitor 6, comunicando com um plugin nativo Android (`NativePlayerPlugin`) para reprodução Media3/FFmpeg, encriptação no `AndroidKeyStore`, atualizações OTA e tema das barras de sistema.

```text
www/index.html + www/js/theme-init.js
  └── www/js/app.js (Shell, Navegação #app-nav, Modais, Back Button, OTA)
        ├── www/js/core/
        │     ├── db.js          (IndexedDB vorta_db v3 + ponte KeyStore sem fallback plaintext)
        │     ├── focus.js       (Motor espacial D-Pad 5-vias, Focus Groups e guarda de teclado TV)
        │     ├── http.js        (OkHttp DoH/Proxy nativo + download streaming p/ cache + fallback fetch)
        │     ├── themes.js      (Automático/Claro/Escuro Broadcast Nórdico + sync barras nativas)
        │     ├── network.js     (Ponte WireGuard .conf, Proxy SOCKS5/HTTP e teste de ligação)
        │     ├── ota-updater.js (Verificação version.json + SHA-256 OTA)
        │     └── logger.js      (Buffer circular de diagnóstico em memória)
        ├── www/js/providers/
        │     ├── m3u-importer.js  + m3u-worker.js   (Importação M3U streaming off-main-thread)
        │     ├── epg-importer.js  + epg-worker.js   (Scanner XMLTV streaming off-main-thread)
        │     ├── xtream-adapter.js                  (Auth, categorias e streams Xtream)
        │     ├── sports-artwork.js                  (ESPN mensal único, summary, LRU cache 12h)
        │     ├── sports-stadiums.js                 (Resolução e cache de fotos de estádios)
        │     ├── sports-activity.js                 (Motor puro de cronologia e atividade)
        │     ├── formations.js                      (Coordenadas táticas 10 formações + fallback dinâmico)
        │     ├── player-photos.js                   (Cache mensal TheSportsDB strCutout + cascata de avatar)
        │     ├── match-videos.js                    (Golos ao vivo e resumos oficiais: YouTube RSS + ScoreBat, embed lazy)
        │     ├── sports-catalog.js                  (Catálogo 21 competições, clubes, prioridades e preferências)
        │     ├── sports-matcher.js                  (Motor de cruzamento ESPN <-> EPG XMLTV + direitos PT)
        │     └── cinema-engine.js                   (TMDB + Real-Debrid + OpenSubtitles)
        └── www/js/ui/
              ├── player-overlay.js + player/player-manager.js (Ponte nativa + Fallback Web)
              ├── virtual-channels.js                          (Lista virtualizada 60fps)
              └── views/ (onboarding, profiles, workspace + workspace-profile-actions,
                          channels-panel, home, matches, match-detail + match-detail-tabs
                          + match-detail-pitch-videos, cinema, cinema-detail, profile-tab, search-tab)
```

## 2. Base de Dados Local (`vorta_db` v3)
- `profiles`: Metadados de contas (`password`, `m3uUrl`, `epgUrl` com credenciais, `tmdbToken`, `rdAddons`, `network.wgConfig` e `network.proxyPass` cifrados no `AndroidKeyStore` sem fallback em texto simples; `allowBackup="false"` e `fullBackupContent="false"` protegem contra restauros sem chave).
- `categories` & `channels`: Índices `by_profile` e `by_profile_cat`.
- `epg`: Programas XMLTV indexados por `by_profile_tvg`.
- `user_state`: Favoritos e histórico de canais.
- `artwork_cache`: Cache persistente de agenda ESPN (`__espn_schedule_v10__`), fotos de estádios e observações de jogos.
- `cinema_state`: Lista pessoal e progresso de retoma VOD.

Os Web Workers (`m3u-worker.js` e `epg-worker.js`) abrem `indexedDB.open('vorta_db')` sem número de versão fixo depois de `openDatabase()` inicializar o esquema na thread principal, evitando `VersionError` entre migrações.

## 3. Ponte Nativa Android (`scripts/native-templates/`)
Injetada automaticamente no projeto Capacitor por `scripts/patch-android.js`:
- `MainActivity.java`: Regista `NativePlayerPlugin`, configura fundo escuro inicial `#0A0F18` (Broadcast Nórdico) e restringe `SOFT_INPUT_STATE_ALWAYS_HIDDEN` a dispositivos Android TV.
- `AntiDpiSocketFactory.java`: `SocketFactory` nativa com `TCP_NODELAY` que fragmenta o primeiro pacote de cada ligação remota (SNI TLS e cabeçalho `Host:` HTTP/1.1) com bypass automático para `localhost`/LAN.
- `VortaWireGuardManager.java`: Gestor nativo `GoBackend` (`com.wireguard.android:tunnel`) com sanitização de `.conf` e *split-tunnel* (`IncludedApplications = com.vorta.tv`).
- `VortaHttpClient.java`: Pool único partilhado (`ROOT_CLIENT` + `ConnectionPool`) com **Cloudflare 1.1.1.1 DoH** + `AntiDpiSocketFactory` para streams/IPTV, `getPublicApiClient()` com `SYSTEM_FIRST_DNS` sem fragmentação para APIs públicas (ESPN, TMDB, Wikipedia, OTA) e **Proxy SOCKS5/HTTP** idempotente.
- `VortaKeyStore.java`: Encriptação AES-256-GCM sobre `AndroidKeyStore` + `SharedPreferences` com `ReadResult(value, found, failed)` e escrita síncrona `commit()`.
- `VortaOtaManager.java`: Transferências OTA sobre OkHttp com `AtomicBoolean`, allowlist GitHub, limite máximo `MAX_OTA_APK_BYTES` (150 MB), verificação **SHA-256** e *fallback* de permissões Android TV.
- `NativePlayerPlugin.java`: Ponte Capacitor com pools separados (`HTTP_EXECUTOR` 8 threads IPTV, `PUBLIC_API_EXECUTOR` 12 threads APIs públicas, `VPN_EXECUTOR`), `httpGet` (teto 16 MB), `downloadToCache`/`deleteCacheFile` (streaming 128 MB) e `showKeyboard`/`hideKeyboard` via `WindowInsetsControllerCompat`.
- `PlayerSession.java`: Transferência *thread-safe* e encapsulada da sessão de reprodução para `ExoPlayerActivity`.
- `ExoPlayerActivity.java` + `PlayerOverlayController.java` + `PlayerTrackDiagnostics.java` + `PlayerAdapters.java` + `PlayerGestureController.java`: Leitor Media3 + FFmpeg com tema Broadcast Nórdico (`#0A0F18`/`#111A28`/`#6EC6F0`), OSD animado, seletor de faixas e HUD de diagnóstico isolados, validação de esquema em `openInExternalPlayer()`, adaptadores ViewHolder, gestos táteis e `onNewIntent()`.

## 4. Sistema de Design CSS (`www/css/`)
- `tokens.css`: Identidade **Broadcast Nórdico** (Escuro Noturno `#0A0F18`/`#111A28` + `#6EC6F0`, Claro `#EEF2F6`/`#FFFFFF` + `#0369A1`, Automático), fonte `Inter` offline (`.woff2`), escala tipográfica de 3 degraus e escala semântica `--z-*`.
- `base.css`, `components.css`, `screens.css`: Reset, 5 primitivos de botão, controlos `.segmented`, `.tabs-strip`, `.menu-list`, assistente guiado `.ob-*` e layouts `welcome`/`split`/`profile`.
- `theme.css`, `layout.css`, `channels.css`, `player.css`, `home.css`, `matches.css`, `match-center.css`, `match-pitch-videos.css`, `cinema.css`, `tv-focus.css`: Folhas de estilo modulares por domínio (< 1.000 linhas cada), fonte única por seletor, tokens canónicos, escala 4-pt a 100%, HTML5 válido dentro de `<button>` hero full-bleed 84vh estilo Netflix com barra flutuante na Android TV e Tablets (>= 768px) e anel de foco 10-Foot UI (zero `backdrop-filter`, zero `transition: all`).

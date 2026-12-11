# VORTA — Arquitetura Técnica (`v2.29.1`)

## 1. Visão Geral das Camadas
A aplicação é uma SPA Vanilla ES Modules executada dentro de uma WebView Capacitor 6, comunicando com um plugin nativo Android (`NativePlayerPlugin`) para reprodução Media3/FFmpeg, encriptação no `AndroidKeyStore`, atualizações OTA e tema das barras de sistema.

```text
www/index.html + www/js/theme-init.js
  └── www/js/app.js (Shell, Navegação #app-nav, Modais, Back Button, OTA)
        ├── www/js/core/
        │     ├── db.js          (IndexedDB vorta_db v3 + ponte KeyStore)
        │     ├── focus.js       (Motor espacial D-Pad 5-vias + Focus Groups)
        │     ├── http.js        (CapacitorHttp com fallback UA + fetch público)
        │     ├── themes.js      (Automático/Claro/Escuro + sync barras nativas)
        │     ├── network.js     (Ponte WireGuard .conf, Proxy SOCKS5/HTTP e teste de ligação)
│     ├── ota-updater.js (Verificação version.json + SHA-256 OTA)
        │     └── logger.js      (Buffer circular de diagnóstico em memória)
        ├── www/js/providers/
        │     ├── m3u-importer.js  + m3u-worker.js   (Importação M3U off-main-thread)
        │     ├── epg-importer.js  + epg-worker.js   (Scanner XMLTV off-main-thread)
        │     ├── xtream-adapter.js                  (Auth, categorias e streams Xtream)
        │     ├── sports-artwork.js                  (ESPN schedule, summary, LRU cache)
│     ├── sports-stadiums.js                 (Resolução e cache de fotos de estádios)
│     ├── sports-activity.js                 (Motor puro de cronologia e atividade)
        │     ├── sports-matcher.js                  (EPG match + fallback direitos 1-canal)
        │     └── cinema-engine.js                   (TMDB + Real-Debrid + OpenSubtitles)
        └── www/js/ui/
              ├── player-overlay.js + player/player-manager.js (Ponte nativa + Fallback Web)
              ├── virtual-channels.js                          (Lista virtualizada 60fps)
              └── views/ (workspace, channels-panel, home, matches, match-detail,
                          cinema, cinema-detail, profiles, profile-tab, search-tab)
```

## 2. Base de Dados Local (`vorta_db` v3)
- `profiles`: Metadados de contas (palavras-passe, `tmdbToken` e `rdAddons` são cifrados no `AndroidKeyStore` em Android).
- `categories` & `channels`: Índices `by_profile` e `by_profile_cat`.
- `epg`: Programas XMLTV indexados por `by_profile_tvg`.
- `user_state`: Favoritos e histórico de canais.
- `artwork_cache`: Cache persistente de agenda ESPN, fotos de estádios e observações de jogos.
- `cinema_state`: Lista pessoal e progresso de retoma VOD.

Os Web Workers (`m3u-worker.js` e `epg-worker.js`) abrem `indexedDB.open('vorta_db')` sem número de versão fixo depois de `openDatabase()` inicializar o esquema na thread principal, evitando `VersionError` entre migrações.

## 3. Ponte Nativa Android (`scripts/native-templates/`)
Injetada automaticamente no projeto Capacitor por `scripts/patch-android.js`:
- `MainActivity.java`: Regista `NativePlayerPlugin` e configura fundo escuro inicial `#0A0A0B`.
- `AntiDpiSocketFactory.java`: `SocketFactory` nativa com `TCP_NODELAY` que fragmenta o primeiro pacote de cada ligação remota — dividindo o domínio SNI no `ClientHello` TLS e o cabeçalho `Host:` em pedidos HTTP/1.1 — com bypass automático para `localhost`/LAN.
- `VortaWireGuardManager.java`: Gestor nativo `GoBackend` (`com.wireguard.android:tunnel`) com sanitização de `.conf` e *split-tunnel* (`IncludedApplications = com.vorta.tv`).
- `VortaHttpClient.java`: Singleton `OkHttpClient` com **Cloudflare 1.1.1.1 DoH** + `AntiDpiSocketFactory` + **Proxy SOCKS5/HTTP** (com autenticação e *hot-reload*), partilhado por Media3, APIs e OTA.
- `NativePlayerPlugin.java`: Expõe `getDeviceInfo`, `getAppVersion`, `httpGet` (OkHttp + 1.1.1.1 DoH em pool de 6 threads), `downloadAndInstallUpdate` (OkHttp + `AtomicBoolean` + allowlist GitHub + SHA-256), `play`, `openExternal`, `setKeepAwake`, `setFullscreen`, `setSystemBarsTheme`, `setSecret`/`getSecret`/`deleteSecret` (AES-256-GCM).
- `PlayerSession.java`: Transferência *thread-safe* e encapsulada da sessão de reprodução para `ExoPlayerActivity`.
- `ExoPlayerActivity.java` + `PlayerAdapters.java` + `PlayerGestureController.java`: Leitor Media3 + FFmpeg com tema VORTA Minimal (`#0A0A0B`/`#141416`/`#3DDC97`, botões circulares 44dp, cápsula Play e foco TV 3dp), adaptadores ViewHolder, gestos táteis e `onNewIntent()`.

## 4. Sistema de Design CSS (`www/css/`)
- `tokens.css`: Fonte `Inter` offline (`.woff2`), paletas Escuro/Claro/Automático, escala tipográfica de 3 degraus e escala semântica `--z-*`.
- `base.css`, `components.css`, `screens.css`: Reset, 5 primitivos de botão (`.btn-primary`, `.btn-invert`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.icon-btn`), controlos `.segmented`, `.tabs-strip`, `.menu-list` e layouts `welcome`/`split`/`profile`.
- `theme.css`, `layout.css`, `cinema.css`, `tv-focus.css`: Estilos das vistas de conteúdo e anel de foco 10-Foot UI (zero `backdrop-filter`, zero `transition: all`).

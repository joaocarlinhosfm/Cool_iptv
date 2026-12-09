# VORTA — Arquitetura Técnica (`v2.23.0`)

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
        │     ├── ota-updater.js (Verificação version.json + SHA-256 OTA)
        │     └── logger.js      (Buffer circular de diagnóstico em memória)
        ├── www/js/providers/
        │     ├── m3u-importer.js  + m3u-worker.js   (Importação M3U off-main-thread)
        │     ├── epg-importer.js  + epg-worker.js   (Scanner XMLTV off-main-thread)
        │     ├── xtream-adapter.js                  (Auth, categorias e streams Xtream)
        │     ├── sports-artwork.js                  (ESPN schedule, summary, LRU cache)
        │     ├── sports-matcher.js                  (EPG match + fallback direitos 1-canal)
        │     └── cinema-engine.js                   (TMDB + Real-Debrid + OpenSubtitles)
        └── www/js/ui/
              ├── player-overlay.js + player/player-manager.js (Ponte nativa + Fallback Web)
              ├── virtual-channels.js                          (Lista virtualizada 60fps)
              └── views/ (workspace, home, matches, match-detail, cinema, cinema-detail,
                          profiles, profile-tab, search-tab)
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
- `NativePlayerPlugin.java`: Expõe `getDeviceInfo`, `getAppVersion`, `downloadAndInstallUpdate` (Executor único + `AtomicBoolean` + allowlist GitHub + SHA-256), `play`, `openExternal`, `setKeepAwake`, `setFullscreen`, `setSystemBarsTheme`, `setSecret`/`getSecret`/`deleteSecret` (AES-256-GCM).
- `PlayerSession.java`: Transferência *thread-safe* e encapsulada da sessão de reprodução para `ExoPlayerActivity`.
- `ExoPlayerActivity.java`: Leitor Media3 + FFmpeg com PiP, OSD TV/Mobile, gestos táteis, faixas de áudio/legendas e `onNewIntent()` para `singleTop`.

## 4. Sistema de Design CSS (`www/css/`)
- `tokens.css`: Fonte `Inter` offline (`.woff2`), paletas Escuro/Claro/Automático, escala tipográfica de 3 degraus e escala semântica `--z-*`.
- `base.css`, `components.css`, `screens.css`: Reset, 5 primitivos de botão (`.btn-primary`, `.btn-invert`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.icon-btn`), controlos `.segmented`, `.tabs-strip`, `.menu-list` e layouts `welcome`/`split`/`profile`.
- `theme.css`, `layout.css`, `cinema.css`, `tv-focus.css`: Estilos das vistas de conteúdo e anel de foco 10-Foot UI (zero `backdrop-filter`, zero `transition: all`).

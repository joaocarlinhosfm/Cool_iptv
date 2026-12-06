# Arquitetura Técnica — VORTA

Este documento descreve a arquitetura interna da **VORTA**, o fluxo de dados entre a camada Web e a camada nativa Android, o motor Dual UI (Mobile/TV) e o pipeline de atualizações OTA.

---

## 1. Visão Geral das Camadas

A VORTA utiliza uma arquitetura híbrida orientada a performance: a interface e a lógica de negócio correm em **Vanilla JavaScript (ES Modules)** dentro de um *WebView* Capacitor, enquanto toda a reprodução de vídeo, deteção de hardware TV e instalação de atualizações correm em **Java nativo**.

```text
┌─────────────────────────────────────────────────────────────────┐
│                   CAMADA WEB (www/ - ES Modules)                │
│  UI Views (home, matches, workspace, search-tab, profile-tab)   │
│  Motor de Foco D-Pad (focus.js)  |  Gestor OTA (ota-updater.js) │
├─────────────────────────────────────────────────────────────────┤
│            PROCESSAMENTO & PERSISTÊNCIA (Assíncrono)            │
│  Web Workers (m3u-worker, epg-worker)  |  IndexedDB (db.js)     │
│  Cliente HTTP (http.js - VLC/Chrome)   |  Sports/Artwork APIs   │
├─────────────────────────────────────────────────────────────────┤
│                PONTE NATIVA (Capacitor Bridge)                  │
│                  NativePlayerPlugin.java                        │
├─────────────────────────────────────────────────────────────────┤
│                    CAMADA NATIVA ANDROID                        │
│  ExoPlayerActivity.java (Media3 + FFmpeg + PiP + Gestos + OSD)  │
│  Device Detection (Leanback) | OTA Downloader (FileProvider)    │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. Injeção Nativa em Tempo de Build (`scripts/patch-android.js`)

Em vez de manter a pasta `android/` no controlo de versões, o projeto usa uma abordagem **reprodutível**:

1. O Capacitor gera o esqueleto base do projeto Android.
2. O script `scripts/patch-android.js` executa automaticamente para:
   * Copiar os ficheiros Java (`ExoPlayerActivity.java`, `NativePlayerPlugin.java`, `PlayerSession.java`, `MainActivity.java`) e layouts XML de `scripts/native-templates/`.
   * Copiar todos os ícones adaptativos (`mipmap-*`) e o banner `tv_banner.png` de `scripts/native-assets/`.
   * Injetar dependências **Media3/ExoPlayer** no `build.gradle`, configurar `versionCode` dinâmico (`100 + GITHUB_RUN_NUMBER`) e aplicar o bloco `signingConfigs.vortaFixed` quando a keystore está presente.
   * Configurar o `AndroidManifest.xml` (suporte Android TV `LEANBACK_LAUNCHER`, `REQUEST_INSTALL_PACKAGES`, `FileProvider` para cache de APKs e modo *Picture-in-Picture*).

---

## 3. Gestão de Dados, Workers e Performance

* **IndexedDB (`www/js/core/db.js`):** Base de dados local que armazena perfis IPTV, milhares de canais, guia EPG, favoritos, histórico recente (*Continuar a Ver*) e cache de estádios/emblemas (**TTL de 14 dias**).
* **Web Workers (`m3u-worker.js`, `epg-worker.js`):** O *parsing* de ficheiros M3U e XMLTV pesados ocorre fora da *main thread*, garantindo que a interface e as animações mantêm 60 FPS durante a importação.
* **Virtualização (`www/js/ui/virtual-channels.js`):** A lista de canais renderiza apenas os itens visíveis no *viewport* + margem de buffer, evitando lentidão em listas com mais de 10.000 canais.
* **Cliente HTTP Resiliente (`www/js/core/http.js`):** Envia por defeito o `User-Agent` do **VLC** (`VLC/3.0.20 LibVLC/3.0.20`). Caso o servidor IPTV devolva **HTTP 401** ou **HTTP 403**, o cliente efetua automaticamente *retry* com o `User-Agent` do **Chrome Android**.

---

## 4. Motor Dual UI (Mobile vs. Android TV)

A aplicação partilha a mesma base de código para telemóvel e televisão, separando o comportamento e o layout através de classes no `<body>`:

* **Deteção Nativa:** No arranque, `app.js` chama `NativePlayer.getDeviceInfo()`, que verifica no Android `FEATURE_LEANBACK`, `UI_MODE_TYPE_TELEVISION` e ausência de ecrã tátil (`FEATURE_TOUCHSCREEN`).
* **Ativação:** Quando detetada uma box/TV, são aplicadas as classes `body.tv-layout` e `body.tv-mode`.
* **Isolamento Visual (`layout.css` + `tv-focus.css`):**
  * **Mobile (padrão):** Dock flutuante inferior de 4 botões, Hero *full-bleed* editorial e scroll tátil.
  * **Android TV (`body.tv-layout`):** *Navigation Rail* lateral esquerdo fixo (`96px`) com ícones e rótulos, Hero 16:9 assimétrico com *overscan*, ecrã de Canais em 3 colunas (Categorias, Lista Virtualizada e Painel EPG `#tv-channel-detail`) e separador dedicado `search-tab.js`.
* **Foco Espacial (`www/js/core/focus.js`):** Gere a navegação D-Pad (`ArrowUp/Down/Left/Right`, `Enter`, `Back`), aplica realce de foco de alto contraste e guarda a memória do último elemento focado por separador.

---

## 5. Leitor Nativo Media3 (`ExoPlayerActivity.java`)

* Corre numa *Activity* dedicada em ecrã inteiro para isolar o consumo de memória do *WebView*.
* Integra **AndroidX Media3** com extensões de descodificação para streams HLS, MPEG-TS e RTMP/HTTP.
* Inclui OSD nativo em estilo *Liquid Obsidian Glass* com:
  * Gaveta lateral de zapping rápido de canais.
  * Seletor de faixas de áudio/legendas e proporção de ecrã.
  * Modo Picture-in-Picture (PiP) e controlo de brilho/volume por gestos no telemóvel.

---

## 6. Ciclo de Atualizações OTA (*Over-the-Air*)

1. **Build (`build-apk.yml`):** Injeta o repositório e o `versionCode` atual em `www/js/core/ota-config.js` e faz upload de `vorta-latest.apk` + `version.json` para a GitHub Release `latest`.
2. **Verificação (`www/js/core/ota-updater.js`):** 3,5 segundos após o arranque (ou manualmente no separador **Perfil**), faz *fetch* ao `version.json` público e compara `remote.versionCode > local.versionCode`.
3. **Instalação (`NativePlayerPlugin.java`):** Descarrega o APK em *background* (seguindo redirecionamentos HTTP do GitHub e emitindo eventos de progresso para a UI), grava na pasta de cache interna e invoca o `ACTION_VIEW` via `FileProvider` para atualizar a app por cima mantendo os dados intactos.
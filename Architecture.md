# Arquitetura Técnica — VORTA (`v2.15.0`)

A **VORTA** é uma aplicação híbrida **IPTV & Hub Desportivo** construída sobre **Capacitor + WebView moderna (HTML/CSS/ES Modules sem framework)** acoplada a uma camada nativa Android (**Media3 / ExoPlayer + FFmpeg**, **Android KeyStore** e **OTA Updater**). A interface adapta-se automaticamente entre **Telemóvel (Android)** e **Android TV (10-Foot UI com navegação D-Pad)**.

---

## 1. Estrutura de Diretórios

```text
vorta/
├── .github/workflows/
│   └── build-apk.yml              # CI/CD: testes unitários, build APK e publicação OTA condicional
├── scripts/
│   ├── patch-android.js           # Patch idempotente do projeto Android (Gradle, Manifest, OTA repo)
│   └── native-templates/          # Código nativo Java/XML (ExoPlayerActivity, NativePlayerPlugin, layouts)
├── tests/
│   └── core.test.mjs              # Testes unitários Node.js (temas, filtro adulto, deltas, atividade)
└── www/
    ├── index.html                 # Shell única com CSP endurecida (sem unsafe-inline em scripts)
    ├── css/
    │   ├── theme.css              # Tokens dos 5 temas OLED e fundo atmosférico (.ambient-canvas)
    │   ├── layout.css             # Layouts Mobile/TV, Fusão Glass, Cartazes Full-Bleed e Centro de Jogo
    │   └── tv-focus.css           # Anéis de foco D-Pad de alto contraste para Android TV
    └── js/
        ├── app.js                 # Bootstrap, ciclo de vida, Back button, fallback delegado de imagens
        ├── core/
        │   ├── db.js              # IndexedDB (vorta_db) + migração e encriptação via Android KeyStore
        │   ├── focus.js           # Motor de navegação espacial D-Pad e confinamento de modais (modalRoot)
        │   ├── http.js            # Wrapper HTTP (CapacitorHttp nativo com fallback fetch)
        │   ├── ota-config.js      # Configuração de versão e repositório OTA
        │   ├── ota-updater.js     # Verificação de releases e validação obrigatória SHA-256
        │   ├── themes.js          # Motor dos 5 temas (paleta, geometria, materiais e persistência)
        │   └── utils.js           # Utilitários partilhados e constante de versão
        ├── player/
        │   └── player-manager.js  # Ponte entre UI e leitor nativo (Media3) / fallback web (HLS/MPEG-TS)
        ├── providers/
        │   ├── m3u-importer.js / m3u-worker.js     # Parsing assíncrono de listas M3U em Web Worker
        │   ├── epg-importer.js / epg-worker.js     # Parsing assíncrono XMLTV em Web Worker
        │   ├── xtream-adapter.js                   # Integração Xtream Codes API
        │   ├── sports-matcher.js                   # Normalização de equipas e cruzamento com canais IPTV
        │   └── sports-artwork.js                   # API ESPN, estádios multi-fonte, cronologia e deltas
        └── ui/
            ├── player-overlay.js                   # OSD e controlos web
            ├── virtual-channels.js                 # Renderização virtualizada de listas extensas de canais
            └── views/
                ├── profiles.js                     # Gestão de perfis e ecrã de Boas-Vindas
                ├── workspace.js                    # Contentor principal, tabs Mobile/TV e limpeza de timers
                ├── home.js                         # Início (Hero + Fusão Glass, curadoria regional e filtro adulto)
                ├── matches.js                      # Hub de Jogos (cartazes Full-Bleed 40% e filtros por dia)
                ├── match-detail.js                 # Centro de Jogo (Atividade real, inspetor de minutos, cronologia)
                ├── search-tab.js                   # Pesquisa global de canais e programas
                └── profile-tab.js                  # Definições, seletor de 5 temas, EPG e OTA
```

---

## 2. Sistema Visual, Temas e Atmosfera

* **Motor de 5 Temas (`themes.js`, `theme.css`):** Alterna `data-theme` no `<body>` com persistência em `localStorage` e no perfil IndexedDB. Cada tema altera não só a paleta OLED, mas também geometria (`border-radius`), espessura das barras EPG, materiais e comportamento do dock:
  * **Liquid Obsidian:** Curvas fluidas (`20px`), vidro com brilho especular e dock móvel flutuante.
  * **Emerald Pitch:** Estética *broadcast* desportiva com faixa lateral de `3px` nos cartões e tipografia técnica em maiúsculas.
  * **Crimson Cinema:** Cantos retos *widescreen* (`6–8px`), superfícies foscas e dock móvel ancorado de ponta a ponta.
  * **Royal Amethyst:** *Neo-Glass* orgânico (`24px`), saturação elevada e barras EPG de `5px`.
  * **Graphite Gold (Modo Turbo):** Cantos arquitetónicos (`4px`), filetes dourados e **`backdrop-filter: none`** para máxima fluidez em boxes Android TV de gama de entrada.
* **Fundo Atmosférico + Fusão Glass Contínua (`layout.css`):** A camada fixa `.ambient-canvas` projeta iluminação radial reativa ao tema em todo o ecrã. No separador **Início**, o Hero cinematográfico do jogo funde-se nas faixas inferiores através de `.a1-rails-body::before` com máscara degradê (`mask-image`) e desfoque localizado, evitando aplicar *blur* pesado a toda a altura do scroll.

---

## 3. Motor Desportivo, Cartazes e Atividade Real

### 3.1 Cartazes *Full-Bleed* (Estádios Reais a 40%)
* Em `sports-artwork.js`, o motor procura a fotografia real do estádio da equipa da casa através de 3 níveis gratuitos:
  1. **Wikipedia / Wikimedia PageImages API** (EN e PT) pelo `venueName` oficial da ESPN.
  2. **TheSportsDB** com dicionário de nomes completos de clubes portugueses e europeus.
  3. **Fallback estético** (`tv-stadium-bg.webp`) com brilho dividido nas cores oficiais dos clubes.
* Os resultados ficam em cache persistente de **30 dias** no IndexedDB (`__vorta_stadiums_v2__`). Nos cartões de **Jogos** e no **Centro de Jogo**, a imagem é renderizada em *Full-Bleed* com `--match-stadium-opacity: 0.40`.

### 3.2 Carregamento Otimizado da API ESPN
* No arranque, o calendário carrega apenas **Hoje + Amanhã** (2 pedidos por liga).
* Os dias **Ontem**, **+2 dias** e **+3 dias** são carregados sob demanda apenas quando o utilizador seleciona esses separadores em **Jogos**.

### 3.3 Cronologia Estável e Gráfico "Atividade do Jogo" (100% Factual)
* **Eliminação de ondas sintéticas:** O gráfico desenha barras verticais **apenas nos minutos com atividade real**, fundindo 3 fontes por ordem de prioridade (deduplicadas numa janela de ±1 minuto):
  1. **`keyEvents` + `comp.details` + `stickyEvents`:** `keyEvents` tem prioridade para preservar amarelos, vermelhos, substituições e assistências durante todo o jogo; a deduplicação evita golos fantasma e atribui `side = 'neutral'` quando não há identificação de equipa.
  2. **`commentary` enriquecido com `rosters`:** `buildRosterSideLookup()` indexa `athlete.id`, nomes completos e apelidos únicos dos onzes para recuperar lances do relato sem `team.id`, classificando perigo ofensivo e corrigindo a polaridade de faltas/defesas.
  3. **Deltas reais do `boxscore` no IndexedDB (`__vorta_match_obs_v1__:<liga>:<evento>`):** Durante o *polling* de 30 s, `computeBoxscoreDelta()` regista variações positivas reais entre amostras consecutivas ($\Delta m \le 3\text{ min}$), ignorando a amostra inicial (*baseline*) e suprimindo `saves` quando `shotsOnTarget` já subiu. Os registos e `stickyEvents` expiram automaticamente ao fim de **7 dias**.
* **Inspetor Interativo de Minutos (`match-detail.js`):** Colunas clicáveis no telemóvel e botões focáveis **`◀` / `▶`** na Android TV iluminam a barra selecionada e atualizam a faixa de detalhe abaixo do gráfico *in-place*, sem perder o foco nem o minuto selecionado durante o *polling*.

---

## 4. Curadoria da Home e Navegação Android TV

* **Curadoria Regional Adaptativa (`home.js`):** `detectDominantRegion()` identifica automaticamente o prefixo dominante da lista do utilizador (`PT`, `BR`, `ES`, `UK`, `US`, `FR`, `DE`, `IT`, etc.) e prioriza essa região na Home.
* **Filtro de Conteúdo Adulto (`isAdultText`):** Normaliza acentos (`NFD`) e bloqueia categorias e canais adultos (`XXX`, `ADULTOS`, `ADULTS`, `18+`, `+18`, `Erótica`, `Playboy`, `Hustler`, `Dorcel`, etc.) antes da pontuação de categorias.
* **Confinamento de Foco D-Pad (`focus.js`, `app.js`, `match-detail.js`):**
  * `#ws-match-detail:not(.hidden)` faz parte do `modalRoot` (abaixo de `#player-overlay`) e de `isModalOpen()`, impedindo o D-Pad de navegar para elementos atrás do overlay.
  * `match-detail.js` separa `mountShell()` de `patchDynamicRegions()` para atualizar placar, cronologia e atividade sem destruir o elemento focado.
  * O *polling* valida `openToken` após chamadas assíncronas e chama `stopPolling()` automaticamente quando o jogo termina (`state === 'post'` ou `completed`).

---

## 5. Segurança, Armazenamento e CI/CD

* **Encriptação de Credenciais (`NativePlayerPlugin.java`, `db.js`):** As palavras-passe Xtream e URLs EPG com credenciais são encriptadas com **AES-256-GCM** usando chaves guardadas no **Android KeyStore** (`setSecret` / `getSecret` / `deleteSecret`), com migração automática de perfis antigos em texto simples.
* **OTA Endurecido (`NativePlayerPlugin.java`, `ota-updater.js`):**
  * Validação **obrigatória de SHA-256** (64 caracteres hexadecimais) em JS e Java.
  * Allowlist estrita fixada ao repositório oficial (`EXPECTED_OTA_REPO` injetado por `patch-android.js`) e hosts oficiais de assets das GitHub Releases.
* **Content Security Policy (`index.html`, `app.js`):** Removido `'unsafe-inline'` de `script-src`; todos os fallbacks de imagens usam `data-img-fallback` com um único listener delegado em fase de captura.
* **Build & Release (`build-apk.yml`, `patch-android.js`):**
  * `patch-android.js` é idempotente em execuções repetidas com o mesmo `versionCode`.
  * O workflow executa `npm ci` (quando existe `package-lock.json`) e `npm test` antes de compilar o APK.
  * A publicação OTA na release `latest` só ocorre em tags `v*`, execuções manuais com `publish_ota: true` ou commits com `[ota]`.
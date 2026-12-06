# VORTA

**VORTA** é uma plataforma de IPTV e desporto em direto construída com estética **Liquid Obsidian Glass**, desenhada de raiz para oferecer uma experiência nativa e fluida tanto em **Telemóvel (Android)** como em **Android TV (10-Foot UI)**.

---

## Principais Funcionalidades

* **Dual UI Automática (Mobile & Android TV):**
  * **Telemóvel:** Design editorial cinematográfico (*Opção A1*) com Hero *full-bleed*, cartões 16:9 com barra de progresso EPG, faixa *Jogos Hoje* e barra de navegação inferior flutuante em vidro líquido.
  * **Android TV (10-Foot UI):** Deteção nativa de *Leanback* / TV que ativa automaticamente a barra lateral fixa (*Navigation Rail*) com rótulos legíveis, Hero 16:9 assimétrico com margens de *overscan*, ecrã de Canais em 3 colunas (Categorias + Lista + EPG em tempo real), separador dedicado de Pesquisa e navegação D-Pad com memória de foco.
* **Leitor Nativo de Alta Performance:** Baseado em **AndroidX Media3 (ExoPlayer)** com suporte **FFmpeg** para descodificação de áudio/vídeo alargada, Picture-in-Picture (PiP), controlo por gestos, troca rápida de faixas e diagnóstico de stream.
* **Hub de Desporto Integrado:** Deteção automática de jogos do dia, placares em tempo real, associação inteligente aos canais da tua lista e fundos dinâmicos de estádios (TheSportsDB + fallback atmosférico local).
* **Suporte M3U & Xtream Codes:** Importação assíncrona em segundo plano via Web Workers com cliente HTTP resistente a bloqueios (User-Agent VLC com fallback automático para Chrome Android em respostas HTTP 401/403).
* **Atualizações OTA (*Over-the-Air*):** Verificação e instalação automática de novas versões diretamente na Android TV e no telemóvel através de **GitHub Releases**, sem necessidade de transferir APKs manualmente.

---

## Estrutura do Repositório

> **Nota:** A pasta `android/` **não** é versionada no Git. Ela é gerada e configurada automaticamente em tempo de compilação pelo script `scripts/patch-android.js`.

```text
vorta/
├── .github/workflows/
│   └── build-apk.yml          # Pipeline CI/CD: compila, assina e publica OTA
├── scripts/
│   ├── patch-android.js       # Injetor de código Java, XML, ícones, signing e versionCode
│   ├── native-templates/      # Código nativo Android (ExoPlayerActivity, NativePlayerPlugin, XMLs)
│   └── native-assets/         # Ícones adaptativos (mipmap) e banner Android TV
├── www/
│   ├── assets/                # Logótipos VORTA e fundo atmosférico de estádio
│   ├── css/                   # theme.css, layout.css e tv-focus.css
│   └── js/                    # Core (DB, HTTP, Focus, OTA), Providers (Workers, Sports) e UI
├── capacitor.config.json
├── package.json
├── README.md
└── ARCHITECTURE.md
```

---

## Compilação Local

Requisitos: **Node.js 20+**, **Java 17 (JDK)** e **Android SDK**.

```bash
# 1. Instalar dependências
npm install

# 2. Gerar e sincronizar o projeto Android nativo + aplicar patches
npx cap add android
node scripts/patch-android.js
npx cap sync android

# 3. Compilar o APK
cd android
./gradlew assembleDebug
```

O APK gerado fica disponível em `android/app/build/outputs/apk/debug/app-debug.apk`.

---

## CI/CD, Assinatura Fixa e Atualizações OTA (GitHub Actions)

Para permitir atualizações sobrepostas (sem desinstalar a app nem perder listas/favoritos) e ativar o sistema **OTA**, configura os seguintes **Repository Secrets** em **Settings → Secrets and variables → Actions**:

| Secret | Obrigatório | Descrição |
|---|---|---|
| `VORTA_KEYSTORE_BASE64` | **Sim** | Ficheiro `vorta.keystore` codificado em Base64 (uma única linha). |
| `VORTA_KEYSTORE_PASSWORD` | Opcional* | Palavra-passe do keystore (*default:* `vorta2026`). |
| `VORTA_KEY_ALIAS` | Opcional* | Alias da chave (*default:* `vorta`). |
| `VORTA_KEY_PASSWORD` | Opcional* | Palavra-passe da chave (*default:* `vorta2026`). |

### Como funciona o fluxo OTA
1. A cada `git push` para `main`, o workflow `build-apk.yml` calcula o `versionCode` (`100 + GITHUB_RUN_NUMBER`), assina o APK com a chave fixa e publica/atualiza a Release **`latest`** com dois ficheiros:
   * `vorta-latest.apk`
   * `version.json`
2. Ao abrir a VORTA (ou em **Perfil → Procurar**), a app compara o `versionCode` instalado com o remoto, descarrega o APK para a cache local e inicia o instalador nativo do Android.

---

## Privacidade e Segurança

* Nenhuma lista M3U, credencial Xtream Codes ou chave de assinatura (`*.keystore`) está incluída neste repositório.
* Todos os perfis, canais, favoritos e histórico são guardados exclusivamente de forma local no dispositivo do utilizador (**IndexedDB**).
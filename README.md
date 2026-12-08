# VORTA (`v2.15.0`)

**VORTA** é uma aplicação **IPTV & Hub Desportivo** desenhada para **Telemóvel Android** e **Android TV (10-Foot UI)**, combinando reprodução nativa com **Media3 (ExoPlayer) + FFmpeg**, cartazes personalizados de jogos com estádios reais, estatísticas factuais em tempo real e um sistema visual de 5 temas OLED.

---

## Principais Funcionalidades

* **Reprodução Nativa Media3 + FFmpeg:** Suporte para streams HLS (`.m3u8`) e MPEG-TS (`.ts`), listas **M3U** e contas **Xtream Codes**, com parsing assíncrono em Web Workers e guia **EPG (XMLTV)**.
* **5 Temas OLED Estruturais (Definições → Perfil):**
  * **Liquid Obsidian** *(Padrão)* — Vidro translúcido com curvas fluidas.
  * **Emerald Pitch** — Estética *broadcast* desportiva com faixa lateral de destaque.
  * **Crimson Cinema** — Geometria *widescreen* e barra inferior ancorada.
  * **Royal Amethyst** — *Neo-Glass* de alta saturação com barras EPG reforçadas.
  * **Graphite Gold (Modo Turbo)** — Minimalista sem *backdrop-filter* para fluidez máxima em qualquer box Android TV.
* **Início Cinematográfico com Fusão Glass Contínua:** Hero de futebol no topo com transição suave para o fundo atmosférico global, curadoria regional automática (adaptada ao idioma/região dominante da lista) e filtro rigoroso de conteúdo adulto.
* **Hub de Jogos com Cartazes *Full-Bleed*:** Cada jogo apresenta o estádio real da equipa da casa (a 40% de opacidade, com cache local de 30 dias), cores dos clubes, emblemas, seletor de dias (*Ontem*, *Hoje*, *Amanhã*, *+2*, *+3*) e acesso direto ao canal de transmissão.
* **Centro de Jogo Factual (Mobile & Android TV):**
  * **Atividade do Jogo:** Gráfico honesto baseado exclusivamente em lances reais (`keyEvents`, `commentary` cruzado com `rosters` e *deltas* ao vivo do `boxscore` guardados em IndexedDB), com inspetor interativo de minutos (toque no telemóvel; botões `◀` / `▶` no comando da TV).
  * **Momentos do Jogo:** Cronologia ordenada do lance mais recente para o mais antigo, com placar progressivo nos golos, cartões, substituições e persistência local para não perder eventos após o apito final.
  * **Estatísticas, Onzes e Info:** Barras comparativas, formações táticas, forma recente e confrontos diretos (H2H).
* **Segurança e Atualizações OTA:** Credenciais Xtream/EPG encriptadas com **Android KeyStore (AES-256-GCM)**, CSP endurecida e atualizações OTA com verificação obrigatória de **SHA-256** e allowlist do repositório.

---

## Requisitos de Desenvolvimento

* **Node.js** `>= 20`
* **Java JDK 21** e **Android SDK** (para compilação local do APK)
* **Capacitor CLI** (incluído nas dependências do projeto)

---

## Comandos Úteis

```bash
# Instalar dependências
npm ci

# Correr testes unitários (temas, filtro adulto, deltas e atividade)
npm test

# Sincronizar projeto web e aplicar patches nativos Android
npm run cap:sync
```

---

## Compilação e Publicação OTA (GitHub Actions)

O workflow `.github/workflows/build-apk.yml` corre automaticamente os testes unitários e gera o APK de release em cada push para `main`.

Para evitar enviar builds intermédios diretamente para a TV, a publicação na release OTA (`latest`) só é ativada numa destas três situações:
1. Push de uma tag de versão (ex.: `v2.15.0`).
2. Commit em `main` contendo `[ota]` na mensagem.
3. Execução manual em **Actions → Build VORTA APK → Run workflow** com a opção **`publish_ota`** ativa.

---

## Documentação Adicional

* Consulta [`Architecture.md`](./Architecture.md) para o detalhe técnico dos módulos, persistência IndexedDB/KeyStore, navegação D-Pad e pipeline de dados desportivos.
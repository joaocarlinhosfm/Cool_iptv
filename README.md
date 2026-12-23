# VORTA — TV em Direto, Futebol & Cinema (Android, Tablets & Android TV)

Aplicação híbrida de IPTV, acompanhamento desportivo em direto e catálogo Cinema/Séries (TMDB + Real-Debrid), desenhada na identidade **Broadcast Nórdico** (**Automático**, **Claro** `#EEF2F6`/`#0369A1`, **Escuro Noturno** `#0A0F18`/`#6EC6F0` + coral `#FF5A4E` e **OLED** `#000000`) para **Android Mobile (cabeçalho flutuante transparente com emblema e perfil que desaparece ao scroll, pílulas glass de atalho no topo sem barra inferior, card hero poster vertical 56dvh com emblema da liga e cards grandes em Jogos Hoje)**, **Tablets** e **Android TV (10-Foot UI v2.60.0 com hero full-bleed 84vh estilo Netflix, barra de navegação flutuante e motor D-Pad estruturado)**.

## Funcionalidades Principais
- **Configuração Inicial Guiada:** Assistente em 4 passos no primeiro arranque (**Clubes favoritos → Competições favoritas → Fonte IPTV → Dados da conta**) com emblemas oficiais e pré-seleção automática de ligas e taças, reutilizável em 2 passos em **Perfil → O Meu Futebol**.
- **TV em Direto & EPG XMLTV:** Suporte para **Xtream Codes**, **Link M3U** e **Ficheiro local (.m3u/.m3u8)**, com parsing *streaming* em Web Workers dedicados, lista virtualizada de canais (modo 1-mão com chips rápidos e bottom sheet em Mobile; layout **3 colunas com EPG Spotlight e Live Preview Media3** na Android TV), Pesquisa Global (Canais, EPG, Jogos e Cinema) e guia EPG com ajuste de fuso horário.
- **Jogos & Centro de Jogo:** Calendário oficial ESPN (21 competições no catálogo, 11 ativas por defeito incluindo **Liga Portugal**, **Taça de Portugal**, **Taça da Liga**, **Champions**, **Liga Europa** e **Conference League**) agrupado por competição em cartões colapsáveis, abertura direta do canal em 1 toque e Centro de Jogo completo (atividade minuto-a-minuto, estatísticas, forma recente, H2H e **11 Inicial em campo tático** com fotos em cascata 4 níveis e badges de eventos, e **Golos / Resumo** via embeds oficiais *click-to-load* de 12 canais YouTube RSS — **VSports**, **Sport TV**, **DAZN Portugal**, **RTP Desporto**, **RTP** e ligas europeias — e ScoreBat).
- **Cinema & Séries (VOD):** Catálogo híbrido integrado pronto a usar sem chave do utilizador (**TMDB `pt-PT`** via secret opcional `VORTA_TMDB_TOKEN` no build + **fallback automático Cinemeta** `v3-cinemeta.strem.io`), integração direta de addons Stremio / Real-Debrid (Torrentio, Comet, MediaFusion, AIOStreams), legendas automáticas em português e retoma de reprodução.
- **Leitor Nativo Android:** Media3 ExoPlayer (`1.3.1`) com descodificador **FFmpeg** para áudio (AC3, EAC3, DTS, MP2), Picture-in-Picture automático (Android 12+) com controlos na janela flutuante, OSD Broadcast Nórdico, zapping de operadora na TV (teclas `0–9`, banner 3,5 s e último canal) e gestos táteis modernos (brilho/volume, duplo-toque, pinch-to-zoom e swipe zapping).
- **Rede & Privacidade:** DNS Cloudflare `1.1.1.1` (DoH) + fragmentação Anti-DPI seletiva (Android 10+) para streams/IPTV; `SYSTEM_FIRST_DNS` sem Anti-DPI em pool dedicado para APIs públicas HTTPS (ESPN, TMDB, Wikipedia, TheSportsDB, YouTube RSS, ScoreBat, OpenSubtitles e OTA); suporte nativo a **WireGuard (.conf)** (*split-tunnel* `com.vorta.tv`) e **Proxy SOCKS5/HTTP**.
- **Segurança & OTA:** Credenciais (`password`, `m3uUrl`, `epgUrl` sensível, tokens e VPN WireGuard) cifradas em **AES-256-GCM** no `AndroidKeyStore` sem fallback em texto simples, `allowBackup="false"`, CSP estrita (`script-src 'self'` no APK) e atualizações OTA via GitHub Releases com verificação obrigatória **SHA-256** e limite máximo de 150 MB.

## Stack Técnica
- **Frontend:** Vanilla HTML5, CSS3 (escala estrita 4-pt, tokens canónicos, edge-to-edge + fonte `Inter` offline em `.woff2`), JavaScript ES Modules (zero frameworks).
- **Persistência:** IndexedDB (`vorta_db` v3) + `AndroidKeyStore` (nativo).
- **Empacotamento:** Capacitor 6 + Gradle (Java 17) + GitHub Actions CI/CD.

## Scripts & Build
```bash
npm test                 # Executa a suite de testes unitários (node --test tests/core.test.mjs)
npm run android:prepare  # Gera o projeto Android e aplica patches nativos (scripts/patch-android.js)
npm run cap:sync         # Sincroniza assets www/ e reaplica templates nativos
```

As builds de release assinadas e publicações OTA (`[ota]` no commit ou tag `v*`) são automatizadas em `.github/workflows/build-apk.yml`.

# VORTA — TV em Direto, Futebol & Cinema (Android & Android TV)

Aplicação híbrida de IPTV, acompanhamento desportivo em direto e catálogo Cinema/Séries (TMDB + Real-Debrid), desenhada na identidade **Broadcast Nórdico** (**Automático**, **Claro** `#EEF2F6`/`#0369A1` e **Escuro Noturno** `#0A0F18`/`#6EC6F0` + coral `#FF5A4E`) para **Android Mobile** e **Android TV & Tablets (10-Foot UI v2.49.1 com hero full-bleed 84vh estilo Netflix e barra de navegação flutuante)**.

## Funcionalidades Principais
- **Configuração Inicial Guiada:** Assistente em 4 passos no primeiro arranque (**Clubes favoritos → Competições favoritas → Fonte IPTV → Dados da conta**) com emblemas oficiais e pré-seleção automática de ligas e taças, reutilizável em 2 passos em **Perfil → O Meu Futebol**.
- **TV em Direto & EPG XMLTV:** Suporte para **Xtream Codes**, **Link M3U** e **Ficheiro local (.m3u/.m3u8)**, com parsing *streaming* em Web Workers dedicados, lista virtualizada de canais e guia EPG com ajuste de fuso horário.
- **Jogos & Centro de Jogo:** Calendário oficial ESPN (21 competições no catálogo, 11 ativas por defeito incluindo **Liga Portugal**, **Taça de Portugal**, **Taça da Liga**, **Champions**, **Liga Europa** e **Conference League**) agrupado por competição em cartões colapsáveis, abertura direta do canal em 1 toque e Centro de Jogo completo (atividade minuto-a-minuto, estatísticas, forma recente, H2H e **11 Inicial em campo tático** com fotos em cascata e badges de eventos, e **Golos / Resumo** via embeds oficiais *click-to-load* de YouTube RSS (**VSports**, **Sport TV**, **DAZN Portugal**, **RTP Desporto**, **RTP** e ligas europeias) e ScoreBat).
- **Cinema & Séries (VOD):** Catálogo TMDB com integração de addons Real-Debrid (formato Stremio), legendas automáticas em português e retoma de reprodução.
- **Leitor Nativo Android:** Media3 ExoPlayer (`1.3.1`) com descodificador **FFmpeg** para áudio (AC3, EAC3, DTS, MP2), Picture-in-Picture, OSD Broadcast Nórdico para D-Pad e controlo tátil de brilho/volume.
- **Rede & Privacidade:** DNS Cloudflare `1.1.1.1` (DoH) + fragmentação Anti-DPI seletiva (Android 10+) para streams/IPTV; `SYSTEM_FIRST_DNS` sem Anti-DPI em pool dedicado para APIs públicas HTTPS (ESPN, TMDB, Wikipedia); suporte nativo a **WireGuard (.conf)** (*split-tunnel* `com.vorta.tv`) e **Proxy SOCKS5/HTTP**.
- **Segurança & OTA:** Credenciais (`password`, `m3uUrl`, `epgUrl` sensível, tokens e VPN/Proxy) cifradas em **AES-256-GCM** no `AndroidKeyStore` sem fallback em texto simples, `allowBackup="false"`, CSP estrita (`script-src 'self'` no APK) e atualizações OTA via GitHub Releases com verificação obrigatória **SHA-256** e limite máximo de 150 MB.

## Stack Técnica
- **Frontend:** Vanilla HTML5, CSS3 (escala estrita 4-pt, tokens canónicos + fonte `Inter` offline em `.woff2`), JavaScript ES Modules (zero frameworks).
- **Persistência:** IndexedDB (`vorta_db` v3) + `AndroidKeyStore` (nativo).
- **Empacotamento:** Capacitor 6 + Gradle (Java 17) + GitHub Actions CI/CD.

## Scripts & Build
```bash
npm test                 # Executa a suite de testes unitários (node --test tests/core.test.mjs)
npm run android:prepare  # Gera o projeto Android e aplica patches nativos (scripts/patch-android.js)
npm run cap:sync         # Sincroniza assets www/ e reaplica templates nativos
```

As builds de release assinadas e publicações OTA (`[ota]` no commit ou tag `v*`) são automatizadas em `.github/workflows/build-apk.yml`.

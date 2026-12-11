# VORTA — TV em Direto, Futebol & Cinema (Android & Android TV)

Aplicação híbrida de IPTV, acompanhamento desportivo em direto e catálogo Cinema/Séries (TMDB + Real-Debrid), desenhada num sistema visual minimalista unificado (**Automático**, **Claro** e **Escuro**) para **Android Mobile** e **Android TV (10-Foot UI)**.

## Funcionalidades Principais
- **TV em Direto & EPG XMLTV:** Suporte para **Xtream Codes**, **Link M3U** e **Ficheiro local (.m3u/.m3u8)**, com parsing em Web Workers dedicados, lista virtualizada de canais e guia EPG com ajuste de fuso horário.
- **Jogos & Centro de Jogo:** Calendário oficial ESPN com resultados ao vivo, gráfico de atividade minuto-a-minuto, estatísticas, onzes e associação automática ao canal de transmissão em maior qualidade (4K/FHD/FH/HD).
- **Cinema & Séries (VOD):** Catálogo TMDB com integração de addons Real-Debrid (formato Stremio), legendas automáticas em português e retoma de reprodução.
- **Leitor Nativo Android:** Media3 ExoPlayer (`1.3.1`) com descodificador **FFmpeg** para áudio (AC3, EAC3, DTS, MP2), Picture-in-Picture, OSD dedicado para comando D-Pad e controlo tátil de brilho/volume.
- **DNS Cloudflare 1.1.1.1 (DoH) + Anti-DPI sempre ativos:** Resolução DNS encriptada (`https://cloudflare-dns.com/dns-query`) combinada com fragmentação TCP/SNI e HTTP `Host:` (`AntiDpiSocketFactory` sobre OkHttp) ativa por defeito em todos os streams de vídeo, legendas, listas IPTV, EPG, Cinema/Real-Debrid, ESPN e OTA, com bypass automático para redes locais/LAN.
- **WireGuard (.conf) & Proxy SOCKS5/HTTP nativos:** Importação de configurações WireGuard (ex.: Proton VPN Free) com *split-tunnel* exclusivo para a VORTA (`com.wireguard.android:tunnel`) e suporte a Proxy SOCKS5/HTTP com autenticação sobre o `VortaHttpClient` (Media3 + APIs + OTA), tudo guardado com encriptação **Android KeyStore**.
- **Segurança & OTA:** Credenciais e tokens cifrados em **AES-256-GCM** no `AndroidKeyStore`, CSP estrita e atualizações OTA via GitHub Releases com verificação obrigatória **SHA-256**.

## Stack Técnica
- **Frontend:** Vanilla HTML5, CSS3 (tokens minimalistas + fonte `Inter` offline em `.woff2`), JavaScript ES Modules (zero frameworks).
- **Persistência:** IndexedDB (`vorta_db` v3) + `AndroidKeyStore` (nativo).
- **Empacotamento:** Capacitor 6 + Gradle (Java 17) + GitHub Actions CI/CD.

## Scripts & Build
```bash
npm test                 # Executa a suite de testes unitários (node --test tests/core.test.mjs)
npm run android:prepare  # Gera o projeto Android e aplica patches nativos (scripts/patch-android.js)
npm run cap:sync         # Sincroniza assets www/ e reaplica templates nativos
```

As builds de release assinadas e publicações OTA (`[ota]` no commit ou tag `v*`) são automatizadas em `.github/workflows/build-apk.yml`.

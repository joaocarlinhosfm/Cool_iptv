import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  clampPct,
  escapeHtml,
  escapeMediaUrl,
  renderIcon,
  runWithConcurrency,
  sanitizeCssColor,
  sanitizeMediaUrl,
  teamInitials
} from '../www/js/core/utils.js';
import { DEFAULT_THEME_ID, VORTA_THEMES, normalizeThemeId, resolveEffectiveIsLight } from '../www/js/core/themes.js';
import { hydrateProfileFromKeystore, isSensitiveUrl, sealProfileForStorage } from '../www/js/core/db.js';
import { normalizeNetworkConfig } from '../www/js/core/network.js';
import { isAdultText, detectDominantRegion, scoreCategoryForHome } from '../www/js/ui/views/home.js';
import {
  buildMobileCategoryChipsHtml,
  buildMobileCategorySheetItemsHtml,
  buildMobileChannelHeroHtml,
  buildTvChannelDetailHtml,
  buildTvChannelHeaderHtml,
  computeChannelPageTargetIndex,
  extractChannelQualityBadge,
  filterChannelsByQuery,
  resolveChannelPreviewUrl
} from '../www/js/ui/views/channels-panel.js';
import { buildChannelCatchupUrl, buildXtreamCatchupUrl, formatXtreamTimeshiftStartUtc } from '../www/js/providers/xtream-adapter.js';
import { buildInspectorReadoutInnerHtml, buildStatsTabHtml, computeSeparatedMarkerPositions } from '../www/js/ui/views/match-detail-tabs.js';
import { buildLineupsTabHtml, buildVideosTabHtml, formatPitchPlayerLabel } from '../www/js/ui/views/match-detail-pitch-videos.js';
import { assignUniqueFormationPlaces, buildMatchActivitySeries, computeBoxscoreDelta, normalizeMatchSummary } from '../www/js/providers/sports-artwork.js';
import { FORMATION_COORDS, generateDynamicFormation, getPlayerCoords } from '../www/js/providers/formations.js';
import {
  buildEspnDirectHeadshotUrl,
  indexSquadPlayers,
  isValidPortraitThumbUrl,
  matchPlayerFromSquadIndex,
  normalizePlayerPhotoKey,
  resolvePlayerAvatar
} from '../www/js/providers/player-photos.js';
import {
  OFFICIAL_YT_CHANNELS,
  classifyMatchVideo,
  extractSafeEmbedUrlFromHtml,
  findVideoForGoalEvent,
  isSafeVideoEmbedUrl,
  matchVideosToGame,
  parseScoreBatResponse,
  parseYouTubeAtomFeed
} from '../www/js/providers/match-videos.js';
import { CinemaEngine, isImdbId, mapCinemetaDetails, mapCinemetaItem, normalizeAddonUrls, parseRdStream, resolveEffectiveTmdbToken } from '../www/js/providers/cinema-engine.js';
import { resolveCinemaHeroItem, resolveCinemaHeroItems } from '../www/js/ui/views/cinema.js';
import { pickCinemaAmbientGlow } from '../www/js/ui/motion.js';
import { formatCinemaRemainingText } from '../www/js/ui/views/cinema-detail.js';
import {
  HORIZONTAL_RAIL_SELECTOR,
  computePivotScrollLeft,
  isElementInsideOtherFocusGroup,
  isTextEditableInput,
  normalizeRemoteKey,
  resolveLinearHorizontalCandidate,
  resolveRailRestoredCandidate,
  resolveSpatialCandidate
} from '../www/js/core/focus.js';
import { getScoreOutcomeClasses, groupMatchesByCompetition, sortMatchesForDisplay } from '../www/js/ui/views/matches.js';
import { LEAGUE_CATALOG, buildMatchesFromEspn, buildOnboardingSportsPrefs, canonicalChannelIdentityKey, formatCleanChannelDisplayName, getLeaguePriority, getOnboardingTeams, getSportsPrefs, groupMatchSourcesByChannel, suggestLeaguesForTeams } from '../www/js/providers/sports-matcher.js';

const DOMAIN_CSS_FILES = [
  'www/css/layout.css',
  'www/css/channels.css',
  'www/css/player.css',
  'www/css/home.css',
  'www/css/matches.css',
  'www/css/match-center.css',
  'www/css/match-pitch-videos.css'
];

const NATIVE_PLAYER_JAVA_FILES = [
  'scripts/native-templates/ExoPlayerActivity.java',
  'scripts/native-templates/PlayerEngineHelper.java',
  'scripts/native-templates/PlayerOverlayController.java',
  'scripts/native-templates/PlayerTrackDiagnostics.java',
  'scripts/native-templates/PlayerPipHelper.java'
];

const MATCH_DETAIL_FILES = [
  'www/js/ui/views/match-detail.js',
  'www/js/ui/views/match-detail-tabs.js',
  'www/js/ui/views/match-detail-pitch-videos.js'
];

const WORKSPACE_FILES = [
  'www/js/ui/views/workspace.js',
  'www/js/ui/views/workspace-profile-actions.js',
  'www/js/ui/views/channels-panel.js'
];

function readFilesConcat(rootDir, relPaths) {
  return relPaths.map((p) => fs.readFileSync(new URL(p, rootDir), 'utf8')).join('\n');
}

function loadWorkerFunctions(filePath, fnNames) {
  const src = fs.readFileSync(filePath, 'utf8');
  const sandbox = { self: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(src + `\n;this.__exports = { ${fnNames.join(', ')} };`, sandbox);
  return sandbox.__exports;
}

test('escapeHtml escapa caracteres HTML críticos incluindo aspas simples', () => {
  assert.equal(escapeHtml('<script>"a&b\'c"</script>'), '&lt;script&gt;&quot;a&amp;b&#39;c&quot;&lt;/script&gt;');
  assert.equal(escapeHtml(null), '');
});

test('decodeXmlEntities descodifica &amp; por último sem dupla descodificação', () => {
  const { decodeXmlEntities } = loadWorkerFunctions('www/js/providers/epg-worker.js', ['decodeXmlEntities']);
  assert.equal(decodeXmlEntities('A &amp; B'), 'A & B');
  assert.equal(decodeXmlEntities('&amp;lt;tag&amp;gt;'), '&lt;tag&gt;');
  assert.equal(decodeXmlEntities('<![CDATA[Benfica &amp; Sporting]]>'), 'Benfica & Sporting');
});

test('computeStableChannelHash resiste a rotação de tokens no URL', () => {
  const { computeStableChannelHash, stripUrlQuery } = loadWorkerFunctions(
    'www/js/providers/m3u-worker.js',
    ['computeStableChannelHash', 'stripUrlQuery']
  );

  assert.equal(stripUrlQuery('http://host/live/123.m3u8?token=abc'), 'http://host/live/123.m3u8');

  // Com tvgId: ignora completamente mudanças no URL/token
  const h1 = computeStableChannelHash('sporttv1.pt', 'sport tv 1 fhd', 'http://a.com/1?token=111');
  const h2 = computeStableChannelHash('sporttv1.pt', 'sport tv 1 fhd', 'http://b.com/9?token=999');
  assert.equal(h1, h2);

  // Sem tvgId: ignora rotação de query string/token
  const u1 = computeStableChannelHash('', 'canal teste', 'http://srv.com/live/42.ts?token=aaa');
  const u2 = computeStableChannelHash('', 'canal teste', 'http://srv.com/live/42.ts?token=bbb');
  assert.equal(u1, u2);

  // Nomes diferentes produzem hashes diferentes
  const u3 = computeStableChannelHash('', 'outro canal', 'http://srv.com/live/42.ts?token=aaa');
  assert.notEqual(u1, u3);
});

test('VORTA_THEMES expõe os 4 modos (auto, light, dark, oled) e migra temas legados para dark', () => {
  assert.equal(VORTA_THEMES.length, 4);
  assert.deepEqual(
    VORTA_THEMES.map((t) => t.id),
    ['auto', 'light', 'dark', 'oled']
  );
  assert.equal(normalizeThemeId('auto'), 'auto');
  assert.equal(normalizeThemeId('LIGHT'), 'light');
  assert.equal(normalizeThemeId('dark'), 'dark');
  assert.equal(normalizeThemeId('OLED'), 'oled');
  assert.equal(resolveEffectiveIsLight('oled'), false);
  assert.equal(normalizeThemeId('desconhecido'), 'auto');
  assert.equal(normalizeThemeId('minimal'), 'dark');
  assert.equal(normalizeThemeId('desconhecido'), DEFAULT_THEME_ID);
  assert.equal(normalizeThemeId(null), DEFAULT_THEME_ID);
});


test('Filtro de conteúdo adulto bloqueia ADULTOS, 18+, +18, Erotica, Playboy e PT | ADULTOS 18+', () => {
  for (const bad of ['XXX', 'ADULTOS', 'ADULTS', '18+', '+18', 'Erótica', 'Playboy TV', 'PT | ADULTOS 18+', 'BR: Canais +18', 'Hustler HD']) {
    assert.equal(isAdultText(bad), true, `Devia bloquear: ${bad}`);
    assert.equal(scoreCategoryForHome({ name: bad }, 'PT'), -999, `Score devia ser -999 para: ${bad}`);
  }
  for (const ok of ['PT | Desporto', 'BR | Filmes & Séries', 'UK | Premier League', 'Canais 2018', 'Sport TV 1 FHD']) {
    assert.equal(isAdultText(ok), false, `Não devia bloquear: ${ok}`);
  }
});

test('Curadoria regional adapta-se automaticamente a listas BR/UK/ES/PT sem penalizar a própria lista', () => {
  const brCats = [{ name: 'BR | Esportes' }, { name: 'BR | Filmes' }, { name: 'BR | Abertos' }, { name: 'PT | Desporto' }];
  const brRegion = detectDominantRegion(brCats, []);
  assert.equal(brRegion, 'BR');
  assert.ok(scoreCategoryForHome({ name: 'BR | Esportes' }, brRegion) > scoreCategoryForHome({ name: 'PT | Desporto' }, brRegion));

  const ukCats = [{ name: 'UK: Sports' }, { name: 'UK: Movies' }, { name: 'UK: News' }];
  const ukRegion = detectDominantRegion(ukCats, []);
  assert.equal(ukRegion, 'UK');
  assert.ok(scoreCategoryForHome({ name: 'UK: Sports' }, ukRegion) > 200);
});

test('buildMatchActivitySeries não fabrica barras sem dados reais', () => {
  const empty = buildMatchActivitySeries({ state: 'in', clock: "60'", events: [], commentary: [] });
  assert.equal(empty.hasRealData, false);
  assert.equal(empty.series.length, 0);

  const real = buildMatchActivitySeries({
    state: 'in',
    clock: "60'",
    events: [{ minute: 28, side: 'home', kind: 'goal' }, { minute: 54, side: 'away', kind: 'yellow' }],
    commentary: []
  });
  assert.equal(real.hasRealData, true);
  const nonZeroMins = real.series.filter((p) => p.value !== 0).map((p) => p.minute);
  assert.deepEqual(nonZeroMins, [28, 54]);
});

test('computeBoxscoreDelta respeita baseline, intervalo <= 3 min, polaridade e evita dupla contagem de saves', () => {
  const s40 = {
    minute: 40,
    home: { shotsOnTarget: 2, totalShots: 5, wonCorners: 3, saves: 1, offsides: 0, foulsCommitted: 4 },
    away: { shotsOnTarget: 1, totalShots: 3, wonCorners: 1, saves: 2, offsides: 1, foulsCommitted: 5 }
  };

  // Primeira amostra (baseline) nunca gera deltas
  const first = computeBoxscoreDelta(null, s40);
  assert.equal(first.deltaItems.length, 0);

  // Salto > 3 minutos reinicia baseline sem inventar picos acumulados
  const s55 = { ...s40, minute: 55, home: { ...s40.home, shotsOnTarget: 5, totalShots: 10 } };
  const skipped = computeBoxscoreDelta(s40, s55);
  assert.equal(skipped.deltaItems.length, 0);

  // Delta normal de 2 minutos: +1 remate enquadrado casa, +1 defesa fora (suprimida), +1 canto casa, +1 falta casa (impulso fora)
  const s42 = {
    minute: 42,
    home: { shotsOnTarget: 3, totalShots: 6, wonCorners: 4, saves: 1, offsides: 0, foulsCommitted: 5 },
    away: { shotsOnTarget: 1, totalShots: 3, wonCorners: 1, saves: 3, offsides: 1, foulsCommitted: 5 }
  };
  const step = computeBoxscoreDelta(s40, s42);
  assert.equal(step.deltaItems.length, 3);
  assert.ok(step.deltaItems.some((d) => d.side === 'home' && d.category === 'shot' && d.label.includes('enquadrado')));
  assert.ok(step.deltaItems.some((d) => d.side === 'home' && d.category === 'corner'));
  assert.ok(step.deltaItems.some((d) => d.side === 'away' && d.category === 'foul'));
  assert.equal(step.deltaItems.some((d) => d.label.includes('defesa')), false);
});

test('buildMatchActivitySeries funde eventos, commentary e deltas sem duplicar e devolve detalhes em PT', () => {
  const res = buildMatchActivitySeries({
    state: 'in',
    clock: "65'",
    events: [
      { minute: 28, side: 'home', kind: 'goal', label: 'Golo', player: 'Gyökeres' },
      { minute: 50, side: 'away', kind: 'yellow', label: 'Cartão Amarelo', player: 'Kevyn' }
    ],
    commentary: [
      { time: { displayValue: "28'" }, teamSide: 'home', text: 'Goal! Sporting 1, Rival 0.' },
      { time: { displayValue: "41'" }, teamSide: 'away', text: 'Attempt saved. Trincão hits a shot.' }
    ],
    minuteDeltas: {
      '41': { items: [{ side: 'away', weight: 45, category: 'shot', label: '+1 remate enquadrado' }] },
      '62': { items: [{ side: 'home', weight: 28, category: 'corner', label: '+1 canto' }] }
    }
  });

  assert.equal(res.hasRealData, true);
  assert.deepEqual(res.activeMinutes, [28, 41, 50, 62]);
  assert.equal(res.liveDeltasCount, 1); // minuto 41 foi suprimido por já existir shot no commentary
  // Cartão amarelo da equipa fora gera impulso positivo para casa (polaridade correta)
  const pt50 = res.series.find((p) => p.minute === 50);
  assert.ok(pt50.value > 0);
  const pt41 = res.series.find((p) => p.minute === 41);
  assert.equal(pt41.items[0].label, 'Remate defendido');
  const pt62 = res.series.find((p) => p.minute === 62);
  assert.equal(pt62.items[0].label, '+1 canto');
});

test('parseRdStream extrai resolução, HDR, áudio, tamanho, cache RD+ e idioma PT', () => {
  const s1 = parseRdStream({
    name: '[RD+] Torrentio\n4K DV',
    title: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10.Atmos.PT-PT.mkv\n👤 42 💾 18.4 GB ⚙️ YTS',
    url: 'https://download.real-debrid.com/d/ABC/movie.mkv'
  });
  assert.equal(s1.cached, true);
  assert.equal(s1.resolution, '4K');
  assert.equal(s1.hdr, 'DV');
  assert.equal(s1.audio, 'Atmos');
  assert.equal(s1.sizeLabel, '18.4 GB');
  assert.equal(s1.sizeGB, 18.4);
  assert.equal(s1.hasPT, true);

  const s2 = parseRdStream({
    name: '[RD] Comet 1080p',
    title: 'Some.Show.S01E02.1080p.WEB-DL.DDP5.1.mkv\n💾 850 MB',
    url: 'https://download.real-debrid.com/d/DEF/ep.mkv'
  });
  assert.equal(s2.cached, false);
  assert.equal(s2.resolution, '1080p');
  assert.equal(s2.audio, 'DDP 5.1');
  assert.equal(s2.sizeLabel, '850 MB');
  assert.ok(Math.abs(s2.sizeGB - 850 / 1024) < 0.01);
  assert.equal(s2.hasPT, false);
});

test('parseRdStream não marca Uncached/Not Cached como RD+ em cache', () => {
  const sUncached = parseRdStream({
    name: '[RD] AIOStreams 4K',
    title: 'Movie.2025.2160p.mkv\n⏳ Uncached 💾 14.2 GB',
    url: 'https://download.real-debrid.com/d/XYZ/movie.mkv'
  });
  assert.equal(sUncached.cached, false);

  const sNotCached = parseRdStream({
    name: 'Comet 1080p',
    title: 'Show.S01E01.mkv\nNot Cached · 2.1 GB',
    url: 'https://download.real-debrid.com/d/ZZZ/ep.mkv'
  });
  assert.equal(sNotCached.cached, false);

  const sCachedWord = parseRdStream({
    name: 'Comet 1080p',
    title: 'Show.S01E01.mkv\nCached · 2.1 GB',
    url: 'https://download.real-debrid.com/d/OK/ep.mkv'
  });
  assert.equal(sCachedWord.cached, true);
});

test('normalizeAddonUrls converte stremio:// para https:// e remove /manifest.json', () => {
  const out = normalizeAddonUrls([
    'stremio://torrentio.strem.fun/realdebrid=KEY123/manifest.json',
    '  https://comet.elfhosted.com/abc/manifest.json/  ',
    'ftp://invalido.local/manifest.json',
    ''
  ]);
  assert.deepEqual(out, [
    'https://torrentio.strem.fun/realdebrid=KEY123',
    'https://comet.elfhosted.com/abc'
  ]);
});

test('Grupos de foco D-Pad bloqueiam filhos no nível exterior e liberam quando dentro do grupo ativo', () => {
  const card1 = { id: 'card1', parentElement: null, closest: (sel) => (sel === '[data-focus-group="true"]' ? card1 : null) };
  const btnWatch = { id: 'watch1', parentElement: card1, closest: (sel) => (sel === '[data-focus-group="true"]' ? card1 : null) };
  const topBtn = { id: 'topBtn', parentElement: { closest: () => null } };

  // Nível exterior (activeGroup = null): botão interno é ignorado, quadro e botão solto passam
  assert.equal(isElementInsideOtherFocusGroup(btnWatch, null), true);
  assert.equal(isElementInsideOtherFocusGroup(card1, null), false);
  assert.equal(isElementInsideOtherFocusGroup(topBtn, null), false);

  // Dentro do grupo card1 (activeGroup = card1): botão interno é permitido
  assert.equal(isElementInsideOtherFocusGroup(btnWatch, card1), false);

  // Dentro de outro grupo: filho de card1 continua bloqueado
  const card2 = { id: 'card2' };
  assert.equal(isElementInsideOtherFocusGroup(btnWatch, card2), true);
});

test('resolveSpatialCandidate salta diretamente de quadro em quadro na direção das setas', () => {
  const c1 = { el: 'card1', rect: { left: 100, top: 140, width: 300, height: 220 }, inTopNav: false };
  const c2 = { el: 'card2', rect: { left: 430, top: 140, width: 300, height: 220 }, inTopNav: false };
  const c3 = { el: 'card3', rect: { left: 100, top: 390, width: 300, height: 220 }, inTopNav: false };
  const nav1 = { el: 'nav1', rect: { left: 100, top: 16, width: 100, height: 56 }, inTopNav: true };

  assert.equal(resolveSpatialCandidate([nav1, c1, c2, c3], c1, 'ArrowRight'), 'card2');
  assert.equal(resolveSpatialCandidate([nav1, c1, c2, c3], c1, 'ArrowDown'), 'card3');
  assert.equal(resolveSpatialCandidate([nav1, c1, c2, c3], c2, 'ArrowLeft'), 'card1');
  assert.equal(resolveSpatialCandidate([nav1, c1, c2, c3], c3, 'ArrowUp'), 'card1');
  // Saindo da barra superior para baixo ignora outros itens da própria barra
  const nav2 = { el: 'nav2', rect: { left: 220, top: 30, width: 100, height: 56 }, inTopNav: true };
  assert.equal(resolveSpatialCandidate([nav1, nav2, c1], nav1, 'ArrowDown', { inTopNav: true }), 'card1');
});

test('sortMatchesForDisplay mantém ordem determinística (Ao Vivo -> Agendados -> Terminados) antes do patch', () => {
  const unsorted = [
    { id: 'fin1', isNow: false, isFinished: true, leagueName: 'Liga Portugal', startTs: 1000 },
    { id: 'pre2', isNow: false, isFinished: false, leagueName: 'Premier League', startTs: 2000 },
    { id: 'live1', isNow: true, isFinished: false, leagueName: 'Champions League', startTs: 1500 },
    { id: 'pre1', isNow: false, isFinished: false, leagueName: 'Champions League', startTs: 3000 }
  ];
  const sorted = sortMatchesForDisplay(unsorted);
  assert.deepEqual(
    sorted.map((m) => m.id),
    ['live1', 'pre1', 'pre2', 'fin1']
  );
  // Idempotente em chamadas consecutivas
  assert.deepEqual(
    sortMatchesForDisplay(sorted).map((m) => m.id),
    ['live1', 'pre1', 'pre2', 'fin1']
  );
});

test('groupMatchSourcesByChannel trata SPORT TV 1 e SPORT TV 1 FH como o mesmo canal e separa canais distintos', () => {
  // Caso 1: SPORT TV 1 vs SPORT TV 1 FH (mesmo canal, FH vence pela maior qualidade sem abrir popup)
  const fhPair = [
    { id: 'c_plain', name: 'SPORT TV 1' },
    { id: 'c_fh', name: 'SPORT TV 1 FH' }
  ];
  const gFh = groupMatchSourcesByChannel(fhPair);
  assert.equal(gFh.length, 1);
  assert.equal(gFh[0].best.id, 'c_fh');
  assert.equal(gFh[0].label, 'SPORT TV 1');

  // Caso 2: Mesmo canal em 5 qualidades -> 1 única opção, elegendo automaticamente 4K
  const sameChannel = [
    { id: 'c1', name: 'PT: Sport TV 1 SD' },
    { id: 'c2', name: 'PT | SPORT.TV 1 FH' },
    { id: 'c3', name: 'PT: SportTV1 4K 50FPS' },
    { id: 'c4', name: 'PT: Sport TV 1 HD BACKUP' },
    { id: 'c5', name: 'SPORT TV 1' }
  ];
  const g1 = groupMatchSourcesByChannel(sameChannel);
  assert.equal(g1.length, 1);
  assert.equal(g1[0].best.id, 'c3');
  assert.equal(g1[0].label, 'Sport TV 1');
  assert.equal(g1[0].variants.length, 5);

  // Caso 3: Dois canais diferentes (Sport TV 1 + TVI) com várias qualidades -> 2 opções distintas
  const twoChannels = [
    { id: 's1', name: 'PT: Sport TV 1 HD' },
    { id: 's2', name: 'PT: Sport TV 1 FH' },
    { id: 't1', name: 'PT: TVI HD' },
    { id: 't2', name: 'PT: TVI FHD' }
  ];
  const g2 = groupMatchSourcesByChannel(twoChannels);
  assert.equal(g2.length, 2);
  assert.equal(g2[0].label, 'Sport TV 1');
  assert.equal(g2[0].best.id, 's2');
  assert.equal(g2[1].label, 'TVI');
  assert.equal(g2[1].best.id, 't2');

  // Caso 4: Identidades canónicas e limpeza de etiquetas FH/FHD/4K
  assert.equal(canonicalChannelIdentityKey('SPORT TV 1'), canonicalChannelIdentityKey('SPORT TV 1 FH'));
  assert.equal(canonicalChannelIdentityKey('SPORT TV 1'), canonicalChannelIdentityKey('SPORT TV 1FH'));
  assert.notEqual(canonicalChannelIdentityKey('PT: Sport TV 1 FHD'), canonicalChannelIdentityKey('PT: Sport TV + FHD'));
  assert.equal(canonicalChannelIdentityKey('PT: Eleven Sports 1 FH'), canonicalChannelIdentityKey('PT: DAZN 1 4K'));
  assert.equal(formatCleanChannelDisplayName({ name: 'PT: Sport.TV 1 FH' }), 'Sport TV 1');
});

test('Web Workers M3U e EPG abrem IndexedDB na versão ativa sem DB_VERSION desfasada', () => {
  const m3uSrc = fs.readFileSync(new URL('../www/js/providers/m3u-worker.js', import.meta.url), 'utf8');
  const epgSrc = fs.readFileSync(new URL('../www/js/providers/epg-worker.js', import.meta.url), 'utf8');
  assert.match(m3uSrc, /indexedDB\.open\(\s*DB_NAME\s*\)/);
  assert.match(epgSrc, /indexedDB\.open\(\s*DB_NAME\s*\)/);
  assert.equal(/\bDB_VERSION\b/.test(m3uSrc), false);
  assert.equal(/\bDB_VERSION\b/.test(epgSrc), false);
});

test('sports-matcher bloqueia antevisoes/pos-jogo em direto, exclui canais estrangeiros/noticias e devolve 1 canal no fallback', () => {
  const nowTs = Date.now();
  const kickoff = nowTs + 3600 * 1000;
  const channels = [
    { id: 'pt_sp1_hd', name: 'PT: Sport TV 1 HD', tvgKey: 'sporttv1.pt' },
    { id: 'pt_sp1_fh', name: 'PT: Sport TV 1 FH', tvgKey: 'sporttv1.pt' },
    { id: 'pt_sp2_fh', name: 'PT: Sport TV 2 FH', tvgKey: 'sporttv2.pt' },
    { id: 'pt_spp', name: 'PT: Sport TV + FHD', tvgKey: 'sporttvplus.pt' },
    { id: 'pt_tvi', name: 'PT: TVI FHD', tvgKey: 'tvi.pt' },
    { id: 'pt_btv', name: 'PT: BTV FHD', tvgKey: 'btv.pt' },
    { id: 'uk_tnt', name: 'UK: TNT Sports 1 4K', tvgKey: 'tnt1.uk' }
  ];

  // Caso 1: EPG com jogo na Sport TV 1, Antevisão (Direto) na Sport TV +, jogo estrangeiro na TNT UK e jogo 1-equipa na Sport TV 2
  const epgMap = new Map([
    ['sporttv1.pt', [{ startTs: kickoff, endTs: kickoff + 115 * 60000, title: 'Liga Portugal: Sporting CP x FC Porto (Direto)', desc: '' }]],
    ['sporttvplus.pt', [{ startTs: kickoff - 15 * 60000, endTs: kickoff + 15 * 60000, title: 'Antevisão: Sporting CP x FC Porto (Direto)', desc: '' }]],
    ['sporttv2.pt', [{ startTs: kickoff + 10 * 60000, endTs: kickoff + 60 * 60000, title: 'Especial Sporting CP', desc: '' }]],
    ['tnt1.uk', [{ startTs: kickoff, endTs: kickoff + 115 * 60000, title: 'Sporting CP vs FC Porto (Live)', desc: '' }]]
  ]);

  const ev1 = {
    id: 'ev_scp_fcp',
    leagueSlug: 'por.1',
    leagueName: 'Liga Portugal',
    homeName: 'Sporting CP',
    homeFull: 'Sporting CP',
    awayName: 'FC Porto',
    awayFull: 'FC Porto',
    startTs: kickoff,
    state: 'pre',
    completed: false
  };

  // Caso 2: Jogo sem EPG (fallback por direitos) -> deve devolver APENAS 1 canal (BTV para Benfica em casa; Sport TV 1 para outros)
  const evBenficaHome = {
    id: 'ev_slb_scb',
    leagueSlug: 'por.1',
    leagueName: 'Liga Portugal',
    homeName: 'SL Benfica',
    homeFull: 'SL Benfica',
    awayName: 'SC Braga',
    awayFull: 'SC Braga',
    startTs: kickoff + 3 * 3600 * 1000,
    state: 'pre',
    completed: false
  };

  const evOtherNoEpg = {
    id: 'ev_vsc_fam',
    leagueSlug: 'por.1',
    leagueName: 'Liga Portugal',
    homeName: 'Vitória SC',
    homeFull: 'Vitória SC',
    awayName: 'FC Famalicão',
    awayFull: 'FC Famalicão',
    startTs: kickoff + 5 * 3600 * 1000,
    state: 'pre',
    completed: false
  };

  // Caso 3: Simulcast real em 2 canais PT (Sport TV 1 + TVI) -> deve manter exatamente 2 canais distintos
  const kickoffSim = kickoff + 24 * 3600 * 1000;
  epgMap.get('sporttv1.pt').push({ startTs: kickoffSim, endTs: kickoffSim + 115 * 60000, title: 'Taça de Portugal: FC Porto x SL Benfica (Direto)', desc: '' });
  epgMap.set('tvi.pt', [{ startTs: kickoffSim, endTs: kickoffSim + 115 * 60000, title: 'Futebol: FC Porto x SL Benfica (Direto)', desc: '' }]);

  const evSimulcast = {
    id: 'ev_sim',
    leagueSlug: 'por.taca.portugal',
    leagueName: 'Taça de Portugal',
    homeName: 'FC Porto',
    homeFull: 'FC Porto',
    awayName: 'SL Benfica',
    awayFull: 'SL Benfica',
    startTs: kickoffSim,
    state: 'pre',
    completed: false
  };

  const matches = buildMatchesFromEspn({
    espnEvents: [ev1, evBenficaHome, evOtherNoEpg, evSimulcast],
    epgMap,
    channels,
    favoritesSet: new Set(),
    sportsPrefs: { leagues: ['liga_portugal', 'taca_portugal'], teams: [], customTerms: [] },
    nowTs
  });

  const m1 = matches.find((m) => m.id === 'ev_scp_fcp');
  assert.equal(m1.matchMode, 'epg');
  assert.equal(m1.channelOptions.length, 1);
  assert.equal(m1.channelOptions[0].label, 'Sport TV 1');
  assert.equal(m1.channelOptions[0].best.id, 'pt_sp1_fh');

  const mBenfica = matches.find((m) => m.id === 'ev_slb_scb');
  assert.equal(mBenfica.matchMode, 'rights');
  assert.equal(mBenfica.channelOptions.length, 1);
  assert.equal(mBenfica.channelOptions[0].label, 'BTV');

  const mOther = matches.find((m) => m.id === 'ev_vsc_fam');
  assert.equal(mOther.matchMode, 'rights');
  assert.equal(mOther.channelOptions.length, 1);
  assert.equal(mOther.channelOptions[0].label, 'Sport TV 1');

  const mSim = matches.find((m) => m.id === 'ev_sim');
  assert.equal(mSim.matchMode, 'epg');
  assert.equal(mSim.channelOptions.length, 2);
});

test('Design System v2.22.0: zero classes legadas de botoes/pilulas e zero transition: all no CSS', () => {
  const wwwDir = new URL('../www/', import.meta.url);
  const bannedClasses = [
    'pill-primary-btn',
    'pill-glass-btn',
    'pill-danger-btn',
    'icon-glass-btn',
    'filter-chip',
    'select-chip',
    'matches-day-pill',
    'source-pill',
    'a1-white-cta',
    'tv-hero-nav-btn',
    'cat-btn'
  ];
  const checkFiles = [
    'index.html',
    'js/ui/views/home.js',
    'js/ui/views/matches.js',
    'js/ui/views/match-detail.js',
    'js/ui/views/workspace.js',
    'js/ui/views/cinema.js',
    'js/ui/views/cinema-detail.js',
    'js/ui/views/search-tab.js'
  ];
  for (const rel of checkFiles) {
    const src = fs.readFileSync(new URL(rel, wwwDir), 'utf8');
    for (const cls of bannedClasses) {
      assert.equal(src.includes(cls), false, `Classe legada ${cls} encontrada em ${rel}`);
    }
  }
  const cssFiles = ['tokens.css', 'base.css', 'components.css', 'screens.css', 'theme.css', 'layout.css', 'tv-focus.css', 'cinema.css'];
  for (const cf of cssFiles) {
    const css = fs.readFileSync(new URL(`css/${cf}`, wwwDir), 'utf8');
    assert.equal(/backdrop-filter\s*:/i.test(css), false, `backdrop-filter encontrado em ${cf}`);
    assert.equal(/transition\s*:[^;]*\ball\b/i.test(css), false, `transition: all encontrado em ${cf}`);
  }
});

test('Auditoria Pacote 1 (v2.23.0): OTA thread-safe, IndexedDB resiliente, XSS fechado, PlayerSession encapsulada e temas nativos', () => {
  const rootDir = new URL('../', import.meta.url);

  assert.equal(resolveEffectiveIsLight('light'), true);
  assert.equal(resolveEffectiveIsLight('dark'), false);
  assert.equal(resolveEffectiveIsLight('auto'), false);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  const otaMgrSrc = fs.readFileSync(new URL('scripts/native-templates/VortaOtaManager.java', rootDir), 'utf8');
  assert.match(otaMgrSrc, /AtomicBoolean\s+otaInProgress/);
  assert.match(otaMgrSrc, /Executors\.newSingleThreadExecutor\(\)/);
  assert.match(nppSrc, /public void setSystemBarsTheme\(/);
  assert.equal(nppSrc.includes('SYSTEM_UI_FLAG_'), false, 'NativePlayerPlugin ainda usa SYSTEM_UI_FLAG_');

  const psSrc = fs.readFileSync(new URL('scripts/native-templates/PlayerSession.java', rootDir), 'utf8');
  assert.equal(psSrc.includes('public static JSONArray playlist'), false, 'PlayerSession ainda expõe campo público mutável');
  assert.match(psSrc, /public static synchronized Snapshot snapshot\(\)/);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.match(exoSrc, /protected void onNewIntent\(/);
  assert.equal(exoSrc.includes('SYSTEM_UI_FLAG_'), false, 'ExoPlayerActivity ainda usa SYSTEM_UI_FLAG_');

  const dbSrc = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.match(dbSrc, /db\.onversionchange\s*=/);
  assert.match(dbSrc, /request\.onblocked\s*=/);

  const appSrc = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appSrc.includes('${err.message}'), false, 'app.js ainda interpola err.message sem escapeHtml');
  const otaSrc = fs.readFileSync(new URL('www/js/core/ota-updater.js', rootDir), 'utf8');
  assert.match(otaSrc, /window\.open\([^)]*noopener,noreferrer/);
  const htmlSrc = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(htmlSrc.includes('style="'), false, 'index.html ainda contém atributos style inline');

  assert.equal(fs.existsSync(new URL('README.md', rootDir)), true);
  assert.equal(fs.existsSync(new URL('ARCHITECTURE.md', rootDir)), true);
});

test('Auditoria Pacote 2 (v2.24.0): módulos extraídos (JS + Java) e leitor nativo alinhado ao VORTA Minimal', () => {
  const rootDir = new URL('../', import.meta.url);

  assert.equal(fs.existsSync(new URL('www/js/providers/sports-stadiums.js', rootDir)), true);
  assert.equal(fs.existsSync(new URL('www/js/providers/sports-activity.js', rootDir)), true);
  assert.equal(fs.existsSync(new URL('www/js/ui/views/channels-panel.js', rootDir)), true);

  assert.equal(fs.existsSync(new URL('scripts/native-templates/PlayerAdapters.java', rootDir)), true);
  assert.equal(fs.existsSync(new URL('scripts/native-templates/PlayerGestureController.java', rootDir)), true);
  assert.equal(fs.existsSync(new URL('scripts/native-templates/vorta_btn_primary_bg.xml', rootDir)), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('PlayerAdapters.java'), true);
  assert.equal(patchSrc.includes('PlayerGestureController.java'), true);
  assert.equal(patchSrc.includes('vorta_btn_primary_bg.xml'), true);

  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.equal(exoXml.includes('38BDF8'), false, 'activity_exo_player.xml ainda contém azul legado #38BDF8');
  assert.equal(exoXml.includes('2563EB'), false, 'activity_exo_player.xml ainda contém azul legado #2563EB');
  assert.equal(exoXml.includes('F59E0B'), true, 'activity_exo_player.xml deve usar acento Âmbar #F59E0B');

  const btnBg = fs.readFileSync(new URL('scripts/native-templates/vorta_btn_bg.xml', rootDir), 'utf8');
  assert.equal(btnBg.includes('3dp'), true, 'vorta_btn_bg.xml deve ter anel de foco TV de 3dp');
});

test('DNS Cloudflare 1.1.1.1 (v2.25.0): ativo por defeito em VortaHttpClient, ExoPlayer, NativePlayerPlugin e http.js (sem seletor)', () => {
  const rootDir = new URL('../', import.meta.url);

  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(clientSrc.includes('https://cloudflare-dns.com/dns-query'), true);
  assert.equal(clientSrc.includes('1.1.1.1'), true);
  assert.equal(clientSrc.includes('1.0.0.1'), true);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.equal(exoSrc.includes('import androidx.media3.common.util.UnstableApi;'), true);
  assert.equal(exoSrc.includes('OkHttpDataSource.Factory(VortaHttpClient.getStreamClient())'), true);
  assert.equal(exoSrc.includes('DefaultHttpDataSource'), false);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.match(nppSrc, /public void httpGet\(/);
  assert.equal(nppSrc.includes('VortaHttpClient.getApiClient('), true);
  const otaMgrSrc2 = fs.readFileSync(new URL('scripts/native-templates/VortaOtaManager.java', rootDir), 'utf8');
  assert.equal(otaMgrSrc2.includes('VortaHttpClient.getOtaClient()'), true);
  assert.equal(nppSrc.includes('HttpURLConnection'), false);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('media3-datasource-okhttp:1.9.2'), true);
  assert.equal(patchSrc.includes('okhttp-dnsoverhttps:4.12.0'), true);
  assert.equal(patchSrc.includes('VortaHttpClient.java'), true);

  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.equal(httpSrc.includes('getNativeDohHttp'), true);
  assert.equal(httpSrc.includes('nativeHttp.httpGet'), true);

  // Confirmar ausência de seletor DNS no separador Perfil
  const profileTabSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(/8\.8\.8\.8|data-dns|dns-select/i.test(profileTabSrc), false);
});

test('Anti-DPI TCP/SNI nativo (v2.26.0): ativo por defeito em VortaHttpClient junto ao 1.1.1.1 (sem seletor)', () => {
  const rootDir = new URL('../', import.meta.url);

  const antiDpiSrc = fs.readFileSync(new URL('scripts/native-templates/AntiDpiSocketFactory.java', rootDir), 'utf8');
  assert.match(antiDpiSrc, /findTlsSniSplitOffset\(/);
  assert.match(antiDpiSrc, /findHttpHostSplitOffset\(/);
  assert.match(antiDpiSrc, /setTcpNoDelay\(true\)/);
  assert.match(antiDpiSrc, /isLocalAddress\(/);

  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(clientSrc.includes('new AntiDpiSocketFactory()'), true);
  assert.equal(clientSrc.includes('baseBuilder.socketFactory(ANTI_DPI_SOCKET_FACTORY)'), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('AntiDpiSocketFactory.java'), true);

  const profileTabSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(/8\.8\.8\.8|data-dns|data-antidpi/i.test(profileTabSrc), false);
});

test('WireGuard nativo (v2.27.0 / limpo sem Proxy em v2.59.0): ponte Java, Gradle, encriptação KeyStore e UI VPN no Perfil', () => {
  const rootDir = new URL('../', import.meta.url);

  const wgSrc = fs.readFileSync(new URL('scripts/native-templates/VortaWireGuardManager.java', rootDir), 'utf8');
  assert.match(wgSrc, /new GoBackend\(/);
  assert.match(wgSrc, /IncludedApplications = /);
  assert.match(wgSrc, /Config\.parse\(/);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.match(nppSrc, /public void connectWireGuard\(/);
  assert.match(nppSrc, /public void disconnectWireGuard\(/);
  assert.match(nppSrc, /public void testNetworkConnection\(/);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('com.wireguard.android:tunnel:1.0.20260102'), true);
  assert.equal(patchSrc.includes('VortaWireGuardManager.java'), true);
  assert.equal(patchSrc.includes('variables.gradle'), true);
  assert.match(patchSrc, /REQUIRED_MIN_SDK\s*=\s*24/);

  const dbSrc = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.equal(dbSrc.includes('wgConfig:'), true);

  const profileSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(profileSrc.includes('<span>VPN</span>'), true);
  assert.equal(profileSrc.includes('Ligar WireGuard'), true);
});

test('Redesign do Leitor Nativo e Web (v2.28.0): 4 zonas limpas, barras brilho/volume, bloqueio de ecrã, proporção 1-toque e sem Multi-tela/Cast', () => {
  const rootDir = new URL('../', import.meta.url);

  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.equal(exoXml.includes('btn_exo_lock'), true);
  assert.equal(exoXml.includes('btn_exo_unlock'), true);
  assert.equal(exoXml.includes('btn_exo_aspect'), true);
  assert.equal(exoXml.includes('exo_bright_rail'), true);
  assert.equal(exoXml.includes('exo_vol_rail'), true);
  assert.equal(exoXml.includes('ic_vorta_settings'), true);
  assert.equal(exoXml.includes('ic_vorta_skip_prev'), true);
  assert.equal(exoXml.includes('Multi-tela'), false);
  assert.equal(exoXml.includes('btn_exo_cast'), false);

  const exoJava = readFilesConcat(rootDir, NATIVE_PLAYER_JAVA_FILES);
  assert.match(exoJava, /(?:private )?void setScreenLocked\(/);
  assert.match(exoJava, /private void cycleAspectRatio\(/);
  assert.match(exoJava, /private void refreshSideRails\(/);
  assert.equal(exoJava.includes('DecelerateInterpolator'), true);
  assert.equal(exoJava.includes('(!isVodMode || multi)'), true);
  assert.equal(exoXml.includes('#700E0E10'), true);
  const wsSrc = readFilesConcat(rootDir, WORKSPACE_FILES);
  assert.match(wsSrc, /function buildEnrichedChannelPlaylist\(/);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('btn-player-lock'), true);
  assert.equal(html.includes('btn-player-options'), true);
  assert.equal(html.includes('web-bright-rail'), true);
  assert.equal(html.includes('web-vol-rail'), true);
  assert.equal(html.includes('osd-glass-dock'), false);
  assert.equal(html.includes('Multi-tela'), false);
});

test('Android TV Ergonomia & Guarda de Teclado (v2.29.0): edge-overlap, input guard, escala compacta e NativePlayer IME', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Classificação de campos editáveis para o guarda de teclado TV
  assert.equal(isTextEditableInput({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextEditableInput({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isTextEditableInput({ tagName: 'INPUT', type: 'password' }), true);
  assert.equal(isTextEditableInput({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEditableInput({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isTextEditableInput({ tagName: 'BUTTON' }), false);

  // 2. Sobreposição de bordas: elemento estreito diretamente abaixo de um cartão largo vence candidato lateral
  const wideRow = { el: 'wideRow', rect: { left: 40, top: 100, width: 600, height: 48 }, inTopNav: false };
  const btnUnderLeft = { el: 'btnUnderLeft', rect: { left: 40, top: 170, width: 120, height: 40 }, inTopNav: false };
  const farRightBtn = { el: 'farRightBtn', rect: { left: 680, top: 170, width: 120, height: 40 }, inTopNav: false };
  assert.equal(resolveSpatialCandidate([wideRow, btnUnderLeft, farRightBtn], wideRow, 'ArrowDown'), 'btnUnderLeft');

  // 3. Guarda de teclado em focus.js + NativePlayerPlugin.java + MainActivity.java
  const focusSrc = fs.readFileSync(new URL('www/js/core/focus.js', rootDir), 'utf8');
  assert.match(focusSrc, /lockInputForTv\(/);
  assert.match(focusSrc, /beginInputEdit\(/);
  assert.match(focusSrc, /endInputEdit\(/);
  assert.equal(focusSrc.includes("setAttribute('inputmode', 'none')"), true);

  const maSrc = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(maSrc.includes('SOFT_INPUT_STATE_ALWAYS_HIDDEN'), true);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.match(nppSrc, /public void showKeyboard\(/);
  assert.match(nppSrc, /public void hideKeyboard\(/);

  // 4. Escala compacta Android TV em tokens.css e screens.css
  const tokSrc = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tokSrc.includes('--fs-title: 24px;'), true);
  assert.equal(tokSrc.includes('--ctl-h: 40px;'), true);

  const scSrc = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(scSrc.includes('height: 54px;'), true);
});

test('Correções OTA Android TV (v2.29.1): Anti-DPI API 29+, OTA sem Anti-DPI, fallback fetch, DPAD_CENTER, foco OK e fallback permissões', () => {
  const rootDir = new URL('../', import.meta.url);

  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(clientSrc.includes('Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q'), true);
  assert.equal(clientSrc.includes('.socketFactory(SocketFactory.getDefault())'), true);

  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.match(httpSrc, /if\s*\(nativeHttp\)\s*\{\s*try\s*\{\s*return await nativeHttpGetJsonDirect/);

  const focusSrc = fs.readFileSync(new URL('www/js/core/focus.js', rootDir), 'utf8');
  assert.match(focusSrc, /isOkKey\s*&&\s*key\s*!==\s*'Enter'/);
  assert.equal(focusSrc.includes('active.click()'), true);

  const appSrc = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.match(appSrc, /variant:\s*'primary'/);
  assert.match(appSrc, /focusOk:\s*true/);

  const ptSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptSrc.includes("checkOtaBtn.textContent = 'A procurar...'"), true);

  const otaMgrSrc = fs.readFileSync(new URL('scripts/native-templates/VortaOtaManager.java', rootDir), 'utf8');
  assert.equal(otaMgrSrc.includes('Settings.ACTION_SECURITY_SETTINGS'), true);
});

test('Leitor sem sobreposição de buffer e sem subtítulo redundante (v2.29.2): Nativo e Web', () => {
  const rootDir = new URL('../', import.meta.url);

  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.equal(exoXml.includes('txt_exo_subtitle'), false, 'txt_exo_subtitle deve ser removido');
  assert.equal(exoXml.includes('exo_center_loader'), true, 'exo_center_loader deve substituir Play/Pausa durante buffer');
  assert.equal(exoXml.includes('exo_idle_spinner'), true, 'exo_idle_spinner deve existir quando OSD fechado');
  assert.equal(exoXml.indexOf('id="@+id/exo_status_box"') > exoXml.indexOf('id="@+id/exo_osd"'), true, 'exo_status_box deve ficar acima de exo_osd');

  const exoJava = readFilesConcat(rootDir, NATIVE_PLAYER_JAVA_FILES);
  assert.equal(exoJava.includes('txtSubtitle'), false);
  assert.match(exoJava, /(?:private )?void updateLoadingUi\(/);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('osd-subtitle'), false, 'osd-subtitle deve ser removido');
  assert.equal(html.includes('web-center-loader'), true);
  assert.equal(html.includes('player-idle-spinner'), true);
  assert.equal(html.indexOf('id="player-status"') > html.indexOf('id="player-osd"'), true);
});

test('Auditoria Fases 1 e 2 (v2.30.0): estatísticas ESPN (A1), 8 ligas padrão + prioridade (A5), anti-OOM streaming (A2), pool OkHttp (A8), modularização Java (A3/A4/A7/A11) e acessibilidade D-Pad (A9/A12)', async () => {
  const rootDir = new URL('../', import.meta.url);

  // A1: normalizeMatchSummary executa sem ReferenceError e traduz estatísticas para PT
  const mockRaw = {
    header: {
      competitions: [
        {
          status: { displayClock: '45\'', type: { state: 'in', completed: false, shortDetail: 'HT' } },
          competitors: [
            { homeAway: 'home', score: '0', team: { id: '1', shortDisplayName: 'Marítimo', displayName: 'CS Marítimo' } },
            { homeAway: 'away', score: '1', team: { id: '2', shortDisplayName: 'Rio Ave', displayName: 'Rio Ave FC' } }
          ],
          details: []
        }
      ]
    },
    boxscore: {
      teams: [
        {
          homeAway: 'home',
          team: { id: '1' },
          statistics: [
            { name: 'possessionPct', displayValue: '54%', label: 'Possession' },
            { name: 'totalShots', displayValue: '7', label: 'Shots' },
            { name: 'wonCorners', displayValue: '4', label: 'Corners' }
          ]
        },
        {
          homeAway: 'away',
          team: { id: '2' },
          statistics: [
            { name: 'possessionPct', displayValue: '46%', label: 'Possession' },
            { name: 'totalShots', displayValue: '5', label: 'Shots' },
            { name: 'wonCorners', displayValue: '2', label: 'Corners' }
          ]
        }
      ]
    },
    keyEvents: [
      {
        clock: { displayValue: '22\'' },
        team: { id: '2' },
        type: { text: 'Goal' },
        text: 'Goal! Clayton (Rio Ave).',
        participants: [{ athlete: { displayName: 'Clayton' } }]
      }
    ],
    rosters: []
  };
  const { summary } = normalizeMatchSummary(mockRaw, 'por.1', '999999');
  assert.equal(summary.state, 'in');
  assert.equal(summary.clock, 'Int.');
  assert.equal(summary.stats.length, 3);
  assert.equal(summary.stats[0].label, 'Posse de Bola (%)');
  assert.equal(summary.stats[0].homeDisplay, '54%');
  assert.equal(summary.stats[1].label, 'Remates Totais');
  assert.equal(summary.events.length, 1);
  assert.equal(summary.events[0].player, 'Clayton');

  // A5: 8 principais ligas ativas por defeito + prioridade Champions > Liga Portugal > Premier League > La Liga
  const defPrefs = getSportsPrefs({});
  for (const lid of ['liga_portugal', 'champions', 'europa_league', 'premier_league', 'la_liga', 'serie_a', 'bundesliga', 'ligue_1']) {
    assert.equal(defPrefs.leagues.includes(lid), true, `Falta liga padrão ${lid}`);
  }
  assert.equal(getLeaguePriority('champions') < getLeaguePriority('liga_portugal'), true);
  assert.equal(getLeaguePriority('liga_portugal') < getLeaguePriority('premier_league'), true);
  assert.equal(getLeaguePriority('premier_league') < getLeaguePriority('la_liga'), true);
  const sortedDemo = sortMatchesForDisplay([
    { id: '1', leagueId: 'bundesliga', leagueName: 'Bundesliga', isNow: false, isFinished: false, startTs: 1000 },
    { id: '2', leagueId: 'liga_portugal', leagueName: 'Liga Portugal', isNow: false, isFinished: false, startTs: 2000 },
    { id: '3', leagueId: 'champions', leagueName: 'Champions League', isNow: false, isFinished: false, startTs: 3000 }
  ]);
  assert.deepEqual(sortedDemo.map((m) => m.leagueId), ['champions', 'liga_portugal', 'bundesliga']);

  // A12: Utilitários consolidados em utils.js
  assert.equal(teamInitials('Sporting CP'), 'SC');
  assert.equal(teamInitials('SL Benfica'), 'BEN');
  const concRes = await runWithConcurrency([1, 2, 3], 2, async (x) => x * 10);
  assert.deepEqual(concRes, [10, 20, 30]);

  // A2, A4, A7, A8, A11, A14: Verificações nativas Java & streaming Workers
  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('MAX_HTTP_GET_BYTES'), true);
  assert.equal(nppSrc.includes('public void downloadToCache('), true);
  assert.equal(nppSrc.includes('public void deleteCacheFile('), true);
  assert.equal(nppSrc.includes('VortaKeyStore.setSecret('), true);
  assert.equal(nppSrc.includes('VortaOtaManager.downloadAndInstall('), true);
  assert.equal(nppSrc.includes('pendingWgConfig = "";'), true);
  assert.equal(nppSrc.includes('body.string()'), false, 'NativePlayerPlugin não deve chamar body.string() sem limite');

  const ksSrc = fs.readFileSync(new URL('scripts/native-templates/VortaKeyStore.java', rootDir), 'utf8');
  assert.equal(ksSrc.includes('Build.VERSION_CODES.M'), false);
  assert.equal(ksSrc.includes('if (context == null'), true);

  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(clientSrc.includes('getRootClient()'), true);
  assert.equal(clientSrc.includes('ConnectionPool'), true);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.equal(exoSrc.includes('handler.removeCallbacksAndMessages(null)'), true);
  assert.equal(exoSrc.includes('streamTechInfo'), false);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes("'VortaKeyStore.java'"), true);
  assert.equal(patchSrc.includes("'VortaOtaManager.java'"), true);

  // A2: Workers streaming & A9: botão favorito irmão em workspace.js
  const m3uW = fs.readFileSync(new URL('www/js/providers/m3u-worker.js', rootDir), 'utf8');
  assert.equal(m3uW.includes("type === 'parse_url'"), true);
  const epgW = fs.readFileSync(new URL('www/js/providers/epg-worker.js', rootDir), 'utf8');
  assert.equal(epgW.includes('if (xmlUrl)'), true);

  const wsSrc = readFilesConcat(rootDir, WORKSPACE_FILES);
  assert.equal(wsSrc.includes('<button type="button" class="ch-row-main"'), true);
  assert.equal(wsSrc.includes('<button type="button" class="ch-fav-btn'), true);
});

test('Correção edição de campos de texto na Android TV e telemóvel (v2.30.1): sem saída automática ao premir OK', () => {
  const rootDir = new URL('../', import.meta.url);

  const focusSrc = fs.readFileSync(new URL('www/js/core/focus.js', rootDir), 'utf8');
  assert.match(focusSrc, /isTvInputGuardEnabled\(\)/);
  assert.equal(focusSrc.includes("classList?.contains('tv-layout')"), true, 'Guarda de teclado só deve correr com tv-layout');
  assert.equal(focusSrc.includes('if (this.isReenteringEdit || !event.relatedTarget)'), true, 'focusout sem relatedTarget (IME) não deve sair da edição');
  assert.equal(focusSrc.includes('elapsedMs < 450'), true, 'Janela de proteção contra eventos OK duplicados');
  assert.equal(focusSrc.includes("key !== 'Enter'"), true, 'DPAD_CENTER não deve fechar edição ativa');
  assert.equal(focusSrc.includes('el.blur();'), true, 'Deve forçar renovação da InputConnection do Chromium WebView');

  const maSrc = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(maSrc.includes('if (PlayerSession.isTvDevice(this))'), true);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('WindowInsetsCompat.Type.ime()'), true);
  assert.equal(nppSrc.includes('SHOW_FORCED'), false);
});

test('UI Layout & Composition Fases 1 e 2 (v2.31.0): escala 4-pt, larguras, alvos 44px, gaps >= 8px, ótica Play e formulário Proxy', () => {
  const rootDir = new URL('../', import.meta.url);

  const tok = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tok.includes('--pad-x: 16px;'), true);
  assert.equal(tok.includes('--gap: 16px;'), true);
  assert.equal(tok.includes('--r-sm: 8px;'), true);
  assert.equal(tok.includes('--r-lg: 16px;'), true);
  assert.equal(tok.includes('--r-xl: 24px;'), true);

  const comp = fs.readFileSync(new URL('www/css/components.css', rootDir), 'utf8');
  assert.equal(comp.includes('max-width: 560px;'), true);
  assert.equal(comp.includes('.btn:has(> svg:first-child)'), true);
  assert.equal(comp.includes('padding: 0 24px 0 16px;'), true);

  const sc = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(sc.includes('max-width: 560px;'), true);

  const lcss = readFilesConcat(rootDir, DOMAIN_CSS_FILES);
  assert.equal(lcss.includes('max-width: 1280px;'), true);
  assert.equal(lcss.includes('max-width: 1640px;'), false);
  assert.equal(lcss.includes('grid-template-columns: 240px minmax(0, 1fr);'), true);
  assert.equal(lcss.includes('grid-template-columns: 186px'), false);
  assert.match(lcss, /\.ch-fav-btn\s*\{\s*width:\s*44px;\s*height:\s*44px;/);
  assert.match(lcss, /\.hero-dot\s*\{[^}]*width:\s*6px;\s*height:\s*4px;/);
  assert.equal(lcss.includes('.custom-term-row input'), false);

  const playXml = fs.readFileSync(new URL('scripts/native-templates/ic_vorta_play.xml', rootDir), 'utf8');
  assert.equal(playXml.includes('M8.5,4.8L20.5,12L8.5,19.2Z'), true);
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('<symbol id="i-play" viewBox="0 0 24 24"><path fill="currentColor" stroke="none"'), true);

});

test('UI Layout & Composition Fases 3 e 4 (v2.32.0): sem bordas redundantes, raios concêntricos, max 2 níveis, 1 CTA primário e escala 4-pt 100%', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Tema claro com contraste de fundo (#eef2f6 vs #ffffff) sem precisar de borda
  const tok = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tok.includes('--bg: #eef2f6;'), true);

  // 2. Bordas redundantes removidas em cartões/modais/dock nativo com fundo distinto
  const comp = fs.readFileSync(new URL('www/css/components.css', rootDir), 'utf8');
  assert.match(comp, /\.card\s*\{\s*background:\s*var\(--surface\);\s*border:\s*0;/);
  assert.match(comp, /\.method\s*\{[^}]*border:\s*1px solid transparent;/);
  assert.match(comp, /\.method-icon\s*\{[^}]*border-radius:\s*calc\(var\(--r-xl\)\s*-\s*16px\);/);

  const theme = fs.readFileSync(new URL('www/css/theme.css', rootDir), 'utf8');
  assert.match(theme, /\.glass-modal\s*\{[^}]*border:\s*0;/);

  const dockXml = fs.readFileSync(new URL('scripts/native-templates/vorta_glass_dock.xml', rootDir), 'utf8');
  assert.equal(dockXml.includes('<stroke'), false);
  assert.equal(dockXml.includes('24dp'), true);

  // 3. Máximo 2 níveis de aninhamento (faixas planas dentro de cartões/heróis e painel Cinema sem caixa exterior)
  const lcss = readFilesConcat(rootDir, DOMAIN_CSS_FILES);
  assert.match(lcss, /\.mc-stream-bar\s*\{[^}]*background:\s*transparent;[^}]*border:\s*0;/);
  assert.match(lcss, /\.match-comp-card\s*\{[^}]*background:\s*var\(--surface\);[^}]*border:\s*0;/);

  const ccss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.match(ccss, /\.cin-streams-panel\s*\{[^}]*background:\s*transparent;\s*border:\s*0;/);

  // 4. 1 único CTA primário por ecrã em VPN e na grelha de Jogos
  const ptSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptSrc.includes('id="pt-wg-toggle"'), true);

  const mtSrc = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(mtSrc.includes("isLiveNow ? 'btn-primary' : 'btn-invert'"), false);

  // 5. Escala estrita de 4 pontos (4,8,12,16,24,32,48,64,96,128) em todos os padding/margin/gap CSS
  const allowed = new Set([0, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128]);
  for (const cf of [
    'base.css',
    'theme.css',
    'components.css',
    'screens.css',
    'cinema.css',
    'tv-focus.css',
    'layout.css',
    'channels.css',
    'player.css',
    'home.css',
    'matches.css',
    'match-center.css',
    'match-pitch-videos.css'
  ]) {
    const src = fs.readFileSync(new URL(`www/css/${cf}`, rootDir), 'utf8');
    for (const line of src.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?|(?:row-|column-)?gap)\s*:\s*([^;]+);/);
      if (!m) continue;
      for (const pm of m[1].matchAll(/(-?\d+(?:\.\d+)?)px\b/g)) {
        const val = Number(pm[1]);
        if (val === -1) continue; // hairline overlap em tabs
        assert.equal(allowed.has(Math.abs(val)), true, `Valor off-scale ${val}px em ${cf}: ${line.trim()}`);
      }
    }
  }
});

test('Correções Jogos, Estatísticas, Rede ESPN e Tema Claro (v2.32.1): B1–B8', () => {
  const rootDir = new URL('../', import.meta.url);

  // B1 & B2: getPublicApiClient sem Anti-DPI + pool dedicado + ProxyConfig.sameAs
  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.match(clientSrc, /static OkHttpClient getPublicApiClient\(/);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('PUBLIC_API_EXECUTOR'), true);
  assert.equal(nppSrc.includes('call.getBoolean("publicApi", false)'), true);
  assert.equal(nppSrc.includes('VortaHttpClient.getPublicApiClient('), true);

  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.equal(httpSrc.includes('{ publicApi: true }'), true);

  // B2: arranque limpa sem proxy nativo (removido na v2.59.0)
  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('applyNativeProxy'), false);

  // B3 & B8: Promessas isoladas Base/Extra + mergeEventsById + TTL DB
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.equal(saSrc.includes('SCHEDULE_DB_TTL_MS'), true);
  assert.match(saSrc, /function mergeEventsById\(/);
  assert.equal(saSrc.includes('inFlightSchedulePromise'), true);
  assert.equal(saSrc.includes('inFlightExtraPromise'), false);

  // B4: Fallback competitors[].statistics e união de chaves casa/fora em normalizeMatchSummary
  const fallbackRaw = {
    header: {
      competitions: [
        {
          status: { displayClock: '60\'', type: { state: 'in', completed: false } },
          competitors: [
            {
              homeAway: 'home',
              score: '1',
              team: { id: '10', shortDisplayName: 'Benfica', displayName: 'SL Benfica' },
              statistics: [{ name: 'possessionPct', displayValue: '62%' }]
            },
            {
              homeAway: 'away',
              score: '0',
              team: { id: '20', shortDisplayName: 'Braga', displayName: 'SC Braga' },
              statistics: [
                { name: 'possessionPct', displayValue: '38%' },
                { name: 'saves', displayValue: '4' }
              ]
            }
          ]
        }
      ]
    },
    boxscore: { teams: [] }
  };
  const { summary } = normalizeMatchSummary(fallbackRaw, 'por.1', '888888');
  assert.equal(summary.stats.length, 2);
  assert.equal(summary.stats[0].label, 'Posse de Bola (%)');
  assert.equal(summary.stats[1].label, 'Defesas do Guarda-Redes');
  assert.equal(summary.stats[1].awayDisplay, '4');

  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);
  assert.equal(mdSrc.includes('summaryLoadFailed'), true);
  assert.equal(mdSrc.includes('Tentar novamente'), true);

  // B5: Botão rápido "8 ligas principais"
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="btn-sports-top8"'), true);

  // B6 & B7: Sem .custom-term-row input nem #ffffff em .mc-stat-val
  const lcss = readFilesConcat(rootDir, DOMAIN_CSS_FILES);
  assert.equal(lcss.includes('.custom-term-row input'), false);
  assert.match(lcss, /\.mc-stat-val\s*\{[^}]*color:\s*var\(--text\);/);
  assert.match(lcss, /\.a1-hero-dots\s*\{[^}]*pointer-events:\s*none;/);
});

test('Limpeza de Código Morto & Consolidação CSS Fases 1–3 (v2.33.0): zero markup/CSS morto, zero CapacitorHttp, zero aliases legados', () => {
  const rootDir = new URL('../', import.meta.url);

  // Fase 1: zero estádios/glows invisíveis em Jogos e Centro de Jogo + zero markup morto
  const wsSrc = readFilesConcat(rootDir, WORKSPACE_FILES);
  assert.equal(wsSrc.includes('fetchStadiumPhotosForMatches(matchedGames, () => {\n          if (!destroyed && activeTab === \'games\')'), false);

  const mtSrc = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  for (const dead of ['buildGlassGlowStyle', 'has-club-glow', 'has-poster-fullbleed', 'match-poster-bg', 'match-bg-poster']) {
    assert.equal(mtSrc.includes(dead), false, `matches.js ainda contém ${dead}`);
  }

  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);
  assert.equal(mdSrc.includes('mc-hero-bg'), false);
  assert.equal(mdSrc.includes('getCachedStadiumPhoto'), false);

  const hmSrc = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  for (const dead of ['fb-hero-beams', 'fb-hero-pattern', 'data-league-theme']) {
    assert.equal(hmSrc.includes(dead), false, `home.js ainda contém ${dead}`);
  }

  const cpSrc = fs.readFileSync(new URL('www/js/ui/views/channels-panel.js', rootDir), 'utf8');
  assert.equal(cpSrc.includes('mch-stage-bg'), false);

  const exoSrc = readFilesConcat(rootDir, NATIVE_PLAYER_JAVA_FILES);
  assert.equal(exoSrc.includes('Build.VERSION_CODES.N'), false);

  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.equal(exoXml.includes('exo_root'), false);
  assert.equal(exoXml.includes('exo_bottom_actions'), false);

  // Fase 2: zero CapacitorHttp e zero temas legados
  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.equal(httpSrc.includes('CapacitorHttp'), false);
  assert.equal(httpSrc.includes('capHttp'), false);

  const themesSrc = fs.readFileSync(new URL('www/js/core/themes.js', rootDir), 'utf8');
  assert.equal(themesSrc.includes('obsidian'), false);
  assert.equal(themesSrc.includes('vorta_theme_id'), false);

  // Fase 3: zero aliases legados em tokens.css e CSS de domínio/cinema.css + zero seletores mortos + redução drástica de !important
  const tokSrc = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  for (const alias of ['--bg-deep', '--glass-surface', '--glass-card-surface', '--glass-border', '--accent-cyan', '--radius-xl', '--text-dim']) {
    assert.equal(tokSrc.includes(alias), false, `tokens.css ainda contém alias legado ${alias}`);
  }

  const lcss = readFilesConcat(rootDir, DOMAIN_CSS_FILES);
  for (const deadSel of ['.profiles-grid', '.tv-clock', '.is-focused', '.has-club-glow', '.match-poster-bg', '.mc-hero-bg', '.mch-stage-bg', '.fb-hero-beams', 'pulseGlass']) {
    assert.equal(lcss.includes(deadSel), false, `CSS de domínio ainda contém seletor morto ${deadSel}`);
  }
  const impCount = (lcss.match(/!important/g) || []).length;
  assert.equal(impCount < 40, true, `CSS de domínio tem demasiados !important (${impCount})`);

  const ccss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(ccss.includes('--glass-'), false);
  assert.equal(ccss.includes('!important'), false);
});

test('Segurança KeyStore, m3uUrl, allowBackup=false, CSP APK e tema minimal (v2.33.1)', async () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Tema 'minimal' mapeado para 'dark' em themes.js e theme-init.js
  assert.equal(normalizeThemeId('minimal'), 'dark');
  const tiSrc = fs.readFileSync(new URL('www/js/theme-init.js', rootDir), 'utf8');
  assert.equal(tiSrc.includes("mode === 'minimal'"), true);

  // 2. Deteção de URLs sensíveis (epgUrl com credenciais)
  assert.equal(isSensitiveUrl('http://host/xmltv.php?username=u&password=p'), true);
  assert.equal(isSensitiveUrl('http://user:pass@host/epg.xml'), true);
  assert.equal(isSensitiveUrl('https://host/epg.xml?token=abc'), true);
  assert.equal(isSensitiveUrl('https://epg.public.org/pt.xml'), false);

  // 3. Cifra de m3uUrl + epgUrl sensível + password + hidratação simétrica
  const store = new Map();
  let deleteCalls = 0;
  const mockBridge = {
    async setSecret({ key, value }) {
      store.set(key, value);
      return { stored: true };
    },
    async getSecret({ key }) {
      return { value: store.get(key) || '', found: store.has(key), failed: false };
    },
    async deleteSecret({ key }) {
      deleteCalls += 1;
      store.delete(key);
    }
  };

  const rawProfile = {
    id: 'm3u_sec_1',
    name: 'Minha Lista',
    m3uUrl: 'http://srv.example.com/get.php?username=joao&password=segredo',
    epgUrl: 'http://srv.example.com/xmltv.php?username=joao&password=segredo',
    password: 'pw',
    tmdbToken: 'tok123'
  };
  const sealed = await sealProfileForStorage(rawProfile, { bridge: mockBridge });
  assert.equal(sealed.hasSecureCreds, true);
  assert.equal(sealed.m3uUrl, '');
  assert.equal(sealed.epgUrl, '');
  assert.equal(sealed.password, '');
  assert.equal(sealed.tmdbToken, '');

  const hydrated = await hydrateProfileFromKeystore(sealed, { bridge: mockBridge });
  assert.equal(hydrated.m3uUrl, rawProfile.m3uUrl);
  assert.equal(hydrated.epgUrl, rawProfile.epgUrl);
  assert.equal(hydrated.password, 'pw');
  assert.equal(hydrated.tmdbToken, 'tok123');

  // 4. Se getSecret falhar, NUNCA apaga o segredo ao gravar de novo o perfil
  const failingReadBridge = {
    async setSecret({ key, value }) {
      store.set(key, value);
      return { stored: true };
    },
    async getSecret() {
      return { value: '', found: true, failed: true };
    },
    async deleteSecret({ key }) {
      deleteCalls += 1;
      store.delete(key);
    }
  };
  const brokenHydrated = await hydrateProfileFromKeystore(sealed, { bridge: failingReadBridge });
  assert.equal(brokenHydrated._secretsLoadFailed, true);
  assert.equal(brokenHydrated.hasSecureCreds, true);

  const reSaved = await sealProfileForStorage({ ...brokenHydrated, lastSync: 12345 }, { bridge: failingReadBridge });
  assert.equal(deleteCalls, 0, 'deleteSecret NUNCA pode ser chamado após falha de leitura do KeyStore');
  assert.equal(reSaved.hasSecureCreds, true);
  assert.equal('_secretsLoadFailed' in reSaved, false);
  assert.equal(store.has('profile_cred_m3u_sec_1'), true);

  // 5. Se setSecret falhar (erro ou stored=false), lança erro em vez de gravar em texto simples
  const failingWriteBridge = {
    async setSecret() { return { stored: false }; },
    async getSecret() { return { value: '', found: false, failed: false }; }
  };
  await assert.rejects(
    () => sealProfileForStorage(rawProfile, { bridge: failingWriteBridge }),
    /Android KeyStore/
  );

  // 6. VortaKeyStore.java + NativePlayerPlugin.java expõem ReadResult (found/failed)
  const ksSrc = fs.readFileSync(new URL('scripts/native-templates/VortaKeyStore.java', rootDir), 'utf8');
  assert.match(ksSrc, /static ReadResult readSecret\(/);
  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('ret.put("failed", res.failed);'), true);

  // 7. patch-android.js impõe allowBackup="false" e remove cdn.jsdelivr.net da CSP no APK
  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('android:allowBackup="false"'), true);
  assert.equal(patchSrc.includes('android:fullBackupContent="false"'), true);
  assert.equal(patchSrc.includes("script-src 'self'"), true);
});

test('Calendário ESPN mensal (YYYYMM), 10 dias futuros, DNS sistema-primeiro e Centro de Jogo no Início (v2.33.2)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. VortaHttpClient usa SYSTEM_FIRST_DNS em getPublicApiClient (sem bloquear ESPN por 1.1.1.1 lento)
  const vhcSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(vhcSrc.includes('SYSTEM_FIRST_DNS'), true);
  assert.match(vhcSrc, /getPublicApiClient[\s\S]*\.dns\(SYSTEM_FIRST_DNS\)/);

  // 2. sports-artwork.js usa pedidos mensais YYYYMM, fallback /all e expõe erros de diagnóstico
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.match(saSrc, /function getScheduleRangeString\(/);
  assert.equal(saSrc.includes('/apis/site/v2/sports/soccer/all/scoreboard'), true);
  assert.equal(saSrc.includes('/apis/site/v2/sports/soccer/all/summary'), true);
  assert.equal(saSrc.includes('export function getLastScheduleError()'), true);
  assert.equal(saSrc.includes('export function getLastSummaryError()'), true);

  // 3. Horizonte de 10 dias em sports-matcher.js
  const smSrc = fs.readFileSync(new URL('www/js/providers/sports-matcher.js', rootDir), 'utf8');
  assert.equal(smSrc.includes('10 * 24 * 3600 * 1000'), true);

  // 4. Início tem acesso direto ao Centro de Jogo e fallback de 10 dias no Hero
  const hmSrc = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmSrc.includes('data-hero-detail='), true);
  assert.equal(hmSrc.includes('onOpenMatchDetail'), true);

  // 5. Centro de Jogo mostra forma recente/H2H/registo na aba Estatísticas antes do pontapé de saída
  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);
  assert.equal(mdSrc.includes('Registo na Época'), true);
  assert.equal(mdSrc.includes('getLastSummaryError()'), true);
});

test('Correção crítica Jogos, fallback diário ESPN e callback Centro de Jogo no Início (v2.33.3)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. workspace.js declara explicitamente userPickedDayManually e removeu extraDaysLoaded obsoleto
  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('extraDaysLoaded'), false);
  assert.match(wsSrc, /\blet\s+userPickedDayManually\s*=\s*false;/);

  // 2. sports-artwork.js executa fallback diário (ontem até +6d) sempre que YYYYMM não devolve eventos
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.equal(saSrc.includes('if (!invalidSlugStatus && (!rangeHttpOk || mergedRaw.length === 0)'), true);
  assert.equal(saSrc.includes('[0, 1, 2, 3, -1]'), true);

  // 3. home.js guarda onOpenMatchDetail nos dois objetos callbacks (update incremental e mount inicial)
  const hmSrc = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  const cbMatches = hmSrc.match(/callbacks\s*[:=]\s*\{[^}]*onOpenMatchDetail[^}]*\}/g) || [];
  assert.equal(cbMatches.length >= 2, true, 'onOpenMatchDetail deve constar em prevState.callbacks e stateObj.callbacks');
});

test('Jogos agrupados por competição em cartões colapsáveis + clique direto no canal (v2.34.0)', () => {
  const rootDir = new URL('../', import.meta.url);
  const now = new Date('2026-12-17T20:00:00Z').getTime();

  // 1. groupMatchesByCompetition nunca divide a mesma liga no mesmo dia e sobe ligas ao vivo
  const sample = [
    { id: 'pt-fin', leagueId: 'liga_portugal', leagueName: 'Liga Portugal', leagueLogo: 'https://espn/pt.png', isNow: false, isFinished: true, startTs: now - 4 * 3600000, title: 'A x B' },
    { id: 'es-pre', leagueId: 'la_liga', leagueName: 'La Liga', isNow: false, isFinished: false, startTs: now + 3600000, title: 'C x D' },
    { id: 'conf-live', leagueId: 'conference_league', leagueName: 'Conference League', isNow: true, isFinished: false, startTs: now - 30 * 60000, title: 'Ajax x Getafe' },
    { id: 'pt-pre', leagueId: 'liga_portugal', leagueName: 'Liga Portugal', isNow: false, isFinished: false, startTs: now + 2 * 3600000, title: 'E x F' }
  ];

  const grouped = groupMatchesByCompetition(sample, { groupByDay: false, nowTs: now });
  assert.equal(grouped.length, 1);
  assert.deepEqual(
    grouped[0].competitions.map((c) => c.leagueId),
    ['conference_league', 'liga_portugal', 'la_liga'],
    'Liga com jogo ao vivo deve aparecer primeiro, seguida de Liga Portugal e La Liga sem repetir cabeçalhos'
  );
  const ptComp = grouped[0].competitions.find((c) => c.leagueId === 'liga_portugal');
  assert.equal(ptComp.leagueLogo, 'https://espn/pt.png');
  assert.deepEqual(ptComp.matches.map((m) => m.id), ['pt-pre', 'pt-fin']);

  // 2. Agrupamento multi-dia em "Próximos dias"
  const multiDay = [
    { id: 'd1', leagueId: 'premier_league', leagueName: 'Premier League', isNow: false, isFinished: false, startTs: now + 25 * 3600000, title: 'X x Y' },
    { id: 'd0', leagueId: 'liga_portugal', leagueName: 'Liga Portugal', isNow: false, isFinished: false, startTs: now + 3600000, title: 'P x Q' }
  ];
  const byDay = groupMatchesByCompetition(multiDay, { groupByDay: true, nowTs: now });
  assert.equal(byDay.length, 2);
  assert.equal(byDay[0].competitions[0].leagueId, 'liga_portugal');
  assert.equal(byDay[1].competitions[0].leagueId, 'premier_league');

  // 3. Extração de leagueLogo em sports-artwork.js e propagação em sports-matcher.js
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.match(saSrc, /function extractEspnLeagueLogo\(/);
  assert.equal(saSrc.includes('__espn_schedule_v10__'), true);

  const smSrc = fs.readFileSync(new URL('www/js/providers/sports-matcher.js', rootDir), 'utf8');
  assert.equal(smSrc.includes("leagueLogo: ev.leagueLogo || ''"), true);

  // 4. UI: clique na linha abre logo o canal (data-watch-idx) + botão irmão para Centro de Jogo (data-detail-idx) + colapsável
  const mtSrc = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(mtSrc.includes('data-toggle-comp='), true);
  assert.equal(mtSrc.includes('class="match-row-main"'), true);
  assert.equal(mtSrc.includes('class="match-row-play'), true);
  assert.equal(mtSrc.includes('data-watch-idx='), true);
});

test('Identidade Visual Broadcast Nórdico (v2.35.0): tokens escuros/claros e sincronização nativa ExoPlayer', () => {
  const rootDir = new URL('../', import.meta.url);

  const tok = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  // Escuro noturno (#0a0f18 / #111A28 / #6ec6f0)
  assert.equal(tok.includes('--bg: #0e0e10;'), true);
  assert.equal(tok.includes('--surface: #17171a;'), true);
  assert.equal(tok.includes('--surface-2: #222226;'), true);
  assert.equal(tok.includes('--accent: #f59e0b;'), true);
  assert.equal(tok.includes('--accent-ink: #140e04;'), true);
  // Claro nórdico (#eef2f6 / #ffffff / #0369a1)
  assert.equal(tok.includes('--bg: #eef2f6;'), true);
  assert.equal(tok.includes('--accent: #b45309;'), true);
  assert.equal(tok.includes('--accent-ink: #ffffff;'), true);
  // Zero restos da paleta anterior
  assert.equal(tok.includes('#3ddc97'), false);
  assert.equal(tok.includes('#0a0a0b'), false);

  const ma = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(ma.includes('#0E0E10'), true);

  const npp = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(npp.includes('#EEF2F6'), true);
  assert.equal(npp.includes('#0E0E10'), true);

  const adapters = fs.readFileSync(new URL('scripts/native-templates/PlayerAdapters.java', rootDir), 'utf8');
  assert.equal(adapters.includes('#F59E0B'), true);
  assert.equal(adapters.includes('#3DDC97'), false);

  const btnPrimaryXml = fs.readFileSync(new URL('scripts/native-templates/vorta_btn_primary_bg.xml', rootDir), 'utf8');
  assert.equal(btnPrimaryXml.includes('#FFF59E0B'), true);
  assert.equal(btnPrimaryXml.includes('3DDC97'), false);

  const dockXml = fs.readFileSync(new URL('scripts/native-templates/vorta_glass_dock.xml', rootDir), 'utf8');
  assert.equal(dockXml.includes('#EB181A20'), true);
});

test('Configuração inicial guiada de clubes e competições favoritas (v2.36.0)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Catálogos enriquecidos com país e emblema oficial + ordenação destacada
  const teams = getOnboardingTeams();
  assert.equal(teams.length >= 25, true);
  assert.equal(teams[0].id, 'porto');
  assert.equal(teams[0].country, 'Portugal');
  assert.equal(teams[0].logoUrl.includes('espncdn.com'), true);
  assert.equal(teams.some((t) => t.id === 'sporting' && t.country === 'Portugal' && t.logoUrl.includes('2250')), true);
  assert.equal(teams.some((t) => t.id === 'real_madrid' && t.country === 'Espanha' && t.logoUrl.includes('86')), true);
  assert.equal(LEAGUE_CATALOG.every((l) => Boolean(l.country)), true);

  // 2. Pré-seleção inteligente de ligas a partir dos clubes escolhidos
  const suggested = suggestLeaguesForTeams(['sporting', 'real_madrid']);
  assert.equal(suggested.includes('liga_portugal'), true);
  assert.equal(suggested.includes('taca_portugal'), true);
  assert.equal(suggested.includes('la_liga'), true);
  assert.equal(suggested.includes('champions'), true);

  const built = buildOnboardingSportsPrefs({ teams: ['sporting', 'inexistente'], leagues: ['liga_portugal', 'champions'] });
  assert.deepEqual(built.teams, ['sporting']);
  assert.deepEqual(built.leagues, ['liga_portugal', 'champions']);

  // 3. Módulo onboarding.js integrado no arranque (profiles.js) e no workspace (overlay 2 passos)
  const obSrc = fs.readFileSync(new URL('www/js/ui/views/onboarding.js', rootDir), 'utf8');
  assert.equal(obSrc.includes('Escolhe o teu clube'), true);
  assert.equal(obSrc.includes('Encontra o teu clube'), true);
  assert.equal(obSrc.includes('Competições favoritas'), true);
  assert.equal(obSrc.includes('createSportsWizardOverlay'), true);

  const profSrc = fs.readFileSync(new URL('www/js/ui/views/profiles.js', rootDir), 'utf8');
  assert.equal(profSrc.includes('paintOnboardingClubs()'), true);
  assert.equal(profSrc.includes('getOnboardingSportsForNewProfile()'), true);

  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('createSportsWizardOverlay'), true);

  const focusSrc = fs.readFileSync(new URL('www/js/core/focus.js', rootDir), 'utf8');
  assert.equal(focusSrc.includes('#ws-sports-wizard:not(.hidden)'), true);
});

test('Conference League, Taças PT ativas por defeito e 9 novas competições no catálogo (v2.36.1)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Conference League, Taça de Portugal e Taça da Liga incluídas por defeito
  const defPrefs = getSportsPrefs({});
  for (const lid of ['conference_league', 'taca_portugal', 'taca_liga', 'liga_portugal', 'champions', 'europa_league']) {
    assert.equal(defPrefs.leagues.includes(lid), true, `Falta liga padrão ${lid}`);
  }

  // 2. Novas competições presentes no catálogo com país e slugs ESPN
  const expectedIds = [
    'liga_portugal_2',
    'fa_cup',
    'efl_cup',
    'copa_del_rey',
    'coppa_italia',
    'dfb_pokal',
    'eredivisie',
    'saudi_pro_league',
    'brasileirao'
  ];
  const byId = new Map(LEAGUE_CATALOG.map((l) => [l.id, l]));
  for (const id of expectedIds) {
    const entry = byId.get(id);
    assert.ok(entry, `Falta competição ${id} em LEAGUE_CATALOG`);
    assert.equal(Boolean(entry.country), true, `Falta country em ${id}`);
    assert.equal(Array.isArray(entry.espnSlugs) && entry.espnSlugs.length > 0, true, `Falta espnSlugs em ${id}`);
  }

  // 3. Auto-sugestão inclui taças nacionais dos clubes selecionados
  const engSuggested = suggestLeaguesForTeams(['liverpool']);
  assert.equal(engSuggested.includes('fa_cup'), true);
  assert.equal(engSuggested.includes('efl_cup'), true);
  assert.equal(engSuggested.includes('conference_league'), true);

  const esSuggested = suggestLeaguesForTeams(['real_madrid']);
  assert.equal(esSuggested.includes('copa_del_rey'), true);

  // 4. Assistente visual (onboarding.js) adiciona ligas de clubes recém-escolhidos e oferece atalho Principais
  const obSrc = fs.readFileSync(new URL('www/js/ui/views/onboarding.js', rootDir), 'utf8');
  assert.equal(obSrc.includes('initialTeamsSet'), true);
  assert.equal(obSrc.includes('ob-btn-top-leagues'), true);
});

test('Auditoria Deep Code Analysis Fase 1 + F6 + Docs (v2.36.2): ESPN sem amplificação, OTA 150MB, openInExternalPlayer, cleanup onboarding e HTML5 válido em botões', () => {
  const rootDir = new URL('../', import.meta.url);

  // F1 & F5: sports-artwork.js distingue monthlyHttpOk de falha HTTP e removeu 2-phase morto
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.equal(saSrc.includes('let rangeHttpOk = false;'), true);
  assert.equal(saSrc.includes('lastFetchedExtraAt'), false);
  assert.equal(saSrc.includes('inFlightExtraPromise'), false);

  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('includeExtraDays'), false);
  assert.equal(wsSrc.includes('extraDaysLoaded'), false);

  // F3: VortaOtaManager limita tamanho máximo do APK transferido (150 MB)
  const otaSrc = fs.readFileSync(new URL('scripts/native-templates/VortaOtaManager.java', rootDir), 'utf8');
  assert.equal(otaSrc.includes('MAX_OTA_APK_BYTES'), true);

  // F7: ExoPlayerActivity valida http:// ou https:// antes de abrir leitor externo
  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.match(exoSrc, /openInExternalPlayer\(\)[\s\S]{0,400}startsWith\("http:\/\/"\)/);

  // F4: onboarding.js devolve cleanup() e profiles.js só aplica draft no primeiro arranque
  const obSrc = fs.readFileSync(new URL('www/js/ui/views/onboarding.js', rootDir), 'utf8');
  assert.equal(obSrc.includes('clearTimeout(filterTimer);'), true);
  assert.equal(obSrc.includes('function cleanupStep()'), true);

  const profSrc = fs.readFileSync(new URL('www/js/ui/views/profiles.js', rootDir), 'utf8');
  assert.equal(profSrc.includes('cachedProfiles.length === 0 ?'), true);
  assert.equal(profSrc.includes('cleanupOnboardingStep()'), true);

  // F6: Zero elementos <div> aninhados dentro de <button> em toda a app (HTML5 válido)
  const viewFiles = [
    'www/index.html',
    'www/js/ui/views/onboarding.js',
    'www/js/ui/views/cinema.js',
    'www/js/ui/views/cinema-detail.js',
    'www/js/ui/views/home.js',
    'www/js/ui/views/search-tab.js',
    'www/js/ui/views/workspace.js',
    'www/js/ui/views/workspace-profile-actions.js',
    'www/js/ui/views/channels-panel.js',
    'www/js/ui/views/matches.js',
    'www/js/ui/views/match-detail.js',
    'www/js/ui/views/match-detail-tabs.js',
    'www/js/ui/views/match-detail-pitch-videos.js'
  ];
  for (const rel of viewFiles) {
    const src = fs.readFileSync(new URL(rel, rootDir), 'utf8');
    const btnMatches = src.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || [];
    for (const block of btnMatches) {
      assert.equal(/<div\b/i.test(block), false, `<div> proibido dentro de <button> em ${rel}`);
    }
  }

  // Docs sync: ARCHITECTURE.md & README.md refletem Broadcast Nórdico #0A0F18 e onboarding.js
  const archSrc = fs.readFileSync(new URL('ARCHITECTURE.md', rootDir), 'utf8');
  assert.equal(archSrc.includes('#0A0F18'), true);
  assert.equal(archSrc.includes('onboarding'), true);
  assert.equal(archSrc.includes('#0A0A0B'), false);

  const readmeSrc = fs.readFileSync(new URL('README.md', rootDir), 'utf8');
  assert.equal(readmeSrc.includes('Broadcast Nórdico'), true);
  assert.equal(readmeSrc.includes('Conference League'), true);
});

test('Conference League garantida (range YYYYMMDD-YYYYMMDD + migração de perfis antigos) e acesso direto ao Centro de Jogo + botão Play (v2.36.3)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Perfis antigos (sem version: 2) com Champions/Liga Europa recebem automaticamente Conference League e Taças PT
  const legacyProfile = {
    preferences: {
      sports: {
        leagues: ['liga_portugal', 'champions', 'europa_league', 'premier_league'],
        teams: [],
        customTerms: []
      }
    }
  };
  const migrated = getSportsPrefs(legacyProfile);
  assert.equal(migrated.leagues.includes('conference_league'), true);
  assert.equal(migrated.leagues.includes('taca_portugal'), true);
  assert.equal(migrated.leagues.includes('taca_liga'), true);

  // 2. Perfis explicitamente guardados com version: 2 respeitam a remoção manual de Conference League
  const explicitOptOut = {
    preferences: {
      sports: {
        version: 2,
        leagues: ['liga_portugal', 'champions'],
        teams: [],
        customTerms: []
      }
    }
  };
  const preserved = getSportsPrefs(explicitOptOut);
  assert.equal(preserved.leagues.includes('conference_league'), false);

  // 3. sports-artwork.js usa intervalo exato YYYYMMDD-YYYYMMDD + verificação explícita de hoje + cache v10
  const saSrc = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.match(saSrc, /function getScheduleRangeString\(/);
  assert.equal(saSrc.includes('__espn_schedule_v10__'), true);
  assert.equal(saSrc.includes('dates: fallbackDates[0]'), true);

  // 4. matches.js: linha abre Centro de Jogo (data-detail-idx) + botão Play dedicado à direita (data-watch-idx) + zero <div> em mainInnerHtml
  const mtSrc = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(mtSrc.includes('const mainActionAttr = canOpenDetail\n              ? `data-detail-idx="${idx}"`'), true);
  assert.equal(mtSrc.includes('class="match-row-play${isLiveNow ? \' is-live\' : \'\'}" data-watch-idx="${idx}"'), true);
  assert.equal(mtSrc.includes('<div class="match-row-grid">'), false);
});

test('Centro de Jogo em jogos terminados ou ao vivo nunca rebenta com summary null (v2.36.4)', () => {
  const rootDir = new URL('../', import.meta.url);
  const mdCtrlSrc = fs.readFileSync(new URL('www/js/ui/views/match-detail.js', rootDir), 'utf8');
  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);

  // 1. Nenhuma desreferência direta summary.activity ou summary.events sem optional chaining
  assert.equal(mdSrc.includes('summary.activity'), false, 'buildActivityBarsHtml deve usar summary?.activity');
  assert.equal(mdSrc.includes('summary.events'), false, 'buildActivityBarsHtml deve usar summary?.events');
  assert.equal(mdSrc.includes('const activity = summary?.activity ||'), true);

  // 2. open() define isLoadingSummary e monta o shell antes de remover .hidden
  assert.equal(
    mdCtrlSrc.includes("isLoadingSummary = Boolean(match.leagueSlug && !String(match.id).startsWith('custom:'));"),
    true
  );
  const mountIdx = mdCtrlSrc.indexOf('mountShell();');
  const showIdx = mdCtrlSrc.indexOf("overlayEl.classList.remove('hidden');");
  assert.equal(mountIdx > 0 && showIdx > mountIdx, true, 'mountShell() deve correr antes de mostrar overlayEl');
});

test('Parte 1 — Onze Inicial em campo tático, formations.js, cascata de fotos e eventos por jogador (v2.37.0)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. formations.js: 10 formações principais, fallback dinâmico e espelhamento modo full
  assert.equal(Object.keys(FORMATION_COORDS).length, 10);
  const cHome = getPlayerCoords('4-3-3', '1', { mode: 'full', side: 'home' });
  const cAway = getPlayerCoords('4-3-3', '1', { mode: 'full', side: 'away' });
  assert.equal(cHome.x, 50);
  assert.equal(cAway.x, 50);
  assert.equal(cHome.y > 85 && cAway.y < 15, true, 'GR Casa em baixo, GR Fora em cima');
  assert.equal(getPlayerCoords('4-3-3', '2', { mode: 'single', invertX: true }).x, 15);
  const dyn = generateDynamicFormation('4-2-2-2');
  assert.equal(Object.keys(dyn).length, 11);

  // 2. resolvePlayerAvatar: prioridade cutout -> espnHeadshot -> fallback vazio
  assert.equal(normalizePlayerPhotoKey('Viktor Gyökeres'), 'viktor gyokeres');
  const av1 = resolvePlayerAvatar(
    { name: 'Viktor Gyökeres', photos: { cutout: 'https://db/cutout.png', espnHeadshot: 'https://espn/head.png' } },
    'Sporting CP'
  );
  assert.equal(av1.primarySrc, 'https://db/cutout.png');
  assert.equal(av1.fallbackSrc, 'https://espn/head.png');
  const av2 = resolvePlayerAvatar(
    { name: 'Jogador Sem Cutout', photos: { cutout: '', espnHeadshot: 'https://espn/head2.png' } },
    'Sporting CP'
  );
  assert.equal(av2.primarySrc, 'https://espn/head2.png');
  assert.equal(av2.fallbackSrc, '');

  // 3. normalizeMatchSummary cruza keyEvents por athleteId (bis, assistência, amarelo, substituição) e auto-deteta invertX
  const mockRaw = {
    header: {
      competitions: [{
        status: { type: { state: 'post', completed: true, shortDetail: 'FT' } },
        competitors: [
          { homeAway: 'home', score: '2', team: { id: '2250', displayName: 'Sporting CP', shortDisplayName: 'Sporting', color: '008057' } },
          { homeAway: 'away', score: '0', team: { id: '1929', displayName: 'SL Benfica', shortDisplayName: 'Benfica', color: 'E83030' } }
        ]
      }]
    },
    rosters: [
      {
        homeAway: 'home',
        formation: '4-3-3',
        team: { id: '2250', displayName: 'Sporting CP', color: '008057' },
        roster: [
          { starter: true, jersey: '1', formationPlace: '1', position: { abbreviation: 'G' }, athlete: { id: 'p1', displayName: 'Franco Israel', shortName: 'F. Israel', headshot: { href: 'https://espn/p1.png' } } },
          { starter: true, jersey: '2', formationPlace: '2', position: { abbreviation: 'LB' }, athlete: { id: 'p2', displayName: 'Matheus Reis', shortName: 'M. Reis' } },
          { starter: true, jersey: '9', formationPlace: '10', position: { abbreviation: 'F' }, subbedOut: true, athlete: { id: 'p9', displayName: 'Viktor Gyökeres', shortName: 'V. Gyökeres', headshot: { href: 'https://espn/p9.png' } } },
          { starter: true, jersey: '17', formationPlace: '9', position: { abbreviation: 'F' }, athlete: { id: 'p17', displayName: 'Francisco Trincão', shortName: 'Trincão' } },
          { starter: false, jersey: '19', position: { abbreviation: 'F' }, subbedIn: true, athlete: { id: 'p19', displayName: 'Conrad Harder', shortName: 'C. Harder' } }
        ]
      }
    ],
    keyEvents: [
      { type: { text: 'Goal' }, scoringPlay: true, team: { id: '2250' }, clock: { displayValue: "24'" }, participants: [{ athlete: { id: 'p9', displayName: 'Viktor Gyökeres' } }, { athlete: { id: 'p17', displayName: 'Francisco Trincão' } }] },
      { type: { text: 'Goal' }, scoringPlay: true, team: { id: '2250' }, clock: { displayValue: "58'" }, participants: [{ athlete: { id: 'p9', displayName: 'Viktor Gyökeres' } }] },
      { type: { text: 'Yellow Card' }, yellowCard: true, team: { id: '2250' }, clock: { displayValue: "61'" }, participants: [{ athlete: { id: 'p2', displayName: 'Matheus Reis' } }] },
      { type: { text: 'Substitution' }, team: { id: '2250' }, clock: { displayValue: "78'" }, participants: [{ athlete: { id: 'p19', displayName: 'Conrad Harder' } }, { athlete: { id: 'p9', displayName: 'Viktor Gyökeres' } }] }
    ]
  };
  const { summary } = normalizeMatchSummary(mockRaw, 'por.1', '99999');
  assert.equal(summary.lineups.available, true);
  assert.equal(summary.lineups.home.invertX, true, 'LB em formationPlace=2 (x=85>55) deve ativar invertX=true');
  const gyo = summary.lineups.home.starters.find((p) => p.athleteId === 'p9');
  assert.equal(gyo.events.goals, 2);
  assert.equal(gyo.events.subOutMinute, 78);
  assert.equal(gyo.events.replacedBy, 'C. Harder');
  assert.equal(gyo.photos.espnHeadshot, 'https://espn/p9.png');
  const trincao = summary.lineups.home.starters.find((p) => p.athleteId === 'p17');
  assert.equal(trincao.events.assists, 1);
  const harder = summary.lineups.home.bench.find((p) => p.athleteId === 'p19');
  assert.equal(harder.events.subInMinute, 78);
  assert.equal(harder.events.replacedPlayer, 'V. Gyökeres');

  // 4. Fallback obrigatório quando rosters vem vazio (Taça de Portugal): lineups.available === false
  const emptyRosters = normalizeMatchSummary({ header: mockRaw.header, rosters: [] }, 'por.taca.portugal', '88888').summary;
  assert.equal(emptyRosters.lineups.available, false);

  // 5. Novo visual Início + tokens --live/#FF5A4E + 11 Inicial em match-detail* + CSP-safe cascade em app.js
  const tokSrc = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tokSrc.includes('--bg: #0e0e10;'), true);
  assert.equal(tokSrc.includes('--live: #ff5a4e;'), true);
  assert.equal(tokSrc.includes('--accent: #f59e0b;'), true);

  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);
  assert.equal(mdSrc.includes('11 Inicial'), true);
  assert.equal(mdSrc.includes('mc-pitch-board'), true);
  assert.equal(mdSrc.includes('fetchSquadPhotosForMatch'), true);

  const appSrc = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appSrc.includes("mode === 'cascade'"), true);

  const dbSrc = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.equal(dbSrc.includes('SQUAD_PHOTOS_KEY_PREFIX'), true);
});

test('Android TV visual moderno + Parte 2 Golos e Resumos Oficiais (v2.38.0)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Android TV: botão de pesquisa no topo (#btn-tv-search), Hero contido com 3 CTAs + favorito e sem marca de água legada
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="btn-tv-search"'), true);
  assert.equal(html.includes('frame-src https://www.youtube-nocookie.com https://www.youtube.com https://www.scorebat.com;'), true);

  const hmSrc = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmSrc.includes('class="tv-hero-arena"'), true);
  assert.equal(hmSrc.includes('class="tv-hero-title"'), true);
  assert.equal(hmSrc.includes('tv-hero-watermark'), false);

  // 2. Validação estrita de URLs de embed (allowlist apenas YouTube nocookie/youtube + ScoreBat HTTPS)
  assert.equal(isSafeVideoEmbedUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&autoplay=1'), true);
  assert.equal(isSafeVideoEmbedUrl('https://www.scorebat.com/embed/v/abc123/'), true);
  assert.equal(isSafeVideoEmbedUrl('javascript:alert(1)'), false);
  assert.equal(isSafeVideoEmbedUrl('https://evil.example.com/embed/123'), false);
  assert.equal(
    extractSafeEmbedUrlFromHtml('<iframe src="https://www.scorebat.com/embed/v/xyz99/" frameborder="0"></iframe>'),
    'https://www.scorebat.com/embed/v/xyz99/'
  );
  assert.equal(extractSafeEmbedUrlFromHtml('<iframe src="https://malicious.site/x"></iframe>'), '');

  // 3. Parsing YouTube Atom RSS XML & classificação goal vs highlight
  assert.equal(OFFICIAL_YT_CHANNELS.length >= 5, true);
  const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
      <entry>
        <yt:videoId>AbCdEf12345</yt:videoId>
        <title>Golo Gyökeres 34' | Sporting 1-0 Benfica</title>
        <published>2026-12-18T20:38:00Z</published>
        <media:thumbnail url="https://i.ytimg.com/vi/AbCdEf12345/hqdefault.jpg"/>
      </entry>
      <entry>
        <yt:videoId>ZyXwVu98765</yt:videoId>
        <title>Resumo: Sporting CP 2-0 SL Benfica | Liga Portugal</title>
        <published>2026-12-18T22:15:00Z</published>
      </entry>
    </feed>`;
  const ytParsed = parseYouTubeAtomFeed(sampleAtom, 'VSports');
  assert.equal(ytParsed.length, 2);
  assert.equal(ytParsed[0].type, 'goal');
  assert.equal(ytParsed[0].minute, 34);
  assert.equal(ytParsed[0].embedUrl.startsWith('https://www.youtube-nocookie.com/embed/AbCdEf12345'), true);
  assert.equal(ytParsed[1].type, 'highlight');
  assert.equal(classifyMatchVideo('Extended Highlights Bayern vs Bremen').type, 'highlight');

  // 4. Parsing ScoreBat JSON & matching com janela temporal + associação ao evento de golo
  const sbParsed = parseScoreBatResponse({
    response: [{
      title: 'Sporting CP - Benfica',
      competition: 'PORTUGAL: Liga Portugal',
      date: '2026-12-18T22:20:00Z',
      thumbnail: 'https://www.scorebat.com/og/test.jpg',
      videos: [{ id: 'sb1', title: 'Highlights', embed: '<iframe src="https://www.scorebat.com/embed/v/sb1/"></iframe>' }]
    }]
  });
  assert.equal(sbParsed.length, 1);

  const matchObj = {
    id: 'm1',
    startTs: Date.parse('2026-12-18T20:00:00Z'),
    isFinished: true,
    artwork: { homeName: 'Sporting CP', awayName: 'SL Benfica' }
  };
  const matched = matchVideosToGame([...ytParsed, ...sbParsed], matchObj, {
    state: 'post',
    events: [{ kind: 'goal', minute: 34, player: 'Viktor Gyökeres' }]
  });
  assert.equal(matched.length, 3);
  assert.equal(matched[0].type, 'highlight', 'Em jogo terminado os resumos aparecem primeiro');
  const linkedGoal = findVideoForGoalEvent({ kind: 'goal', minute: 34, player: 'Viktor Gyökeres' }, matched);
  assert.equal(linkedGoal?.id, 'yt:AbCdEf12345');

  // 5. Vídeos fora da janela temporal (>48h) são ignorados
  const oldMatch = { ...matchObj, startTs: Date.parse('2025-01-10T20:00:00Z') };
  assert.equal(matchVideosToGame(ytParsed, oldMatch).length, 0);

  // 6. Integração em match-detail*, http.js e db.js
  const mdSrc = readFilesConcat(rootDir, MATCH_DETAIL_FILES);
  assert.equal(mdSrc.includes('Golos / Resumo'), true);
  assert.equal(mdSrc.includes('data-mc-load-video='), true);
  assert.equal(mdSrc.includes('data-mc-play-video='), true);

  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.equal(httpSrc.includes('export async function httpGetPublicText('), true);

  const dbSrc = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.equal(dbSrc.includes('MATCH_VIDEOS_KEY_PREFIX'), true);
});

test('Canais oficiais YouTube PT no RSS de vídeos e filtro anti-entrevistas (v2.38.1)', () => {
  const byId = new Map(OFFICIAL_YT_CHANNELS.map((c) => [c.id, c]));

  // 1. Verificar os 6 channel_id oficiais portugueses
  assert.equal(byId.get('UCuIlu5oGIj1RzHOYmeSV5Eg')?.name, 'VSports');
  assert.equal(byId.get('UCe_huFJ0d9uhFxX74C-UkAg')?.name, 'VSports Allianz Cup');
  assert.equal(byId.get('UCINrlkmrXi4a-kOl6unb51A')?.name, 'Sport TV');
  assert.equal(byId.get('UC1pS02BkdhdCAlzKjcZTksQ')?.name, 'DAZN Portugal');
  assert.equal(byId.get('UCBNIdz-HDsv_qB_oW1B0Zyw')?.name, 'RTP Desporto');
  assert.equal(byId.get('UCWPpeeDOykyH5ducPITCDPw')?.name, 'RTP');

  // 2. Filtro anti-entrevistas / pré-jogo / golos anulados no feed VSports & Sport TV
  const realVsportsAtom = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
      <entry>
        <yt:videoId>VsPortGol01</yt:videoId>
        <title>Golo Samu: FC Porto (3)-2 Estrela Amadora (Liga 26/27 #14)</title>
        <published>2026-12-18T21:15:00Z</published>
      </entry>
      <entry>
        <yt:videoId>VsPortInt02</yt:videoId>
        <title>I Liga (#14) | FC Porto 3-2 Estrela Amadora: Flash Interview Pepa</title>
        <published>2026-12-18T22:05:00Z</published>
      </entry>
      <entry>
        <yt:videoId>VsPortVar03</yt:videoId>
        <title>Benfica, Goal Disallowed, Pavlidis (VAR), 27' | Benfica - Braga (League 26/27 #14)</title>
        <published>2026-12-18T20:30:00Z</published>
      </entry>
      <entry>
        <yt:videoId>VsPortRes04</yt:videoId>
        <title>Resumo: FC Porto 3-2 Estrela Amadora (Liga 26/27 #14)</title>
        <published>2026-12-18T22:10:00Z</published>
      </entry>
    </feed>`;

  const parsed = parseYouTubeAtomFeed(realVsportsAtom, 'VSports');
  assert.equal(parsed.length, 2, 'Deve manter apenas o golo e o resumo, filtrando Flash Interview e Goal Disallowed');
  assert.equal(parsed[0].id, 'yt:VsPortGol01');
  assert.equal(parsed[0].type, 'goal');
  assert.equal(parsed[1].id, 'yt:VsPortRes04');
  assert.equal(parsed[1].type, 'highlight');
});

test('Modularização de ficheiros grandes (Ponto 2): todos os ficheiros CSS, JS e Java abaixo de 1.250 linhas e devidamente ligados', () => {
  const rootDir = new URL('../', import.meta.url);

  function walkSourceFiles(relDir, exts) {
    const dirUrl = new URL(relDir, rootDir);
    const out = [];
    for (const entry of fs.readdirSync(dirUrl, { withFileTypes: true })) {
      const childRel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        out.push(...walkSourceFiles(childRel, exts));
      } else if (exts.some((ext) => entry.name.endsWith(ext))) {
        out.push(childRel);
      }
    }
    return out;
  }

  // 1. Nenhum ficheiro CSS, JS ou Java da app excede 1.250 linhas
  const allAppFiles = [
    ...walkSourceFiles('www/css', ['.css']),
    ...walkSourceFiles('www/js', ['.js']),
    ...walkSourceFiles('scripts/native-templates', ['.java'])
  ];
  assert.equal(allAppFiles.length >= 45, true);
  for (const rel of allAppFiles) {
    const lineCount = fs.readFileSync(new URL(rel, rootDir), 'utf8').split(/\r?\n/).length;
    assert.equal(lineCount <= 1250, true, `${rel} excede o teto modular (${lineCount} linhas > 1250)`);
  }

  // 2. index.html carrega todas as 7 folhas de estilo de domínio pela ordem correta da cascata
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  let lastIdx = -1;
  for (const cssRel of DOMAIN_CSS_FILES) {
    const href = cssRel.replace(/^www\//, '');
    const idx = html.indexOf(`href="${href}"`);
    assert.equal(idx > lastIdx, true, `${href} deve estar ligado por ordem em www/index.html`);
    lastIdx = idx;
  }

  // 3. patch-android.js regista as novas classes Java extraídas de ExoPlayerActivity
  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes("'PlayerTrackDiagnostics.java'"), true);
  assert.equal(patchSrc.includes("'PlayerOverlayController.java'"), true);

  // 4. Ficheiros Java mantêm chavetas balanceadas e package com.vorta.tv
  for (const javaRel of NATIVE_PLAYER_JAVA_FILES) {
    const jSrc = fs.readFileSync(new URL(javaRel, rootDir), 'utf8');
    assert.equal(jSrc.startsWith('package com.vorta.tv;'), true, `${javaRel} sem package com.vorta.tv`);
    const opens = (jSrc.match(/\{/g) || []).length;
    const closes = (jSrc.match(/\}/g) || []).length;
    assert.equal(opens, closes, `Chavetas desbalanceadas em ${javaRel}: ${opens} vs ${closes}`);
  }
});

test('Proteção Anti-XSS completa (Ponto 3): escapeHtml, sanitizeMediaUrl, sanitizeCssColor, clampPct e templates seguros', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. escapeHtml & teamInitials contra payloads maliciosos
  assert.equal(escapeHtml(`' onclick='alert(1)`), '&#39; onclick=&#39;alert(1)');
  assert.equal(teamInitials('"><img src=x onerror=alert(1)>'), 'IS');
  assert.equal(teamInitials('"><\'', 'TV'), 'TV', 'teamInitials nunca pode devolver metacaracteres HTML quando só recebe pontuação');

  // 2. sanitizeMediaUrl & escapeMediaUrl bloqueiam esquemas perigosos e permitem HTTP/HTTPS/assets/data raster
  assert.equal(sanitizeMediaUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(sanitizeMediaUrl('http://iptv.provider.net:8080/icon.jpg'), 'http://iptv.provider.net:8080/icon.jpg');
  assert.equal(sanitizeMediaUrl('assets/tv-stadium-bg.webp'), 'assets/tv-stadium-bg.webp');
  assert.equal(sanitizeMediaUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMediaUrl('  JavaScript:alert(document.cookie) '), '');
  assert.equal(sanitizeMediaUrl('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeMediaUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeMediaUrl('data:image/svg+xml;base64,PHN2Zz4='), '', 'SVG data URI bloqueado contra scripts embutidos');
  assert.equal(sanitizeMediaUrl('file:///data/data/com.vorta.tv/shared_prefs/x.xml'), '');
  assert.equal(sanitizeMediaUrl('capacitor://localhost/index.html'), '');
  assert.equal(sanitizeMediaUrl('assets/../index.html'), '');
  assert.equal(sanitizeMediaUrl('https://cdn.example.com/a\nb.png'), '');
  assert.equal(escapeMediaUrl('https://cdn.example.com/logo.png?a=1&b="2\''), 'https://cdn.example.com/logo.png?a=1&amp;b=&quot;2&#39;');

  // 3. sanitizeCssColor & clampPct bloqueiam injeção CSS em atributos style="..."
  assert.equal(sanitizeCssColor('#6ec6f0'), '#6ec6f0');
  assert.equal(sanitizeCssColor('rgba(34, 197, 94, 0.12)'), 'rgba(34, 197, 94, 0.12)');
  assert.equal(sanitizeCssColor('red; background-image: url(https://evil.test/steal)', '#1D2633'), '#1D2633');
  assert.equal(sanitizeCssColor('" onload="alert(1)', '#000'), '#000');
  assert.equal(clampPct(42.5), 42.5);
  assert.equal(clampPct(180), 100);
  assert.equal(clampPct(-15), 0);
  assert.equal(clampPct('50%;background:url(//evil)'), 0);

  // 4. Renderizadores reais neutralizam payloads M3U/EPG/ESPN/Vídeo
  const maliciousChannelHtml = buildMobileChannelHeroHtml({
    target: {
      id: 'ch1',
      name: `PT: Sport TV <img src=x onerror=alert('xss')>`,
      logo: 'javascript:alert(1)'
    },
    epg: {
      current: {
        title: `<script>alert("epg")</script>`,
        timeRange: `20:00" onmouseover="alert(1)`,
        progressPct: '55%;background:url(//evil)'
      }
    },
    isFav: false,
    starSvg: '',
    starOutlineSvg: '',
    playSvg: ''
  });
  assert.equal(maliciousChannelHtml.includes('javascript:alert'), false, 'Logo com javascript: não deve gerar <img src="javascript:...">');
  assert.equal(maliciousChannelHtml.includes('<script>'), false);
  assert.equal(maliciousChannelHtml.includes('background:url'), false);
  assert.equal(maliciousChannelHtml.includes('style="width:0%"'), true);

  const maliciousStatsHtml = buildStatsTabHtml(
    {
      stats: [{ label: '<b>Posse</b>', homeDisplay: '60%', awayDisplay: '40%', homePct: '60%;color:red', awayPct: 40 }]
    },
    { artwork: { homeColor: '#10B981;background:url(//evil)', awayColor: 'expression(alert(1))' } }
  );
  assert.equal(maliciousStatsHtml.includes('url(//evil)'), false);
  assert.equal(maliciousStatsHtml.includes('expression('), false);
  assert.equal(maliciousStatsHtml.includes('<b>Posse</b>'), false);

  const maliciousLineupHtml = buildLineupsTabHtml(
    {
      lineups: {
        home: {
          formation: '4-3-3"><script>',
          starters: [
            {
              name: `Jogador '"><svg onload=alert(1)>`,
              jersey: `9" onclick="alert(1)`,
              formationPlace: '1',
              photos: { cutout: 'javascript:alert(1)', espnHeadshot: 'file:///etc/passwd' },
              events: { goals: '2"><script>', subOutMinute: 70, replacedBy: `<img onerror=alert(1)>` }
            }
          ],
          bench: []
        },
        away: { formation: '4-4-2', starters: [], bench: [] }
      }
    },
    { artwork: { homeName: 'Casa', awayName: 'Fora', homeColor: 'red;behavior:url(x)' } }
  );
  assert.equal(maliciousLineupHtml.includes('javascript:alert'), false);
  assert.equal(maliciousLineupHtml.includes('file:///etc/passwd'), false);
  assert.equal(maliciousLineupHtml.includes('<svg onload='), false);
  assert.equal(maliciousLineupHtml.includes('behavior:url'), false);

  const maliciousVideosHtml = buildVideosTabHtml(
    [
      { id: 'v1', type: 'goal', embedUrl: 'javascript:alert(1)', title: 'Bad' },
      { id: 'v2', type: 'goal', embedUrl: 'https://evil.example.com/embed/1', title: 'Bad2' }
    ],
    new Set(['v1', 'v2'])
  );
  assert.equal(maliciousVideosHtml.includes('<iframe'), false, 'buildVideosTabHtml deve recusar qualquer embed fora da allowlist');
});

test('Modernização Android Mobile Fases 1–4 (v2.39.0): OLED, Safe-Areas Android 15, Bottom Nav M3, Bottom Sheets, Pesquisa Global, Canais 1-Mão e Gestos/PiP ExoPlayer', () => {
  const rootDir = new URL('../', import.meta.url);

  // Fase 1: Tokens OLED + Safe-areas híbridas + Edge-to-Edge nativo + Haptics
  const tok = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tok.includes(':root[data-theme="oled"]'), true);
  assert.equal(tok.includes('--bg: #000000;'), true);
  assert.equal(tok.includes('--safe-top: max(env(safe-area-inset-top, 0px), var(--native-safe-top, 0px));'), true);
  assert.equal(tok.includes('--safe-bottom: max(env(safe-area-inset-bottom, 0px), var(--native-safe-bottom, 0px));'), true);

  const ma = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(ma.includes('WindowCompat.setDecorFitsSystemWindows(window, false)'), true);
  assert.equal(ma.includes('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES'), true);
  assert.equal(ma.includes('--native-safe-top'), true);

  const npp = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.match(npp, /public void hapticTap\(/);
  assert.equal(npp.includes('isOled'), true);

  // Fase 2: Bottom Nav Material 3 (.nav-pill), Bottom Sheets mobile (vortaSheetUp + swipe) e Pesquisa Global (Jogos + EPG + Cinema)
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal((html.match(/class="nav-pill"/g) || []).length, 5);

  const themeCss = fs.readFileSync(new URL('www/css/theme.css', rootDir), 'utf8');
  assert.equal(themeCss.includes('@keyframes vortaSheetUp'), true);

  const appSrc = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appSrc.includes('initBottomSheetSwipeDismiss'), true);
  assert.equal(appSrc.includes('vorta:sheet-dismiss'), true);

  const searchSrc = fs.readFileSync(new URL('www/js/ui/views/search-tab.js', rootDir), 'utf8');
  assert.equal(searchSrc.includes('tv-search-games-wrap'), true);
  assert.equal(searchSrc.includes('onSearchCinema'), true);

  // Fase 3: Canais 1-Mão (chips rápidos, Bottom Sheet filtrável, filtro EPG e hero auto-colapsável)
  const sampleCats = [
    { id: 'c1', name: 'PT: Desporto' },
    { id: 'c2', name: 'PT | Generalistas' },
    { id: 'c3', name: 'UK: Sports' }
  ];
  const chipsHtml = buildMobileCategoryChipsHtml(sampleCats, 'c3', { maxQuick: 1 });
  assert.equal(chipsHtml.includes('data-mcat-key="__favs__"'), true);
  assert.equal(chipsHtml.includes('data-mcat-key="c3"'), true, 'Categoria ativa fora do top deve ser injetada nos chips rápidos');
  assert.equal(chipsHtml.includes('Todas (3)'), true);

  const sheetFiltered = buildMobileCategorySheetItemsHtml(sampleCats, 'c1', 'uk');
  assert.equal(sheetFiltered.includes('UK: Sports'), true);
  assert.equal(sheetFiltered.includes('PT: Desporto'), false);

  const filteredChs = filterChannelsByQuery(
    [
      { id: '1', name: 'RTP 1', nameLower: 'rtp 1', tvgKey: 'rtp1' },
      { id: '2', name: 'Sport TV 1', nameLower: 'sport tv 1', tvgKey: 'sptv1' }
    ],
    'champions',
    (ch) => (ch.id === '2' ? { current: { title: 'UEFA Champions League' } } : null)
  );
  assert.equal(filteredChs.length, 1);
  assert.equal(filteredChs[0].id, '2');

  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('id="mobile-cat-sheet"'), true);
  assert.equal(wsSrc.includes('class="mch-cat-bar"'), true);

  // Fase 4: Gestos modernos (duplo-toque, pinch-to-zoom, swipe zapping), cutout shortEdges e PlayerPipHelper
  const gestSrc = fs.readFileSync(new URL('scripts/native-templates/PlayerGestureController.java', rootDir), 'utf8');
  assert.equal(gestSrc.includes('ScaleGestureDetector'), true);
  assert.equal(gestSrc.includes('onDoubleTapSeek'), true);
  assert.equal(gestSrc.includes('onPinchZoom'), true);
  assert.equal(gestSrc.includes('onHorizontalSwipeZap'), true);

  const pipSrc = fs.readFileSync(new URL('scripts/native-templates/PlayerPipHelper.java', rootDir), 'utf8');
  assert.equal(pipSrc.includes('setAutoEnterEnabled'), true);
  assert.equal(pipSrc.includes('RemoteAction'), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes("'PlayerPipHelper.java'"), true);
});

test('11 Inicial (v2.39.1): Cascata de fotos 4 níveis (TheSportsDB + ESPN + Wikimedia + ESPN ID) e escala tática anti-sobreposição', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. ESPN direct headshot por athleteId numérico (ignora IDs não-numéricos ou vazios)
  assert.equal(
    buildEspnDirectHeadshotUrl('255693'),
    'https://a.espncdn.com/i/headshots/soccer/players/full/255693.png'
  );
  assert.equal(buildEspnDirectHeadshotUrl('p9'), '');
  assert.equal(buildEspnDirectHeadshotUrl(''), '');

  // 2. Filtro anti-brasão/SVG/bandeira para retratos Wikimedia & TheSportsDB
  assert.equal(isValidPortraitThumbUrl('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Viktor_Gyokeres.jpg/240px-Viktor_Gyokeres.jpg'), true);
  assert.equal(isValidPortraitThumbUrl('https://upload.wikimedia.org/wikipedia/commons/1/12/Sporting_CP_logo.svg'), false);
  assert.equal(isValidPortraitThumbUrl('https://upload.wikimedia.org/wikipedia/commons/thumb/2/22/Flag_of_Portugal.svg.png'), false);
  assert.equal(isValidPortraitThumbUrl('https://example.com/stadium_view.jpg'), false);

  // 3. Matching inteligente de nomes PT/EU (apelidos curtos >=3, nomes do meio, desambiguação por inicial e strRender)
  const idx = indexSquadPlayers([
    { strPlayer: 'Antonio Silva', strCutout: 'https://db/antonio_silva.png' },
    { strPlayer: 'Bernardo Silva', strRender: 'https://db/bernardo_silva.png' },
    { strPlayer: 'Heung-Min Son', strCutout: 'https://db/son.png' },
    { strPlayer: 'Francisco Trincao', strThumb: 'https://db/trincao.jpg' }
  ]);
  assert.equal(matchPlayerFromSquadIndex(idx, 'António Tavares Silva', 'A. Silva'), 'https://db/antonio_silva.png');
  assert.equal(matchPlayerFromSquadIndex(idx, 'B. Silva', ''), 'https://db/bernardo_silva.png');
  assert.equal(matchPlayerFromSquadIndex(idx, 'H. Son', 'Son'), 'https://db/son.png');
  assert.equal(matchPlayerFromSquadIndex(idx, 'Trincão', ''), 'https://db/trincao.jpg');

  // 4. Cascata completa de 4 fontes com extraFallbacks e data-fallback-extra no HTML
  const avFull = resolvePlayerAvatar(
    {
      athleteId: '255693',
      name: 'Viktor Gyökeres',
      photos: {
        cutout: 'https://db/gyo_cutout.png',
        espnHeadshot: 'https://espn/gyo_head.png',
        wikiThumb: 'https://upload.wikimedia.org/gyo.jpg'
      }
    },
    'Sporting CP'
  );
  assert.equal(avFull.primarySrc, 'https://db/gyo_cutout.png');
  assert.equal(avFull.fallbackSrc, 'https://espn/gyo_head.png');
  assert.deepEqual(avFull.extraFallbacks, [
    'https://upload.wikimedia.org/gyo.jpg',
    'https://a.espncdn.com/i/headshots/soccer/players/full/255693.png'
  ]);
  assert.equal(avFull.isCutout, true);

  const avOnlyId = resolvePlayerAvatar(
    { athleteId: '149545', name: 'Diogo Costa', photos: { cutout: '', espnHeadshot: '' } },
    'FC Porto'
  );
  assert.equal(avOnlyId.primarySrc, 'https://a.espncdn.com/i/headshots/soccer/players/full/149545.png');
  assert.equal(avOnlyId.fallbackSrc, '');
  assert.equal(avOnlyId.isCutout, false);

  // 5. Nomes compactos no campo tático + HTML multi-fallback CSP-safe
  assert.equal(formatPitchPlayerLabel('V. Gyökeres', 'Viktor Gyökeres'), 'V. Gyökeres');
  assert.equal(formatPitchPlayerLabel('Pedro Gonçalves', 'Pedro António Gonçalves'), 'Gonçalves');
  assert.equal(formatPitchPlayerLabel('Kevin De Bruyne', 'Kevin De Bruyne'), 'De Bruyne');
  assert.equal(formatPitchPlayerLabel('Di María', 'Ángel Di María'), 'Di María');

  const lineupHtml = buildLineupsTabHtml(
    {
      lineups: {
        home: {
          formation: '3-4-3',
          starters: [
            {
              athleteId: '255693',
              name: 'Pedro António Gonçalves',
              shortName: 'Pedro Gonçalves',
              jersey: '8',
              formationPlace: '10',
              photos: {
                cutout: 'https://db/pote.png',
                espnHeadshot: '',
                wikiThumb: 'https://upload.wikimedia.org/pote.jpg'
              },
              events: { goals: 1 }
            }
          ],
          bench: []
        },
        away: { formation: '4-3-3', starters: [], bench: [] }
      }
    },
    { artwork: { homeName: 'Sporting CP', awayName: 'SL Benfica' } }
  );
  assert.equal(lineupHtml.includes('data-fallback-extra="https://a.espncdn.com/i/headshots/soccer/players/full/255693.png"'), true);
  assert.equal(lineupHtml.includes('>Gonçalves<'), true);

  // 6. Sem cache negativa persistente de 24h + ancoragem centrada no avatar e altura mobile expandida
  const ppSrc = fs.readFileSync(new URL('www/js/providers/player-photos.js', rootDir), 'utf8');
  assert.equal(ppSrc.includes('SQUAD_EMPTY_RETRY_MS = 10 * 60 * 1000'), true, 'Retry em memória deve ser curto (10 min)');
  assert.equal(ppSrc.includes('SQUAD_EMPTY_RETRY_MS = 24 * 3600 * 1000'), false, 'Não deve reter falhas vazias durante 24h');
  assert.equal(ppSrc.includes('wikipedia.org/w/api.php'), true);

  const pitchCss = fs.readFileSync(new URL('www/css/match-pitch-videos.css', rootDir), 'utf8');
  assert.equal(pitchCss.includes('calc(var(--pitch-avatar-size) * -0.5)'), true);
  assert.equal(pitchCss.includes('min-height: 610px;'), true);
});

test('Android TV Fase 1 (v2.40.0): Fundações 10-Foot UI, Margens Anti-Overscan, Foco Google TV, Focus Restorer e Pivot Scroll', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Tokens dedicados 10-Foot UI para body.tv-layout (tipografia legível a 3m + alvos 44px + overscan safe-zones)
  const tokSrc = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tokSrc.includes('body.tv-layout {'), true);
  assert.equal(tokSrc.includes('--fs-title: 28px;'), true);
  assert.equal(tokSrc.includes('--fs-section: 19px;'), true);
  assert.equal(tokSrc.includes('--fs-body: 16px;'), true);
  assert.equal(tokSrc.includes('--tv-safe-x: 32px;'), true);
  assert.equal(tokSrc.includes('--tv-safe-y: 24px;'), true);

  // 2. Margens anti-overscan consistentes (32px horizontais / 24px–32px verticais) nos painéis TV
  const layoutSrc = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(layoutSrc.includes('padding: 16px 32px 24px 32px;'), true);
  const homeSrc = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(homeSrc.includes('padding: 16px 32px 32px;'), true);
  const matchesSrc = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(matchesSrc.includes('padding: 24px 32px 32px;'), true);

  // 3. Estados de foco estilo Google TV / Material 3 TV (anel 3px + halo luminoso + elevação scale 1.045)
  const tvFocusSrc = fs.readFileSync(new URL('www/css/tv-focus.css', rootDir), 'utf8');
  assert.equal(tvFocusSrc.includes('outline: 3px solid var(--focus) !important;'), true);
  assert.equal(tvFocusSrc.includes('transform: scale(1.045);'), true);
  assert.equal(tvFocusSrc.includes('scroll-margin-top: 88px;'), true);

  // 4. Pivot / Keyline Scroll em prateleiras horizontais (antecipa próximos cartões à direita)
  assert.equal(HORIZONTAL_RAIL_SELECTOR.includes('.home-rail-track'), true);
  assert.equal(HORIZONTAL_RAIL_SELECTOR.includes('.cin-rail-track'), true);

  // Primeiro cartão encostado ao início (<= keyline + 8) mantém scrollLeft = 0
  assert.equal(
    computePivotScrollLeft({
      currentScrollLeft: 0,
      railClientWidth: 1180,
      railScrollWidth: 2600,
      itemLeftRelToViewport: 48,
      railLeftRelToViewport: 32,
      keylinePx: 24
    }),
    0
  );
  // Cartão intermédio (offset 520) alinha-se à keyline 24px -> scrollLeft = 496
  assert.equal(
    computePivotScrollLeft({
      currentScrollLeft: 200,
      railClientWidth: 1180,
      railScrollWidth: 2600,
      itemLeftRelToViewport: 352,
      railLeftRelToViewport: 32,
      keylinePx: 24
    }),
    496
  );
  // Cartão final nunca ultrapassa maxScroll (2600 - 1180 = 1420)
  assert.equal(
    computePivotScrollLeft({
      currentScrollLeft: 1200,
      railClientWidth: 1180,
      railScrollWidth: 2600,
      itemLeftRelToViewport: 900,
      railLeftRelToViewport: 32,
      keylinePx: 24
    }),
    1420
  );

  // 5. Focus Restorer por prateleira horizontal: restaura ao entrar com ArrowUp/ArrowDown, não interfere em ArrowRight
  const railA = { id: 'railA' };
  const railB = { id: 'railB' };
  assert.equal(
    resolveRailRestoredCandidate({
      direction: 'ArrowDown',
      sourceRail: railA,
      targetRail: railB,
      spatialCandidate: 'cardB1',
      rememberedEl: 'cardB6',
      isRememberedValid: true
    }),
    'cardB6'
  );
  assert.equal(
    resolveRailRestoredCandidate({
      direction: 'ArrowRight',
      sourceRail: railB,
      targetRail: railB,
      spatialCandidate: 'cardB7',
      rememberedEl: 'cardB6',
      isRememberedValid: true
    }),
    'cardB7',
    'Movimento horizontal dentro da mesma prateleira não deve ser sobrescrito pelo Focus Restorer'
  );
  assert.equal(
    resolveRailRestoredCandidate({
      direction: 'ArrowUp',
      sourceRail: railB,
      targetRail: railA,
      spatialCandidate: 'cardA1',
      rememberedEl: 'cardA4',
      isRememberedValid: false
    }),
    'cardA1',
    'Se o elemento memorizado deixou de ser válido, deve cair para o candidato espacial'
  );
});

test('Android TV Fase 2 (v2.41.0): Barra Flutuante Google TV, Backdrop Ambiente Dinâmico e Revelação Progressiva no Foco', () => {
  const rootDir = new URL('../', import.meta.url);

  const screensSrc = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(screensSrc.includes('body.tv-layout .nav-links'), true);
  assert.equal(screensSrc.includes('border-radius: 999px;'), true);

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('body.tv-layout.tv-mode .cin-poster-badges'), true);
  assert.equal(cinCss.includes('body.tv-layout.tv-mode .cin-poster-card:focus .cin-poster-badges'), true);

  const homeCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(homeCss.includes('--tv-ambient-glow'), true);
  assert.equal(homeCss.includes('body.tv-layout.tv-mode .a1-ch-card .home-ch-epg'), true);

  const matchesCss = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(matchesCss.includes('body.tv-layout .match-comp-row:focus-within'), true);

  const homeJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(homeJs.includes('--tv-ambient-glow'), true);
  assert.equal(homeJs.includes("containerEl.addEventListener('focusin'"), true);

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes("panelEl.addEventListener('focusin'"), true);
  assert.equal(cinJs.includes('renderHeroSlot('), true);
});

test('Android TV Fase 3 (v2.42.0): Canais Live TV com Long-Press OK Favorito, Paginação CH+/CH- e Barra EPG Enriquecida', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Paginação rápida CH+/CH- / PageUp/PageDown com clamping seguro
  assert.equal(computeChannelPageTargetIndex(0, 50, 'down', 6), 6);
  assert.equal(computeChannelPageTargetIndex(47, 50, 'down', 6), 49);
  assert.equal(computeChannelPageTargetIndex(10, 50, 'up', 6), 4);
  assert.equal(computeChannelPageTargetIndex(2, 50, 'up', 6), 0);
  assert.equal(computeChannelPageTargetIndex(0, 0, 'down', 6), 0);

  // 2. Cabeçalho TV com dicas CH± e Long-Press OK + barra EPG enriquecida com programa atual e progresso
  const hdrHtml = buildTvChannelHeaderHtml('Desporto', 18);
  assert.equal(hdrHtml.includes('CH±'), true);
  assert.equal(hdrHtml.includes('Manter ★'), true);

  const detHtml = buildTvChannelDetailHtml({
    channel: { id: '1', name: 'PT: Sport TV 1' },
    epg: {
      current: { title: 'Sporting CP vs SL Benfica', timeRange: '20:30 - 22:30', progressPct: 62 },
      next: { time: '22:30', title: 'Grande Jornada' }
    },
    isFav: true
  });
  assert.equal(detHtml.includes('Sporting CP vs SL Benfica'), true);
  assert.equal(detHtml.includes('tv-epg-detail-fill'), true);
  assert.equal(detHtml.includes('width:62%'), true);
  assert.equal(detHtml.includes('★ Favorito'), true);

  // 3. Long-Press OK e ChannelUp/ChannelDown ligados em channels-panel.js e workspace.js
  const cpSrc = fs.readFileSync(new URL('www/js/ui/views/channels-panel.js', rootDir), 'utf8');
  assert.equal(cpSrc.includes("event.key === 'ChannelDown'"), true);
  assert.equal(cpSrc.includes("event.key === 'ChannelUp'"), true);
  assert.equal(cpSrc.includes('onToggleFavorite(targetCh)'), true);

  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes('onToggleFavorite: (ch) => toggleChannelFavorite(ch)'), true);
});

test('Android TV Fase 4 (v2.43.0): Zapping de Operadora no ExoPlayer TV — Teclas 0-9, Banner Compacto 3,5s e Último Canal', () => {
  const rootDir = new URL('../', import.meta.url);

  const ovSrc = fs.readFileSync(new URL('scripts/native-templates/PlayerOverlayController.java', rootDir), 'utf8');
  assert.equal(ovSrc.includes('ZAPPING_BANNER_HIDE_MS = 3500L'), true);
  assert.equal(ovSrc.includes('void showZappingBanner()'), true);
  assert.equal(ovSrc.includes('boolean handleNumericKey(int keyCode)'), true);
  assert.equal(ovSrc.includes('boolean commitNumericChannelIfPending()'), true);
  assert.equal(ovSrc.includes('this.channelDigitsCommitRunnable = this::commitNumericChannelIfPending;'), true);
  assert.equal(ovSrc.includes('KeyEvent.KEYCODE_NUMPAD_0'), true);
  assert.equal(ovSrc.includes('showToast('), false, 'PlayerOverlayController deve usar showGlassToast(');
  assert.equal(ovSrc.includes('showGlassToast("Canal · "'), true);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.equal(exoSrc.includes('ui.showZappingBanner();'), true);
  assert.equal(exoSrc.includes('ui.handleNumericKey(code)'), true);
  assert.equal(exoSrc.includes('ui.commitNumericChannelIfPending()'), true);
  assert.equal(exoSrc.includes('ui.isZappingBannerMode()'), true);
  assert.equal(exoSrc.includes('KeyEvent.KEYCODE_LAST_CHANNEL'), true);
});

test('Menu Canais Android TV 3 Colunas + EPG Spotlight + Live Preview Nativo Media3 (v2.44.0)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Deteção de qualidade 4K / FHD / HD + cabeçalho com toggle Preview ON/OFF
  assert.equal(extractChannelQualityBadge('PT: Sport TV 1 4K UHD'), '4K');
  assert.equal(extractChannelQualityBadge('PT: Eleven Sports 1 FHD'), 'FHD');
  assert.equal(extractChannelQualityBadge('RTP 1 HD'), 'HD');
  assert.equal(extractChannelQualityBadge('SIC Notícias'), '');

  const hdrOn = buildTvChannelHeaderHtml('Desporto', 24, { previewEnabled: true });
  assert.equal(hdrOn.includes('id="btn-tv-preview-toggle"'), true);
  assert.equal(hdrOn.includes('Preview: ON'), true);

  // 2. Painel EPG Spotlight (coluna 3) com palco 16:9 #tv-preview-stage, qualidade e A SEGUIR
  const spotHtml = buildTvChannelDetailHtml({
    channel: { id: 'c1', name: 'PT: Sport TV 1 FHD', logo: 'https://cdn.example.com/sptv1.png' },
    epg: {
      current: { title: 'Liga Portugal: Clássico', timeRange: '20:30 - 22:30', progressPct: 50 },
      next: { time: '22:30', title: 'Análise Pós-Jogo' }
    },
    isFav: true,
    previewEnabled: true
  });
  assert.equal(spotHtml.includes('id="tv-preview-stage"'), true);
  assert.equal(spotHtml.includes('>FHD<'), true);
  assert.equal(spotHtml.includes('Liga Portugal: Clássico'), true);
  assert.equal(spotHtml.includes('Análise Pós-Jogo'), true);

  // 3. Layout 3 colunas + linha calibrada 74px/66px sem espaço morto
  const layoutCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(layoutCss.includes('grid-template-columns: minmax(0, 1fr) 340px;'), true);
  const vcSrc = fs.readFileSync(new URL('www/js/ui/virtual-channels.js', rootDir), 'utf8');
  assert.equal(vcSrc.includes('isTv3Col ? 74'), true);

  // 4. Mini-ExoPlayer nativo TvPreviewOverlay registado e protegido para contas 1-ligação
  const prevJava = fs.readFileSync(new URL('scripts/native-templates/TvPreviewOverlay.java', rootDir), 'utf8');
  assert.equal(prevJava.startsWith('package com.vorta.tv;'), true);
  assert.equal(prevJava.includes('VortaHttpClient.getStreamClient()'), true);
  assert.equal(prevJava.includes('static void stopActive()'), true);
  const opens = (prevJava.match(/\{/g) || []).length;
  const closes = (prevJava.match(/\}/g) || []).length;
  assert.equal(opens, closes, 'Chavetas balanceadas em TvPreviewOverlay.java');

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('public void startChannelPreview('), true);
  assert.equal(nppSrc.includes('public void stopChannelPreview('), true);
  assert.equal(nppSrc.includes('TvPreviewOverlay.stopActive();'), true);

  const maSrc = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(maSrc.includes('TvPreviewOverlay.stopActive();'), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes("'TvPreviewOverlay.java'"), true);
});

test('Modernização Web Platform (v2.45.0): APIs modernas CSS/JS/DOM aplicadas', () => {
  const rootDir = new URL('../', import.meta.url);
  const baseCss = fs.readFileSync(new URL('www/css/base.css', rootDir), 'utf8');
  assert.equal(baseCss.includes('interpolate-size: allow-keywords'), true);
  assert.equal(baseCss.includes('scrollbar-width: thin'), true);
  assert.equal(baseCss.includes('scrollbar-color:'), true);
  assert.equal(baseCss.includes('@supports not (scrollbar-color: auto)'), true);

  const chCss = fs.readFileSync(new URL('www/css/channels.css', rootDir), 'utf8');
  assert.equal(chCss.includes('block-size: auto'), true);
  assert.equal(chCss.includes('prefers-reduced-motion: reduce'), true);

  const httpSrc = fs.readFileSync(new URL('www/js/core/http.js', rootDir), 'utf8');
  assert.equal(httpSrc.includes('AbortSignal.timeout('), true);
  assert.equal(httpSrc.includes('new AbortController()'), false);

  const themesSrc = fs.readFileSync(new URL('www/js/core/themes.js', rootDir), 'utf8');
  assert.equal(themesSrc.includes('meta[name="color-scheme"]'), true);

  const themeInitSrc = fs.readFileSync(new URL('www/js/theme-init.js', rootDir), 'utf8');
  assert.equal(themeInitSrc.includes('meta[name="color-scheme"]'), true);

  const matchesSrc = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(matchesSrc.includes('e.isComposing || e.keyCode === 229'), true);

  const loggerSrc = fs.readFileSync(new URL('www/js/core/logger.js', rootDir), 'utf8');
  assert.equal(loggerSrc.includes('.toReversed()'), true);

  const catalogSrc = fs.readFileSync(new URL('www/js/providers/sports-catalog.js', rootDir), 'utf8');
  assert.equal(catalogSrc.includes('TEAM_CATALOG.toSorted('), true);
});

test('Isolamento nativo de foco em modais com inert (v2.46.0): body-level, nested e aria-live', async () => {
  const { computeInertTargets } = await import('../www/js/core/focus.js');

  const mkNode = (tagName, id, { ariaLive = null } = {}) => {
    const node = {
      nodeType: 1,
      tagName,
      id,
      parentElement: null,
      children: [],
      getAttribute: (attr) => (attr === 'aria-live' ? ariaLive : null)
    };
    return node;
  };
  const append = (parent, child) => {
    child.parentElement = parent;
    parent.children.push(child);
    return child;
  };

  // Árvore realista da VORTA: body -> [app-shell -> [header, app-view -> [panels, ws-cinema-detail], nav], confirm-modal, toast, script]
  const body = mkNode('BODY', 'body');
  const appShell = append(body, mkNode('DIV', 'app-shell'));
  const header = append(appShell, mkNode('HEADER', 'app-header'));
  const appView = append(appShell, mkNode('MAIN', 'app-view'));
  const panels = append(appView, mkNode('DIV', 'ws-panels'));
  const cinemaDetail = append(appView, mkNode('DIV', 'ws-cinema-detail'));
  const appNav = append(appShell, mkNode('NAV', 'app-nav'));
  const confirmModal = append(body, mkNode('DIV', 'confirm-modal'));
  const toastRegion = append(body, mkNode('DIV', 'toast-container', { ariaLive: 'polite' }));
  const scriptEl = append(body, mkNode('SCRIPT', 'app-script'));

  // 1. Modal de topo (#confirm-modal): só #app-shell fica inert; toast aria-live e <script> são preservados
  const t1 = computeInertTargets(confirmModal, body);
  assert.equal(t1.has(appShell), true);
  assert.equal(t1.has(confirmModal), false);
  assert.equal(t1.has(toastRegion), false);
  assert.equal(t1.has(scriptEl), false);

  // 2. Overlay aninhado dentro de #app-view (#ws-cinema-detail): isola panels, header, nav e confirmModal, mas NUNCA appShell/appView/cinemaDetail
  const t2 = computeInertTargets(cinemaDetail, body);
  assert.equal(t2.has(panels), true);
  assert.equal(t2.has(header), true);
  assert.equal(t2.has(appNav), true);
  assert.equal(t2.has(confirmModal), true);
  assert.equal(t2.has(appShell), false);
  assert.equal(t2.has(appView), false);
  assert.equal(t2.has(cinemaDetail), false);
  assert.equal(t2.has(toastRegion), false);

  // 3. Sem modal ativo (body / null): conjunto vazio
  assert.equal(computeInertTargets(body, body).size, 0);
  assert.equal(computeInertTargets(null, body).size, 0);

  // 4. Verificação estática do observador e guardas [inert] em focus.js
  const rootDir = new URL('../', import.meta.url);
  const focusSrc = fs.readFileSync(new URL('www/js/core/focus.js', rootDir), 'utf8');
  assert.equal(focusSrc.includes('syncModalInert()'), true);
  assert.equal(focusSrc.includes("el.closest('[inert]')"), true);
  assert.equal(focusSrc.includes('#mobile-cat-sheet:not(.hidden)'), true);
  assert.equal(focusSrc.includes('#player-settings-scrim:not(.hidden)'), true);
});

test('Renderização diferida abaixo da dobra (v2.47.0): content-visibility: auto + contain-intrinsic-size', () => {
  const rootDir = new URL('../', import.meta.url);
  const checks = [
    ['www/css/home.css', '.home-rail-section:nth-child(n + 2)'],
    ['www/css/cinema.css', '.cin-rail:nth-child(n + 2)'],
    ['www/css/matches.css', '.match-comp-card:nth-child(n + 3)']
  ];
  for (const [relPath, selector] of checks) {
    const css = fs.readFileSync(new URL(relPath, rootDir), 'utf8');
    assert.equal(css.includes(selector), true, `${relPath} deve limitar content-visibility a blocos abaixo da dobra`);
    assert.equal(css.includes('content-visibility: auto;'), true, `${relPath} deve declarar content-visibility: auto`);
    assert.equal(
      /contain-intrinsic-size:\s*auto\s+none\s+auto\s+\d+px;/.test(css),
      true,
      `${relPath} deve parear content-visibility: auto com contain-intrinsic-size`
    );
  }
});

test('Contenção de scroll sob modais e overlays (v2.48.0): overscroll-behavior: contain', () => {
  const rootDir = new URL('../', import.meta.url);
  const files = [
    'www/css/theme.css',
    'www/css/layout.css',
    'www/css/cinema.css',
    'www/css/match-center.css',
    'www/css/screens.css'
  ];
  for (const relPath of files) {
    const css = fs.readFileSync(new URL(relPath, rootDir), 'utf8');
    assert.equal(css.includes('overscroll-behavior: contain;'), true, `${relPath} deve conter overscroll-behavior: contain`);
  }
});

test('Android TV estilo Netflix (v2.49.0): hero full-bleed 84vh com fade, barra flutuante expansível e troca automática no foco', () => {
  const rootDir = new URL('../', import.meta.url);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="i-info"'), true, 'Sprite SVG deve incluir ícone #i-info');
  assert.equal((html.match(/class="nav-tab-label"/g) || []).length, 5, 'As 5 abas principais devem usar .nav-tab-label');

  const screensCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(screensCss.includes('body.tv-layout .app-shell.is-home-hero .nav'), true);
  assert.equal(screensCss.includes('position: fixed;'), true);
  assert.equal(screensCss.includes('body.tv-layout .nav-tab .nav-tab-label'), true);

  const homeCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(homeCss.includes('min-height: 84vh;'), true, 'Hero TV deve ocupar 84vh');
  assert.equal(homeCss.includes('max-height: 84vh;'), true);
  assert.equal(homeCss.includes('var(--bg) 0%'), true, 'Fade inferior do hero deve fundir em var(--bg)');
  assert.equal(homeCss.includes('body.tv-layout .tv-hero-circle-btn'), true);

  const homeJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(homeJs.includes('tv-hero-circle-btn'), true);
  assert.equal(homeJs.includes('tv-rail-count'), true);
  assert.equal(homeJs.includes("containerEl.addEventListener('focusin'"), true);
});

test('Tablets Hero Full-Bleed estilo Netflix (v2.49.1): retrato 76vh + paisagem 84vh e cabeçalho/barra flutuantes', () => {
  const rootDir = new URL('../', import.meta.url);

  const homeCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(homeCss.includes('@media (min-width: 768px)'), true, 'home.css deve ativar hero full-bleed a partir de 768px (tablets)');
  assert.equal(homeCss.includes('min-height: 76vh;'), true, 'Tablet retrato deve usar hero full-bleed 76vh');
  assert.equal(homeCss.includes('body:not(.tv-layout) .fb-hero-carousel-wrap'), true);

  const layoutCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(layoutCss.includes('@media (min-width: 768px) and (max-width: 899px)'), true, 'layout.css deve flutuar o cabeçalho em tablet retrato');

  const screensCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(screensCss.includes('.app-shell.is-home-hero .nav .nav-links'), true, 'screens.css deve manter cápsula flutuante em tablet paisagem');

  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes("glassHeader.classList.toggle('is-scrolled'"), true, 'app.js deve sincronizar is-scrolled no glassHeader');
});

test('Pill limpa sem linha ao fazer scroll + Hero sem seletor e rotação automática 8s (v2.49.2)', () => {
  const rootDir = new URL('../', import.meta.url);

  const screensCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(screensCss.includes('border-bottom-color: var(--line)'), false, 'screens.css não deve desenhar linha divisória ao fazer scroll');
  assert.equal(screensCss.includes('.app-shell.is-home-hero .nav.is-scrolled .nav-brand'), true);

  const layoutCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  const tabletMediaSlice = layoutCss.slice(layoutCss.indexOf('@media (min-width: 768px) and (max-width: 899px)'));
  assert.equal(tabletMediaSlice.includes('border-bottom: 1px solid'), false, 'Cabeçalho tablet retrato não deve desenhar linha ao fazer scroll');

  const homeCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(homeCss.includes('tv-hero-counter'), false, 'Seletor contador removido de home.css');
  assert.equal(homeCss.includes('hero-step-btn'), false, 'Setas seletoras removidas de home.css');

  const homeJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(homeJs.includes('data-hero-step'), false, 'home.js não deve renderizar setas seletoras no hero');
  assert.equal(homeJs.includes('data-tv-hero-counter'), false, 'home.js não deve renderizar contador no hero');
  assert.equal(homeJs.includes('export const HERO_AUTO_ADVANCE_MS = 8000;'), true, 'Rotação automática de 8s deve estar configurada');
  assert.equal(homeJs.includes('export function stopHomeAutoRotate('), true, 'Cleanup do temporizador de rotação deve ser exportado');
  assert.equal(homeJs.includes('goToHeroSlide(containerEl, slideIdx)'), true, 'Seleção na fila inferior deve atualizar o hero');

  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsJs.includes('stopHomeAutoRotate(homePanelEl)'), true, 'workspace.js deve parar a rotação automática ao sair do Início ou desmontar');
});

test('Navegação por Comando / D-Pad 10-Foot UI (v2.50.0): normalização DPAD, confinamento horizontal, isolamento #app-nav, content-visibility TV e foco por ecrã', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Normalização de teclas e keyCodes DPAD Android (19–23, 66, 4)
  assert.equal(normalizeRemoteKey({ key: 'Unidentified', keyCode: 19 }), 'ArrowUp');
  assert.equal(normalizeRemoteKey({ key: 'Unidentified', keyCode: 20 }), 'ArrowDown');
  assert.equal(normalizeRemoteKey({ key: 'Unidentified', keyCode: 21 }), 'ArrowLeft');
  assert.equal(normalizeRemoteKey({ key: 'Unidentified', keyCode: 22 }), 'ArrowRight');
  assert.equal(normalizeRemoteKey({ key: 'DPadCenter', keyCode: 23 }), 'Enter');
  assert.equal(normalizeRemoteKey({ key: 'Select', keyCode: 66 }), 'Enter');
  assert.equal(normalizeRemoteKey({ key: 'GoBack', keyCode: 4 }), 'Escape');

  // 2. Confinamento linear horizontal em barras/filas (não escapa nos limites)
  const items = ['tab1', 'tab2', 'tab3'];
  assert.equal(resolveLinearHorizontalCandidate(items, 'tab1', 'ArrowRight'), 'tab2');
  assert.equal(resolveLinearHorizontalCandidate(items, 'tab3', 'ArrowRight'), null);
  assert.equal(resolveLinearHorizontalCandidate(items, 'tab1', 'ArrowLeft'), null);
  assert.equal(resolveLinearHorizontalCandidate(items, 'tab2', 'ArrowLeft'), 'tab1');
  assert.equal(resolveLinearHorizontalCandidate(items, 'tab2', 'ArrowUp'), null);

  // 3. Isolamento de #app-nav fixo ao subir dentro do conteúdo (excludeTopNav: true)
  const navBtn = { el: 'navHome', rect: { left: 120, top: 16, width: 100, height: 44 }, inTopNav: true };
  const rail1 = { el: 'rail1Card', rect: { left: 100, top: -180, width: 220, height: 120 }, inTopNav: false };
  const rail2 = { el: 'rail2Card', rect: { left: 100, top: 220, width: 220, height: 120 }, inTopNav: false };
  assert.equal(
    resolveSpatialCandidate([navBtn, rail1, rail2], rail2, 'ArrowUp', { inTopNav: false, excludeTopNav: true }),
    'rail1Card',
    'ArrowUp no conteúdo deve subir para a fila anterior e ignorar #app-nav fixo'
  );

  // 4. content-visibility: visible em modo TV para não zerar geometria de filas abaixo da dobra
  for (const relPath of ['www/css/home.css', 'www/css/cinema.css', 'www/css/matches.css']) {
    const css = fs.readFileSync(new URL(relPath, rootDir), 'utf8');
    assert.equal(css.includes('content-visibility: visible;'), true, `${relPath} deve reativar content-visibility: visible em TV`);
  }

  // 5. Foco inicial em Cinema Detail, Canais, Jogos, Cinema e Voltar unificado
  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('.cin-play-best-btn'), false, 'Seletor inexistente .cin-play-best-btn removido');
  assert.equal(cdJs.includes('[data-cd-action="play-best"]'), true);

  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsJs.includes("focusManager.restoreTabFocus('channels'"), true);

  const cpJs = fs.readFileSync(new URL('www/js/ui/views/channels-panel.js', rootDir), 'utf8');
  assert.equal(cpJs.includes('if (isTvLayout && cols === 1)'), true);

  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes('function handleGlobalBackAction('), true);

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('function captureCinemaFocus()'), true);
  assert.equal(cinJs.includes('restoreCinemaFocus(focusSnap)'), true);

  const mtJs = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(mtJs.includes("const firstRow = containerEl.querySelector('#matches-comp-list"), false);

  const tvFocusCss = fs.readFileSync(new URL('www/css/tv-focus.css', rootDir), 'utf8');
  assert.equal(tvFocusCss.includes('scroll-margin-top: 96px;'), true);
  assert.equal(tvFocusCss.includes('data-focus-direct'), false);
});

test('Correção global de sobreposição de textos (v2.50.1): Centro de Jogo, 11 Inicial, marcadores, Canais, Início e Foco TV', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. T1: Barra de separadores do Centro de Jogo sem tabs-strip-equal rígido
  const mdJs = fs.readFileSync(new URL('www/js/ui/views/match-detail.js', rootDir), 'utf8');
  assert.equal(mdJs.includes('tabs-strip-equal'), false, 'Centro de Jogo não deve esmagar 5 separadores com tabs-strip-equal');
  assert.equal(mdJs.includes('mc-tabs-strip'), true);

  const compCss = fs.readFileSync(new URL('www/css/components.css', rootDir), 'utf8');
  assert.equal(compCss.includes('.tabs-strip-equal'), false, 'Seletor órfão .tabs-strip-equal removido de components.css');
  assert.equal(compCss.includes('max-width: 48%;'), true, '.row-value deve limitar largura e truncar');

  // 2. T2: assignUniqueFormationPlaces impede empilhamento por "0", vazio ou duplicados
  const messyStarters = [
    { name: 'GR', position: 'G', formationPlace: '0' },
    { name: 'D1', position: 'D', formationPlace: '2' },
    { name: 'D2', position: 'D', formationPlace: '2' },
    { name: 'M1', position: 'M', formationPlace: '' },
    { name: 'F1', position: 'F', formationPlace: '99' }
  ];
  assignUniqueFormationPlaces(messyStarters);
  const assigned = messyStarters.map((p) => p.formationPlace);
  assert.equal(assigned[0], '1', 'Guarda-redes com formationPlace="0" deve receber lugar 1');
  assert.equal(new Set(assigned).size, messyStarters.length, 'Todos os titulares devem receber lugares únicos');
  assert.equal(assigned.every((v) => Number(v) >= 1 && Number(v) <= 11), true);

  // 3. T4: computeSeparatedMarkerPositions separa marcadores sobrepostos mantendo limites [3, 97]
  const sep = computeSeparatedMarkerPositions([45, 45, 46, 90, 90], 90, 5.5);
  assert.equal(sep.length, 5);
  assert.equal(sep[1] - sep[0] >= 5.49, true, 'Dois golos no mesmo minuto devem afastar-se horizontalmente');
  assert.equal(sep[2] - sep[1] >= 5.49, true);
  assert.equal(sep[4] - sep[3] >= 5.49, true, 'Dois eventos aos 90 min devem afastar-se sem sair de 97%');
  assert.equal(sep.every((p) => p >= 3 && p <= 97), true);

  // 4. T3 & T5: Forma Recente usa .mc-form-side + minmax(0, 1fr) e .mc-sub-tag trunca
  const mdtJs = fs.readFileSync(new URL('www/js/ui/views/match-detail-tabs.js', rootDir), 'utf8');
  assert.equal(mdtJs.includes('mc-form-row'), false);
  assert.equal(mdtJs.includes('class="mc-form-side"'), true);

  const mcCss = fs.readFileSync(new URL('www/css/match-center.css', rootDir), 'utf8');
  assert.equal(mcCss.includes('grid-template-columns: repeat(2, minmax(0, 1fr));'), true);
  assert.equal(mcCss.includes('max-width: 45%;'), true);

  // 5. T6, T7, T8, T9, T10, T11, T12: Canais, Início, Foco TV, Barra TV, Jogos e XML
  const chCss = fs.readFileSync(new URL('www/css/channels.css', rootDir), 'utf8');
  assert.equal(chCss.includes('max-height: 156px;'), false, '.mch-stage-card não deve cortar conteúdo com max-height: 156px');
  assert.equal(chCss.includes('padding-right: 48px;'), true);

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('a1-live-badge'), false, '.a1-live-badge removido de home.css');
  assert.equal(hmCss.includes('@media (max-height: 620px)'), true);

  const scCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(scCss.includes('body.tv-layout .nav-tab:hover .nav-dot'), true);

  const mtCss = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(mtCss.includes('minmax(76px, auto)'), true);

  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.match(exoXml, /txt_exo_center_status[\s\S]{0,220}maxLines="1"/);
  const sheetXml = fs.readFileSync(new URL('scripts/native-templates/item_sheet_row.xml', rootDir), 'utf8');
  assert.match(sheetXml, /txt_sheet_badge[\s\S]{0,220}maxLines="1"/);
});

test('Alinhamento de documentação, comentários e arranque #0A0F18 (v2.50.2)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. patch-android.js injeta Broadcast Nórdico #0A0F18 em styles.xml (zero #0A0A0B legado)
  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('#0A0A0B'), false, 'patch-android.js não deve injetar #0A0A0B legado');
  assert.equal(patchSrc.includes('<item name="android:windowBackground">#0E0E10</item>'), true);

  // 2. ARCHITECTURE.md lista todas as 15 classes Java, utils.js, ota-config.js, OLED e teto <= 1.250 linhas
  const arch = fs.readFileSync(new URL('ARCHITECTURE.md', rootDir), 'utf8');
  for (const required of ['PlayerPipHelper.java', 'TvPreviewOverlay.java', 'utils.js', 'ota-config.js', 'OLED', '1.250']) {
    assert.equal(arch.includes(required), true, `ARCHITECTURE.md deve documentar ${required}`);
  }
  assert.equal(arch.includes('< 1.000 linhas cada'), false);

  // 3. README.md documenta OLED, Live Preview Media3 e zapping 0–9
  const readme = fs.readFileSync(new URL('README.md', rootDir), 'utf8');
  for (const required of ['OLED', 'Live Preview Media3', '0–9']) {
    assert.equal(readme.includes(required), true, `README.md deve documentar ${required}`);
  }

  // 4. JSDocs alinhados com a implementação real
  const themesJs = fs.readFileSync(new URL('www/js/core/themes.js', rootDir), 'utf8');
  assert.equal(themesJs.includes('3 modos:'), false);
  assert.equal(themesJs.includes('4 modos:'), true);

  const vcJs = fs.readFileSync(new URL('www/js/ui/virtual-channels.js', rootDir), 'utf8');
  assert.equal(vcJs.includes('76px por linha'), false);
  assert.equal(vcJs.includes('86px por linha'), true);

  const saJs = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  assert.equal(saJs.includes('FOTOGRAFIAS REAIS DE ESTÁDIOS'), false);
  assert.equal(saJs.includes('1 chamada mensal por liga (?dates=YYYYMM)'), false);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('#04060A'), false);
});

test('Card Hero Mobile vertical estilo Netflix (v2.51.0): altura 56dvh, sombreado, 2 CTAs limpos e estrela no canto superior', () => {
  const rootDir = new URL('../', import.meta.url);

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('min-height: 440px;'), true, 'Hero mobile full-bleed deve ter altura equilibrada (>= 440px)');
  assert.equal(hmCss.includes('height: 55dvh;'), true, 'Hero mobile full-bleed deve usar proporção vertical 55dvh');
  assert.equal(hmCss.includes('padding: calc(64px + var(--safe-top)) 16px 24px;'), true, 'Hero mobile full-bleed deve posicionar conteúdo abaixo da barra minimalista');
  assert.equal(hmCss.includes('body:not(.tv-layout) .a1-home-stage'), true, 'Fundo mobile deve incluir brilho ambiente atrás do card');
  assert.equal(hmCss.includes('body:not(.tv-layout) .a1-hero-actions .btn-primary'), true);
  assert.equal(hmCss.includes('@media (min-width: 768px) and (max-height: 620px)'), true, 'Margem negativa de ecrã baixo só deve aplicar a tablets >= 768px');

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('style="align-self:flex-start;"'), false, 'Hero fallback não deve forçar alinhamento inline à esquerda');
});

test('Cabeçalho mobile transparente (v2.52.0): apenas emblema + ícone Perfil no topo, oculta ao scroll e 4 abas na barra inferior', () => {
  const rootDir = new URL('../', import.meta.url);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="btn-mobile-profile"'), true, 'Topo mobile deve conter botão circular de Perfil #btn-mobile-profile');
  assert.equal(html.includes('id="btn-search-toggle"'), false, 'Botão de pesquisa removido do topo mobile');
  assert.equal(html.includes('id="header-search-wrap"'), false, 'Campo de pesquisa removido do topo mobile');
  assert.equal(html.includes('brand-wordmark'), false, 'Topo mobile mostra apenas o emblema sem texto');
  assert.equal(html.includes('id="btn-tv-search"'), true, 'Pesquisa dedicada Android TV mantida intacta');

  const layoutCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(layoutCss.includes('background: transparent !important;'), true);
  assert.equal(layoutCss.includes('body:not(.tv-layout) .glass-header.is-scrolled'), true);
  assert.equal(layoutCss.includes('.mobile-profile-btn'), true);

  const compCss = fs.readFileSync(new URL('www/css/components.css', rootDir), 'utf8');
  assert.equal(compCss.includes('body:not(.tv-layout) #app-nav .nav-tab[data-nav-tab="profile"]'), true, 'Perfil ocultado na barra inferior apenas em mobile (<900px, não-TV)');

  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes("getElementById('btn-mobile-profile')"), true);
  assert.equal(appJs.includes("workspaceHandlers?.onSelectTab?.('profile')"), true);

  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsJs.includes("bindHeroNavScroll(matchesPanelEl, 'games')"), true);
  assert.equal(wsJs.includes("bindHeroNavScroll(viewportEl, 'channels')"), true);
});

test('Início Mobile v2.53.0: logo da liga só no Hero, pílulas glass de atalho, cards grandes Jogos Hoje e sem barra inferior mobile', () => {
  const rootDir = new URL('../', import.meta.url);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="mobile-section-menu"'), true, 'Cabeçalho mobile deve conter menu flutuante de secções');
  assert.equal(html.includes('id="btn-section-switcher"'), true, 'Cabeçalho mobile deve conter pílula minimalista de secção');
  for (const key of ['home', 'games', 'channels', 'cinema', 'series']) {
    assert.equal(html.includes(`data-mobile-shortcut="${key}"`), true, `Falta pílula de atalho ${key}`);
  }

  const compCss = fs.readFileSync(new URL('www/css/components.css', rootDir), 'utf8');
  assert.equal(compCss.includes(`body:not(.tv-layout) #app-nav {
    display: none;
  }`), true, 'Barra inferior #app-nav deve ficar oculta em mobile (<900px, não-TV)');

  const layoutCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(layoutCss.includes('.section-switcher-pill'), true);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('a1-hero-league-logo'), true, 'Card Hero deve exibir logo oficial da liga no canto');
  assert.equal(hmJs.includes('a1-hero-status-pill'), true, 'Card Hero deve exibir pill de estado AO VIVO / horário');
  assert.equal(hmJs.includes('a1-pill-team'), true, 'Cards Jogos Hoje devem exibir nome das equipas sob os emblemas grandes');
  assert.equal(hmJs.includes('resolveMatchLeagueLogo('), true);

  // Confirmar que o logo da liga NÃO é injetado em buildTodayMatchPillHtml
  const todayFnStart = hmJs.indexOf('function buildTodayMatchPillHtml');
  const todayFnEnd = hmJs.indexOf('function computeHomeSignature');
  const todayFnSlice = hmJs.slice(todayFnStart, todayFnEnd);
  assert.equal(todayFnSlice.includes('leagueLogo'), false, 'Logo da liga deve aparecer apenas nos cards Hero');

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes(`width: 42px;
  height: 42px;`), true, 'Emblemas em Jogos Hoje mobile devem ter 42px');
  assert.equal(hmCss.includes(`width: 58px;
  height: 58px;`), true, 'Emblemas no Hero mobile devem ter 58px');

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes("setFilter: (nextFilter = 'all')"), true);
});

test('Cinema Híbrido sem chave do utilizador (v2.54.0): resolução TMDB/Cinemeta, mapeamento Cinemeta, zero bloqueio de setup e botão direto de Addons', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Resolução de token: override do utilizador > token integrado no build > fallback Cinemeta
  assert.equal(resolveEffectiveTmdbToken('user-tok', 'app-tok'), 'user-tok');
  assert.equal(resolveEffectiveTmdbToken('', 'app-tok'), 'app-tok');
  assert.equal(resolveEffectiveTmdbToken('', ''), '');

  const engCinemeta = new CinemaEngine({ tmdbToken: '', rdAddons: [] }, { builtInTmdbToken: '' });
  assert.equal(engCinemeta.hasTmdb(), false);
  assert.equal(engCinemeta.getCatalogSource(), 'cinemeta');

  const engBuiltIn = new CinemaEngine({ tmdbToken: '', rdAddons: [] }, { builtInTmdbToken: 'built-in-tok' });
  assert.equal(engBuiltIn.hasTmdb(), true);
  assert.equal(engBuiltIn.getCatalogSource(), 'tmdb');

  // 2. Validação de IMDb ID e mapeamento Cinemeta (catálogo + detalhes + temporadas/episódios)
  assert.equal(isImdbId('tt1375666'), true);
  assert.equal(isImdbId('27205'), false);

  const item = mapCinemetaItem({
    id: 'tt1375666',
    type: 'movie',
    name: 'Inception',
    releaseInfo: '2010',
    imdbRating: '8.8',
    description: 'Dream heist.'
  });
  assert.equal(item.tmdbId, 'tt1375666');
  assert.equal(item.imdbId, 'tt1375666');
  assert.equal(item.year, '2010');
  assert.equal(item.rating, '8.8');
  assert.equal(item.poster.includes('tt1375666'), true);

  const serDet = mapCinemetaDetails(
    {
      id: 'tt0903747',
      type: 'series',
      name: 'Breaking Bad',
      runtime: '47 min',
      genres: ['Crime', 'Drama'],
      cast: ['Bryan Cranston', 'Aaron Paul'],
      trailers: [{ source: 'HhesaQXLuRY' }],
      videos: [
        { season: 1, episode: 2, title: 'Cat in the Bag' },
        { season: 1, episode: 1, title: 'Pilot' },
        { season: 2, episode: 1, title: 'Seven Thirty-Seven' },
        { season: 0, episode: 1, title: 'Special' }
      ]
    },
    'series',
    'tt0903747'
  );
  assert.equal(serDet.imdbId, 'tt0903747');
  assert.equal(serDet.runtime, 47);
  assert.equal(serDet.seasons.length, 2, 'Temporada 0 (especiais) deve ser filtrada');
  assert.equal(serDet.episodesBySeason[1][0].number, 1, 'Episódios devem ficar ordenados por número');
  assert.equal(serDet.cast[0].name, 'Bryan Cranston');
  assert.equal(serDet.trailerUrl.includes('HhesaQXLuRY'), true);

  // 3. UI Cinema sem ecrã de bloqueio + botão direto de Addons nos detalhes + CI/CD secret VORTA_TMDB_TOKEN
  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('cin-setup-box'), false, 'Ecrã de bloqueio TMDB removido de cinema.js');

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('.cin-setup-box'), false, 'CSS órfão .cin-setup-box removido');

  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('data-cd-action="open-addons"'), true, 'Detalhes devem oferecer atalho direto para Adicionar Addons');

  const ptJs = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptJs.includes('openSubView:'), true, 'profile-tab.js deve suportar abrir sub-ecrã Cinema diretamente');
  assert.equal(ptJs.indexOf('id="pt-rd-addons"') < ptJs.indexOf('id="pt-tmdb-token"'), true, 'Campo de Addons deve aparecer primeiro em Perfil -> Cinema');

  const wf = fs.readFileSync(new URL('.github/workflows/build-apk.yml', rootDir), 'utf8');
  assert.equal(wf.includes('VORTA_TMDB_TOKEN'), true, 'Workflow deve suportar injeção opcional de VORTA_TMDB_TOKEN');
  assert.equal(wf.includes('www/js/core/cinema-config.js'), true);
});

test('Hotfix arranque Workspace (v2.54.1): profilePanelEl declarado antes de bindHeroNavScroll (sem TDZ)', () => {
  const rootDir = new URL('../', import.meta.url);
  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');

  const declIdx = wsJs.indexOf("const profilePanelEl = container.querySelector('#ws-profile-panel');");
  const bindIdx = wsJs.indexOf("bindHeroNavScroll(profilePanelEl, 'profile');");
  assert.equal(declIdx > 0, true, 'profilePanelEl deve ser declarado em workspace.js');
  assert.equal(bindIdx > 0, true, 'bindHeroNavScroll(profilePanelEl) deve existir em workspace.js');
  assert.equal(declIdx < bindIdx, true, 'profilePanelEl tem de ser declarado ANTES de bindHeroNavScroll para evitar ReferenceError TDZ');
  assert.equal(wsJs.includes('if (!panelEl) return;'), true, 'bindHeroNavScroll deve ser seguro para elementos nulos');
});

test('Animações Premium GPU 60fps (v2.55.0): pulso ao vivo, Ken Burns + stagger Hero, transição de painéis, cascata 11 Inicial e fecho animado', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Pulso orgânico Em Direto + fecho animado de sheets
  const themeCss = fs.readFileSync(new URL('www/css/theme.css', rootDir), 'utf8');
  assert.equal(themeCss.includes('@keyframes vortaLivePulse'), false);
  assert.equal(themeCss.includes('@keyframes vortaSheetDown'), true);
  assert.equal(themeCss.includes('.modal-scrim.is-closing'), true);

  // 2. Hero Ken Burns + Stagger + Live Score Flash
  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('@keyframes vortaHeroKenBurns'), true);
  assert.equal(hmCss.includes('@keyframes vortaHeroStagger'), true);
  assert.equal(hmCss.includes('@keyframes vortaScoreFlash'), true);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes("'is-active-slide'"), true);
  assert.equal(hmJs.includes("'is-score-updated'"), true);

  // 3. Transição fluida entre painéis + feedback táctil
  const scCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(scCss.includes('@keyframes vortaPanelIn'), true);

  // 4. Cascata 11 Inicial + barras de estatísticas + acordeão competições
  const mpvCss = fs.readFileSync(new URL('www/css/match-pitch-videos.css', rootDir), 'utf8');
  assert.equal(mpvCss.includes('@keyframes vortaPitchPop'), true);

  const mcCss = fs.readFileSync(new URL('www/css/match-center.css', rootDir), 'utf8');
  assert.equal(mcCss.includes('@keyframes vortaStatGrow'), true);
  assert.equal(mcCss.includes('@keyframes mcOverlayOut'), true);

  const mtCss = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(mtCss.includes('@keyframes vortaCompRowsIn'), true);

  // 5. Cinema Ken Burns, hover poster e fecho animado nos overlays
  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('@keyframes cinHeroKenBurns'), true);
  assert.equal(cinCss.includes('@keyframes cinOverlayOut'), true);

  const mdJs = fs.readFileSync(new URL('www/js/ui/views/match-detail.js', rootDir), 'utf8');
  assert.equal(mdJs.includes('function finishClose()'), true);
  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('function finishClose()'), true);
});

test('Cards de canais limpos sem badge Em direto nem animação pulsante (v2.55.1)', () => {
  const rootDir = new URL('../', import.meta.url);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('a1-live-badge'), false, 'home.js não deve renderizar badge AO VIVO nos cards de canais');

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('.a1-live-badge'), false, 'home.css não deve manter regra órfã .a1-live-badge');

  const cpJs = fs.readFileSync(new URL('www/js/ui/views/channels-panel.js', rootDir), 'utf8');
  assert.equal(cpJs.includes('tv-epg-live-pill'), false, 'channels-panel.js não deve renderizar pílula EM DIRETO no preview de canal');
  assert.equal(cpJs.includes('<span class="meta-live"><span class="live-dot"></span>Em direto</span>'), false, 'channels-panel.js não deve renderizar Em direto no card móvel');

  const chCss = fs.readFileSync(new URL('www/css/channels.css', rootDir), 'utf8');
  assert.equal(chCss.includes('.tv-epg-live-pill'), false, 'channels.css não deve manter regra órfã .tv-epg-live-pill');

  const themeCss = fs.readFileSync(new URL('www/css/theme.css', rootDir), 'utf8');
  assert.equal(themeCss.includes('vortaLivePulse'), false, 'Animação pulsante do indicador ao vivo removida de theme.css');
});

test('Integridade ESM e regressão npm test (v2.55.2): export de topo em sports-artwork.js e separação de remove(hidden)', () => {
  const rootDir = new URL('../', import.meta.url);

  const saJs = fs.readFileSync(new URL('www/js/providers/sports-artwork.js', rootDir), 'utf8');
  const assignPos = saJs.indexOf('export function assignUniqueFormationPlaces(');
  const normPos = saJs.indexOf('export function normalizeMatchSummary(');
  assert.equal(assignPos > 0 && normPos > assignPos, true, 'assignUniqueFormationPlaces deve estar declarado no escopo de topo antes de normalizeMatchSummary');

  const mdJs = fs.readFileSync(new URL('www/js/ui/views/match-detail.js', rootDir), 'utf8');
  assert.equal(mdJs.includes("overlayEl.classList.remove('hidden');"), true);
});

test('Script nativo patch-android.js em formato ES Module nativo (v2.55.3)', () => {
  const rootDir = new URL('../', import.meta.url);
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', rootDir), 'utf8'));
  assert.equal(pkg.type, 'module', 'package.json deve declarar explicitamente "type": "module"');

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('require('), false, 'scripts/patch-android.js não deve usar CommonJS require()');
  assert.equal(patchSrc.includes('fileURLToPath(import.meta.url)'), true, 'scripts/patch-android.js deve resolver __dirname via import.meta.url');
});

test('Hero full-bleed ampliado na aba Cinema (v2.56.0): proporção vertical 58dvh mobile, 74dvh tablet, 80dvh TV/desktop e fallback backdrop -> poster', () => {
  const rootDir = new URL('../', import.meta.url);

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('min-height: 480px;'), true, 'Hero mobile Cinema full-bleed deve ter altura vertical ampliada (>= 480px)');
  assert.equal(cinCss.includes('height: 60dvh;'), true, 'Hero mobile Cinema full-bleed deve ocupar 60dvh até ao topo');
  assert.equal(cinCss.includes('min-height: 74dvh;'), true, 'Hero tablet Cinema deve ocupar 74dvh em full-bleed');
  assert.equal(cinCss.includes('min-height: 80dvh;'), true, 'Hero TV/desktop Cinema deve ocupar 80dvh em full-bleed');
  assert.equal(cinCss.includes('var(--bg) 0%'), true, 'Vinheta inferior deve fundir-se suavemente em var(--bg)');

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('data-img-fallback="cascade"'), true, 'Hero Cinema deve usar fallback em cascata backdrop -> poster');
});

test('Transição GPU FLIP fluida ao trocar de jogo no Hero (v2.56.1): translate3d compositado, is-sliding, cache lastSyncedIdx e zero filter contínuo', () => {
  const rootDir = new URL('../', import.meta.url);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes("'is-sliding'"), true, 'home.js deve aplicar classe GPU .is-sliding na transição FLIP');
  assert.equal(hmJs.includes('translate3d('), true, 'Transição entre jogos deve usar translate3d compositado na GPU');
  assert.equal(hmJs.includes('st.lastSyncedIdx === activeIdx'), true, 'syncHeroActiveIndicators deve evitar recálculos redundantes');
  assert.equal(hmJs.includes("behavior: 'smooth'"), false, 'Hero não deve depender de scrollTo smooth na thread principal');

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('.fb-hero-slide.is-sliding'), true);
  assert.equal(hmCss.includes('will-change: transform, opacity;'), true);
  assert.equal(hmCss.includes('filter: saturate('), false, 'Imagem do estádio não deve re-rasterizar filter CSS a cada frame');
});

test('Cinema v2.57.0: poster mais comprido (2 / 3.25), Hero 64dvh, sem barra de filtros duplicada e atalho Minha Lista no topo', () => {
  const rootDir = new URL('../', import.meta.url);

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('data-cin-filter'), false, 'Barra inferior segmentada duplicada deve ser removida de cinema.js');
  assert.equal(cinJs.includes('heroDedupKey'), true, 'Item em destaque no Hero não deve duplicar no início da primeira fila');

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('aspect-ratio: 2 / 3.1;'), true, 'Posters de Cinema devem manter proporção vertical elegante (2 / 3.1)');
  assert.equal(cinCss.includes('bottom: 8px;'), true, 'Badges dos posters devem ficar na base sem tapar rostos');
});

test('Início Mobile v2.58.0: sem hora/liga duplicada no Hero, título dinâmico Jogos Hoje / Próximos Jogos, ícone info e cards visíveis acima da dobra', () => {
  const rootDir = new URL('../', import.meta.url);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('`${tInfo.label} · ${kickoffTime}`'), false, 'Hero não deve duplicar a hora já incluída em tInfo.label');
  assert.equal(hmJs.includes('Próximos Jogos'), true, 'Faixa inferior deve alternar para Próximos Jogos quando não há jogos hoje');
  assert.equal(hmJs.includes('formatShortMatchDay('), true, 'Cards de jogos futuros devem mostrar o dia abreviado');
  assert.equal(hmJs.includes('${INFO_SVG}<span>Centro de jogo</span>'), true, 'Botão Centro de jogo deve usar ícone de informação em vez de +');

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('height: 55dvh;'), true);

  const lyCss = fs.readFileSync(new URL('www/css/layout.css', rootDir), 'utf8');
  assert.equal(lyCss.includes('padding: 0 16px;'), true, 'Pílula superior de secção deve usar padding 16px na escala 4-pt');
});

test('Topo do card Hero mobile sem sobreposição (v2.58.1): pílula superior direita limitada a 62% e etiqueta compacta preserva logotipo e nome da liga', () => {
  const rootDir = new URL('../', import.meta.url);

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('max-width: 62%;'), true, '.a1-hero-top-right deve limitar largura máxima em mobile para não invadir o logotipo da liga');
  assert.equal(hmCss.includes('padding: 0 8px;'), true, '.a1-hero-status-pill deve usar padding compacto 8px');

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('function formatHeroStatusLabel('), true, 'home.js deve formatar etiqueta compacta para a pílula superior direita');
});

test('Limpeza Proxy HTTP/SOCKS5 e UX VPN ativa após importação .conf (v2.59.0)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. normalizeNetworkConfig apenas devolve campos WireGuard (sem proxy*)
  const norm = normalizeNetworkConfig({
    wgConfig: '[Interface]\nPrivateKey = abc',
    wgFileName: 'proton-pt.conf',
    wgAppOnly: false,
    proxyMode: 'socks5',
    proxyHost: '127.0.0.1',
    proxyPort: 1080
  });
  assert.deepEqual(Object.keys(norm).sort(), ['wgAppOnly', 'wgConfig', 'wgFileName']);
  assert.equal(norm.wgFileName, 'proton-pt.conf');
  assert.equal(norm.wgAppOnly, false);

  // 2. Zero referências a Proxy em network.js, VortaHttpClient.java, NativePlayerPlugin.java, db.js, workspace e profile-tab.js
  const netSrc = fs.readFileSync(new URL('www/js/core/network.js', rootDir), 'utf8');
  assert.equal(netSrc.includes('applyNativeProxy'), false);
  assert.equal(netSrc.includes('proxyMode'), false);

  const clientSrc = fs.readFileSync(new URL('scripts/native-templates/VortaHttpClient.java', rootDir), 'utf8');
  assert.equal(clientSrc.includes('ProxyConfig'), false);
  assert.equal(clientSrc.includes('configureProxy'), false);
  assert.equal(clientSrc.includes('Proxy.Type'), false);

  const nppSrc = fs.readFileSync(new URL('scripts/native-templates/NativePlayerPlugin.java', rootDir), 'utf8');
  assert.equal(nppSrc.includes('setProxyConfig'), false);
  assert.equal(nppSrc.includes('proxyActive'), false);

  const dbSrc = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.equal(dbSrc.includes('proxyPass'), false);

  // 3. Definições VPN sem opção Proxy + cartão ativo que esconde dropzone/conteúdo .conf e permite alterar ficheiro
  const ptSrc = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptSrc.includes('VPN e Proxy'), false);
  assert.equal(ptSrc.includes('pt-proxy-form'), false);
  assert.equal(ptSrc.includes('SOCKS5'), false);
  assert.equal(ptSrc.includes('pt-wg-active-card'), true, 'Quando .conf importado, deve renderizar cartão de estado ativo');
  assert.equal(ptSrc.includes('Alterar ficheiro .conf'), true, 'Cartão ativo deve permitir alterar por outro ficheiro .conf');
  assert.equal(ptSrc.includes('const wgConfigBlockHtml = hasWgConf'), true, 'Dropzone e conteúdo .conf devem desaparecer quando já existe ficheiro importado');
});

test('Barra superior de atalhos limpa sem Favoritos/Minha Lista e oculta no Perfil (v2.59.1)', () => {
  const rootDir = new URL('../', import.meta.url);

  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('data-mobile-shortcut="favorites"'), false, 'Favoritos não deve aparecer na barra superior de pills');
  assert.equal(html.includes('data-mobile-shortcut="watchlist"'), false, 'Minha Lista não deve aparecer na barra superior de pills');
  for (const key of ['home', 'games', 'channels', 'cinema', 'series']) {
    assert.equal(html.includes(`data-mobile-shortcut="${key}"`), true, `Pílula ${key} deve permanecer ativa`);
  }

  const appSrc = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appSrc.includes("btnSectionSwitcher?.classList.toggle('hidden', tab === 'profile');"), true, 'Pílula de secção deve ocultar ao abrir o Perfil');

  const scCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(scCss.includes('body.in-profile-tab #mobile-section-menu'), true, 'CSS deve garantir ocultação do seletor de secção no Perfil');
});

test('Cinema & Séries v2.59.2: Hero distinto por tipo (filme vs série) e fundo visível com fallback no detalhe do título', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. resolveCinemaHeroItem escolhe sempre filme em Cinema/Filmes e série em Séries
  const mockCatalog = {
    hero: [
      { type: 'movie', tmdbId: 'tt100', title: 'Filme A', backdrop: 'https://img/f1.jpg', poster: 'https://img/fp1.jpg' },
      { type: 'series', tmdbId: 'tt200', title: 'Série B', backdrop: 'https://img/s1.jpg', poster: 'https://img/sp1.jpg' }
    ],
    rows: [
      { id: 'm', title: 'Filmes', items: [{ type: 'movie', tmdbId: 'tt101', title: 'Filme C', poster: 'https://img/fp2.jpg' }] },
      { id: 's', title: 'Séries', items: [{ type: 'series', tmdbId: 'tt201', title: 'Série D', poster: 'https://img/sp2.jpg' }] }
    ]
  };
  assert.equal(resolveCinemaHeroItem(mockCatalog, 'all').type, 'movie');
  assert.equal(resolveCinemaHeroItem(mockCatalog, 'movie').type, 'movie');
  assert.equal(resolveCinemaHeroItem(mockCatalog, 'series').type, 'series');
  assert.equal(resolveCinemaHeroItem(mockCatalog, 'series').tmdbId, 'tt200');
  // Fallback para rows quando hero não contém séries
  const movieOnlyHero = { ...mockCatalog, hero: [mockCatalog.hero[0]] };
  assert.equal(resolveCinemaHeroItem(movieOnlyHero, 'series').tmdbId, 'tt201');

  // 2. cinema-detail.js usa cascade backdrop -> poster e preserva artwork de baseItem
  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('details?.backdrop || baseItem?.backdrop'), true);
  assert.equal(cdJs.includes('data-img-fallback="cascade"'), true);

  // 3. cinema.css garante fundo do detalhe claramente visível (sem opacity: 0.14 nem vinheta 0.72)
  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('opacity: 0.14;'), false);
  assert.equal(cinCss.includes('opacity: 0.56;'), true);
});

test('Cinema & Séries v2.60.0: Hero abaixo das pills superiores, carrossel com indicador micro-pill compacto e separação Cinema (Filmes) vs Séries', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. CSS desloca o Hero abaixo das pills superiores em mobile e usa indicador micro-pill compacto (4px altura)
  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('padding-top: 0;'), true, 'Hero mobile Cinema deve estender-se em full-bleed atrás da pill minimalista');
  assert.equal(cinCss.includes('.cin-hero-dots'), true, 'Carrossel do Hero Cinema deve ter contentor de indicadores');
  assert.match(cinCss, /\.cin-hero-dot\s*\{[^}]*width:\s*6px;\s*height:\s*4px;/);
  assert.match(cinCss, /\.cin-hero-dot\.active\s*\{[^}]*width:\s*18px;/);

  // 2. resolveCinemaHeroItems devolve múltiplos slides dedicados ao tipo ativo
  const sampleCatalog = {
    hero: [
      { type: 'movie', tmdbId: 'tt1', title: 'Filme 1', backdrop: 'https://img/m1.jpg', rating: '8.2' },
      { type: 'series', tmdbId: 'tt2', title: 'Série 1', backdrop: 'https://img/s1.jpg', rating: '8.6' },
      { type: 'movie', tmdbId: 'tt3', title: 'Filme 2', backdrop: 'https://img/m2.jpg', rating: '7.9' },
      { type: 'series', tmdbId: 'tt4', title: 'Série 2', backdrop: 'https://img/s2.jpg', rating: '8.4' }
    ],
    rows: []
  };
  const movieSlides = resolveCinemaHeroItems(sampleCatalog, 'movie', null, 5);
  assert.equal(movieSlides.length, 2);
  assert.equal(movieSlides.every((s) => s.type === 'movie'), true);

  const seriesSlides = resolveCinemaHeroItems(sampleCatalog, 'series', null, 5);
  assert.equal(seriesSlides.length, 2);
  assert.equal(seriesSlides.every((s) => s.type === 'series'), true);

  // 3. Pílula mobile Cinema filtra por 'movie' e Séries filtra por 'series'
  const wsSrc = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsSrc.includes("cinemaCtrl.setFilter('movie');"), true);
  assert.equal(wsSrc.includes("cinemaCtrl.setFilter('series');"), true);
});

test('Uniformidade micro-pill no Hero do Início e altura vertical ampliada no Hero Cinema/Séries (v2.60.1)', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Hero do Início usa a mesma micro-pill do Cinema (6px -> 18px ativa, altura 4px, gap 4px)
  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.match(hmCss, /\.hero-dot\s*\{[^}]*width:\s*6px;\s*height:\s*4px;/);
  assert.match(hmCss, /\.hero-dot\.active\s*\{[^}]*width:\s*18px;/);
  assert.equal(hmCss.includes('min-width: 44px;'), false, 'Pontos grandes de 44px substituídos pela micro-pill');

  // 2. Hero de Cinema e Séries tem altura vertical ampliada (460px / 54dvh / 540px)
  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('min-height: 480px;'), true);
  assert.equal(cinCss.includes('height: 60dvh;'), true);
  assert.equal(cinCss.includes('max-height: 600px;'), true);
});

test('VORTA v3.0.0 Broadcast Glass & Fluid Motion: frosted glass, sliding pill, parallax, shared-element FLIP, ambient glow e shimmer skeletons', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. index.html carrega css/motion.css no topo da cascata visual
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('href="css/motion.css"'), true);

  // 2. motion.css implementa vidro fosco real, sliding indicator, shimmer, FLIP ghost, sheen e respeita reduced-motion
  const motionCss = fs.readFileSync(new URL('www/css/motion.css', rootDir), 'utf8');
  assert.equal(motionCss.includes('backdrop-filter: blur(18px) saturate(165%);'), true);
  assert.equal(motionCss.includes('.vorta-pill-indicator'), true);
  assert.equal(motionCss.includes('.vorta-flip-ghost'), true);
  assert.equal(motionCss.includes('@keyframes vortaSheenSweep'), false);
  assert.equal(motionCss.includes('@keyframes vortaShimmer'), true);
  assert.equal(motionCss.includes('@keyframes vortaSpringPop'), true);
  assert.equal(motionCss.includes('prefers-reduced-motion: reduce'), true);

  // 3. pickCinemaAmbientGlow devolve rgba determinístico válido para cada título
  const g1 = pickCinemaAmbientGlow({ tmdbId: 'tt15239678', title: 'Dune: Part Two' });
  const g2 = pickCinemaAmbientGlow({ tmdbId: 'tt15239678', title: 'Dune: Part Two' });
  assert.equal(g1, g2);
  assert.match(g1, /^rgba\(\d+,\s*\d+,\s*\d+,\s*0\.\d+\)$/);

  // 4. Integração em app.js, workspace.js, cinema.js, cinema-detail.js e match-detail.js
  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes('syncPillIndicator('), true);

  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsJs.includes('bindHeroParallax('), true);
  assert.equal(wsJs.includes('triggerTabReveal('), true);

  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('cin-skel-hero vorta-shimmer'), true);
  assert.equal(cinJs.includes('applyCinemaAmbientGlow('), true);

  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('animateSharedElementToOverlay('), true);

  const mdJs = fs.readFileSync(new URL('www/js/ui/views/match-detail.js', rootDir), 'utf8');
  assert.equal(mdJs.includes('animateSharedElementToOverlay('), true);
});

test('Hotfix v3.0.1: todos os símbolos de motion.js chamados em home.js, match-detail.js, cinema.js, cinema-detail.js, workspace.js e app.js têm import explícito válido', () => {
  const rootDir = new URL('../', import.meta.url);

  const expectedImports = [
    ['www/js/app.js', './ui/motion.js', ['syncPillIndicator']],
    ['www/js/ui/views/workspace.js', '../motion.js', ['bindHeroParallax', 'triggerSpringPop', 'triggerTabReveal']],
    ['www/js/ui/views/home.js', '../motion.js', ['observeScrollReveals', 'triggerSpringPop']],
    ['www/js/ui/views/match-detail.js', '../motion.js', ['animateSharedElementToOverlay']],
    ['www/js/ui/views/cinema.js', '../motion.js', ['applyCinemaAmbientGlow', 'observeScrollReveals', 'triggerSpringPop']],
    ['www/js/ui/views/cinema-detail.js', '../motion.js', ['animateSharedElementToOverlay', 'triggerSpringPop']]
  ];

  for (const [relPath, modPath, symbols] of expectedImports) {
    const src = fs.readFileSync(new URL(relPath, rootDir), 'utf8');
    const escapedMod = modPath.replace(/\./g, '\\.');
    const importMatch = src.match(new RegExp(`import\\s*\\{([^}]+)\\}\\s*from\\s*['"]${escapedMod}['"]`));
    assert.ok(importMatch, `Falta import de ${modPath} em ${relPath}`);
    const importedNames = importMatch[1].split(',').map((s) => s.trim());
    for (const sym of symbols) {
      assert.equal(importedNames.includes(sym), true, `${relPath} deve importar ${sym} de ${modPath}`);
    }
  }
});

test('Iconografia Reicon offline unificada (v3.1.0): sprite Outline/Filled, stroke 1.5px, renderIcon(), swap ativo e scripts/sync-reicon.js', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. renderIcon() gera <svg class="icon"><use href="#..."/></svg> com sanitização
  assert.equal(renderIcon('i-play'), '<svg class="icon" aria-hidden="true"><use href="#i-play"/></svg>');
  assert.equal(renderIcon('i-star-filled', 'icon icon-sm'), '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-star-filled"/></svg>');

  // 2. Sprite em www/index.html contém marcadores Reicon e pares Outline + Filled para tabs e estados
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('<!-- REICON_SPRITE:START -->'), true);
  assert.equal(html.includes('<!-- REICON_SPRITE:END -->'), true);
  for (const id of [
    'i-home', 'i-home-filled',
    'i-jogos', 'i-jogos-filled',
    'i-cinema', 'i-cinema-filled',
    'i-channels', 'i-channels-filled',
    'i-perfil', 'i-perfil-filled',
    'i-star', 'i-star-filled',
    'i-bookmark', 'i-bookmark-filled',
    'i-clock', 'i-filter', 'i-tune', 'i-chev-up', 'i-trophy', 'i-shield'
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `Sprite Reicon deve conter símbolo ${id}`);
  }

  // 3. base.css adota o padrão Reicon stroke-width: 1.5
  const baseCss = fs.readFileSync(new URL('www/css/base.css', rootDir), 'utf8');
  assert.equal(baseCss.includes('stroke-width: 1.5;'), true);

  // 4. app.js alterna automaticamente Outline <-> Filled nos separadores ativos e botão Perfil
  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes('syncIconWeight('), true);
  assert.equal(appJs.includes('`${base}-filled`'), true);

  // 5. SVGs duplicados eliminados das vistas (centralizados no sprite via utils.js)
  for (const rel of [
    'www/js/ui/views/home.js',
    'www/js/ui/views/cinema.js',
    'www/js/ui/views/matches.js',
    'www/js/ui/views/onboarding.js',
    'www/js/ui/views/workspace.js'
  ]) {
    const src = fs.readFileSync(new URL(rel, rootDir), 'utf8');
    assert.equal(src.includes('const STAR_FILLED_SVG'), false, `SVG inline duplicado em ${rel}`);
    assert.equal(src.includes('const PLUS_SVG = `<svg'), false, `SVG inline duplicado em ${rel}`);
    assert.equal(src.includes('const TUNE_SVG = `<svg'), false, `SVG inline duplicado em ${rel}`);
    assert.equal(src.includes('const CLOCK_SVG = `<svg'), false, `SVG inline duplicado em ${rel}`);
    assert.equal(src.includes('const TROPHY_SVG = `<svg'), false, `SVG inline duplicado em ${rel}`);
  }

  // 6. Script scripts/sync-reicon.js e npm script icons:sync configurados
  const syncSrc = fs.readFileSync(new URL('scripts/sync-reicon.js', rootDir), 'utf8');
  assert.equal(syncSrc.includes('iconFn.toSvg('), true);
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', rootDir), 'utf8'));
  assert.equal(pkg.scripts['icons:sync'], 'node scripts/sync-reicon.js');
});

test('Fase 1 Redesign Visual (v3.2.0): paleta Carvão (#0e0e10) & Âmbar (#f59e0b), cabeçalho minimalista Secção+Pesquisa, Heroes full-bleed e Continuar a Ver 16:9', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Tokens Carvão & Âmbar
  const tok = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tok.includes('--bg: #0e0e10;'), true);
  assert.equal(tok.includes('--surface: #17171a;'), true);
  assert.equal(tok.includes('--accent: #f59e0b;'), true);
  assert.equal(tok.includes('--accent-rgb: 245, 158, 11;'), true);

  // 2. Cabeçalho minimalista 1 linha: pílula Secção ⌄ + botão Pesquisa circular + menu flutuante
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="btn-section-switcher"'), true);
  assert.equal(html.includes('id="btn-mobile-search"'), true);
  assert.equal(html.includes('id="mobile-section-menu"'), true);
  assert.equal(html.includes('id="i-chev-down"'), true);

  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes('function setSectionMenuOpen('), true);
  assert.equal(appJs.includes('isSectionMenuOpen()'), true);

  // 3. Cinema Hero full-bleed minimalista + fila Continuar a Ver em 16:9
  const cinJs = fs.readFileSync(new URL('www/js/ui/views/cinema.js', rootDir), 'utf8');
  assert.equal(cinJs.includes('function renderContinueCard('), true);
  assert.equal(cinJs.includes('cin-continue-track'), true);
  assert.equal(cinJs.includes('cin-hero-play-btn'), true);

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('aspect-ratio: 16 / 9;'), true);
  assert.equal(cinCss.includes('text-transform: uppercase;'), true);

  // 4. Home Hero full-bleed + botão circular secundário Centro de jogo
  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('a1-hero-circle-btn'), true);

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('height: 55dvh;'), true);
});

test('Fase 2 Redesign Visual (v3.3.0): Jogos simétrico com contraste vencedor/vencido, Canais plano com EPG 3 níveis e Perfil em cartões agrupados', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Jogos: getScoreOutcomeClasses destaca vencedor e atenua vencido/empate + cabeçalho compacto com calendário
  assert.deepEqual(getScoreOutcomeClasses({ home: '4', away: '0' }), { home: ' is-winner', away: ' is-muted' });
  assert.deepEqual(getScoreOutcomeClasses({ home: '0', away: '2' }), { home: ' is-muted', away: ' is-winner' });
  assert.deepEqual(getScoreOutcomeClasses({ home: '2', away: '2' }), { home: ' is-muted', away: ' is-muted' });

  const mtJs = fs.readFileSync(new URL('www/js/ui/views/matches.js', rootDir), 'utf8');
  assert.equal(mtJs.includes('matches-cal-badge'), true);
  assert.equal(mtJs.includes('data-matches-action="toggle-cal"'), true);
  const mtCss = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(mtCss.includes('border-top: 1px dotted var(--line-strong);'), true);
  assert.equal(mtCss.includes('.mr-team.is-muted .mr-name'), true);

  // 2. Canais: sub-barra dedicada de categoria + lista plana com squircle 48x48 e EPG em 3 níveis
  const cpJs = fs.readFileSync(new URL('www/js/ui/views/channels-panel.js', rootDir), 'utf8');
  assert.equal(cpJs.includes('ch-now-line'), true);
  assert.equal(cpJs.includes('ch-next-line'), true);
  assert.equal(cpJs.includes('ch-play-caret'), true);
  const chCss = fs.readFileSync(new URL('www/css/channels.css', rootDir), 'utf8');
  assert.equal(chCss.includes('.mch-cat-bar'), true);
  assert.equal(chCss.includes('width: 48px;'), true);

  // 3. Perfil: folha limpa com botões X e ..., avatar squircle centrado e cartões agrupados pontilhados
  const ptJs = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptJs.includes('id="pt-close-btn"'), true);
  assert.equal(ptJs.includes('id="pt-more-btn"'), true);
  assert.equal(ptJs.includes('profile-squircle-avatar'), true);
  assert.equal(ptJs.includes('profile-group-card'), true);
  const scCss = fs.readFileSync(new URL('www/css/screens.css', rootDir), 'utf8');
  assert.equal(scCss.includes('border-top: 1px dotted var(--line-strong);'), true);
});

test('Fase 3 Redesign Visual (v3.4.0): Detalhe Cinema/Séries com botão X circular, 3 micro-pílulas, ações circulares, progresso âmbar e episódios verticais 16:9', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. formatCinemaRemainingText calcula tempo restante em minutos ou percentagem
  assert.equal(formatCinemaRemainingText({ positionMs: 18 * 60000, durationMs: 34 * 60000 }), 'Faltam 16 min');
  assert.equal(formatCinemaRemainingText({ progressPct: 45 }), '45% visto');
  assert.equal(formatCinemaRemainingText(null), '');

  // 2. cinema-detail.js inclui botão X flutuante, micro-pílulas, 3 botões circulares (+ / coração / visto), barra de progresso e cartões verticais 16:9
  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('id="cd-close-btn"'), true);
  assert.equal(cdJs.includes('cin-meta-pill'), true);
  assert.equal(cdJs.includes('id="cd-fav-btn"'), true);
  assert.equal(cdJs.includes('id="cd-watched-btn"'), true);
  assert.equal(cdJs.includes('id="cd-progress-wrap"'), true);
  assert.equal(cdJs.includes('class="cin-ep-card'), true);
  assert.equal(cdJs.includes('class="cin-ep-thumb"'), true);

  // 3. db.js exporta toggleCinemaFavorite e toggleCinemaWatched
  const dbJs = fs.readFileSync(new URL('www/js/core/db.js', rootDir), 'utf8');
  assert.equal(dbJs.includes('export async function toggleCinemaFavorite('), true);
  assert.equal(dbJs.includes('export async function toggleCinemaWatched('), true);

  // 4. Sprite Reicon tem calendar, heart e check-circle (Outline + Filled)
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  for (const id of ['i-calendar', 'i-heart', 'i-heart-filled', 'i-check-circle', 'i-check-circle-filled']) {
    assert.equal(html.includes(`id="${id}"`), true, `Sprite Reicon deve conter ${id}`);
  }
});

test('Fase 4 Redesign Visual (v3.5.0): Player Nativo & Web em vidro fosco carvão/âmbar, VortaAudioDelayProcessor, scrubbing preview e tempo restante', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. VortaAudioDelayProcessor (BaseAudioProcessor + DefaultAudioSink.Builder) registado em patch-android.js e usado em ExoPlayerActivity
  const delayJava = fs.readFileSync(new URL('scripts/native-templates/VortaAudioDelayProcessor.java', rootDir), 'utf8');
  assert.equal(delayJava.includes('extends BaseAudioProcessor'), true);
  assert.equal(delayJava.includes('setAudioProcessors('), true);
  assert.equal(delayJava.includes('stepDelayMs('), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes("'VortaAudioDelayProcessor.java'"), true);
  assert.equal(patchSrc.includes("'vorta_sheet_row_active_bg.xml'"), true);
  assert.equal(patchSrc.includes("'vorta_scrub_card_bg.xml'"), true);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  assert.equal(exoSrc.includes('VortaAudioDelayProcessor.createRenderersFactory('), true);
  assert.equal(exoSrc.includes('ui.showScrubPreview('), true);
  assert.equal(exoSrc.includes('ui.bindAudioDelayControls('), true);

  // 2. Layout nativo com cartão flutuante de scrubbing, tempo restante, barra branca 6dp e stepper de atraso de áudio
  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.equal(exoXml.includes('id="@+id/exo_scrub_preview"'), true);
  assert.equal(exoXml.includes('id="@+id/txt_exo_time_rem"'), true);
  assert.equal(exoXml.includes('id="@+id/exo_audio_delay_box"'), true);
  assert.equal(exoXml.includes('id="@+id/btn_audio_delay_minus"'), true);
  assert.equal(exoXml.includes('id="@+id/btn_audio_delay_plus"'), true);

  const seekXml = fs.readFileSync(new URL('scripts/native-templates/vorta_seekbar_progress.xml', rootDir), 'utf8');
  assert.equal(seekXml.includes('android:height="6dp"'), true);
  assert.equal(seekXml.includes('#FFFFFFFF'), true);

  // 3. Paridade Web Player em index.html, player.css e player-overlay.js
  const html = fs.readFileSync(new URL('www/index.html', rootDir), 'utf8');
  assert.equal(html.includes('id="osd-scrub-preview"'), true);
  assert.equal(html.includes('id="osd-time-rem"'), true);
  assert.equal(html.includes('id="btn-web-delay-minus"'), true);

  const plCss = fs.readFileSync(new URL('www/css/player.css', rootDir), 'utf8');
  assert.equal(plCss.includes('.osd-scrub-preview'), true);
  assert.equal(plCss.includes('.player-overlay.is-vod .epg-track'), true);

  const poJs = fs.readFileSync(new URL('www/js/ui/player-overlay.js', rootDir), 'utf8');
  assert.equal(poJs.includes('webAudioDelayMs'), true);
  assert.equal(poJs.includes('osd-scrub-preview'), true);
});

test('Hotfix tela preta v3.5.1: PlayerOverlay nunca acede a this.els antes de o inicializar, bootstrap() protege arranque e exo_sheet_list usa wrap_content', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Construtor de PlayerOverlay não referencia this.els antes de "this.els = {"
  const poJs = fs.readFileSync(new URL('www/js/ui/player-overlay.js', rootDir), 'utf8');
  const ctorStart = poJs.indexOf('constructor(ctx)');
  const elsAssign = poJs.indexOf('this.els = {', ctorStart);
  assert.equal(ctorStart >= 0 && elsAssign > ctorStart, true);
  assert.equal(poJs.slice(ctorStart, elsAssign).includes('this.els'), false, 'PlayerOverlay não deve aceder a this.els antes da sua inicialização');

  // 2. playIndex() limpa is-vod, timeRem e scrubPreview ao voltar para canal em direto
  const playIdxStart = poJs.indexOf('playIndex(index)');
  assert.equal(poJs.slice(playIdxStart, playIdxStart + 500).includes("this.els.overlay.classList.remove('is-vod')"), true);

  // 3. bootstrap() em app.js tem proteção fatal contra erros síncronos no arranque
  const appJs = fs.readFileSync(new URL('www/js/app.js', rootDir), 'utf8');
  assert.equal(appJs.includes('Erro ao iniciar VORTA:'), true);

  // 4. exo_sheet_list usa wrap_content dentro de exo_sheet_card (nunca 0dp + weight=1 em wrap_content)
  const exoXml = fs.readFileSync(new URL('scripts/native-templates/activity_exo_player.xml', rootDir), 'utf8');
  assert.match(exoXml, /exo_sheet_list[\s\S]{0,140}android:layout_height="wrap_content"/);
});

test('Polimento Página Inicial v3.5.2: edge-to-edge real na barra de estado, Hero sem dupla barra superior, scrollbars ocultas, Próximos Jogos 252px e Continuar a Ver compacto', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Edge-to-edge real em MainActivity.java e styles.xml (patch-android.js)
  const maSrc = fs.readFileSync(new URL('scripts/native-templates/MainActivity.java', rootDir), 'utf8');
  assert.equal(maSrc.includes('clearEdgeToEdgePadding('), true);
  assert.equal(maSrc.includes('ViewCompat.requestApplyInsets(contentView);'), true);
  assert.equal(maSrc.includes('LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS'), true);

  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('<item name="android:statusBarColor">@android:color/transparent</item>'), true);
  assert.equal(patchSrc.includes('windowLayoutInDisplayCutoutMode'), true);

  // 2. Hero mobile sem dupla barra superior (.a1-hero-card-top removida -> .a1-hero-meta-bar integrada e estrela 48px nas ações)
  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('a1-hero-card-top'), false);
  assert.equal(hmJs.includes('a1-hero-meta-bar'), true);
  assert.equal(hmJs.includes('a1-ch-fav-mark'), true);
  assert.equal(hmJs.includes('a1-ch-title'), true);

  // 3. Scrollbars horizontais ocultas, Próximos Jogos 252px sem corte, Continuar a Ver 188x104
  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('.home-rail-track, .a1-today-track { scrollbar-width: none; }'), true);
  assert.equal(hmCss.includes('min-width: 252px;'), true);
  assert.equal(hmCss.includes('width: 188px;'), true);
  assert.equal(hmCss.includes('height: 104px;'), true);
});

test('UI Slop Audit & Standardization (v3.6.0): copy limpa, zero cores navy/cyan legadas, zero layout shift de font-weight, alvos >= 44px, estado no URL e limpeza de CSS morto', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. Zero cores navy/cyan/slate legadas em qualquer folha CSS
  const cssDir = new URL('www/css/', rootDir);
  for (const fn of fs.readdirSync(cssDir)) {
    if (!fn.endsWith('.css') || fn === 'tokens.css') continue;
    const css = fs.readFileSync(new URL(fn, cssDir), 'utf8');
    assert.equal(css.includes('rgba(110, 198, 240'), false, `${fn} ainda contém ciano legado`);
    assert.equal(css.includes('#0a0f18'), false, `${fn} ainda contém navy legado #0a0f18`);
    assert.equal(css.includes('#94a3b8'), false, `${fn} ainda contém slate legado #94a3b8`);
  }

  // 2. Copy de utilizador limpa sem jargão interno em profile-tab.js, cinema-detail.js e matches.js
  const ptJs = fs.readFileSync(new URL('www/js/ui/views/profile-tab.js', rootDir), 'utf8');
  assert.equal(ptJs.includes('verificação SHA-256'), false);
  assert.equal(ptJs.includes('Guardar Cinema'), true);
  assert.equal(ptJs.includes('Guardar Guia EPG'), true);
  assert.equal(ptJs.includes('Guardar formato'), true);

  const cdJs = fs.readFileSync(new URL('www/js/ui/views/cinema-detail.js', rootDir), 'utf8');
  assert.equal(cdJs.includes('A obter metadados IMDb...'), false);
  assert.equal(cdJs.includes('Pronto a ver'), true);

  // 3. Zero animações decorativas de brilho contínuo (vortaSheenSweep) e zero .a1-hero-arena
  const motionCss = fs.readFileSync(new URL('www/css/motion.css', rootDir), 'utf8');
  assert.equal(motionCss.includes('vortaSheenSweep'), false);

  const hmJs = fs.readFileSync(new URL('www/js/ui/views/home.js', rootDir), 'utf8');
  assert.equal(hmJs.includes('a1-hero-arena'), false);

  // 4. Alvos táteis >= 44px em chips de categorias, botão play de jogos, stepper de áudio e hit-area ::after nos dots
  const chCss = fs.readFileSync(new URL('www/css/channels.css', rootDir), 'utf8');
  assert.equal(chCss.includes('min-height: 38px;'), false);
  assert.equal(chCss.includes('.mch-stage-card'), false);

  const mtCss = fs.readFileSync(new URL('www/css/matches.css', rootDir), 'utf8');
  assert.equal(mtCss.includes('width: 36px;'), false);

  const plCss = fs.readFileSync(new URL('www/css/player.css', rootDir), 'utf8');
  assert.equal(plCss.includes('width: 38px;'), false);

  const hmCss = fs.readFileSync(new URL('www/css/home.css', rootDir), 'utf8');
  assert.equal(hmCss.includes('.hero-dot::after'), true);

  const cinCss = fs.readFileSync(new URL('www/css/cinema.css', rootDir), 'utf8');
  assert.equal(cinCss.includes('.cin-hero-dot::after'), true);
  assert.equal(cinCss.includes('.cin-rd-pill'), false);

  // 5. Persistência de separador/filtros no URL hash em workspace.js + tokens --fs-meta/--fs-micro
  const wsJs = fs.readFileSync(new URL('www/js/ui/views/workspace.js', rootDir), 'utf8');
  assert.equal(wsJs.includes('function syncUrlState('), true);
  assert.equal(wsJs.includes('function readInitialUrlState('), true);

  const tokCss = fs.readFileSync(new URL('www/css/tokens.css', rootDir), 'utf8');
  assert.equal(tokCss.includes('--fs-meta: 12px;'), true);
  assert.equal(tokCss.includes('--fs-micro: 11px;'), true);
});

test('Upgrade Motor Media3 1.9.2 & Resiliência IPTV (v3.7.0): FFmpeg 1.9.0+1, RTSP, DRM ClearKey/Widevine, Headers, Handoff Preview, 50Hz TV, Passthrough HDMI, Perfis Buffer, Watchdog, Failover e Catch-up', () => {
  const rootDir = new URL('../', import.meta.url);

  // 1. patch-android.js: Media3 1.9.2 + RTSP + Jellyfin FFmpeg 1.9.0+1 + compileSdk >= 35 + PlayerEngineHelper.java
  const patchSrc = fs.readFileSync(new URL('scripts/patch-android.js', rootDir), 'utf8');
  assert.equal(patchSrc.includes('media3-exoplayer:1.9.2'), true);
  assert.equal(patchSrc.includes('media3-exoplayer-rtsp:1.9.2'), true);
  assert.equal(patchSrc.includes('media3-ffmpeg-decoder:1.9.0+1'), true);
  assert.equal(patchSrc.includes('REQUIRED_COMPILE_SDK = 35'), true);
  assert.equal(patchSrc.includes("'PlayerEngineHelper.java'"), true);

  // 2. m3u-worker.js: parsing de #KODIPROP ClearKey HEX/JWK & Widevine, #EXTVLCOPT, #EXTHTTP e sufixo |Headers
  const {
    normalizeDrmConfig,
    parseM3uDirectiveLine,
    splitStreamUrlPipeHeaders,
    parseExtInf
  } = loadWorkerFunctions('www/js/providers/m3u-worker.js', [
    'normalizeDrmConfig',
    'parseM3uDirectiveLine',
    'splitStreamUrlPipeHeaders',
    'parseExtInf'
  ]);

  const ckDrm = normalizeDrmConfig(
    'org.w3.clearkey',
    '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100'
  );
  assert.equal(ckDrm.scheme, 'clearkey');
  const parsedJwk = JSON.parse(ckDrm.clearKeyJwk);
  assert.equal(parsedJwk.keys.length, 1);
  assert.equal(parsedJwk.keys[0].kty, 'oct');
  assert.equal(parsedJwk.keys[0].kid.includes('='), false, 'ClearKey JWK deve usar base64url sem padding =');

  const wvDrm = normalizeDrmConfig(
    'com.widevine.alpha',
    'https://drm.provider.example/widevine|Authorization=Bearer%20XYZ|R{SSM}|'
  );
  assert.equal(wvDrm.scheme, 'widevine');
  assert.equal(wvDrm.licenseUrl, 'https://drm.provider.example/widevine');
  assert.equal(wvDrm.licenseHeaders.Authorization, 'Bearer XYZ');

  const dirState = { headers: {}, drmType: '', drmKey: '' };
  parseM3uDirectiveLine('#EXTVLCOPT:http-user-agent=CustomUA/2.0', dirState);
  parseM3uDirectiveLine('#EXTVLCOPT:http-referrer=https://ref.example/', dirState);
  parseM3uDirectiveLine('#EXTHTTP:{"Origin":"https://orig.example"}', dirState);
  assert.equal(dirState.headers['User-Agent'], 'CustomUA/2.0');
  assert.equal(dirState.headers.Referer, 'https://ref.example/');
  assert.equal(dirState.headers.Origin, 'https://orig.example');

  const splitRes = splitStreamUrlPipeHeaders(
    'https://cdn.example.com/live/sport1.mpd|User-Agent=PipeUA&Referer=https%3A%2F%2Ftv.example'
  );
  assert.equal(splitRes.cleanUrl, 'https://cdn.example.com/live/sport1.mpd');
  assert.equal(splitRes.pipeHeaders['User-Agent'], 'PipeUA');
  assert.equal(splitRes.pipeHeaders.Referer, 'https://tv.example');

  const extMeta = parseExtInf('#EXTINF:-1 tvg-id="sptv1" catchup="shift" catchup-days="7",PT: Sport TV 1');
  assert.equal(extMeta.catchupMode, 'shift');
  assert.equal(extMeta.catchupDays, 7);

  // 3. Catch-up Xtream & M3U + fallback streamUrl no Live Preview M3U
  const sampleStart = Date.UTC(2026, 11, 27, 20, 30, 0);
  const sampleEnd = Date.UTC(2026, 11, 27, 22, 30, 0);
  const sampleNow = Date.UTC(2026, 11, 27, 21, 15, 0);
  assert.equal(formatXtreamTimeshiftStartUtc(sampleStart), '2026-12-27:20-30');

  const xtProfile = {
    type: 'xtream',
    serverUrl: 'http://panel.example:8080',
    username: 'joao',
    password: 'secret',
    preferences: { liveFormat: 'ts' }
  };
  const xtUrl = buildXtreamCatchupUrl(xtProfile, '991', sampleStart, sampleEnd, 'ts');
  assert.equal(xtUrl, 'http://panel.example:8080/timeshift/joao/secret/120/2026-12-27:20-30/991.ts');

  const chCatchup = buildChannelCatchupUrl(
    xtProfile,
    { streamId: '991', tvArchive: true, tvArchiveDuration: 3 },
    sampleStart,
    sampleEnd,
    sampleNow
  );
  assert.equal(chCatchup, xtUrl);

  const m3uPreviewUrl = resolveChannelPreviewUrl(
    { type: 'm3u' },
    { id: 'm1', streamUrl: 'https://m3u.example/live/rtp1.m3u8' }
  );
  assert.equal(m3uPreviewUrl, 'https://m3u.example/live/rtp1.m3u8');

  // 4. Contratos Java: Handoff 0-conexões, Auto Frame Rate 50/60Hz, Passthrough HDMI, Perfis Buffer, Watchdog e Failover
  const engineSrc = fs.readFileSync(new URL('scripts/native-templates/PlayerEngineHelper.java', rootDir), 'utf8');
  assert.equal(engineSrc.includes('LocalMediaDrmCallback'), true);
  assert.equal(engineSrc.includes('DashMediaSource.Factory'), true);
  assert.equal(engineSrc.includes('RtspMediaSource.Factory'), true);
  assert.equal(engineSrc.includes('FRAME_RATE_COMPATIBILITY_FIXED_SOURCE'), true);
  assert.equal(engineSrc.includes('preferredDisplayModeId'), true);
  assert.equal(engineSrc.includes('findFailoverAlternative('), true);

  const prevSrc = fs.readFileSync(new URL('scripts/native-templates/TvPreviewOverlay.java', rootDir), 'utf8');
  assert.equal(prevSrc.includes('handoffIfMatchingUrl('), true);
  assert.equal(prevSrc.includes('VortaAudioDelayProcessor.createRenderersFactory('), true);

  const exoSrc = fs.readFileSync(new URL('scripts/native-templates/ExoPlayerActivity.java', rootDir), 'utf8');
  const allPlayerJava = readFilesConcat(rootDir, NATIVE_PLAYER_JAVA_FILES);
  assert.equal(exoSrc.includes('adoptPreviewPlayer('), true);
  assert.equal(exoSrc.includes('checkLiveStreamStall()'), true);
  assert.equal(exoSrc.includes('tryFailoverAlternativeSource('), true);
  assert.equal(exoSrc.includes('startCatchupFromBeginning'), true);
  assert.equal(allPlayerJava.includes('Passthrough Áudio HDMI'), true);
  assert.equal(allPlayerJava.includes('Taxa de Ecrã TV (50/60 Hz)'), true);
  assert.equal(allPlayerJava.includes('Perfil de Buffer'), true);
});


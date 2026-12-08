import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { escapeHtml } from '../www/js/core/utils.js';
import { DEFAULT_THEME_ID, VORTA_THEMES, normalizeThemeId } from '../www/js/core/themes.js';
import { isAdultText, detectDominantRegion, scoreCategoryForHome } from '../www/js/ui/views/home.js';
import { buildMatchActivitySeries, computeBoxscoreDelta } from '../www/js/providers/sports-artwork.js';
import { normalizeAddonUrls, parseRdStream } from '../www/js/providers/cinema-engine.js';

function loadWorkerFunctions(filePath, fnNames) {
  const src = fs.readFileSync(filePath, 'utf8');
  const sandbox = { self: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(src + `\n;this.__exports = { ${fnNames.join(', ')} };`, sandbox);
  return sandbox.__exports;
}

test('escapeHtml escapa caracteres HTML críticos', () => {
  assert.equal(escapeHtml('<script>"a&b"</script>'), '&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;');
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

test('VORTA_THEMES expõe os 5 temas e normalizeThemeId valida entradas inválidas', () => {
  assert.equal(VORTA_THEMES.length, 5);
  assert.deepEqual(
    VORTA_THEMES.map((t) => t.id),
    ['obsidian', 'emerald', 'cinema', 'amethyst', 'graphite']
  );
  assert.equal(normalizeThemeId('cinema'), 'cinema');
  assert.equal(normalizeThemeId('GRAPHITE'), 'graphite');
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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { escapeHtml } from '../www/js/core/utils.js';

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

test('getEpgNowNext calcula progresso e tempo restante (remainingLabel)', async () => {
  const { getEpgNowNext } = await import('../www/js/providers/epg-importer.js');
  const now = Date.UTC(2026, 11, 6, 20, 42, 0);
  const epgMap = new Map([
    [
      'sporttv1.pt',
      [
        { startTs: Date.UTC(2026, 11, 6, 20, 0, 0), endTs: Date.UTC(2026, 11, 6, 21, 0, 0), title: 'Jogo em Direto' },
        { startTs: Date.UTC(2026, 11, 6, 21, 0, 0), endTs: Date.UTC(2026, 11, 6, 22, 0, 0), title: 'Pós-Jogo' }
      ]
    ]
  ]);
  const res = getEpgNowNext(epgMap, 'sporttv1.pt', 0, now);
  assert.equal(res.current.title, 'Jogo em Direto');
  assert.equal(res.current.remainingMin, 18);
  assert.equal(res.current.remainingLabel, 'Faltam 18 min');
  assert.equal(res.current.progressPct, 70);
  assert.equal(res.next.title, 'Pós-Jogo');
});

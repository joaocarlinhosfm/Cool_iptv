/**
 * Web Worker EPG XMLTV — Leitura por blocos sem DOMParser pesado.
 * Extrai título, descrição e categoria na janela [-2h .. +48h] para EPG e Hub de Jogos.
 */

function parseXmltvTime(raw) {
  if (!raw) return 0;
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return 0;

  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6] || 0);

  let utcMs = Date.UTC(year, month, day, hour, min, sec);

  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    const tzH = Number(m[7].slice(1, 3));
    const tzM = Number(m[7].slice(3, 5));
    const offsetMs = sign * ((tzH * 60 + tzM) * 60000);
    utcMs -= offsetMs;
  }

  return utcMs;
}

function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

self.onmessage = (event) => {
  const { profileId, xmlText = '', batchSize = 1500 } = event.data;

  try {
    const now = Date.now();
    const minWindow = now - 2 * 3600 * 1000;
    const maxWindow = now + 48 * 3600 * 1000;

    const totalLen = xmlText.length || 1;
    const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;

    let batch = [];
    let count = 0;
    let match;

    while ((match = progRegex.exec(xmlText)) !== null) {
      const attrs = match[1];
      const inner = match[2];

      const chMatch = attrs.match(/channel="([^"]+)"/i);
      const startMatch = attrs.match(/start="([^"]+)"/i);
      const stopMatch = attrs.match(/stop="([^"]+)"/i);
      if (!chMatch || !startMatch || !stopMatch) continue;

      const startTs = parseXmltvTime(startMatch[1]);
      const endTs = parseXmltvTime(stopMatch[1]);
      if (!startTs || !endTs || endTs < minWindow || startTs > maxWindow) continue;

      const titleMatch = inner.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
      if (!title) continue;

      const descMatch = inner.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
      const rawDesc = descMatch ? decodeXmlEntities(descMatch[1]) : '';
      const desc = rawDesc.length > 260 ? rawDesc.slice(0, 260) : rawDesc;

      const catMatch = inner.match(/<category\b[^>]*>([\s\S]*?)<\/category>/i);
      const category = catMatch ? decodeXmlEntities(catMatch[1]) : '';

      const iconMatch = inner.match(/<icon\b[^>]*src="([^"]+)"/i);
      const icon = iconMatch ? decodeXmlEntities(iconMatch[1]) : '';

      const tvgKey = decodeXmlEntities(chMatch[1]).toLowerCase();
      count += 1;

      batch.push({
        id: `${profileId}:${tvgKey}:${startTs}`,
        profileId,
        tvgKey,
        startTs,
        endTs,
        title,
        desc,
        category,
        icon
      });

      if (batch.length >= batchSize) {
        const pct = Math.min(95, Math.round((progRegex.lastIndex / totalLen) * 95));
        self.postMessage({ type: 'batch', records: batch, count, progress: pct });
        batch = [];
      }
    }

    if (batch.length > 0) {
      self.postMessage({ type: 'batch', records: batch, count, progress: 98 });
      batch = [];
    }

    self.postMessage({ type: 'done', count });
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err?.message || 'Erro ao processar XMLTV.'
    });
  }
};

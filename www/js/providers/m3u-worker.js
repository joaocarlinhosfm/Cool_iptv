/**
 * Web Worker M3U — 100% TV em Direto
 * Processa listas remotas e ficheiros locais em blocos de 2 MB e filtra VOD/Séries.
 */

const NON_LIVE_URL_REGEX = /(?:\/movie\/|\/series\/|\.(?:mp4|mkv|avi|mov|m4v|webm)(?:\?.*)?$)/i;
const SERIES_EP_REGEX = /(?:\bS\d{1,2}\s*E\d{1,2}\b|\bT\d{1,2}\s*E\d{1,2}\b)/i;

function parseExtInf(line) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = attrRegex.exec(line)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }

  let inQuotes = false;
  let commaIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) {
      commaIdx = i;
      break;
    }
  }

  const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : (attrs['tvg-name'] || 'Canal');

  return {
    title: title || attrs['tvg-name'] || 'Canal',
    tvgId: attrs['tvg-id'] || '',
    logo: attrs['tvg-logo'] || '',
    group: attrs['group-title'] || 'Generalistas'
  };
}

function slugKey(str) {
  return String(str || 'geral')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'geral';
}

function createParserState(profileId, batchSize) {
  const categoriesMap = new Map();
  let batch = [];
  let pendingMeta = null;
  let totalChannels = 0;
  let skippedVod = 0;
  let detectedEpgUrl = '';

  function ensureCategory(groupName) {
    const cleanGroup = groupName || 'Generalistas';
    const catId = `${profileId}:live:${slugKey(cleanGroup)}`;
    if (!categoriesMap.has(catId)) {
      categoriesMap.set(catId, {
        id: catId,
        profileId,
        rawCategoryId: slugKey(cleanGroup),
        name: cleanGroup,
        sortOrder: categoriesMap.size
      });
    }
    return catId;
  }

  function processLine(rawLine, progressPct) {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith('#EXTM3U')) {
      const m = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
      if (m && m[1]) detectedEpgUrl = m[1].trim();
      return;
    }

    if (line.startsWith('#EXTINF')) {
      pendingMeta = parseExtInf(line);
      return;
    }

    if (line.startsWith('#')) return;

    if (/^(https?|rtmp|rtsp|mms):\/\//i.test(line)) {
      const meta = pendingMeta || { title: `Canal ${totalChannels + 1}`, tvgId: '', logo: '', group: 'Generalistas' };
      pendingMeta = null;

      // Foco 100% TV em Direto: ignorar filmes e séries em listas mistas
      if (NON_LIVE_URL_REGEX.test(line) || SERIES_EP_REGEX.test(meta.title)) {
        skippedVod += 1;
        return;
      }

      const categoryId = ensureCategory(meta.group);
      totalChannels += 1;

      batch.push({
        id: `${profileId}:live:m3u_${totalChannels}`,
        profileId,
        categoryId,
        streamId: `m3u_${totalChannels}`,
        name: meta.title,
        nameLower: meta.title.toLowerCase(),
        logo: meta.logo,
        tvgId: meta.tvgId,
        tvgKey: (meta.tvgId || '').toLowerCase(),
        streamUrl: line
      });

      if (batch.length >= batchSize) {
        self.postMessage({
          type: 'batch',
          channels: batch,
          totalChannels,
          progress: progressPct
        });
        batch = [];
      }
    }
  }

  function finish() {
    if (batch.length > 0) {
      self.postMessage({
        type: 'batch',
        channels: batch,
        totalChannels,
        progress: 98
      });
      batch = [];
    }

    self.postMessage({
      type: 'done',
      categories: Array.from(categoriesMap.values()),
      totalChannels,
      skippedVod,
      detectedEpgUrl
    });
  }

  return { processLine, finish };
}

self.onmessage = (event) => {
  const { type, profileId, batchSize = 1000 } = event.data;

  try {
    const parser = createParserState(profileId, batchSize);

    if (type === 'parse_text') {
      const text = event.data.text || '';
      const totalLen = text.length || 1;
      let start = 0;

      while (start < text.length) {
        let end = text.indexOf('\n', start);
        if (end === -1) end = text.length;
        const line = text.slice(start, end);
        const pct = Math.min(95, Math.round((end / totalLen) * 95));
        parser.processLine(line, pct);
        start = end + 1;
      }

      parser.finish();
      return;
    }

    if (type === 'parse_file') {
      const file = event.data.file;
      const chunkSize = 2 * 1024 * 1024;
      const reader = new FileReaderSync();
      let offset = 0;
      let leftover = '';

      while (offset < file.size) {
        const slice = file.slice(offset, offset + chunkSize);
        const chunkText = leftover + reader.readAsText(slice, 'utf-8');
        const lines = chunkText.split(/\r?\n/);
        leftover = lines.pop() || '';

        const pct = Math.min(95, Math.round((offset / (file.size || 1)) * 95));
        for (let i = 0; i < lines.length; i++) {
          parser.processLine(lines[i], pct);
        }

        offset += chunkSize;
      }

      if (leftover) {
        parser.processLine(leftover, 96);
      }

      parser.finish();
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err?.message || 'Erro ao processar lista M3U.'
    });
  }
};

/**
 * Web Worker para parsing assíncrono e por blocos de listas M3U / M3U8.
 * Suporta texto (URL descarregado) e leitura em fatias (2 MB) de ficheiros locais grandes.
 */

const SERIES_REGEX = /(?:S\d{1,2}\s*E\d{1,2}|T\d{1,2}\s*E\d{1,2}|Temporada\s*\d+|Season\s*\d+|\/series\/)/i;
const MOVIE_EXT_REGEX = /\.(mp4|mkv|avi|mov|m4v|webm)(?:\?.*)?$/i;

function parseExtInf(line) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = attrRegex.exec(line)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }

  // Encontra a vírgula fora de aspas que precede o título do canal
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

  const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : (attrs['tvg-name'] || 'Sem título');

  return {
    title: title || attrs['tvg-name'] || 'Sem título',
    tvgId: attrs['tvg-id'] || '',
    logo: attrs['tvg-logo'] || '',
    group: attrs['group-title'] || 'Geral'
  };
}

function classifySection(title, group, url) {
  const combined = `${title} ${group} ${url}`;
  if (SERIES_REGEX.test(combined)) return 'series';
  if (MOVIE_EXT_REGEX.test(url) || /\/movie\//i.test(url)) return 'movie';
  return 'live';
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
  const counts = { live: 0, movie: 0, series: 0 };
  let batch = [];
  let pendingMeta = null;
  let totalItems = 0;

  function ensureCategory(section, groupName) {
    const cleanGroup = groupName || 'Geral';
    const catId = `${profileId}:${section}:${slugKey(cleanGroup)}`;
    if (!categoriesMap.has(catId)) {
      categoriesMap.set(catId, {
        id: catId,
        profileId,
        section,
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

    if (line.startsWith('#EXTINF')) {
      pendingMeta = parseExtInf(line);
      return;
    }

    if (line.startsWith('#')) {
      return;
    }

    if (/^(https?|rtmp|rtsp|mms):\/\//i.test(line)) {
      const meta = pendingMeta || { title: `Canal ${totalItems + 1}`, tvgId: '', logo: '', group: 'Geral' };
      pendingMeta = null;

      const section = classifySection(meta.title, meta.group, line);
      const categoryId = ensureCategory(section, meta.group);
      totalItems += 1;
      counts[section] += 1;

      const extMatch = line.match(/\.([a-z0-9]{2,5})(?:\?.*)?$/i);

      batch.push({
        id: `${profileId}:${section}:m3u_${totalItems}`,
        profileId,
        section,
        categoryId,
        streamId: `m3u_${totalItems}`,
        name: meta.title,
        nameLower: meta.title.toLowerCase(),
        logo: meta.logo,
        tvgId: meta.tvgId,
        containerExt: extMatch ? extMatch[1].toLowerCase() : 'm3u8',
        streamUrl: line,
        meta: {}
      });

      if (batch.length >= batchSize) {
        self.postMessage({
          type: 'batch',
          items: batch,
          totalItems,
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
        items: batch,
        totalItems,
        progress: 98
      });
      batch = [];
    }

    self.postMessage({
      type: 'done',
      categories: Array.from(categoriesMap.values()),
      totalItems,
      counts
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
      const chunkSize = 2 * 1024 * 1024; // 2 MB por bloco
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
      message: err?.message || 'Erro ao processar ficheiro M3U.'
    });
  }
};

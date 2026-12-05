/**
 * Web Worker M3U — 100% TV em Direto com escrita direta no IndexedDB (backpressure natural).
 * Processa listas remotas e ficheiros locais em blocos de 2 MB e filtra VOD/Séries.
 */

const DB_NAME = 'vorta_db';
const DB_VERSION = 2;

const NON_LIVE_URL_REGEX = /(?:\/movie\/|\/series\/|\.(?:mp4|mkv|avi|mov|m4v|webm)(?:\?.*)?$)/i;
const SERIES_EP_REGEX = /(?:\bS\d{1,2}\s*E\d{1,2}\b|\bT\d{1,2}\s*E\d{1,2}\b)/i;

function openWorkerDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Worker M3U não conseguiu abrir IndexedDB.'));
  });
}

function workerBulkPut(db, storeName, records) {
  if (!records || records.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (let i = 0; i < records.length; i++) {
      store.put(records[i]);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro ao gravar lote M3U no Worker.'));
    tx.onabort = () => reject(tx.error || new Error('Transação M3U abortada no Worker.'));
  });
}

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

function createParserState(db, profileId, batchSize) {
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

  async function flushBatch(progressPct) {
    if (batch.length === 0) return;
    await workerBulkPut(db, 'channels', batch);
    batch = [];
    self.postMessage({
      type: 'progress',
      totalChannels,
      progress: progressPct
    });
  }

  async function processLine(rawLine, progressPct) {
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
        await flushBatch(progressPct);
      }
    }
  }

  async function finish() {
    await flushBatch(97);
    const categories = Array.from(categoriesMap.values());
    if (categories.length > 0) {
      await workerBulkPut(db, 'categories', categories);
    }
    self.postMessage({
      type: 'done',
      totalChannels,
      skippedVod,
      detectedEpgUrl
    });
  }

  return { processLine, finish };
}

self.onmessage = async (event) => {
  const { type, profileId, batchSize = 1500 } = event.data;
  let db = null;

  try {
    db = await openWorkerDb();
    const parser = createParserState(db, profileId, batchSize);

    if (type === 'parse_text') {
      const text = event.data.text || '';
      const totalLen = text.length || 1;
      let start = 0;

      while (start < text.length) {
        let end = text.indexOf('\n', start);
        if (end === -1) end = text.length;
        const line = text.slice(start, end);
        const pct = Math.min(95, Math.round((end / totalLen) * 95));
        await parser.processLine(line, pct);
        start = end + 1;
      }

      await parser.finish();
      db.close();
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
          await parser.processLine(lines[i], pct);
        }

        offset += chunkSize;
      }

      if (leftover) {
        await parser.processLine(leftover, 96);
      }

      await parser.finish();
      db.close();
    }
  } catch (err) {
    if (db) {
      try { db.close(); } catch {}
    }
    self.postMessage({
      type: 'error',
      message: err?.message || 'Erro ao processar lista M3U.'
    });
  }
};

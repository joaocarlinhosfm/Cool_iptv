/**
 * Web Worker M3U — 100% TV em Direto com escrita direta no IndexedDB:
 * - IDs estáveis resistentes a rotação de tokens (tvgId + nome; ou nome + URL sem query string).
 * - Migração automática de user_state (favoritos/histórico) a partir de channelSnapshot.
 * - Importação não-destrutiva: grava novos registos e limpa órfãos apenas se o parsing tiver sucesso (> 0 canais).
 * - Decodificação UTF-8 segura por blocos de 2 MB com TextDecoder({ stream: true }).
 */

const DB_NAME = 'vorta_db';

const NON_LIVE_URL_REGEX = /(?:\/movie\/|\/series\/|\.(?:mp4|mkv|avi|mov|m4v|webm)(?:\?.*)?$)/i;
const SERIES_EP_REGEX = /(?:\bS\d{1,2}\s*E\d{1,2}\b|\bT\d{1,2}\s*E\d{1,2}\b)/i;

function openWorkerDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Worker M3U não conseguiu abrir IndexedDB.'));
  });
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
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

async function workerPruneStale(db, storeName, profileId, validIdsSet) {
  if (!validIdsSet || validIdsSet.size === 0) return;
  const readTx = db.transaction(storeName, 'readonly');
  const keys = await reqToPromise(
    readTx.objectStore(storeName).index('by_profile').getAllKeys(IDBKeyRange.only(profileId))
  );
  if (!keys || keys.length === 0) return;

  const stale = [];
  for (let i = 0; i < keys.length; i++) {
    if (!validIdsSet.has(keys[i])) stale.push(keys[i]);
  }
  if (stale.length === 0) return;

  const chunkSize = 2500;
  for (let i = 0; i < stale.length; i += chunkSize) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const end = Math.min(stale.length, i + chunkSize);
      for (let j = i; j < end; j++) {
        store.delete(stale[j]);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erro ao limpar registos antigos M3U.'));
      tx.onabort = () => reject(tx.error || new Error('Limpeza M3U abortada.'));
    });
  }
}

function stripUrlQuery(url) {
  const s = String(url || '').trim();
  const qIdx = s.indexOf('?');
  const hIdx = s.indexOf('#');
  let cut = s.length;
  if (qIdx !== -1 && qIdx < cut) cut = qIdx;
  if (hIdx !== -1 && hIdx < cut) cut = hIdx;
  return s.slice(0, cut);
}

function stableHash(input) {
  const s = String(input || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

function computeStableChannelHash(tvgLower, nameLower, streamUrl) {
  if (tvgLower) {
    return stableHash(`tvg|${tvgLower}|${nameLower}`);
  }
  return stableHash(`url|${nameLower}|${stripUrlQuery(streamUrl)}`);
}

async function workerMigrateLegacyUserStates(db, profileId, writtenChannelIds, lookupByStableKey, lookupByName) {
  const readTx = db.transaction('user_state', 'readonly');
  const states = await reqToPromise(
    readTx.objectStore('user_state').index('by_profile').getAll(IDBKeyRange.only(profileId))
  );
  if (!states || states.length === 0) return;

  const toPut = [];
  const toDelete = [];

  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    if (!st || writtenChannelIds.has(st.channelId)) continue;
    const snap = st.channelSnapshot;
    if (!snap) continue;

    const snapTvg = String(snap.tvgKey || snap.tvgId || '').toLowerCase().trim();
    const snapName = String(snap.nameLower || snap.name || '').toLowerCase().trim();
    const stableKey = computeStableChannelHash(snapTvg, snapName, snap.streamUrl || '');

    const matched = lookupByStableKey.get(stableKey) || (snapName ? lookupByName.get(snapName) : null);
    if (!matched || matched.id === st.channelId) continue;

    const newKey = `${profileId}::${matched.id}`;
    toDelete.push(st.id);
    toPut.push({
      id: newKey,
      profileId,
      channelId: matched.id,
      isFavorite: Boolean(st.isFavorite),
      lastWatchedTs: Number(st.lastWatchedTs) || 0,
      channelSnapshot: matched
    });
  }

  if (toPut.length === 0) return;

  await new Promise((resolve, reject) => {
    const tx = db.transaction('user_state', 'readwrite');
    const store = tx.objectStore('user_state');
    for (let i = 0; i < toDelete.length; i++) {
      store.delete(toDelete[i]);
    }
    for (let i = 0; i < toPut.length; i++) {
      store.put(toPut[i]);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro ao migrar favoritos M3U.'));
    tx.onabort = () => reject(tx.error || new Error('Migração de favoritos abortada.'));
  });
}

function sanitizeHeaderValue(val) {
  return String(val || '').replace(/[\r\n]+/g, ' ').trim();
}

function normalizeHeaderKey(rawKey) {
  const k = String(rawKey || '').replace(/[\r\n:]+/g, '').trim();
  if (!k) return '';
  const lower = k.toLowerCase();
  if (lower === 'user-agent' || lower === 'http-user-agent') return 'User-Agent';
  if (lower === 'referer' || lower === 'referrer' || lower === 'http-referer' || lower === 'http-referrer') return 'Referer';
  if (lower === 'origin' || lower === 'http-origin') return 'Origin';
  if (lower === 'cookie' || lower === 'http-cookie') return 'Cookie';
  if (lower === 'authorization') return 'Authorization';
  return k;
}

function parseUrlEncodedHeaders(rawStr, targetHeaders) {
  const s = String(rawStr || '').trim();
  if (!s) return;
  const parts = s.split('&');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const rawK = part.slice(0, eq).trim();
    let rawV = part.slice(eq + 1).trim();
    try {
      if (rawV.includes('%')) rawV = decodeURIComponent(rawV);
    } catch {
      // Manter valor literal se percent-encoding for inválido
    }
    const key = normalizeHeaderKey(rawK);
    const val = sanitizeHeaderValue(rawV);
    if (key && val) targetHeaders[key] = val;
  }
}

function splitStreamUrlPipeHeaders(rawUrlLine) {
  const trimmed = String(rawUrlLine || '').trim();
  const pipeIdx = trimmed.indexOf('|');
  if (pipeIdx === -1) {
    return { cleanUrl: trimmed, pipeHeaders: null };
  }
  const cleanUrl = trimmed.slice(0, pipeIdx).trim();
  const rawTail = trimmed.slice(pipeIdx + 1).trim();
  const pipeHeaders = {};
  parseUrlEncodedHeaders(rawTail, pipeHeaders);
  return {
    cleanUrl,
    pipeHeaders: Object.keys(pipeHeaders).length > 0 ? pipeHeaders : null
  };
}

const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function hexToBase64Url(hexStr) {
  const clean = String(hexStr || '').trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return '';
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64URL_CHARS[b0 >> 2];
    out += B64URL_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64URL_CHARS[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64URL_CHARS[b2 & 63];
  }
  return out;
}

function normalizeDrmConfig(rawType, rawKey) {
  const keyStr = String(rawKey || '').trim();
  const typeStr = String(rawType || '').trim().toLowerCase();
  if (!keyStr) return null;

  const isExplicitWidevine = typeStr.includes('widevine');
  const isExplicitClearKey = typeStr.includes('clearkey') || typeStr.includes('org.w3.clearkey');

  // Formato JSON ClearKey JWK direto: {"keys":[{"kty":"oct","k":"...","kid":"..."}]}
  if (keyStr.startsWith('{')) {
    try {
      const parsed = JSON.parse(keyStr);
      if (parsed && Array.isArray(parsed.keys) && parsed.keys.length > 0) {
        return {
          scheme: 'clearkey',
          clearKeyJwk: JSON.stringify({
            keys: parsed.keys,
            type: parsed.type || 'temporary'
          })
        };
      }
    } catch {
      return null;
    }
  }

  // Formato HEX ClearKey: kidHex:keyHex (suporta múltiplos pares separados por vírgula)
  if (!isExplicitWidevine && /^[0-9a-fA-F]{32}\s*:\s*[0-9a-fA-F]{32}(?:\s*,\s*[0-9a-fA-F]{32}\s*:\s*[0-9a-fA-F]{32})*$/.test(keyStr)) {
    const pairs = keyStr.split(',');
    const keys = [];
    for (let i = 0; i < pairs.length; i++) {
      const [kidHex, kHex] = pairs[i].split(':').map((p) => p.trim());
      const kid = hexToBase64Url(kidHex);
      const k = hexToBase64Url(kHex);
      if (kid && k) {
        keys.push({ kty: 'oct', kid, k });
      }
    }
    if (keys.length > 0) {
      return {
        scheme: 'clearkey',
        clearKeyJwk: JSON.stringify({ keys, type: 'temporary' })
      };
    }
  }

  // Servidor de licença HTTP/HTTPS (Widevine ou ClearKey remoto, com suporte a sufixo Kodi |Headers|R{SSM}|)
  const segments = keyStr.split('|');
  const licenseUrl = segments[0].trim();
  if (/^https?:\/\//i.test(licenseUrl)) {
    const licenseHeaders = {};
    if (segments.length > 1 && segments[1] && !segments[1].startsWith('R{')) {
      parseUrlEncodedHeaders(segments[1], licenseHeaders);
    }
    const out = {
      scheme: isExplicitClearKey ? 'clearkey' : 'widevine',
      licenseUrl
    };
    if (Object.keys(licenseHeaders).length > 0) {
      out.licenseHeaders = licenseHeaders;
    }
    return out;
  }

  return null;
}

function parseM3uDirectiveLine(line, state) {
  if (/^#EXTVLCOPT:/i.test(line)) {
    const rest = line.slice(11).trim();
    const eq = rest.indexOf('=');
    if (eq > 0) {
      const key = normalizeHeaderKey(rest.slice(0, eq));
      const val = sanitizeHeaderValue(rest.slice(eq + 1));
      if (key && val) {
        state.headers[key] = val;
      }
    }
    return true;
  }

  if (/^#EXTHTTP:/i.test(line)) {
    const rawJson = line.slice(9).trim();
    try {
      const obj = JSON.parse(rawJson);
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) {
          const key = normalizeHeaderKey(k);
          const val = sanitizeHeaderValue(v);
          if (key && val) state.headers[key] = val;
        }
      }
    } catch {
      // Ignorar JSON malformado em #EXTHTTP
    }
    return true;
  }

  if (/^#KODIPROP:/i.test(line)) {
    const rest = line.slice(10).trim();
    const eq = rest.indexOf('=');
    if (eq > 0) {
      const prop = rest.slice(0, eq).trim().toLowerCase();
      const val = rest.slice(eq + 1).trim();
      if (prop.endsWith('license_type')) {
        state.drmType = val;
      } else if (prop.endsWith('license_key')) {
        state.drmKey = val;
      } else if (prop.endsWith('stream_headers')) {
        parseUrlEncodedHeaders(val, state.headers);
      }
    }
    return true;
  }

  return false;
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
  const headers = {};
  const ua = sanitizeHeaderValue(attrs['user-agent'] || attrs['http-user-agent'] || '');
  const ref = sanitizeHeaderValue(attrs['referrer'] || attrs['http-referrer'] || attrs['http-referer'] || '');
  if (ua) headers['User-Agent'] = ua;
  if (ref) headers['Referer'] = ref;

  const catchupMode = String(attrs['catchup'] || '').trim().toLowerCase();
  const catchupDays = Math.max(0, parseInt(attrs['catchup-days'] || attrs['tvg-rec'] || '0', 10) || 0);
  const catchupSource = String(attrs['catchup-source'] || '').trim();

  return {
    title: title || attrs['tvg-name'] || 'Canal',
    tvgId: attrs['tvg-id'] || '',
    logo: attrs['tvg-logo'] || '',
    group: attrs['group-title'] || 'Generalistas',
    headers,
    catchupMode,
    catchupDays,
    catchupSource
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

function createEmptyDirectiveState() {
  return { headers: {}, drmType: '', drmKey: '' };
}

function createParserState(db, profileId, batchSize) {
  const categoriesMap = new Map();
  const writtenChannelIds = new Set();
  const seenBaseHashCounts = new Map();
  const lookupByStableKey = new Map();
  const lookupByName = new Map();
  let batch = [];
  let pendingMeta = null;
  let pendingDirectives = createEmptyDirectiveState();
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

    if (line.startsWith('#')) {
      parseM3uDirectiveLine(line, pendingDirectives);
      return;
    }

    if (/^(https?|rtmp|rtsp|mms):\/\//i.test(line)) {
      const meta = pendingMeta || {
        title: `Canal ${totalChannels + 1}`,
        tvgId: '',
        logo: '',
        group: 'Generalistas',
        headers: {},
        catchupMode: '',
        catchupDays: 0,
        catchupSource: ''
      };
      const directives = pendingDirectives;
      pendingMeta = null;
      pendingDirectives = createEmptyDirectiveState();

      const { cleanUrl, pipeHeaders } = splitStreamUrlPipeHeaders(line);

      if (NON_LIVE_URL_REGEX.test(cleanUrl) || SERIES_EP_REGEX.test(meta.title)) {
        skippedVod += 1;
        return;
      }

      const categoryId = ensureCategory(meta.group);
      totalChannels += 1;

      const tvgLower = (meta.tvgId || '').toLowerCase().trim();
      const nameLower = meta.title.toLowerCase().trim();
      const baseHash = computeStableChannelHash(tvgLower, nameLower, cleanUrl);
      const dupCount = seenBaseHashCounts.get(baseHash) || 0;
      seenBaseHashCounts.set(baseHash, dupCount + 1);
      const streamId = dupCount === 0 ? `m3u_${baseHash}` : `m3u_${baseHash}_${dupCount}`;
      const recordId = `${profileId}:live:${streamId}`;
      writtenChannelIds.add(recordId);

      const mergedHeaders = {
        ...(meta.headers || {}),
        ...(directives.headers || {}),
        ...(pipeHeaders || {})
      };
      const drm = normalizeDrmConfig(directives.drmType, directives.drmKey);

      const rec = {
        id: recordId,
        profileId,
        categoryId,
        streamId,
        name: meta.title,
        nameLower,
        logo: meta.logo,
        tvgId: meta.tvgId,
        tvgKey: tvgLower,
        streamUrl: cleanUrl
      };
      if (Object.keys(mergedHeaders).length > 0) {
        rec.headers = mergedHeaders;
      }
      if (drm) {
        rec.drm = drm;
      }
      if (meta.catchupMode || meta.catchupSource || meta.catchupDays > 0) {
        rec.catchup = {
          mode: meta.catchupMode || 'default',
          days: meta.catchupDays || 3,
          source: meta.catchupSource || ''
        };
      }

      if (!lookupByStableKey.has(baseHash)) lookupByStableKey.set(baseHash, rec);
      if (nameLower && !lookupByName.has(nameLower)) lookupByName.set(nameLower, rec);

      batch.push(rec);

      if (batch.length >= batchSize) {
        await flushBatch(progressPct);
      }
    }
  }

  async function finish() {
    if (totalChannels === 0) {
      throw new Error('Nenhum canal de TV em direto encontrado na lista M3U.');
    }

    await flushBatch(93);
    const categories = Array.from(categoriesMap.values());
    if (categories.length > 0) {
      await workerBulkPut(db, 'categories', categories);
    }

    // Migração automática de favoritos/histórico antigos (m3u_N -> hash estável)
    await workerMigrateLegacyUserStates(db, profileId, writtenChannelIds, lookupByStableKey, lookupByName);

    // Limpeza não-destrutiva: remove canais e categorias órfãos apenas após gravação bem-sucedida
    const validCatIds = new Set(categoriesMap.keys());
    await workerPruneStale(db, 'channels', profileId, writtenChannelIds);
    await workerPruneStale(db, 'categories', profileId, validCatIds);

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

    if (type === 'parse_url') {
      const targetUrl = String(event.data.url || '');
      const res = await fetch(targetUrl);
      if (!res.ok) {
        throw new Error(`Falha ao ler ficheiro M3U (HTTP ${res.status}).`);
      }
      const totalBytes = Number(event.data.sizeBytes) || Number(res.headers.get('content-length')) || 0;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let leftover = '';
        let loaded = 0;
        let sawExt = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          loaded += value.byteLength;
          const chunk = decoder.decode(value, { stream: true });
          if (!sawExt && chunk.includes('#EXT')) sawExt = true;
          const combined = leftover + chunk;
          const lines = combined.split(/\r?\n/);
          leftover = lines.pop() || '';
          const pct = totalBytes > 0 ? Math.min(91, Math.round((loaded / totalBytes) * 91)) : 50;
          for (let i = 0; i < lines.length; i++) {
            await parser.processLine(lines[i], pct);
          }
        }
        const tail = leftover + decoder.decode();
        if (tail) {
          if (!sawExt && tail.includes('#EXT')) sawExt = true;
          await parser.processLine(tail, 92);
        }
        if (!sawExt) {
          throw new Error('O link devolveu conteúdo inválido (não parece uma lista M3U).');
        }
      } else {
        const text = await res.text();
        if (!text || !text.includes('#EXT')) {
          throw new Error('O link devolveu conteúdo inválido (não parece uma lista M3U).');
        }
        const totalLen = text.length || 1;
        let start = 0;
        while (start < text.length) {
          let end = text.indexOf('\n', start);
          if (end === -1) end = text.length;
          const pct = Math.min(91, Math.round((end / totalLen) * 91));
          await parser.processLine(text.slice(start, end), pct);
          start = end + 1;
        }
      }
      await parser.finish();
      db.close();
      return;
    }

    if (type === 'parse_text') {
      const text = event.data.text || '';
      const totalLen = text.length || 1;
      let start = 0;

      while (start < text.length) {
        let end = text.indexOf('\n', start);
        if (end === -1) end = text.length;
        const line = text.slice(start, end);
        const pct = Math.min(91, Math.round((end / totalLen) * 91));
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
      const decoder = new TextDecoder('utf-8');
      let offset = 0;
      let leftover = '';

      while (offset < file.size) {
        const slice = file.slice(offset, offset + chunkSize);
        const buf = reader.readAsArrayBuffer(slice);
        const isLast = offset + chunkSize >= file.size;
        const decoded = decoder.decode(new Uint8Array(buf), { stream: !isLast });
        const chunkText = leftover + decoded;
        const lines = chunkText.split(/\r?\n/);
        leftover = lines.pop() || '';

        const pct = Math.min(91, Math.round((offset / (file.size || 1)) * 91));
        for (let i = 0; i < lines.length; i++) {
          await parser.processLine(lines[i], pct);
        }

        offset += chunkSize;
      }

      const trailing = decoder.decode();
      if (leftover || trailing) {
        await parser.processLine(leftover + trailing, 92);
      }

      await parser.finish();
      db.close();
    }
  } catch (err) {
    if (db) {
      try { db.close(); } catch (closeErr) { console.warn('[M3U Worker] close db:', closeErr); }
    }
    self.postMessage({
      type: 'error',
      message: err?.message || 'Erro ao processar lista M3U.'
    });
  }
};

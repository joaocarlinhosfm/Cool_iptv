/**
 * Web Worker EPG XMLTV (v2.33.0) — Scanner linear não-destrutivo com leitura streaming (xmlUrl) e fallback texto.
 * - decodeXmlEntities descodifica &amp; por último (evita dupla descodificação)
 * - Remove programas antigos/expirados apenas após escrita bem-sucedida (> 0 programas)
 */

const DB_NAME = 'vorta_db';

function openWorkerDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Worker não conseguiu abrir IndexedDB.'));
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
    tx.onerror = () => reject(tx.error || new Error('Erro ao gravar lote EPG no Worker.'));
    tx.onabort = () => reject(tx.error || new Error('Transação EPG abortada no Worker.'));
  });
}

async function workerPruneStaleEpg(db, profileId, validIdsSet) {
  if (!validIdsSet || validIdsSet.size === 0) return;
  const readTx = db.transaction('epg', 'readonly');
  const keys = await reqToPromise(
    readTx.objectStore('epg').index('by_profile').getAllKeys(IDBKeyRange.only(profileId))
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
      const tx = db.transaction('epg', 'readwrite');
      const store = tx.objectStore('epg');
      const end = Math.min(stale.length, i + chunkSize);
      for (let j = i; j < end; j++) {
        store.delete(stale[j]);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erro ao limpar EPG antigo.'));
      tx.onabort = () => reject(tx.error || new Error('Limpeza EPG abortada.'));
    });
  }
}

function parseXmltvTime(raw) {
  if (!raw) return 0;
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return 0;

  let utcMs = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] || 0)
  );

  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    const tzH = Number(m[7].slice(1, 3));
    const tzM = Number(m[7].slice(3, 5));
    utcMs -= sign * ((tzH * 60 + tzM) * 60000);
  }

  return utcMs;
}

function decodeXmlEntities(str) {
  if (!str) return '';
  if (str.indexOf('&') === -1 && str.indexOf('<![CDATA[') === -1) {
    return str.replace(/\s+/g, ' ').trim();
  }
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAttr(tagHeader, attrName) {
  const needle = `${attrName}="`;
  const idx = tagHeader.indexOf(needle);
  if (idx === -1) return '';
  const start = idx + needle.length;
  const end = tagHeader.indexOf('"', start);
  return end === -1 ? '' : tagHeader.slice(start, end);
}

function extractTagInner(block, tagName) {
  const openToken = `<${tagName}`;
  const idx = block.indexOf(openToken);
  if (idx === -1) return '';
  const openEnd = block.indexOf('>', idx + openToken.length);
  if (openEnd === -1) return '';
  const closeIdx = block.indexOf(`</${tagName}>`, openEnd + 1);
  if (closeIdx === -1) return '';
  return block.slice(openEnd + 1, closeIdx);
}

function extractIconSrc(block) {
  const idx = block.indexOf('<icon');
  if (idx === -1) return '';
  const end = block.indexOf('>', idx + 5);
  if (end === -1) return '';
  return extractAttr(block.slice(idx, end), 'src');
}

function stripDomainKey(k) {
  return k.replace(/\.[a-z]{2,4}$/i, '').replace(/[_.\-\s]+/g, '');
}

self.onmessage = async (event) => {
  const { profileId, xmlText = '', xmlUrl = '', sizeBytes = 0, allowedTvgKeys = null, batchSize = 1500 } = event.data || {};
  let db = null;

  try {
    db = await openWorkerDb();

    const now = Date.now();
    const minWindow = now - 2 * 3600 * 1000;
    const maxWindow = now + 48 * 3600 * 1000;

    const useFilter = Array.isArray(allowedTvgKeys) && allowedTvgKeys.length > 0;
    const allowedExact = useFilter ? new Set() : null;
    const allowedBare = useFilter ? new Set() : null;

    if (useFilter) {
      for (let i = 0; i < allowedTvgKeys.length; i++) {
        const k = String(allowedTvgKeys[i] || '').toLowerCase().trim();
        if (!k) continue;
        allowedExact.add(k);
        const bare = stripDomainKey(k);
        if (bare.length >= 3) allowedBare.add(bare);
      }
    }

    const writtenIds = new Set();
    let batch = [];
    let count = 0;

    async function processProgrammeBuffer(buf, progressPct, isFinal) {
      let pos = 0;
      const len = buf.length;

      while (pos < len) {
        const startTag = buf.indexOf('<programme', pos);
        if (startTag === -1) {
          if (isFinal) return '';
          return len > 16 ? buf.slice(len - 16) : buf;
        }

        const headerEnd = buf.indexOf('>', startTag + 10);
        if (headerEnd === -1) {
          return isFinal ? '' : buf.slice(startTag);
        }

        const closeTag = buf.indexOf('</programme>', headerEnd + 1);
        if (closeTag === -1) {
          return isFinal ? '' : buf.slice(startTag);
        }

        pos = closeTag + 12;

        const header = buf.slice(startTag + 10, headerEnd);
        const rawChannel = extractAttr(header, 'channel');
        if (!rawChannel) continue;

        const tvgKey = decodeXmlEntities(rawChannel).toLowerCase();
        if (useFilter && !allowedExact.has(tvgKey)) {
          const bare = stripDomainKey(tvgKey);
          if (!allowedBare.has(bare)) continue;
        }

        const rawStart = extractAttr(header, 'start');
        const rawStop = extractAttr(header, 'stop');
        if (!rawStart || !rawStop) continue;

        const startTs = parseXmltvTime(rawStart);
        const endTs = parseXmltvTime(rawStop);
        if (!startTs || !endTs || endTs < minWindow || startTs > maxWindow) continue;

        const inner = buf.slice(headerEnd + 1, closeTag);
        const title = decodeXmlEntities(extractTagInner(inner, 'title'));
        if (!title) continue;

        const rawDesc = decodeXmlEntities(extractTagInner(inner, 'desc'));
        const desc = rawDesc.length > 260 ? rawDesc.slice(0, 260) : rawDesc;
        const category = decodeXmlEntities(extractTagInner(inner, 'category'));
        const icon = decodeXmlEntities(extractIconSrc(inner));

        count += 1;
        const recId = `${profileId}:${tvgKey}:${startTs}`;
        writtenIds.add(recId);

        batch.push({
          id: recId,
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
          await workerBulkPut(db, 'epg', batch);
          batch = [];
          self.postMessage({ type: 'progress', count, progress: Math.min(93, progressPct) });
        }
      }

      return '';
    }

    if (xmlUrl) {
      const res = await fetch(xmlUrl);
      if (!res.ok) {
        throw new Error(`Falha ao ler EPG XMLTV (HTTP ${res.status}).`);
      }
      const totalBytes = Number(sizeBytes) || Number(res.headers.get('content-length')) || 0;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let leftover = '';
        let loaded = 0;
        let sawXml = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          loaded += value.byteLength;
          const chunk = decoder.decode(value, { stream: true });
          if (!sawXml && (chunk.includes('<programme') || chunk.includes('<tv'))) sawXml = true;
          const pct = totalBytes > 0 ? Math.min(93, Math.round((loaded / totalBytes) * 93)) : 55;
          leftover = await processProgrammeBuffer(leftover + chunk, pct, false);
        }
        const tail = leftover + decoder.decode();
        if (tail) {
          if (!sawXml && (tail.includes('<programme') || tail.includes('<tv'))) sawXml = true;
          await processProgrammeBuffer(tail, 93, true);
        }
        if (!sawXml) {
          throw new Error('O ficheiro EPG não contém dados XMLTV válidos.');
        }
      } else {
        const text = await res.text();
        if (!text || (!text.includes('<programme') && !text.includes('<tv'))) {
          throw new Error('O ficheiro EPG não contém dados XMLTV válidos.');
        }
        await processProgrammeBuffer(text, 80, true);
      }
    } else {
      await processProgrammeBuffer(xmlText, 80, true);
    }

    if (batch.length > 0) {
      await workerBulkPut(db, 'epg', batch);
      batch = [];
      self.postMessage({ type: 'progress', count, progress: 96 });
    }

    if (count > 0) {
      await workerPruneStaleEpg(db, profileId, writtenIds);
    }

    db.close();
    self.postMessage({ type: 'done', count });
  } catch (err) {
    if (db) {
      try { db.close(); } catch (closeErr) { console.warn('[EPG Worker] close db:', closeErr); }
    }
    self.postMessage({
      type: 'error',
      message: err?.message || 'Erro ao processar XMLTV.'
    });
  }
};

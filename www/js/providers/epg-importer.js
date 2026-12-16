/**
 * Orquestrador EPG XMLTV (v2.33.0) — Streaming via cache local no APK (anti-OOM), não-destrutivo e patchProfile atómico
 */

import { httpDownloadToLocalUrl, httpGetText } from '../core/http.js';
import { countProfileStats, openDatabase, patchProfile } from '../core/db.js';

const EPG_AUTO_TTL_MS = 6 * 3600 * 1000;

export function shouldAutoSyncEpg(profile, epgMap) {
  if (!profile?.epgUrl) return false;
  if (!epgMap || epgMap.size === 0) return true;
  if (!profile.epgLastSync) return true;
  return Date.now() - profile.epgLastSync > EPG_AUTO_TTL_MS;
}

export async function syncProfileEpg(profile, onProgress = () => {}, { allowedTvgKeys = null } = {}) {
  const epgUrl = String(profile.epgUrl || '').trim();
  if (!epgUrl) {
    throw new Error('Este perfil não tem um URL EPG XMLTV configurado.');
  }

  onProgress({ title: 'Guia EPG XMLTV', detail: 'A descarregar programação (48h)...', percent: 12 });
  const localDl = await httpDownloadToLocalUrl(epgUrl, { timeoutMs: 85000 });
  let xmlText = '';

  if (!localDl) {
    xmlText = await httpGetText(epgUrl, { timeoutMs: 85000 });
    if (!xmlText || (!xmlText.includes('<programme') && !xmlText.includes('<tv'))) {
      throw new Error('O ficheiro EPG não contém dados XMLTV válidos.');
    }
  }

  onProgress({ title: 'Guia EPG XMLTV', detail: 'A processar programação...', percent: 22 });
  await openDatabase();

  const runWorker = () => new Promise((resolve, reject) => {
    const worker = new Worker('js/providers/epg-worker.js');

    worker.onmessage = async (event) => {
      const msg = event.data;

      if (msg.type === 'progress') {
        onProgress({
          title: 'Guia EPG XMLTV',
          detail: `${msg.count.toLocaleString('pt-PT')} programas guardados...`,
          percent: Math.max(25, msg.progress)
        });
        return;
      }

      if (msg.type === 'done') {
        try {
          const stats = await countProfileStats(profile.id);
          const updated = await patchProfile(
            profile.id,
            { epgLastSync: Date.now(), stats },
            profile
          );
          worker.terminate();
          onProgress({
            title: 'EPG Atualizado',
            detail: `${msg.count.toLocaleString('pt-PT')} programas guardados.`,
            percent: 100
          });
          resolve({ profile: updated, count: msg.count });
        } catch (err) {
          worker.terminate();
          reject(err);
        }
        return;
      }

      if (msg.type === 'error') {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err.message || 'Erro no Web Worker EPG.'));
    };

    worker.postMessage({
      profileId: profile.id,
      xmlText,
      xmlUrl: localDl ? localDl.url : '',
      sizeBytes: localDl ? localDl.sizeBytes : 0,
      allowedTvgKeys: Array.isArray(allowedTvgKeys) && allowedTvgKeys.length > 0 ? allowedTvgKeys : null,
      batchSize: 1500
    });
  });

  try {
    return await runWorker();
  } finally {
    if (localDl) await localDl.cleanup();
  }
}

function fmtHour(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Pesquisa binária O(log N) sobre o array ordenado por startTs para obter programa atual e seguinte.
 */
export function getEpgNowNext(epgMap, tvgKey, shiftHours = 0, nowTs = Date.now()) {
  if (!epgMap || !tvgKey) return null;
  const list = epgMap.get(tvgKey);
  if (!list || list.length === 0) return null;

  const shiftMs = (Number(shiftHours) || 0) * 3600000;
  const targetStart = nowTs - shiftMs;

  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid].startTs <= targetStart) lo = mid + 1;
    else hi = mid;
  }

  let current = null;
  let next = null;

  const curIdx = lo - 1;
  if (curIdx >= 0) {
    const p = list[curIdx];
    const s = p.startTs + shiftMs;
    const e = p.endTs + shiftMs;
    if (nowTs >= s && nowTs < e) {
      const progressPct = Math.max(0, Math.min(100, Math.round(((nowTs - s) / Math.max(1, e - s)) * 100)));
      current = {
        title: p.title,
        desc: p.desc || '',
        startTs: s,
        endTs: e,
        timeRange: `${fmtHour(s)}–${fmtHour(e)}`,
        progressPct
      };
    }
  }

  if (lo < list.length) {
    const np = list[lo];
    const ns = np.startTs + shiftMs;
    next = {
      title: np.title,
      startTs: ns,
      time: fmtHour(ns)
    };
  }

  if (!current && !next) return null;
  return { current, next };
}

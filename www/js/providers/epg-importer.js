/**
 * Orquestrador EPG XMLTV — Sincronização manual ou silenciosa em background (48h)
 */

import { httpGetText } from '../core/http.js';
import { bulkPut, clearProfileEpg, countProfileStats, saveProfile } from '../core/db.js';

const EPG_AUTO_TTL_MS = 6 * 3600 * 1000;

export function shouldAutoSyncEpg(profile, epgMap) {
  if (!profile?.epgUrl) return false;
  if (!epgMap || epgMap.size === 0) return true;
  if (!profile.epgLastSync) return true;
  return Date.now() - profile.epgLastSync > EPG_AUTO_TTL_MS;
}

export async function syncProfileEpg(profile, onProgress = () => {}) {
  const epgUrl = String(profile.epgUrl || '').trim();
  if (!epgUrl) {
    throw new Error('Este perfil não tem um URL EPG XMLTV configurado.');
  }

  onProgress({ title: 'Guia EPG XMLTV', detail: 'A descarregar programação (48h)...', percent: 12 });
  const xmlText = await httpGetText(epgUrl, { timeoutMs: 85000 });

  if (!xmlText || (!xmlText.includes('<programme') && !xmlText.includes('<tv'))) {
    throw new Error('O ficheiro EPG não contém dados XMLTV válidos.');
  }

  onProgress({ title: 'Guia EPG XMLTV', detail: 'A preparar base local...', percent: 22 });
  await clearProfileEpg(profile.id);

  return new Promise((resolve, reject) => {
    const worker = new Worker('js/providers/epg-worker.js');
    let writeChain = Promise.resolve();

    worker.onmessage = (event) => {
      const msg = event.data;

      if (msg.type === 'batch') {
        const batch = msg.records;
        writeChain = writeChain.then(async () => {
          await bulkPut('epg', batch);
          onProgress({
            title: 'Guia EPG XMLTV',
            detail: `${msg.count.toLocaleString('pt-PT')} programas (próximas 48h)...`,
            percent: Math.max(25, msg.progress)
          });
        });
        return;
      }

      if (msg.type === 'done') {
        writeChain
          .then(async () => {
            const stats = await countProfileStats(profile.id);
            const updated = {
              ...profile,
              epgLastSync: Date.now(),
              stats
            };
            await saveProfile(updated);
            worker.terminate();
            onProgress({
              title: 'EPG Atualizado',
              detail: `${msg.count.toLocaleString('pt-PT')} programas guardados.`,
              percent: 100
            });
            resolve({ profile: updated, count: msg.count });
          })
          .catch((err) => {
            worker.terminate();
            reject(err);
          });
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

    worker.postMessage({ profileId: profile.id, xmlText, batchSize: 1500 });
  });
}

function fmtHour(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function getEpgNowNext(epgMap, tvgKey, shiftHours = 0, nowTs = Date.now()) {
  if (!epgMap || !tvgKey) return null;
  const list = epgMap.get(tvgKey);
  if (!list || list.length === 0) return null;

  const shiftMs = (Number(shiftHours) || 0) * 3600000;

  let current = null;
  let next = null;

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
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
      if (i + 1 < list.length) {
        const np = list[i + 1];
        const ns = np.startTs + shiftMs;
        next = {
          title: np.title,
          startTs: ns,
          time: fmtHour(ns)
        };
      }
      break;
    }

    if (s > nowTs) {
      next = {
        title: p.title,
        startTs: s,
        time: fmtHour(s)
      };
      break;
    }
  }

  if (!current && !next) return null;
  return { current, next };
}

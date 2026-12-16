/**
 * Orquestrador de importação M3U (v2.33.0) — não-destrutivo e patchProfile atómico
 */

import { httpDownloadToLocalUrl, httpGetText } from '../core/http.js';
import { countProfileStats, openDatabase, patchProfile } from '../core/db.js';

function runWorkerImport(payload, profile, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('js/providers/m3u-worker.js');

    worker.onmessage = async (event) => {
      const msg = event.data;

      if (msg.type === 'progress') {
        onProgress({
          title: 'A importar canais M3U',
          detail: `${msg.totalChannels.toLocaleString('pt-PT')} canais de TV guardados...`,
          percent: Math.max(15, msg.progress)
        });
        return;
      }

      if (msg.type === 'done') {
        try {
          const stats = await countProfileStats(profile.id);
          const patch = {
            lastSync: Date.now(),
            stats
          };
          if (!profile.epgUrl && msg.detectedEpgUrl) {
            patch.epgUrl = msg.detectedEpgUrl;
          }
          const updated = await patchProfile(profile.id, patch, profile);
          worker.terminate();
          onProgress({
            title: 'Concluído',
            detail: `${msg.totalChannels} canais de TV importados.`,
            percent: 100
          });
          resolve({ profile: updated, totalChannels: msg.totalChannels, skippedVod: msg.skippedVod });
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
      reject(new Error(err.message || 'Falha no Web Worker M3U.'));
    };

    worker.postMessage(payload);
  });
}

export async function importM3uFromUrl(profile, onProgress = () => {}) {
  onProgress({
    title: 'Lista M3U (Link)',
    detail: 'A descarregar lista remota...',
    percent: 10
  });

  const localDl = await httpDownloadToLocalUrl(profile.m3uUrl, { timeoutMs: 85000 });
  if (localDl) {
    try {
      await openDatabase();
      return await runWorkerImport(
        { type: 'parse_url', url: localDl.url, sizeBytes: localDl.sizeBytes, profileId: profile.id, batchSize: 1500 },
        profile,
        onProgress
      );
    } finally {
      await localDl.cleanup();
    }
  }

  const text = await httpGetText(profile.m3uUrl);
  if (!text || !text.includes('#EXT')) {
    throw new Error('O link devolveu conteúdo inválido (não parece uma lista M3U).');
  }

  await openDatabase();

  return runWorkerImport(
    { type: 'parse_text', text, profileId: profile.id, batchSize: 1500 },
    profile,
    onProgress
  );
}

export async function importM3uFromFile(profile, file, onProgress = () => {}) {
  if (!file) {
    throw new Error('Seleciona um ficheiro .m3u ou .m3u8 primeiro.');
  }

  onProgress({
    title: 'Lista M3U (Ficheiro)',
    detail: `A ler ${file.name}...`,
    percent: 8
  });

  await openDatabase();

  return runWorkerImport(
    { type: 'parse_file', file, profileId: profile.id, batchSize: 1500 },
    profile,
    onProgress
  );
}

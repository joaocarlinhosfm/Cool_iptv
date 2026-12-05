/**
 * Orquestrador de importação M3U (100% TV em Direto)
 */

import { httpGetText } from '../core/http.js';
import { bulkPut, clearProfileCatalog, countProfileStats, saveProfile } from '../core/db.js';

function runWorkerImport(payload, profile, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('js/providers/m3u-worker.js');
    let writeChain = Promise.resolve();

    worker.onmessage = (event) => {
      const msg = event.data;

      if (msg.type === 'batch') {
        const batch = msg.channels;
        writeChain = writeChain.then(async () => {
          await bulkPut('channels', batch);
          onProgress({
            title: 'A importar canais M3U',
            detail: `${msg.totalChannels.toLocaleString('pt-PT')} canais de TV processados...`,
            percent: Math.max(15, msg.progress)
          });
        });
        return;
      }

      if (msg.type === 'done') {
        writeChain
          .then(async () => {
            onProgress({
              title: 'A finalizar',
              detail: 'A guardar categorias no IndexedDB...',
              percent: 98
            });
            await bulkPut('categories', msg.categories);
            const stats = await countProfileStats(profile.id);
            const updated = {
              ...profile,
              epgUrl: profile.epgUrl || msg.detectedEpgUrl || '',
              lastSync: Date.now(),
              stats
            };
            await saveProfile(updated);
            worker.terminate();
            onProgress({
              title: 'Concluído',
              detail: `${msg.totalChannels} canais de TV importados.`,
              percent: 100
            });
            resolve({ profile: updated, totalChannels: msg.totalChannels, skippedVod: msg.skippedVod });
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

  const text = await httpGetText(profile.m3uUrl);
  if (!text || !text.includes('#EXT')) {
    throw new Error('O link devolveu conteúdo inválido (não parece uma lista M3U).');
  }

  await clearProfileCatalog(profile.id);

  return runWorkerImport(
    { type: 'parse_text', text, profileId: profile.id, batchSize: 1000 },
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

  await clearProfileCatalog(profile.id);

  return runWorkerImport(
    { type: 'parse_file', file, profileId: profile.id, batchSize: 1000 },
    profile,
    onProgress
  );
}

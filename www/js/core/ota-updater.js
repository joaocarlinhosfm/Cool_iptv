/**
 * Sistema de Atualizações OTA (Over-the-Air) VORTA via GitHub Releases
 * - Verifica version.json da release 'latest' do repositório público
 * - Descarrega e instala o APK diretamente no telemóvel ou Android TV via NativePlayer
 */

import { httpGetPublicJson } from './http.js';
import { OTA_CONFIG } from './ota-config.js';

function getNativePlayer() {
  return window.Capacitor?.Plugins?.NativePlayer || null;
}

export async function getInstalledAppVersion() {
  const np = getNativePlayer();
  if (np && typeof np.getAppVersion === 'function') {
    try {
      const info = await np.getAppVersion();
      return {
        versionCode: Number(info?.versionCode) || OTA_CONFIG.versionCode || 1,
        versionName: String(info?.versionName || OTA_CONFIG.versionName || '2.4.0')
      };
    } catch {}
  }
  return {
    versionCode: OTA_CONFIG.versionCode || 1,
    versionName: OTA_CONFIG.versionName || '2.4.0'
  };
}

export async function checkForOtaUpdate() {
  const repo = (OTA_CONFIG.repo || '').trim();
  const installed = await getInstalledAppVersion();
  if (!repo) {
    return { supported: false, hasUpdate: false, installed, remote: null };
  }

  const versionUrl = `https://github.com/${repo}/releases/download/latest/version.json`;
  const remote = await httpGetPublicJson(versionUrl, {
    params: { t: Date.now() },
    timeoutMs: 12000
  });

  const remoteCode = Number(remote?.versionCode) || 0;
  const apkUrl = String(remote?.apkUrl || `https://github.com/${repo}/releases/download/latest/vorta-latest.apk`);
  const hasUpdate = remoteCode > installed.versionCode && Boolean(apkUrl);

  return {
    supported: true,
    hasUpdate,
    installed,
    remote: {
      versionCode: remoteCode,
      versionName: String(remote?.versionName || ''),
      notes: String(remote?.notes || 'Nova versão disponível com melhorias e correções.'),
      apkUrl
    }
  };
}

export async function downloadAndInstallOta(remote, { setLoading, toast }) {
  const np = getNativePlayer();
  if (!np || typeof np.downloadAndInstallUpdate !== 'function') {
    if (remote?.apkUrl) {
      window.open(remote.apkUrl, '_blank');
    }
    return;
  }

  let progressListener = null;
  try {
    setLoading(true, {
      title: `A descarregar VORTA v${remote.versionName || ''}`,
      detail: 'A ligar ao servidor de atualizações...',
      percent: 2
    });

    if (typeof np.addListener === 'function') {
      progressListener = await np.addListener('otaProgress', (ev) => {
        const pct = Number(ev?.percent) || 0;
        const dl = ev?.downloadedMb ? `${ev.downloadedMb} MB` : '';
        const tot = ev?.totalMb ? ` / ${ev.totalMb} MB` : '';
        setLoading(true, {
          title: `A descarregar VORTA v${remote.versionName || ''}`,
          detail: dl ? `${dl}${tot}` : 'A transferir APK...',
          percent: pct
        });
      });
    }

    await np.downloadAndInstallUpdate({ url: remote.apkUrl });
    setLoading(false);
    toast('Instalador aberto — confirma em Atualizar.');
  } catch (err) {
    setLoading(false);
    toast(`Erro na atualização: ${err?.message || err}`);
  } finally {
    if (progressListener && typeof progressListener.remove === 'function') {
      try {
        await progressListener.remove();
      } catch {}
    }
  }
}

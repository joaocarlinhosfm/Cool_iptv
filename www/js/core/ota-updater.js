/**
 * Sistema de Atualizações OTA (Over-the-Air) VORTA via GitHub Releases (v2.33.0)
 * - Verifica version.json da release 'latest'
 * - Valida integridade SHA-256 e permissão canRequestPackageInstalls() no Android nativo
 */

import { httpGetPublicJson } from './http.js';
import { OTA_CONFIG } from './ota-config.js';
import { APP_VERSION } from './utils.js';
import { logWarn } from './logger.js';

function getNativePlayer() {
  return window.Capacitor?.Plugins?.NativePlayer || null;
}

async function getInstalledAppVersion() {
  const np = getNativePlayer();
  if (np && typeof np.getAppVersion === 'function') {
    try {
      const info = await np.getAppVersion();
      return {
        versionCode: Number(info?.versionCode) || OTA_CONFIG.versionCode || 1,
        versionName: String(info?.versionName || OTA_CONFIG.versionName || APP_VERSION)
      };
    } catch (err) {
      logWarn('ota.getVersion', err);
    }
  }
  return {
    versionCode: OTA_CONFIG.versionCode || 1,
    versionName: OTA_CONFIG.versionName || APP_VERSION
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
  const expectedPrefix = `https://github.com/${repo}/releases/download/`;
  const rawApkUrl = String(remote?.apkUrl || `${expectedPrefix}latest/vorta-latest.apk`).trim();
  const apkUrl = rawApkUrl.toLowerCase().startsWith(expectedPrefix.toLowerCase())
    ? rawApkUrl
    : `${expectedPrefix}latest/vorta-latest.apk`;
  const sha256 = String(remote?.sha256 || '').trim().toLowerCase();
  const hasValidSha = /^[0-9a-f]{64}$/.test(sha256);
  const hasUpdate = remoteCode > installed.versionCode && Boolean(apkUrl) && hasValidSha;

  return {
    supported: true,
    hasUpdate,
    installed,
    remote: {
      versionCode: remoteCode,
      versionName: String(remote?.versionName || ''),
      notes: String(remote?.notes || 'Nova versão disponível com melhorias e correções.'),
      sha256,
      apkUrl
    }
  };
}

export async function downloadAndInstallOta(remote, { setLoading, toast }) {
  const np = getNativePlayer();
  if (!np || typeof np.downloadAndInstallUpdate !== 'function') {
    if (remote?.apkUrl) {
      window.open(remote.apkUrl, '_blank', 'noopener,noreferrer');
    }
    return;
  }

  if (!/^[0-9a-f]{64}$/.test(String(remote?.sha256 || ''))) {
    toast('Atualização bloqueada: assinatura SHA-256 em falta.');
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

    const res = await np.downloadAndInstallUpdate({
      url: remote.apkUrl,
      sha256: remote.sha256 || ''
    });
    setLoading(false);
    if (res?.needsPermission) {
      toast('Autoriza "Instalar apps desconhecidas" para a VORTA e toca novamente em Procurar.', 5000);
    } else {
      toast('Instalador aberto — confirma em Atualizar.');
    }
  } catch (err) {
    setLoading(false);
    toast(`Erro na atualização: ${err?.message || err}`);
  } finally {
    if (progressListener && typeof progressListener.remove === 'function') {
      try {
        await progressListener.remove();
      } catch (err) {
        logWarn('ota.removeListener', err);
      }
    }
  }
}

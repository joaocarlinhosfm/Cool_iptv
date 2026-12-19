/**
 * Ações de Perfil, Rede (WireGuard / Proxy) e seleção de canal de jogo extraídas de workspace.js (VORTA)
 */

import { patchProfile } from '../../core/db.js';
import { focusManager } from '../../core/focus.js';
import { VORTA_THEMES, applyTheme } from '../../core/themes.js';
import {
  applyNativeProxy,
  connectNativeWireGuard,
  disconnectNativeWireGuard,
  normalizeNetworkConfig,
  testNativeNetwork
} from '../../core/network.js';
import { groupMatchSourcesByChannel } from '../../providers/sports-matcher.js';

export function createProfileTabOptions({
  getProfile,
  setProfile,
  getWgStatus,
  setWgStatus,
  getEpgCount,
  getIsSyncingEpg,
  ctx,
  recomputeMatches,
  repaintProfile,
  runEpgSync,
  openSportsPrefsModal
}) {
  const activeProfile = getProfile();
  return {
    profile: activeProfile,
    epgCount: getEpgCount(),
    isSyncingEpg: getIsSyncingEpg(),
    wgStatus: getWgStatus(),
    onManageLists: () => ctx.openProfiles(),
    onOpenSportsPrefs: openSportsPrefsModal,
    onChangeTheme: async (themeId) => {
      const cur = getProfile();
      const applied = applyTheme(themeId);
      setProfile(await patchProfile(cur.id, { preferences: { theme: applied } }, cur));
      const themeMeta = VORTA_THEMES.find((t) => t.id === applied);
      ctx.toast(`Tema: ${themeMeta?.name || applied}`);
    },
    onSaveSettings: async (updated) => {
      const cur = getProfile();
      setProfile(
        await patchProfile(
          cur.id,
          {
            epgUrl: updated.epgUrl,
            tmdbToken: updated.tmdbToken,
            rdAddons: updated.rdAddons,
            preferences: updated.preferences
          },
          cur
        )
      );
      await recomputeMatches();
      focusManager.clearFocusGroup();
      repaintProfile();
      ctx.toast('Definições guardadas');
    },
    onSyncEpg: async (updated) => {
      const cur = getProfile();
      setProfile(await patchProfile(cur.id, { epgUrl: updated.epgUrl, preferences: updated.preferences }, cur));
      await runEpgSync({ silent: false });
      repaintProfile();
    },
    onSaveNetwork: async (nextNet, { silent = false } = {}) => {
      const cleanNet = normalizeNetworkConfig(nextNet);
      if (cleanNet.proxyMode !== 'off' && !cleanNet.proxyHost) {
        ctx.toast('Indica o servidor do proxy.');
        return;
      }
      try {
        await applyNativeProxy(cleanNet);
        const cur = getProfile();
        setProfile(await patchProfile(cur.id, { network: cleanNet }, cur));
        if (!silent) {
          ctx.toast(
            cleanNet.proxyMode === 'off'
              ? 'Proxy desativado'
              : `Proxy ${cleanNet.proxyMode.toUpperCase()} guardado (${cleanNet.proxyHost}:${cleanNet.proxyPort})`
          );
        }
      } catch (err) {
        ctx.toast(`Erro no proxy: ${err?.message || err}`);
      }
    },
    onToggleWireGuard: async ({ connect, network }) => {
      const cleanNet = normalizeNetworkConfig(network);
      try {
        if (connect) {
          if (!cleanNet.wgConfig) {
            ctx.toast('Importa ou cola primeiro o ficheiro .conf do WireGuard.');
            return getWgStatus();
          }
          const cur = getProfile();
          setProfile(await patchProfile(cur.id, { network: cleanNet }, cur));
          const res = await connectNativeWireGuard(cleanNet.wgConfig, cleanNet.wgAppOnly);
          if (res?.permissionDenied) {
            ctx.toast('Permissão VPN recusada pelo Android.');
            const nextSt = { connected: false, endpoint: '' };
            setWgStatus(nextSt);
            return nextSt;
          }
          const nextSt = { connected: Boolean(res?.connected), endpoint: String(res?.endpoint || '') };
          setWgStatus(nextSt);
          ctx.toast(nextSt.connected ? 'WireGuard ligado' : 'WireGuard desligado');
          return nextSt;
        }
        await disconnectNativeWireGuard();
        const nextSt = { connected: false, endpoint: '' };
        setWgStatus(nextSt);
        ctx.toast('WireGuard desligado');
        return nextSt;
      } catch (err) {
        ctx.toast(`Erro WireGuard: ${err?.message || err}`);
        return getWgStatus();
      }
    },
    onTestNetwork: async () => {
      try {
        const res = await testNativeNetwork();
        const via =
          res.wireguard && res.proxyActive
            ? 'WireGuard + Proxy'
            : res.wireguard
            ? 'WireGuard'
            : res.proxyActive
            ? 'Proxy'
            : 'Direto (1.1.1.1)';
        const ipPart = res.ip ? `${res.ip}${res.loc ? ` (${res.loc})` : ''}` : `HTTP ${res.status}`;
        ctx.toast(`${via} · ${ipPart} · ${res.latencyMs}ms`, 4500);
      } catch (err) {
        ctx.toast(`Teste falhou: ${err?.message || err}`, 4000);
      }
    },
    onCheckUpdates: () => ctx.checkForUpdates?.(),
    onOpenDiagnostics: () => ctx.openDiagnostics?.()
  };
}

export async function resolveMatchWatchPlaylist(match, pickMatchChannel) {
  if (!match) return null;
  const options =
    Array.isArray(match.channelOptions) && match.channelOptions.length > 0
      ? match.channelOptions
      : groupMatchSourcesByChannel(match.sources || []);
  if (options.length === 0) return null;

  let chosenOption = options[0];
  if (options.length > 1) {
    const matchTitle =
      match.artwork?.homeName && match.artwork?.awayName
        ? `${match.artwork.homeName} vs ${match.artwork.awayName}`
        : match.title || 'Escolher Canal';
    chosenOption = await pickMatchChannel({
      title: matchTitle,
      subtitle: 'Este jogo dá em mais do que um canal. Escolhe o canal:',
      options
    });
    if (!chosenOption) return null;
  }

  const playlist = [];
  const seen = new Set();
  const pushUnique = (ch) => {
    if (ch && !seen.has(ch.id)) {
      seen.add(ch.id);
      playlist.push(ch);
    }
  };
  pushUnique(chosenOption.best);
  (chosenOption.variants || []).forEach(pushUnique);
  options.forEach((opt) => pushUnique(opt.best));
  return { best: chosenOption.best, playlist };
}

/**
 * Adaptador Xtream Codes — 100% TV em Direto (player_api.php)
 * Inclui indexação global em background de todos os canais em direto para o Hub de Jogos.
 */

import { httpGetJson, normalizeServerUrl } from '../core/http.js';
import {
  bulkPut,
  clearCategoryChannels,
  countProfileStats,
  getChannelsByCategory,
  patchProfile,
  pruneProfileRecordsNotInSet
} from '../core/db.js';

function apiEndpoint(serverUrl) {
  return `${normalizeServerUrl(serverUrl)}/player_api.php`;
}

export async function authenticateXtream(serverUrl, username, password) {
  const cleanServer = normalizeServerUrl(serverUrl);
  if (!cleanServer || !username || !password) {
    throw new Error('Preenche o URL do servidor, utilizador e palavra-passe.');
  }

  const data = await httpGetJson(apiEndpoint(cleanServer), {
    params: { username, password }
  });

  const userInfo = data?.user_info;
  if (!userInfo || Number(userInfo.auth) !== 1) {
    throw new Error('Credenciais Xtream inválidas ou conta inativa.');
  }

  const expTs = userInfo.exp_date ? Number(userInfo.exp_date) * 1000 : null;

  return {
    serverUrl: cleanServer,
    status: userInfo.status || 'Active',
    expiresAt: expTs && !Number.isNaN(expTs) ? expTs : null,
    maxConnections: Number(userInfo.max_connections) || 1,
    epgUrl: `${cleanServer}/xmltv.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`
  };
}

export async function syncXtreamLiveCategories(profile, onProgress = () => {}) {
  const baseUrl = apiEndpoint(profile.serverUrl);
  const params = {
    username: profile.username,
    password: profile.password,
    action: 'get_live_categories'
  };

  onProgress({ title: 'VORTA · Xtream Codes', detail: 'A obter categorias de TV em direto...', percent: 35 });

  const raw = await httpGetJson(baseUrl, { params });
  const liveRaw = Array.isArray(raw) ? raw : [];

  onProgress({ title: 'VORTA · Xtream Codes', detail: 'A guardar categorias localmente...', percent: 80 });

  const normalized = liveRaw.map((cat, idx) => ({
    id: `${profile.id}:live:${cat.category_id}`,
    profileId: profile.id,
    rawCategoryId: String(cat.category_id),
    name: String(cat.category_name || 'Sem categoria').trim(),
    sortOrder: idx
  }));

  if (normalized.length > 0) {
    await bulkPut('categories', normalized);
    await pruneProfileRecordsNotInSet('categories', profile.id, new Set(normalized.map((c) => c.id)));
  }

  const stats = await countProfileStats(profile.id);
  const updated = await patchProfile(
    profile.id,
    { lastSync: Date.now(), allStreamsIndexedAt: null, stats },
    profile
  );

  onProgress({ title: 'Sincronizado', detail: `${normalized.length} categorias de TV guardadas.`, percent: 100 });
  return updated;
}

function mapXtreamLiveEntry(profile, categoryId, entry, idx) {
  const streamId = String(entry.stream_id ?? idx);
  const name = String(entry.name || `Canal ${streamId}`).trim();
  const tvgId = String(entry.epg_channel_id || '').trim();
  return {
    id: `${profile.id}:live:${streamId}`,
    sortOrder: idx,
    profileId: profile.id,
    categoryId,
    streamId,
    name,
    nameLower: name.toLowerCase(),
    logo: entry.stream_icon || '',
    tvgId,
    tvgKey: tvgId.toLowerCase(),
    streamUrl: ''
  };
}

export async function loadXtreamLiveChannels(profile, category, { forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = await getChannelsByCategory(profile.id, category.id, 10000);
    if (cached.length > 0) {
      return { channels: cached, fromCache: true };
    }
  }

  const rawChannels = await httpGetJson(apiEndpoint(profile.serverUrl), {
    params: {
      username: profile.username,
      password: profile.password,
      action: 'get_live_streams',
      category_id: category.rawCategoryId
    },
    timeoutMs: 35000
  });

  if (!Array.isArray(rawChannels)) {
    return { channels: [], fromCache: false };
  }

  const normalized = rawChannels.map((entry, idx) =>
    mapXtreamLiveEntry(profile, category.id, entry, idx)
  );

  await clearCategoryChannels(profile.id, category.id);
  await bulkPut('channels', normalized);

  return { channels: normalized, fromCache: false };
}

/**
 * Indexação silenciosa em segundo plano de todos os canais em direto da conta Xtream.
 * Garante que o botão "Ver Jogo" encontra sempre o canal (mesmo em categorias nunca abertas).
 */
export async function syncAllXtreamLiveChannels(profile) {
  if (!profile || profile.type !== 'xtream') return { profile, count: 0 };

  const rawChannels = await httpGetJson(apiEndpoint(profile.serverUrl), {
    params: {
      username: profile.username,
      password: profile.password,
      action: 'get_live_streams'
    },
    timeoutMs: 60000
  });

  if (!Array.isArray(rawChannels) || rawChannels.length === 0) {
    return { profile, count: 0 };
  }

  const validChannelIds = new Set();
  const batchSize = 1500;
  for (let i = 0; i < rawChannels.length; i += batchSize) {
    const slice = rawChannels.slice(i, i + batchSize);
    const normalized = slice.map((entry, offset) => {
      const catId = `${profile.id}:live:${entry.category_id ?? '0'}`;
      const rec = mapXtreamLiveEntry(profile, catId, entry, i + offset);
      validChannelIds.add(rec.id);
      return rec;
    });
    await bulkPut('channels', normalized);
    // Ceder um frame ao browser para não travar animações/scroll
    await new Promise((r) => setTimeout(r, 12));
  }

  // Remove canais apagados no servidor Xtream para manter o IndexedDB limpo
  await pruneProfileRecordsNotInSet('channels', profile.id, validChannelIds);

  const stats = await countProfileStats(profile.id);
  const updated = await patchProfile(
    profile.id,
    { allStreamsIndexedAt: Date.now(), stats },
    profile
  );

  return { profile: updated, count: rawChannels.length };
}

export function buildXtreamLiveUrl(profile, streamId, liveFormat = 'm3u8') {
  const base = normalizeServerUrl(profile.serverUrl);
  const user = encodeURIComponent(profile.username);
  const pass = encodeURIComponent(profile.password);
  const ext = liveFormat === 'ts' ? 'ts' : 'm3u8';
  return `${base}/live/${user}/${pass}/${streamId}.${ext}`;
}

export function resolveChannelUrl(profile, channel, liveFormatOverride = null) {
  if (profile.type === 'xtream') {
    const fmt = liveFormatOverride || profile.preferences?.liveFormat || 'm3u8';
    return buildXtreamLiveUrl(profile, channel.streamId, fmt);
  }
  return channel.streamUrl;
}

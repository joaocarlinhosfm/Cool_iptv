/**
 * Adaptador da API Xtream Codes (player_api.php)
 * Suporta autenticação, sincronização de categorias, carregamento sob demanda
 * e resolução dinâmica de URLs HLS (.m3u8) / MPEG-TS (.ts).
 */

import { httpGetJson, normalizeServerUrl } from '../core/http.js';
import {
  bulkPut,
  clearCategoryItems,
  clearProfileCatalog,
  countProfileStats,
  getItemsByCategory,
  saveProfile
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
    activeCons: Number(userInfo.active_cons) || 0,
    allowedFormats: Array.isArray(userInfo.allowed_output_formats)
      ? userInfo.allowed_output_formats
      : ['m3u8', 'ts'],
    epgUrl: `${cleanServer}/xmltv.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`
  };
}

export async function syncXtreamCategories(profile, onProgress = () => {}) {
  const baseUrl = apiEndpoint(profile.serverUrl);
  const baseParams = { username: profile.username, password: profile.password };

  onProgress({ title: 'Xtream Codes', detail: 'A obter categorias de TV em direto...', percent: 20 });
  const liveRaw = await safeCategoryFetch(baseUrl, { ...baseParams, action: 'get_live_categories' });

  onProgress({ title: 'Xtream Codes', detail: 'A obter categorias de Filmes...', percent: 50 });
  const vodRaw = await safeCategoryFetch(baseUrl, { ...baseParams, action: 'get_vod_categories' });

  onProgress({ title: 'Xtream Codes', detail: 'A obter categorias de Séries...', percent: 75 });
  const seriesRaw = await safeCategoryFetch(baseUrl, { ...baseParams, action: 'get_series_categories' });

  onProgress({ title: 'Xtream Codes', detail: 'A guardar categorias no IndexedDB...', percent: 90 });

  await clearProfileCatalog(profile.id);

  const normalized = [
    ...mapCategories(profile.id, 'live', liveRaw),
    ...mapCategories(profile.id, 'movie', vodRaw),
    ...mapCategories(profile.id, 'series', seriesRaw)
  ];

  await bulkPut('categories', normalized);

  const stats = await countProfileStats(profile.id);
  const updated = {
    ...profile,
    lastSync: Date.now(),
    stats
  };
  await saveProfile(updated);

  onProgress({ title: 'Xtream Codes', detail: 'Categorias sincronizadas.', percent: 100 });
  return updated;
}

async function safeCategoryFetch(url, params) {
  try {
    const res = await httpGetJson(url, { params });
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

function mapCategories(profileId, section, rawList) {
  return rawList.map((cat, idx) => ({
    id: `${profileId}:${section}:${cat.category_id}`,
    profileId,
    section,
    rawCategoryId: String(cat.category_id),
    name: String(cat.category_name || 'Sem categoria').trim(),
    sortOrder: idx
  }));
}

export async function loadXtreamCategoryItems(profile, section, category, { forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = await getItemsByCategory(profile.id, section, category.id, 10000);
    if (cached.length > 0) {
      return { items: cached, fromCache: true };
    }
  }

  const actionMap = {
    live: 'get_live_streams',
    movie: 'get_vod_streams',
    series: 'get_series'
  };

  const action = actionMap[section];
  if (!action) throw new Error(`Secção desconhecida: ${section}`);

  const rawItems = await httpGetJson(apiEndpoint(profile.serverUrl), {
    params: {
      username: profile.username,
      password: profile.password,
      action,
      category_id: category.rawCategoryId
    },
    timeoutMs: 35000
  });

  if (!Array.isArray(rawItems)) {
    return { items: [], fromCache: false };
  }

  const normalized = rawItems.map((entry, idx) =>
    normalizeXtreamItem(profile, section, category.id, entry, idx)
  );

  await clearCategoryItems(profile.id, section, category.id);
  await bulkPut('items', normalized);

  return { items: normalized, fromCache: false };
}

function normalizeXtreamItem(profile, section, categoryId, entry, idx) {
  const streamId = String(entry.stream_id ?? entry.series_id ?? idx);
  const name = String(entry.name || entry.title || `Item ${streamId}`).trim();
  const containerExt = entry.container_extension || (section === 'live' ? 'm3u8' : 'mp4');

  return {
    id: `${profile.id}:${section}:${streamId}`,
    profileId: profile.id,
    section,
    categoryId,
    streamId,
    name,
    nameLower: name.toLowerCase(),
    logo: entry.stream_icon || entry.cover || '',
    tvgId: entry.epg_channel_id || '',
    containerExt,
    streamUrl: buildXtreamStreamUrl(profile, section, streamId, containerExt),
    meta: {
      rating: entry.rating || '',
      plot: entry.plot || '',
      releaseDate: entry.releaseDate || entry.added || ''
    }
  };
}

export function buildXtreamStreamUrl(profile, section, streamId, containerExt = 'm3u8', liveFormat = 'm3u8') {
  const base = normalizeServerUrl(profile.serverUrl);
  const user = encodeURIComponent(profile.username);
  const pass = encodeURIComponent(profile.password);

  if (section === 'live') {
    const ext = liveFormat === 'ts' ? 'ts' : 'm3u8';
    return `${base}/live/${user}/${pass}/${streamId}.${ext}`;
  }
  if (section === 'movie') {
    const ext = containerExt || 'mp4';
    return `${base}/movie/${user}/${pass}/${streamId}.${ext}`;
  }
  return `${base}/player_api.php?username=${user}&password=${pass}&action=get_series_info&series_id=${streamId}`;
}

export function resolvePlayableUrl(profile, item, liveFormatOverride = null) {
  if (profile.type === 'xtream') {
    const liveFormat = liveFormatOverride || profile.preferences?.liveFormat || 'm3u8';
    return buildXtreamStreamUrl(profile, item.section, item.streamId, item.containerExt, liveFormat);
  }
  return item.streamUrl;
}

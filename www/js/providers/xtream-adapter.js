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
  const tvArchive = Number(entry.tv_archive) === 1;
  const tvArchiveDuration = Math.max(0, Number(entry.tv_archive_duration) || 0);
  const rec = {
    id: `${profile.id}:live:${streamId}`,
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
  if (tvArchive) {
    rec.tvArchive = true;
    rec.tvArchiveDuration = tvArchiveDuration || 3;
  }
  return rec;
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

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatXtreamTimeshiftStartUtc(startTsMs) {
  const d = new Date(Number(startTsMs) || 0);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}:${pad2(d.getUTCHours())}-${pad2(d.getUTCMinutes())}`;
}

export function buildXtreamCatchupUrl(profile, streamId, startTsMs, endTsMs, liveFormat = 'ts') {
  if (!profile || !profile.serverUrl || !profile.username || !profile.password || !streamId) return '';
  const startMs = Number(startTsMs) || 0;
  if (startMs <= 0) return '';
  const endMs = Number(endTsMs) > startMs ? Number(endTsMs) : startMs + 120 * 60000;
  const durationMin = Math.max(5, Math.min(360, Math.ceil((endMs - startMs) / 60000)));
  const startFormatted = formatXtreamTimeshiftStartUtc(startMs);
  if (!startFormatted) return '';
  const base = normalizeServerUrl(profile.serverUrl);
  const user = encodeURIComponent(profile.username);
  const pass = encodeURIComponent(profile.password);
  const ext = liveFormat === 'm3u8' ? 'm3u8' : 'ts';
  return `${base}/timeshift/${user}/${pass}/${durationMin}/${startFormatted}/${streamId}.${ext}`;
}

function applyM3uCatchupTemplate(template, baseUrl, startMs, endMs) {
  const d = new Date(startMs);
  const startSec = Math.floor(startMs / 1000);
  const endSec = Math.floor(endMs / 1000);
  const durSec = Math.max(60, endSec - startSec);
  const Y = String(d.getUTCFullYear());
  const m = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  const H = pad2(d.getUTCHours());
  const M = pad2(d.getUTCMinutes());
  const S = pad2(d.getUTCSeconds());

  return String(template || '')
    .replace(/\$\{start\}|\{utc\}|\{start\}/gi, String(startSec))
    .replace(/\$\{end\}|\{utcend\}|\{end\}/gi, String(endSec))
    .replace(/\$\{duration\}|\{duration\}/gi, String(durSec))
    .replace(/\{Y\}/g, Y)
    .replace(/\{m\}/g, m)
    .replace(/\{d\}/g, day)
    .replace(/\{H\}/g, H)
    .replace(/\{M\}/g, M)
    .replace(/\{S\}/g, S)
    .replace(/\{url\}/gi, baseUrl);
}

export function buildChannelCatchupUrl(profile, channel, startTsMs, endTsMs, nowTs = Date.now()) {
  if (!profile || !channel) return '';
  const startMs = Number(startTsMs) || 0;
  if (startMs <= 0 || startMs >= nowTs - 60000) return '';
  const effectiveEndMs = Number(endTsMs) > startMs ? Number(endTsMs) : Math.min(nowTs + 3600000, startMs + 120 * 60000);

  if (profile.type === 'xtream') {
    if (!channel.tvArchive || !channel.streamId) return '';
    const maxAgeMs = Math.max(1, Number(channel.tvArchiveDuration) || 3) * 86400000;
    if (nowTs - startMs > maxAgeMs) return '';
    const fmt = profile.preferences?.liveFormat === 'm3u8' ? 'm3u8' : 'ts';
    return buildXtreamCatchupUrl(profile, channel.streamId, startMs, effectiveEndMs, fmt);
  }

  const cu = channel.catchup;
  const baseUrl = String(channel.streamUrl || channel.url || '').trim();
  if (!cu || !baseUrl) return '';
  const maxAgeMs = Math.max(1, Number(cu.days) || 3) * 86400000;
  if (nowTs - startMs > maxAgeMs) return '';

  const mode = String(cu.mode || 'default').toLowerCase();
  const source = String(cu.source || '').trim();
  if (source) {
    const built = applyM3uCatchupTemplate(source, baseUrl, startMs, effectiveEndMs);
    if (/^https?:\/\//i.test(built)) return built;
    if (mode === 'append') {
      return `${baseUrl}${built}`;
    }
  }
  if (mode === 'shift' || mode === 'flussonic') {
    const startSec = Math.floor(startMs / 1000);
    const durSec = Math.max(60, Math.floor((effectiveEndMs - startMs) / 1000));
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}utc=${startSec}&lutc=${Math.floor(nowTs / 1000)}&duration=${durSec}`;
  }
  return '';
}

export function resolveChannelUrl(profile, channel, liveFormatOverride = null) {
  if (profile.type === 'xtream') {
    const fmt = liveFormatOverride || profile.preferences?.liveFormat || 'm3u8';
    return buildXtreamLiveUrl(profile, channel.streamId, fmt);
  }
  return channel.streamUrl || channel.url || '';
}

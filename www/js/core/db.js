/**
 * Base de dados local IndexedDB (vorta_db v3) — Perfis, Canais, EPG XMLTV, Artwork e Cinema VOD
 * Otimizado: limpeza rápida por getAllKeys()/clear(), leitura O(1) de cache e descarte de EPG expirado.
 */

import { logWarn } from './logger.js';
import { MATCH_OBS_TTL_MS } from './utils.js';

const DB_NAME = 'vorta_db';
const DB_VERSION = 3;

let dbPromise = null;

export function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('profiles')) {
        db.createObjectStore('profiles', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('categories')) {
        const store = db.createObjectStore('categories', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
      }

      if (!db.objectStoreNames.contains('channels')) {
        const store = db.createObjectStore('channels', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
        store.createIndex('by_profile_cat', ['profileId', 'categoryId'], { unique: false });
      }

      if (!db.objectStoreNames.contains('epg')) {
        const store = db.createObjectStore('epg', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
        store.createIndex('by_profile_tvg', ['profileId', 'tvgKey'], { unique: false });
      }

      if (!db.objectStoreNames.contains('user_state')) {
        const store = db.createObjectStore('user_state', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
      }

      if (!db.objectStoreNames.contains('artwork_cache')) {
        db.createObjectStore('artwork_cache', { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains('cinema_state')) {
        const store = db.createObjectStore('cinema_state', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try { db.close(); } catch (err) { logWarn('db.versionchange', err); }
        dbPromise = null;
      };
      resolve(db);
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Base de dados bloqueada por outra instância.'));
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Erro ao abrir IndexedDB'));
    };
  });

  return dbPromise;
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro na transação IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('Transação IndexedDB abortada'));
  });
}

export async function bulkPut(storeName, records) {
  if (!records || records.length === 0) return;
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  for (let i = 0; i < records.length; i++) {
    store.put(records[i]);
  }
  await txDone(tx);
}


function getNativeSecretBridge() {
  const np = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativePlayer : null;
  if (np && typeof np.setSecret === 'function' && typeof np.getSecret === 'function') {
    return np;
  }
  return null;
}

function secretKeyForProfile(profileId) {
  return `profile_cred_${profileId}`;
}

async function readProfileSecret(bridge, profileId) {
  try {
    const res = await bridge.getSecret({ key: secretKeyForProfile(profileId) });
    return res?.value ? JSON.parse(res.value) : null;
  } catch (err) {
    logWarn('db.hydrateSecret', err);
    return null;
  }
}

function mergeSecrets(profile, secret) {
  const merged = {
    ...profile,
    password: profile.password || secret.password || '',
    epgUrl: profile.epgUrl || secret.epgUrl || '',
    m3uUrl: profile.m3uUrl || secret.m3uUrl || '',
    tmdbToken: profile.tmdbToken || secret.tmdbToken || '',
    rdAddons: profile.rdAddons?.length ? profile.rdAddons : (secret.rdAddons || [])
  };
  if (profile.network || secret.wgConfig || secret.proxyPass) {
    merged.network = {
      ...(profile.network || {}),
      wgConfig: profile.network?.wgConfig || secret.wgConfig || '',
      proxyPass: profile.network?.proxyPass || secret.proxyPass || ''
    };
  }
  return merged;
}

async function sealProfileForStorage(input) {
  if (!input) return input;
  const { secretsUnavailable, ...rest } = input;
  let profile = rest;
  if (!profile || !profile.id) return profile;
  const bridge = getNativeSecretBridge();
  if (!bridge) return profile;

  // Cofre ilegível na última leitura: nunca apagar o segredo já guardado
  if (secretsUnavailable) {
    const old = await readProfileSecret(bridge, profile.id);
    if (old) profile = mergeSecrets(profile, old);
  }

  const hasM3u = Boolean(profile.m3uUrl);
  const hasPass = Boolean(profile.password);
  const hasSensitiveEpg = typeof profile.epgUrl === 'string' && /password=/i.test(profile.epgUrl);
  const hasTmdb = Boolean(profile.tmdbToken);
  const hasRdAddons = Array.isArray(profile.rdAddons) && profile.rdAddons.length > 0;
  const hasWgConf = Boolean(profile.network?.wgConfig);
  const hasProxyPass = Boolean(profile.network?.proxyPass);
  if (!hasPass && !hasSensitiveEpg && !hasTmdb && !hasRdAddons && !hasWgConf && !hasProxyPass && !hasM3u) {
    if (secretsUnavailable) return profile;
    if (profile.hasSecureCreds && typeof bridge.deleteSecret === 'function') {
      try {
        await bridge.deleteSecret({ key: secretKeyForProfile(profile.id) });
      } catch (err) { logWarn('db.deleteSecret', err); }
      return { ...profile, hasSecureCreds: false };
    }
    return profile;
  }

  try {
    const payload = JSON.stringify({
      password: profile.password || '',
      epgUrl: hasSensitiveEpg ? profile.epgUrl : '',
      m3uUrl: profile.m3uUrl || '',
      tmdbToken: profile.tmdbToken || '',
      rdAddons: hasRdAddons ? profile.rdAddons : [],
      wgConfig: hasWgConf ? profile.network.wgConfig : '',
      proxyPass: hasProxyPass ? profile.network.proxyPass : ''
    });
    const res = await bridge.setSecret({ key: secretKeyForProfile(profile.id), value: payload });
    if (res?.stored) {
      const sanitized = { ...profile, hasSecureCreds: true };
      if (hasPass) sanitized.password = '';
      if (hasM3u) sanitized.m3uUrl = '';
      if (hasSensitiveEpg) sanitized.epgUrl = '';
      if (hasTmdb) sanitized.tmdbToken = '';
      if (hasRdAddons) sanitized.rdAddons = [];
      if (hasWgConf || hasProxyPass) {
        sanitized.network = {
          ...(profile.network || {}),
          wgConfig: '',
          proxyPass: ''
        };
      }
      return sanitized;
    }
  } catch (err) {
    logWarn('db.sealSecret', err);
  }
  // Falha fechada: nunca gravar credenciais em texto simples
  throw new Error('Não foi possível guardar as credenciais em segurança neste dispositivo.');
}

async function hydrateProfileFromKeystore(profile) {
  if (!profile || !profile.id) return profile;
  const bridge = getNativeSecretBridge();
  if (!bridge) return profile;

  const hasPlain =
    Boolean(profile.password) ||
    Boolean(profile.m3uUrl) ||
    (typeof profile.epgUrl === 'string' && /password=/i.test(profile.epgUrl)) ||
    Boolean(profile.tmdbToken) ||
    (Array.isArray(profile.rdAddons) && profile.rdAddons.length > 0) ||
    Boolean(profile.network?.wgConfig) ||
    Boolean(profile.network?.proxyPass);

  // Ler o cofre ANTES de migrar, para não o substituir por dados parciais
  let full = profile;
  if (profile.hasSecureCreds) {
    const secret = await readProfileSecret(bridge, profile.id);
    if (!secret) return { ...profile, secretsUnavailable: true };
    full = mergeSecrets(profile, secret);
  }

  if (hasPlain) {
    try {
      const sealed = await sealProfileForStorage(full);
      const db = await openDatabase();
      const tx = db.transaction('profiles', 'readwrite');
      tx.objectStore('profiles').put(sealed);
      await txDone(tx);
      full = { ...full, hasSecureCreds: true };
    } catch (err) { logWarn('db.migratePlainSecret', err); }
  }
  return full;
}

export async function saveProfile(profile) {
  const toStore = await sealProfileForStorage(profile);
  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').put(toStore);
  await txDone(tx);
  return profile;
}

/**
 * Atualização atómica de perfil: lê o registo fresco do IndexedDB antes de gravar,
 * impedindo que sincronizações longas (ex.: EPG 85 s) sobrescrevam preferências alteradas entretanto.
 */
export async function patchProfile(profileId, patch = {}, fallbackProfile = null) {
  const db = await openDatabase();
  const readTx = db.transaction('profiles', 'readonly');
  const rawFresh = (await reqToPromise(readTx.objectStore('profiles').get(profileId))) || fallbackProfile || { id: profileId };
  const fresh = await hydrateProfileFromKeystore(rawFresh);

  const mergedPrefs =
    patch.preferences || fresh.preferences
      ? { ...(fresh.preferences || {}), ...(patch.preferences || {}) }
      : undefined;
  const mergedNet =
    patch.network || fresh.network
      ? { ...(fresh.network || {}), ...(patch.network || {}) }
      : undefined;

  const updated = {
    ...fresh,
    ...patch
  };
  if (mergedPrefs !== undefined) {
    updated.preferences = mergedPrefs;
  }
  if (mergedNet !== undefined) {
    updated.network = mergedNet;
  }

  const toStore = await sealProfileForStorage(updated);
  const writeTx = db.transaction('profiles', 'readwrite');
  writeTx.objectStore('profiles').put(toStore);
  await txDone(writeTx);
  return updated;
}

/**
 * Remove registos órfãos de um perfil cujo ID não esteja no Set de IDs válidos.
 * Permite importações não-destrutivas (escreve primeiro os novos, limpa órfãos só no fim).
 */
export async function pruneProfileRecordsNotInSet(storeName, profileId, validIdsSet) {
  if (!validIdsSet || validIdsSet.size === 0) return 0;
  const db = await openDatabase();
  const readTx = db.transaction(storeName, 'readonly');
  const keys = await reqToPromise(
    readTx.objectStore(storeName).index('by_profile').getAllKeys(IDBKeyRange.only(profileId))
  );
  if (!keys || keys.length === 0) return 0;

  const staleKeys = [];
  for (let i = 0; i < keys.length; i++) {
    if (!validIdsSet.has(keys[i])) staleKeys.push(keys[i]);
  }
  if (staleKeys.length === 0) return 0;

  const chunkSize = 2500;
  for (let i = 0; i < staleKeys.length; i += chunkSize) {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const end = Math.min(staleKeys.length, i + chunkSize);
    for (let j = i; j < end; j++) {
      store.delete(staleKeys[j]);
    }
    await txDone(tx);
  }
  return staleKeys.length;
}

export async function getProfiles() {
  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readonly');
  const rawList = await reqToPromise(tx.objectStore('profiles').getAll());
  const hydrated = await Promise.all(rawList.map((p) => hydrateProfileFromKeystore(p)));
  return hydrated.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Eliminação rápida por índice: usa store.clear() quando todos os registos pertencem à chave
 * (ex.: 1 único perfil) ou getAllKeys() + deleção direta em bloco (4–6x mais rápida que openCursor).
 */
async function deleteByIndex(storeName, indexName, keyRange) {
  const db = await openDatabase();
  const readTx = db.transaction(storeName, 'readonly');
  const readStore = readTx.objectStore(storeName);
  const [totalCount, keys] = await Promise.all([
    reqToPromise(readStore.count()),
    reqToPromise(readStore.index(indexName).getAllKeys(keyRange))
  ]);

  if (!keys || keys.length === 0) return;

  if (keys.length === totalCount) {
    const clearTx = db.transaction(storeName, 'readwrite');
    clearTx.objectStore(storeName).clear();
    await txDone(clearTx);
    return;
  }

  const chunkSize = 2500;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const end = Math.min(keys.length, i + chunkSize);
    for (let j = i; j < end; j++) {
      store.delete(keys[j]);
    }
    await txDone(tx);
  }
}


export async function clearCategoryChannels(profileId, categoryId) {
  const range = IDBKeyRange.only([profileId, categoryId]);
  await deleteByIndex('channels', 'by_profile_cat', range);
}


export async function deleteProfile(profileId) {
  const range = IDBKeyRange.only(profileId);
  await deleteByIndex('categories', 'by_profile', range);
  await deleteByIndex('channels', 'by_profile', range);
  await deleteByIndex('epg', 'by_profile', range);
  await deleteByIndex('user_state', 'by_profile', range);
  await deleteByIndex('cinema_state', 'by_profile', range);

  const bridge = getNativeSecretBridge();
  if (bridge && typeof bridge.deleteSecret === 'function') {
    try { await bridge.deleteSecret({ key: secretKeyForProfile(profileId) }); } catch (err) { logWarn('db.deleteProfileSecret', err); }
  }

  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').delete(profileId);
  await txDone(tx);
}

export async function getCategories(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('categories', 'readonly');
  const list = await reqToPromise(tx.objectStore('categories').index('by_profile').getAll(IDBKeyRange.only(profileId)));
  return list.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export async function getAllChannels(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('channels', 'readonly');
  const index = tx.objectStore('channels').index('by_profile');
  const all = await reqToPromise(index.getAll(IDBKeyRange.only(profileId)));
  return all.sort(byPlaylistOrder);
}

const byPlaylistOrder = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0);

export async function getChannelsByCategory(profileId, categoryId, limit = 10000) {
  const db = await openDatabase();
  const tx = db.transaction('channels', 'readonly');
  const index = tx.objectStore('channels').index('by_profile_cat');
  const all = await reqToPromise(index.getAll(IDBKeyRange.only([profileId, categoryId])));
  return (all || []).sort(byPlaylistOrder).slice(0, limit);
}

export async function searchChannels(profileId, queryText, limit = 300) {
  const needle = String(queryText || '').trim().toLowerCase();
  if (!needle) return [];

  const db = await openDatabase();
  const tx = db.transaction('channels', 'readonly');
  const index = tx.objectStore('channels').index('by_profile');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only(profileId));
    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && results.length < limit) {
        const val = cursor.value;
        if (val.nameLower && val.nameLower.includes(needle)) {
          results.push(val);
        }
        cursor.continue();
      } else {
        resolve();
      }
    };
    req.onerror = () => reject(req.error);
  });

  return results;
}

export async function countProfileStats(profileId) {
  const db = await openDatabase();
  const tx = db.transaction(['categories', 'channels', 'epg'], 'readonly');
  const range = IDBKeyRange.only(profileId);

  const [categories, channels, epgCount] = await Promise.all([
    reqToPromise(tx.objectStore('categories').index('by_profile').count(range)),
    reqToPromise(tx.objectStore('channels').index('by_profile').count(range)),
    reqToPromise(tx.objectStore('epg').index('by_profile').count(range))
  ]);

  return { categories, channels, epgCount };
}

/* EPG em memória indexado por tvgKey — descarta programas já expirados para poupar RAM */
export async function loadProfileEpgMap(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('epg', 'readonly');
  const all = await reqToPromise(tx.objectStore('epg').index('by_profile').getAll(IDBKeyRange.only(profileId)));
  const map = new Map();
  const cutoffTs = Date.now() - 3600000;

  for (let i = 0; i < all.length; i++) {
    const prog = all[i];
    if (prog.endTs && prog.endTs < cutoffTs) continue;
    let arr = map.get(prog.tvgKey);
    if (!arr) {
      arr = [];
      map.set(prog.tvgKey, arr);
    }
    arr.push(prog);
  }

  for (const arr of map.values()) {
    if (arr.length > 1) {
      arr.sort((a, b) => a.startTs - b.startTs);
    }
  }

  return map;
}

/* Favoritos e Histórico Recente */

function userStateKey(profileId, channelId) {
  return `${profileId}::${channelId}`;
}

async function getUserStates(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('user_state', 'readonly');
  return reqToPromise(tx.objectStore('user_state').index('by_profile').getAll(IDBKeyRange.only(profileId)));
}

export async function getFavoritesSet(profileId) {
  const states = await getUserStates(profileId);
  const favs = new Set();
  for (let i = 0; i < states.length; i++) {
    if (states[i].isFavorite) favs.add(states[i].channelId);
  }
  return favs;
}

export async function toggleFavorite(profileId, channel) {
  const db = await openDatabase();
  const key = userStateKey(profileId, channel.id);
  const tx = db.transaction('user_state', 'readwrite');
  const store = tx.objectStore('user_state');
  const existing = await reqToPromise(store.get(key));

  const nextFav = !(existing && existing.isFavorite);
  store.put({
    id: key,
    profileId,
    channelId: channel.id,
    isFavorite: nextFav,
    lastWatchedTs: existing?.lastWatchedTs || 0,
    channelSnapshot: channel
  });

  await txDone(tx);
  return nextFav;
}

export async function recordWatchHistory(profileId, channel) {
  const db = await openDatabase();
  const key = userStateKey(profileId, channel.id);
  const tx = db.transaction('user_state', 'readwrite');
  const store = tx.objectStore('user_state');
  const existing = await reqToPromise(store.get(key));

  store.put({
    id: key,
    profileId,
    channelId: channel.id,
    isFavorite: Boolean(existing?.isFavorite),
    lastWatchedTs: Date.now(),
    channelSnapshot: channel
  });

  await txDone(tx);
}

export async function getFavoriteChannels(profileId) {
  const states = await getUserStates(profileId);
  return states.filter((s) => s.isFavorite && s.channelSnapshot).map((s) => s.channelSnapshot);
}

export async function getRecentChannels(profileId, limit = 50) {
  const states = await getUserStates(profileId);
  return states
    .filter((s) => s.lastWatchedTs > 0 && s.channelSnapshot)
    .sort((a, b) => b.lastWatchedTs - a.lastWatchedTs)
    .slice(0, limit)
    .map((s) => s.channelSnapshot);
}

/* Cache direta O(1) para calendário ESPN e limpeza de chaves legadas */

export async function getArtworkCacheByKey(key) {
  const db = await openDatabase();
  const tx = db.transaction('artwork_cache', 'readonly');
  return reqToPromise(tx.objectStore('artwork_cache').get(key));
}

export async function putArtworkCacheBatch(records) {
  if (!records || records.length === 0) return;
  await bulkPut('artwork_cache', records);
}

const MATCH_OBS_KEY_PREFIX = '__vorta_match_obs_v1__:';
const CINEMA_CACHE_KEY_PREFIX = '__vorta_cinema_cache_v1__:';
const CINEMA_CACHE_TTL_MS = 24 * 3600 * 1000;

export async function pruneLegacyArtworkCache(keepKey) {
  const db = await openDatabase();
  const readTx = db.transaction('artwork_cache', 'readonly');
  const readStore = readTx.objectStore('artwork_cache');
  const keys = await reqToPromise(readStore.getAllKeys());
  if (!keys || keys.length <= 1) return;

  const now = Date.now();
  const expiredObsKeys = new Set();
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || '');
    if (k.startsWith(MATCH_OBS_KEY_PREFIX)) {
      const rec = await reqToPromise(readStore.get(k));
      if (!rec || now - (Number(rec.updatedAt) || 0) > MATCH_OBS_TTL_MS) {
        expiredObsKeys.add(k);
      }
    } else if (k.startsWith(CINEMA_CACHE_KEY_PREFIX)) {
      const rec = await reqToPromise(readStore.get(k));
      if (!rec || now - (Number(rec.updatedAt) || 0) > CINEMA_CACHE_TTL_MS) {
        expiredObsKeys.add(k);
      }
    }
  }

  const tx = db.transaction('artwork_cache', 'readwrite');
  const store = tx.objectStore('artwork_cache');
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || '');
    if (k === keepKey || k === '__vorta_stadiums_v2__') continue;
    if (k.startsWith(MATCH_OBS_KEY_PREFIX) || k.startsWith(CINEMA_CACHE_KEY_PREFIX)) {
      if (expiredObsKeys.has(k)) store.delete(k);
    } else {
      store.delete(k);
    }
  }
  await txDone(tx);
}

/* Estado Cinema & Séries (Continuar a Ver + Minha Lista) */

function cinemaStateKey(profileId, type, tmdbId) {
  return `${profileId}::${type}::${tmdbId}`;
}

export async function getCinemaStates(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('cinema_state', 'readonly');
  return reqToPromise(tx.objectStore('cinema_state').index('by_profile').getAll(IDBKeyRange.only(profileId)));
}

export async function toggleCinemaWatchlist(profileId, item) {
  const db = await openDatabase();
  const key = cinemaStateKey(profileId, item.type, item.tmdbId);
  const tx = db.transaction('cinema_state', 'readwrite');
  const store = tx.objectStore('cinema_state');
  const existing = await reqToPromise(store.get(key));
  const inWatchlist = !(existing && existing.inWatchlist);

  store.put({
    ...(existing || {}),
    id: key,
    profileId,
    type: item.type,
    tmdbId: item.tmdbId,
    imdbId: item.imdbId || existing?.imdbId || null,
    inWatchlist,
    updatedAt: Date.now(),
    snapshot: item
  });
  await txDone(tx);
  return inWatchlist;
}

export async function saveCinemaProgress(profileId, item, { season = null, episode = null, positionMs = 0, durationMs = 0 } = {}) {
  const db = await openDatabase();
  const key = cinemaStateKey(profileId, item.type, item.tmdbId);
  const tx = db.transaction('cinema_state', 'readwrite');
  const store = tx.objectStore('cinema_state');
  const existing = await reqToPromise(store.get(key));

  const pct = durationMs > 0 ? Math.min(100, Math.round((positionMs * 100) / durationMs)) : 0;
  const completed = pct >= 92;

  store.put({
    ...(existing || {}),
    id: key,
    profileId,
    type: item.type,
    tmdbId: item.tmdbId,
    imdbId: item.imdbId || existing?.imdbId || null,
    inWatchlist: Boolean(existing?.inWatchlist),
    season,
    episode,
    positionMs: completed ? 0 : positionMs,
    durationMs,
    progressPct: completed ? 100 : pct,
    completed,
    lastWatchedTs: Date.now(),
    updatedAt: Date.now(),
    snapshot: item
  });
  await txDone(tx);
}

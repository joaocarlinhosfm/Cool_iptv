/**
 * Base de dados local IndexedDB (vorta_db) — 100% TV em Direto + EPG XMLTV
 */

const DB_NAME = 'vorta_db';
const DB_VERSION = 2;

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
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Erro ao abrir IndexedDB'));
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
  for (const record of records) {
    store.put(record);
  }
  await txDone(tx);
}

export async function saveProfile(profile) {
  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').put(profile);
  await txDone(tx);
  return profile;
}

export async function getProfiles() {
  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readonly');
  const list = await reqToPromise(tx.objectStore('profiles').getAll());
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

async function deleteByIndex(storeName, indexName, keyRange) {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const index = tx.objectStore(storeName).index(indexName);

  await new Promise((resolve, reject) => {
    const cursorReq = index.openCursor(keyRange);
    cursorReq.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      } else {
        resolve();
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });

  await txDone(tx);
}

export async function clearProfileCatalog(profileId) {
  const range = IDBKeyRange.only(profileId);
  await deleteByIndex('categories', 'by_profile', range);
  await deleteByIndex('channels', 'by_profile', range);
}

export async function clearCategoryChannels(profileId, categoryId) {
  const range = IDBKeyRange.only([profileId, categoryId]);
  await deleteByIndex('channels', 'by_profile_cat', range);
}

export async function clearProfileEpg(profileId) {
  await deleteByIndex('epg', 'by_profile', IDBKeyRange.only(profileId));
}

export async function deleteProfile(profileId) {
  const range = IDBKeyRange.only(profileId);
  await deleteByIndex('categories', 'by_profile', range);
  await deleteByIndex('channels', 'by_profile', range);
  await deleteByIndex('epg', 'by_profile', range);
  await deleteByIndex('user_state', 'by_profile', range);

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
  return reqToPromise(index.getAll(IDBKeyRange.only(profileId)));
}

export async function getChannelsByCategory(profileId, categoryId, limit = 10000) {
  const db = await openDatabase();
  const tx = db.transaction('channels', 'readonly');
  const index = tx.objectStore('channels').index('by_profile_cat');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only([profileId, categoryId]));
    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && results.length < limit) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve();
      }
    };
    req.onerror = () => reject(req.error);
  });

  return results;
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

/* EPG em memória indexado por tvgKey para renderização instantânea a 60 FPS */
export async function loadProfileEpgMap(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('epg', 'readonly');
  const all = await reqToPromise(tx.objectStore('epg').index('by_profile').getAll(IDBKeyRange.only(profileId)));
  const map = new Map();

  for (const prog of all) {
    let arr = map.get(prog.tvgKey);
    if (!arr) {
      arr = [];
      map.set(prog.tvgKey, arr);
    }
    arr.push(prog);
  }

  for (const arr of map.values()) {
    arr.sort((a, b) => a.startTs - b.startTs);
  }

  return map;
}

/* Favoritos e Histórico Recente */

function userStateKey(profileId, channelId) {
  return `${profileId}::${channelId}`;
}

export async function getUserStates(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('user_state', 'readonly');
  return reqToPromise(tx.objectStore('user_state').index('by_profile').getAll(IDBKeyRange.only(profileId)));
}

export async function getFavoritesSet(profileId) {
  const states = await getUserStates(profileId);
  const favs = new Set();
  for (const st of states) {
    if (st.isFavorite) favs.add(st.channelId);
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


/* Cache local de emblemas e cores das equipas (7 dias TTL) */

export async function getAllArtworkCache() {
  const db = await openDatabase();
  const tx = db.transaction('artwork_cache', 'readonly');
  const list = await reqToPromise(tx.objectStore('artwork_cache').getAll());
  const map = new Map();
  for (const row of list) {
    map.set(row.key, row);
  }
  return map;
}

export async function putArtworkCacheBatch(records) {
  if (!records || records.length === 0) return;
  await bulkPut('artwork_cache', records);
}

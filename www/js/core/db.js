/**
 * Camada de acesso ao IndexedDB (iptv_db)
 * Modelo unificado para perfis, categorias, itens, favoritos e histórico recente.
 */

const DB_NAME = 'iptv_db';
const DB_VERSION = 1;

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
        store.createIndex('by_profile_section', ['profileId', 'section'], { unique: false });
      }

      if (!db.objectStoreNames.contains('items')) {
        const store = db.createObjectStore('items', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
        store.createIndex('by_profile_section', ['profileId', 'section'], { unique: false });
        store.createIndex('by_profile_section_cat', ['profileId', 'section', 'categoryId'], {
          unique: false
        });
        store.createIndex('by_profile_name', ['profileId', 'nameLower'], { unique: false });
      }

      if (!db.objectStoreNames.contains('epg')) {
        const store = db.createObjectStore('epg', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
        store.createIndex('by_profile_tvg', ['profileId', 'tvgId', 'startTs'], { unique: false });
      }

      if (!db.objectStoreNames.contains('user_state')) {
        const store = db.createObjectStore('user_state', { keyPath: 'id' });
        store.createIndex('by_profile', 'profileId', { unique: false });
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

export async function getProfile(id) {
  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readonly');
  return reqToPromise(tx.objectStore('profiles').get(id));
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
  await deleteByIndex('items', 'by_profile', range);
}

export async function clearCategoryItems(profileId, section, categoryId) {
  const range = IDBKeyRange.only([profileId, section, categoryId]);
  await deleteByIndex('items', 'by_profile_section_cat', range);
}

export async function deleteProfile(profileId) {
  const range = IDBKeyRange.only(profileId);
  await deleteByIndex('categories', 'by_profile', range);
  await deleteByIndex('items', 'by_profile', range);
  await deleteByIndex('epg', 'by_profile', range);
  await deleteByIndex('user_state', 'by_profile', range);

  const db = await openDatabase();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').delete(profileId);
  await txDone(tx);
}

export async function getCategories(profileId, section) {
  const db = await openDatabase();
  const tx = db.transaction('categories', 'readonly');
  const index = tx.objectStore('categories').index('by_profile_section');
  const list = await reqToPromise(index.getAll(IDBKeyRange.only([profileId, section])));
  return list.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export async function getItemsByCategory(profileId, section, categoryId, limit = 10000) {
  const db = await openDatabase();
  const tx = db.transaction('items', 'readonly');
  const index = tx.objectStore('items').index('by_profile_section_cat');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only([profileId, section, categoryId]));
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

export async function getItemsBySection(profileId, section, limit = 5000) {
  const db = await openDatabase();
  const tx = db.transaction('items', 'readonly');
  const index = tx.objectStore('items').index('by_profile_section');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only([profileId, section]));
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

export async function searchItems(profileId, section, queryText, limit = 300) {
  const needle = String(queryText || '').trim().toLowerCase();
  if (!needle) return [];

  const db = await openDatabase();
  const tx = db.transaction('items', 'readonly');
  const index = tx.objectStore('items').index('by_profile_section');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only([profileId, section]));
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
  const tx = db.transaction(['categories', 'items'], 'readonly');
  const catIdx = tx.objectStore('categories').index('by_profile_section');
  const itemIdx = tx.objectStore('items').index('by_profile_section');

  const [catLive, catMovie, catSeries, itemLive, itemMovie, itemSeries] = await Promise.all([
    reqToPromise(catIdx.count(IDBKeyRange.only([profileId, 'live']))),
    reqToPromise(catIdx.count(IDBKeyRange.only([profileId, 'movie']))),
    reqToPromise(catIdx.count(IDBKeyRange.only([profileId, 'series']))),
    reqToPromise(itemIdx.count(IDBKeyRange.only([profileId, 'live']))),
    reqToPromise(itemIdx.count(IDBKeyRange.only([profileId, 'movie']))),
    reqToPromise(itemIdx.count(IDBKeyRange.only([profileId, 'series'])))
  ]);

  return {
    categories: { live: catLive, movie: catMovie, series: catSeries },
    items: { live: itemLive, movie: itemMovie, series: itemSeries }
  };
}

/* Estado do utilizador: favoritos, histórico recente e retoma */

function userStateKey(profileId, itemId) {
  return `${profileId}::${itemId}`;
}

export async function getUserStates(profileId) {
  const db = await openDatabase();
  const tx = db.transaction('user_state', 'readonly');
  const index = tx.objectStore('user_state').index('by_profile');
  return reqToPromise(index.getAll(IDBKeyRange.only(profileId)));
}

export async function getFavoritesSet(profileId) {
  const states = await getUserStates(profileId);
  const favs = new Set();
  for (const st of states) {
    if (st.isFavorite) favs.add(st.itemId);
  }
  return favs;
}

export async function toggleFavorite(profileId, item) {
  const db = await openDatabase();
  const key = userStateKey(profileId, item.id);
  const tx = db.transaction('user_state', 'readwrite');
  const store = tx.objectStore('user_state');
  const existing = await reqToPromise(store.get(key));

  const nextFav = !(existing && existing.isFavorite);
  store.put({
    id: key,
    profileId,
    itemId: item.id,
    section: item.section,
    isFavorite: nextFav,
    lastWatchedTs: existing?.lastWatchedTs || 0,
    resumeSec: existing?.resumeSec || 0,
    durationSec: existing?.durationSec || 0,
    itemSnapshot: item
  });

  await txDone(tx);
  return nextFav;
}

export async function recordWatchHistory(profileId, item, resumeSec = 0, durationSec = 0) {
  const db = await openDatabase();
  const key = userStateKey(profileId, item.id);
  const tx = db.transaction('user_state', 'readwrite');
  const store = tx.objectStore('user_state');
  const existing = await reqToPromise(store.get(key));

  store.put({
    id: key,
    profileId,
    itemId: item.id,
    section: item.section,
    isFavorite: Boolean(existing?.isFavorite),
    lastWatchedTs: Date.now(),
    resumeSec: Math.max(0, Math.floor(resumeSec || 0)),
    durationSec: Math.max(0, Math.floor(durationSec || 0)),
    itemSnapshot: item
  });

  await txDone(tx);
}

export async function getFavoriteItems(profileId, section) {
  const states = await getUserStates(profileId);
  return states
    .filter((s) => s.isFavorite && s.section === section && s.itemSnapshot)
    .map((s) => s.itemSnapshot);
}

export async function getRecentItems(profileId, section, limit = 40) {
  const states = await getUserStates(profileId);
  return states
    .filter((s) => s.lastWatchedTs > 0 && s.section === section && s.itemSnapshot)
    .sort((a, b) => b.lastWatchedTs - a.lastWatchedTs)
    .slice(0, limit)
    .map((s) => s.itemSnapshot);
}

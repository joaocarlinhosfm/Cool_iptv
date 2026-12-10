/**
 * Resolução e cache persistente de fotografias de estádios (VORTA v2.24.0)
 * Extraído de sports-artwork.js — Wikipedia / Wikimedia + TheSportsDB + IndexedDB cache.
 */

import { logWarn } from '../core/logger.js';
import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey } from './sports-matcher.js';

async function runWithConcurrency(items, maxConcurrency, workerFn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      try {
        results[idx] = { status: 'fulfilled', value: await workerFn(items[idx], idx) };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }
  const workers = [];
  const count = Math.min(maxConcurrency, items.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

const STADIUM_CACHE_KEY = '__vorta_stadiums_v2__';
const STADIUM_TTL_MS = 30 * 24 * 3600 * 1000;
let stadiumMemoryMap = null;
let stadiumLoadPromise = null;
const stadiumInFlightKeys = new Set();

const TEAM_FULL_SEARCH_MAP = {
  sporting: 'Sporting CP',
  benfica: 'SL Benfica',
  porto: 'FC Porto',
  braga: 'SC Braga',
  vitoria_sc: 'Vitoria Guimaraes',
  famalicao: 'FC Famalicao',
  boavista: 'Boavista FC',
  rio_ave: 'Rio Ave FC',
  gil_vicente: 'Gil Vicente FC',
  estoril: 'Estoril Praia',
  moreirense: 'Moreirense FC',
  santa_clara: 'CD Santa Clara',
  arouca: 'FC Arouca',
  casa_pia: 'Casa Pia AC',
  nacional: 'CD Nacional',
  estrela: 'Estrela Amadora',
  avs: 'AVS Futebol SAD',
  farense: 'SC Farense',
  alverca: 'FC Alverca',
  tondela: 'CD Tondela',
  vizela: 'FC Vizela',
  chaves: 'GD Chaves',
  man_city: 'Manchester City',
  man_utd: 'Manchester United',
  arsenal: 'Arsenal',
  liverpool: 'Liverpool',
  chelsea: 'Chelsea',
  tottenham: 'Tottenham Hotspur',
  real_madrid: 'Real Madrid',
  barcelona: 'FC Barcelona',
  atletico: 'Atletico Madrid',
  bayern: 'Bayern Munich',
  dortmund: 'Borussia Dortmund',
  psg: 'Paris Saint-Germain',
  inter: 'Inter Milan',
  milan: 'AC Milan',
  juventus: 'Juventus',
  napoli: 'SSC Napoli'
};

function normalizeVenueKey(venueName) {
  return String(venueName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

async function ensureStadiumCacheLoaded() {
  if (stadiumMemoryMap) return stadiumMemoryMap;
  if (stadiumLoadPromise) return stadiumLoadPromise;
  stadiumLoadPromise = (async () => {
    const map = new Map();
    try {
      const saved = await getArtworkCacheByKey(STADIUM_CACHE_KEY);
      if (saved && saved.items && typeof saved.items === 'object') {
        for (const [k, v] of Object.entries(saved.items)) {
          map.set(k, v);
        }
      }
    } catch (err) { logWarn('sportsArtwork', err); }
    stadiumMemoryMap = map;
    stadiumLoadPromise = null;
    return map;
  })();
  return stadiumLoadPromise;
}

async function persistStadiumCache() {
  if (!stadiumMemoryMap) return;
  const obj = {};
  for (const [k, v] of stadiumMemoryMap.entries()) {
    obj[k] = v;
  }
  try {
    await putArtworkCacheBatch([{ key: STADIUM_CACHE_KEY, items: obj, updatedAt: Date.now() }]);
  } catch (err) { logWarn('sportsArtwork', err); }
}

/**
 * Leitura síncrona instantânea do URL do estádio da equipa da casa (ou estádio oficial do jogo).
 */
export function getCachedStadiumPhoto(teamName, venueName = '') {
  if (!stadiumMemoryMap) return '';
  if (venueName) {
    const vk = `v:${normalizeVenueKey(venueName)}`;
    const vRec = stadiumMemoryMap.get(vk);
    if (vRec && vRec.url) return vRec.url;
  }
  if (teamName) {
    const k = canonicalTeamKey(teamName);
    if (k) {
      const rec = stadiumMemoryMap.get(k);
      if (rec && rec.url) return rec.url;
    }
  }
  return '';
}

async function fetchStadiumFromWikipedia(venueQuery, lang = 'en') {
  const q = String(venueQuery || '').trim();
  if (q.length < 4) return '';
  try {
    const data = await httpGetPublicJson(`https://${lang}.wikipedia.org/w/api.php`, {
      params: {
        action: 'query',
        generator: 'search',
        gsrsearch: q,
        gsrlimit: 3,
        prop: 'pageimages',
        piprop: 'thumbnail',
        pithumbsize: 960,
        format: 'json',
        origin: '*'
      },
      timeoutMs: 8000
    });
    const pagesObj = data?.query?.pages;
    if (!pagesObj || typeof pagesObj !== 'object') return '';
    const pages = Object.values(pagesObj).sort((a, b) => (a.index || 99) - (b.index || 99));
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const src = p?.thumbnail?.source || '';
      const w = Number(p?.thumbnail?.width || 0);
      const h = Number(p?.thumbnail?.height || 0);
      if (!src || /\.svg(\?|$)/i.test(src)) continue;
      if (w >= 400 && w >= h) return src;
    }
    return '';
  } catch {
    return '';
  }
}

async function fetchSingleStadiumFromSportsDb(teamName, teamKey) {
  const tryQuery = async (q) => {
    const data = await httpGetPublicJson('https://www.thesportsdb.com/api/v1/json/3/searchteams.php', {
      params: { t: q },
      timeoutMs: 8500
    });
    const teams = Array.isArray(data?.teams) ? data.teams : [];
    const pick =
      teams.find((t) => String(t.strSport || '').toLowerCase() === 'soccer' && (t.strStadiumThumb || t.strTeamFanart1)) ||
      teams.find((t) => t.strStadiumThumb || t.strTeamFanart1) ||
      null;
    return pick ? pick.strStadiumThumb || pick.strTeamFanart1 || '' : '';
  };

  const mapped = teamKey && TEAM_FULL_SEARCH_MAP[teamKey] ? TEAM_FULL_SEARCH_MAP[teamKey] : '';
  let url = mapped ? await tryQuery(mapped) : '';
  if (!url && teamName && teamName.toLowerCase() !== mapped.toLowerCase()) {
    url = await tryQuery(teamName);
  }
  if (!url && teamName) {
    const stripped = String(teamName)
      .replace(/\b(?:fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|gd|ad|clube|club|acores|madeira)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 3 && stripped.toLowerCase() !== String(teamName).toLowerCase()) {
      url = await tryQuery(stripped);
    }
  }
  return url;
}

async function resolveStadiumPhoto(homeName, teamKey, venueName) {
  // 1. Nome oficial do estádio via Wikipedia/Wikimedia (EN e PT)
  if (venueName) {
    const wikiEn = await fetchStadiumFromWikipedia(venueName, 'en');
    if (wikiEn) return wikiEn;
    const wikiPt = await fetchStadiumFromWikipedia(venueName, 'pt');
    if (wikiPt) return wikiPt;
  }
  // 2. Fallback por clube no TheSportsDB com dicionário expandido
  const dbUrl = await fetchSingleStadiumFromSportsDb(homeName, teamKey);
  if (dbUrl) return dbUrl;
  // 3. Último fallback: pesquisa de estádio pelo nome completo do clube
  const clubLabel = (teamKey && TEAM_FULL_SEARCH_MAP[teamKey]) || homeName;
  if (clubLabel) {
    return await fetchStadiumFromWikipedia(`${clubLabel} stadium`, 'en');
  }
  return '';
}

/**
 * Obtém em segundo plano as fotos reais dos estádios das equipas da casa para o Hero, Jogos e Centro de Jogo.
 */
export async function fetchStadiumPhotosForMatches(matches, onUpdated = null, maxMatches = 24) {
  if (!Array.isArray(matches) || matches.length === 0) return;
  const cache = await ensureStadiumCacheLoaded();
  const now = Date.now();
  let foundAnyInCache = false;
  const missing = [];
  const seenKeys = new Set();

  for (let i = 0; i < Math.min(maxMatches, matches.length); i++) {
    const m = matches[i];
    const homeName = m?.artwork?.homeName || m?.homeTeam || '';
    const venueName = m?.venueName || '';
    if (!homeName && !venueName) continue;

    const teamKey = homeName ? canonicalTeamKey(homeName) : '';
    const venueKey = venueName ? `v:${normalizeVenueKey(venueName)}` : '';
    const primaryKey = venueKey || teamKey;
    if (!primaryKey || seenKeys.has(primaryKey)) continue;
    seenKeys.add(primaryKey);

    const existing = (venueKey && cache.get(venueKey)) || (teamKey && cache.get(teamKey)) || null;
    if (existing && now - (existing.updatedAt || 0) < STADIUM_TTL_MS) {
      if (existing.url) foundAnyInCache = true;
      continue;
    }

    if (!stadiumInFlightKeys.has(primaryKey)) {
      stadiumInFlightKeys.add(primaryKey);
      missing.push({ primaryKey, teamKey, venueKey, homeName, venueName });
    }
  }

  if (foundAnyInCache && typeof onUpdated === 'function') {
    onUpdated();
  }

  if (missing.length === 0) return;

  let changed = false;
  await runWithConcurrency(missing, 3, async ({ primaryKey, teamKey, venueKey, homeName, venueName }) => {
    try {
      const url = await resolveStadiumPhoto(homeName, teamKey, venueName);
      const record = { url: url || '', updatedAt: Date.now() };
      if (venueKey) cache.set(venueKey, record);
      if (teamKey) cache.set(teamKey, record);
      if (url) changed = true;
    } catch {
      // Não gravar erro de rede para tentar novamente depois
    } finally {
      stadiumInFlightKeys.delete(primaryKey);
    }
  });

  if (changed) {
    await persistStadiumCache();
    if (typeof onUpdated === 'function') {
      onUpdated();
    }
  }
}


/* ============================================================================
   RESUMO DETALHADO DE JOGO (ESPN SUMMARY: EVENTOS, PRESSÃO, STATS, ONZES)
   ============================================================================ */

const STAT_LABELS_PT = {
  possessionPct: 'Posse de Bola (%)',
  totalShots: 'Remates Totais',
  shotsOnTarget: 'Remates Enquadrados',
  shotPct: 'Precisão de Remate (%)',
  wonCorners: 'Cantos',
  foulsCommitted: 'Faltas Cometidas',
  offsides: 'Foras de Jogo',
  saves: 'Defesas do Guarda-Redes',
  totalPasses: 'Passes Totais',
  accuratePasses: 'Passes Certos',
  passPct: 'Eficácia de Passe (%)',
  yellowCards: 'Cartões Amarelos',
  redCards: 'Cartões Vermelhos',
  tackles: 'Desarmes',
  interceptions: 'Interceções',
  clearances: 'Alívios'
};

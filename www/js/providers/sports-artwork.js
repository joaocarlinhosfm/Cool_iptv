import { logWarn } from '../core/logger.js';
/**
 * Motor Oficial de Calendário, Emblemas e Resultados em Direto via ESPN (VORTA v1.6.2)
 * - Corrige HTTP 400 da ESPN ao usar pedidos diários individuais (?dates=YYYYMMDD) em vez de intervalo
 * - Carregamento progressivo em 2 fases: Hoje + Amanhã primeiro (rápido), depois Dias +2 e +3
 * - Fallback automático de host (site.api.espn.com -> site.web.api.espn.com)
 * - Pool de concorrência limitado a 4 pedidos HTTPS simultâneos + cache O(1) no IndexedDB
 */

import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, pruneLegacyArtworkCache, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey, getLeagueByEspnSlug } from './sports-matcher.js';

const SCOREBOARD_TTL_MS = 60 * 1000;
const SCHEDULE_CACHE_KEY = '__espn_schedule_v7__';
const SUMMARY_LIVE_TTL_MS = 30 * 1000;
const SUMMARY_STATIC_TTL_MS = 10 * 60 * 1000;
const summaryCacheMap = new Map();
const summaryInFlightMap = new Map();
const MATCH_OBS_PREFIX = '__vorta_match_obs_v1__:';
const MATCH_OBS_TTL_MS = 7 * 24 * 3600 * 1000;
const matchObsMemoryMap = new Map();
const stickyEventsByMatchId = new Map();
const MAX_CONCURRENT_REQUESTS = 4;
const MAX_SUMMARY_CACHE_ENTRIES = 60;
const MAX_OBS_CACHE_ENTRIES = 60;
const MAX_STICKY_EVENTS_ENTRIES = 80;

function setBoundedMap(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function isDefined(val) {
  return val !== null && val !== undefined;
}

const BUILTIN_TEAM_COLORS = {
  sporting: '#00965E',
  benfica: '#DC1C2E',
  porto: '#0057B8',
  braga: '#D91A2A',
  vitoria_sc: '#CBD5E1',
  famalicao: '#1D4ED8',
  boavista: '#E2E8F0',
  rio_ave: '#16A34A',
  gil_vicente: '#DC2626',
  estoril: '#EAB308',
  moreirense: '#15803D',
  santa_clara: '#DC2626',
  arouca: '#EAB308',
  casa_pia: '#CBD5E1',
  nacional: '#E2E8F0',
  estrela: '#DC2626',
  avs: '#DC2626',
  farense: '#E2E8F0',
  alverca: '#2563EB',
  tondela: '#16A34A',
  vizela: '#2563EB',
  chaves: '#DC2626',
  portugal: '#B91C1C',
  real_madrid: '#E2E8F0',
  barcelona: '#A50044',
  atletico: '#CB3524',
  man_city: '#6CABDD',
  arsenal: '#EF0107',
  liverpool: '#C8102E',
  man_utd: '#DA291C',
  chelsea: '#034694',
  tottenham: '#CBD5E1',
  bayern: '#DC052D',
  dortmund: '#FDE100',
  psg: '#004170',
  inter: '#0052A5',
  milan: '#FB090B',
  juventus: '#E2E8F0',
  napoli: '#12A0D7'
};

let cachedEvents = [];
let lastFetchedAt = 0;
let lastFetchedSlugsKey = '';
let lastFetchedExtraAt = 0;
let lastFetchedExtraSlugsKey = '';
let inFlightPromise = null;
let inFlightSlugsKey = '';
let didPruneLegacy = false;
let lastFetchFailed = false;

export function didLastScheduleFetchFail() {
  return lastFetchFailed;
}

function formatEspnDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function getScheduleDateStrings(nowMs) {
  const base = new Date(nowMs);
  base.setHours(12, 0, 0, 0);
  const offsets = [0, 1, -1, 2, 3]; // Fase 1: Hoje, Amanhã | Fase 2: Ontem, +2d, +3d
  return offsets.map((offset) => formatEspnDate(new Date(base.getTime() + offset * 24 * 3600 * 1000)));
}

function sanitizeHexColor(raw) {
  if (!raw) return '';
  const cleaned = String(raw).trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return '';
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum < 35) return '#64748B';
  return `#${cleaned.toUpperCase()}`;
}

export function hexToRgba(hex, alpha = 0.22) {
  const clean = sanitizeHexColor(hex) || '#2563EB';
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatScoreDetail(ev, homeScore, awayScore) {
  const statusType = ev?.competitions?.[0]?.status?.type || ev?.status?.type || {};
  const state = statusType.state || 'pre';
  if (state === 'pre') return null;

  let clock = ev?.competitions?.[0]?.status?.displayClock || ev?.status?.displayClock || '';
  const detail = String(statusType.shortDetail || statusType.detail || '');
  if (statusType.completed || state === 'post' || /\b(ft|final|aet|pen)\b/i.test(detail)) {
    clock = 'Final';
  } else if (/\b(ht|half)\b/i.test(detail)) {
    clock = 'Int.';
  } else if (!clock && detail) {
    clock = detail;
  }

  return {
    home: homeScore !== '' ? homeScore : '0',
    away: awayScore !== '' ? awayScore : '0',
    state,
    clock
  };
}

async function runWithConcurrency(items, maxConcurrency, workerFn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  const workers = [];
  const count = Math.min(maxConcurrency, items.length);
  for (let i = 0; i < count; i++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}

async function fetchSingleDaySlug(slug, dateStr) {
  const path = `/apis/site/v2/sports/soccer/${slug}/scoreboard`;
  try {
    const data = await httpGetPublicJson(`https://site.api.espn.com${path}`, {
      params: { dates: dateStr, limit: 100 },
      timeoutMs: 10000
    });
    return {
      ok: true,
      slug,
      apiLeagueName: data?.leagues?.[0]?.name || '',
      events: Array.isArray(data?.events) ? data.events : []
    };
  } catch {
    try {
      const data = await httpGetPublicJson(`https://site.web.api.espn.com${path}`, {
        params: { dates: dateStr, limit: 100 },
        timeoutMs: 10000
      });
      return {
        ok: true,
        slug,
        apiLeagueName: data?.leagues?.[0]?.name || '',
        events: Array.isArray(data?.events) ? data.events : []
      };
    } catch {
      return { ok: false, slug, apiLeagueName: '', events: [] };
    }
  }
}

function parseSettledBatch(settled, targetList, seenIds) {
  let okCount = 0;

  for (let i = 0; i < settled.length; i++) {
    const { ok, slug, apiLeagueName, events } = settled[i];
    if (ok) okCount += 1;
    const leagueMeta = getLeagueByEspnSlug(slug);

    for (let j = 0; j < events.length; j++) {
      const ev = events[j];
      const comp = ev?.competitions?.[0];
      const competitors = comp?.competitors;
      if (!Array.isArray(competitors) || competitors.length < 2) continue;

      const evId = String(ev.id || `${slug}_${ev.date}`);
      if (seenIds.has(evId)) continue;
      seenIds.add(evId);

      const homeObj = competitors.find((c) => c.homeAway === 'home') || competitors[0];
      const awayObj = competitors.find((c) => c.homeAway === 'away') || competitors[1];

      const homeTeamObj = homeObj?.team || {};
      const awayTeamObj = awayObj?.team || {};

      const homeName = homeTeamObj.shortDisplayName || homeTeamObj.displayName || '';
      const awayName = awayTeamObj.shortDisplayName || awayTeamObj.displayName || '';
      const homeFull = homeTeamObj.displayName || homeName;
      const awayFull = awayTeamObj.displayName || awayName;
      const homeLogo = homeTeamObj.logo || homeTeamObj.logos?.[0]?.href || '';
      const awayLogo = awayTeamObj.logo || awayTeamObj.logos?.[0]?.href || '';

      const hKey = canonicalTeamKey(homeFull);
      const aKey = canonicalTeamKey(awayFull);
      const homeColor = sanitizeHexColor(homeTeamObj.color) || BUILTIN_TEAM_COLORS[hKey] || '#2563EB';
      const awayColor = sanitizeHexColor(awayTeamObj.color) || BUILTIN_TEAM_COLORS[aKey] || '#38BDF8';

      const statusType = comp?.status?.type || ev?.status?.type || {};
      const state = statusType.state || 'pre';
      const completed = Boolean(statusType.completed);
      const startTs = ev?.date ? Date.parse(ev.date) : 0;
      if (!startTs || Number.isNaN(startTs)) continue;

      const homeScore = isDefined(homeObj?.score) ? String(homeObj.score) : '';
      const awayScore = isDefined(awayObj?.score) ? String(awayObj.score) : '';
      const homeTeamId = String(homeTeamObj.id || homeObj?.id || '');
      const awayTeamId = String(awayTeamObj.id || awayObj?.id || '');

      let homeRedCards = 0;
      let awayRedCards = 0;
      const detailsArr = Array.isArray(comp?.details) ? comp.details : [];
      for (let d = 0; d < detailsArr.length; d++) {
        const det = detailsArr[d];
        if (!det?.redCard) continue;
        const detTeamId = String(det?.team?.id || '');
        if (detTeamId && detTeamId === homeTeamId) homeRedCards += 1;
        else if (detTeamId && detTeamId === awayTeamId) awayRedCards += 1;
      }

      targetList.push({
        id: evId,
        leagueSlug: slug,
        leagueName: leagueMeta?.name || apiLeagueName || 'Futebol',
        startTs,
        homeName,
        awayName,
        homeFull,
        awayFull,
        homeLogo,
        awayLogo,
        homeColor,
        awayColor,
        state,
        completed,
        venueName: comp?.venue?.fullName || '',
        venueCity: comp?.venue?.address?.city || '',
        homeRedCards,
        awayRedCards,
        homeRecord: homeObj?.records?.[0]?.summary || '',
        awayRecord: awayObj?.records?.[0]?.summary || '',
        liveScore: formatScoreDetail(ev, homeScore, awayScore)
      });
    }
  }

  return okCount;
}

export async function getCachedEspnSchedule() {
  if (cachedEvents.length > 0) return cachedEvents;
  try {
    const saved = await getArtworkCacheByKey(SCHEDULE_CACHE_KEY);
    if (saved && Array.isArray(saved.events) && saved.events.length > 0) {
      cachedEvents = saved.events;
      return cachedEvents;
    }
  } catch (err) { logWarn('sportsArtwork', err); }
  return [];
}

/**
 * Descarrega os jogos oficiais da ESPN dia a dia (?dates=YYYYMMDD) em 2 fases:
 *  Fase 1: Hoje + Amanhã (notifica onPartialUpdate imediatamente)
 *  Fase 2: Dias +2 e +3 (funde no calendário e grava cache no IndexedDB)
 */
export async function fetchEspnSchedule(
  slugs,
  { force = false, includeExtraDays = false, onPartialUpdate = null } = {}
) {
  const cleanSlugs = Array.from(new Set((slugs || []).filter(Boolean))).sort();
  if (cleanSlugs.length === 0) return [];

  const slugsKey = cleanSlugs.join(',');
  const now = Date.now();
  const baseFresh =
    !force &&
    !lastFetchFailed &&
    cachedEvents.length > 0 &&
    slugsKey === lastFetchedSlugsKey &&
    now - lastFetchedAt < SCOREBOARD_TTL_MS;
  const extraFresh =
    !includeExtraDays ||
    (!force &&
      slugsKey === lastFetchedExtraSlugsKey &&
      now - lastFetchedExtraAt < SCOREBOARD_TTL_MS * 5);

  if (baseFresh && extraFresh) {
    return cachedEvents;
  }

  if (inFlightPromise && slugsKey === inFlightSlugsKey && !force && !includeExtraDays) {
    return inFlightPromise;
  }

  inFlightSlugsKey = slugsKey;
  inFlightPromise = (async () => {
    const dates = getScheduleDateStrings(now); // [Hoje, Amanhã, Ontem, +2d, +3d]
    const phase1Tasks = [];
    const phase2Tasks = [];

    for (let i = 0; i < cleanSlugs.length; i++) {
      const slug = cleanSlugs[i];
      if (!baseFresh || force) {
        phase1Tasks.push({ slug, dateStr: dates[0] });
        phase1Tasks.push({ slug, dateStr: dates[1] });
      }
      if (includeExtraDays && (!extraFresh || force)) {
        phase2Tasks.push({ slug, dateStr: dates[2] });
        phase2Tasks.push({ slug, dateStr: dates[3] });
        phase2Tasks.push({ slug, dateStr: dates[4] });
      }
    }

    const parsed = [];
    const seenIds = new Set();

    // Preservar eventos já carregados se só estivermos a pedir dias extra sob demanda
    if (phase1Tasks.length === 0 && cachedEvents.length > 0 && slugsKey === lastFetchedSlugsKey) {
      for (let i = 0; i < cachedEvents.length; i++) {
        const ev = cachedEvents[i];
        if (ev && !seenIds.has(ev.id)) {
          seenIds.add(ev.id);
          parsed.push(ev);
        }
      }
    }

    let ok1 = 0;
    if (phase1Tasks.length > 0) {
      const settled1 = await runWithConcurrency(phase1Tasks, MAX_CONCURRENT_REQUESTS, ({ slug, dateStr }) =>
        fetchSingleDaySlug(slug, dateStr)
      );
      ok1 = parseSettledBatch(settled1, parsed, seenIds);

      if (parsed.length > 0 && typeof onPartialUpdate === 'function') {
        try {
          onPartialUpdate([...parsed]);
        } catch (err) { logWarn('sportsArtwork', err); }
      }
    }

    let ok2 = 0;
    if (phase2Tasks.length > 0) {
      const settled2 = await runWithConcurrency(phase2Tasks, MAX_CONCURRENT_REQUESTS, ({ slug, dateStr }) =>
        fetchSingleDaySlug(slug, dateStr)
      );
      ok2 = parseSettledBatch(settled2, parsed, seenIds);
      if (ok2 > 0) {
        lastFetchedExtraAt = Date.now();
        lastFetchedExtraSlugsKey = slugsKey;
      }
    } else if (cachedEvents.length > 0 && slugsKey === lastFetchedExtraSlugsKey && !force) {
      // Manter eventos de dias extra previamente carregados ao refrescar apenas Hoje/Amanhã
      for (let i = 0; i < cachedEvents.length; i++) {
        const ev = cachedEvents[i];
        if (ev && !seenIds.has(ev.id)) {
          seenIds.add(ev.id);
          parsed.push(ev);
        }
      }
    }

    const totalAttempted = phase1Tasks.length + phase2Tasks.length;
    const totalOk = ok1 + ok2;
    lastFetchFailed = totalAttempted > 0 && totalOk === 0;

    if (!lastFetchFailed && parsed.length > 0) {
      cachedEvents = parsed;
      if (phase1Tasks.length > 0) {
        lastFetchedAt = Date.now();
        lastFetchedSlugsKey = slugsKey;
      }
      try {
        await putArtworkCacheBatch([
          { key: SCHEDULE_CACHE_KEY, events: parsed, updatedAt: Date.now() }
        ]);
        if (!didPruneLegacy) {
          didPruneLegacy = true;
          pruneLegacyArtworkCache(SCHEDULE_CACHE_KEY).catch(() => {});
        }
      } catch (err) { logWarn('sportsArtwork', err); }
    }

    inFlightPromise = null;
    inFlightSlugsKey = '';
    return cachedEvents;
  })();

  return inFlightPromise;
}


/* ============================================================================
   FOTOGRAFIAS REAIS DE ESTÁDIOS (Wikimedia/Wikipedia + TheSportsDB + Cache 30d)
   ============================================================================ */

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

const STAT_PRIORITY_KEYS = [
  'possessionPct',
  'totalShots',
  'shotsOnTarget',
  'wonCorners',
  'accuratePasses',
  'passPct',
  'foulsCommitted',
  'offsides',
  'saves',
  'yellowCards',
  'redCards'
];

function parseClockMinute(clockStr) {
  const s = String(clockStr || '').trim();
  const m = s.match(/(\d+)/);
  if (!m) return 0;
  const base = Number(m[1]) || 0;
  const extra = s.match(/\+(\d+)/);
  return extra ? Math.min(120, base + (Number(extra[1]) || 0)) : Math.min(120, base);
}

function classifyDetailEvent(det) {
  const typeText = String(det?.type?.text || det?.type?.id || '').toLowerCase();
  const bodyText = String(det?.text || det?.shortText || '').toLowerCase();

  if (
    typeText.includes('kickoff') ||
    typeText.includes('start') ||
    typeText.includes('halftime') ||
    typeText.includes('half time') ||
    typeText.includes('full time') ||
    typeText.includes('end regular') ||
    typeText.includes('match end') ||
    bodyText.startsWith('first half begins') ||
    bodyText.startsWith('second half begins') ||
    bodyText.startsWith('first half ends') ||
    bodyText.startsWith('second half ends') ||
    bodyText.startsWith('match ends')
  ) {
    return { kind: 'phase', label: 'Fase' };
  }

  if (det?.ownGoal || typeText.includes('own goal') || bodyText.includes('own goal')) {
    return { kind: 'own-goal', label: 'Autogolo' };
  }
  if (det?.penaltyKick || typeText.includes('penalty') || bodyText.includes('converts the penalty')) {
    return { kind: 'penalty', label: 'Penálti' };
  }
  if (det?.scoringPlay || typeText.includes('goal')) {
    return { kind: 'goal', label: 'Golo' };
  }
  if (det?.redCard || typeText.includes('red card') || typeText.includes('second yellow')) {
    return { kind: 'red', label: 'Cartão Vermelho' };
  }
  if (det?.yellowCard || typeText.includes('yellow card')) {
    return { kind: 'yellow', label: 'Cartão Amarelo' };
  }
  if (typeText.includes('sub') || bodyText.startsWith('substitution')) {
    return { kind: 'sub', label: 'Substituição' };
  }
  if (
    typeText.includes('var') ||
    typeText.includes('disallowed') ||
    typeText.includes('overturned') ||
    bodyText.includes('var decision') ||
    bodyText.includes('video assistant')
  ) {
    return { kind: 'var', label: 'VAR' };
  }
  return { kind: 'info', label: det?.type?.text || 'Lance' };
}

function translateCardReason(rawText) {
  const t = String(rawText || '').toLowerCase();
  if (!t) return '';
  if (t.includes('bad foul') || t.includes('dangerous play') || t.includes('foul')) return 'Falta';
  if (t.includes('handball') || t.includes('hand ball')) return 'Mão na bola';
  if (t.includes('dissent') || t.includes('argument')) return 'Protestos';
  if (t.includes('unsporting') || t.includes('unsportsmanlike')) return 'Conduta antidesportiva';
  if (t.includes('time wasting') || t.includes('delay')) return 'Perda de tempo';
  if (t.includes('simulation') || t.includes('diving')) return 'Simulação';
  if (t.includes('violent') || t.includes('serious foul')) return 'Jogo violento';
  if (t.includes('excessive celebration')) return 'Celebração excessiva';
  if (t.includes('entering the field') || t.includes('re-entering')) return 'Entrada em campo';
  return '';
}

function extractPlayersFromText(kind, text) {
  const raw = String(text || '').trim();
  if (!raw) return { player: '', secondary: '', reason: '' };

  if (kind === 'sub') {
    // "Substitution, Alverca. Matheus França replaces A. Vidigal."
    const mSub = raw.match(/substitution[^.]*\.\s*([^.(]+?)\s+replaces\s+([^.(]+)/i);
    if (mSub) {
      return {
        player: mSub[1].trim().replace(/\.$/, ''),
        secondary: mSub[2].trim().replace(/\.$/, ''),
        reason: ''
      };
    }
  }

  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') {
    // "Goal! Alverca 1, Moreirense 0. Matheus França (Alverca) right footed shot... Assisted by S. Gómez."
    let player = '';
    let secondary = '';
    const mOwn = raw.match(/own goal by\s+([^,(]+)/i);
    if (mOwn) {
      player = mOwn[1].trim();
    } else {
      const mGoal = raw.match(/\.\s*([^.(]+?)\s*\([^)]+\)/);
      if (mGoal) player = mGoal[1].trim();
    }
    const mAssist = raw.match(/assisted by\s+([^.(]+?)(?:\s+with|\s+following|\.|,|$)/i);
    if (mAssist) secondary = mAssist[1].trim();
    return { player, secondary, reason: '' };
  }

  if (kind === 'yellow' || kind === 'red') {
    // "Kevyn (Moreirense) is shown the yellow card for a bad foul."
    const mCard = raw.match(/^([^.(]+?)\s*\([^)]+\)\s+is shown/i);
    return {
      player: mCard ? mCard[1].trim() : '',
      secondary: '',
      reason: translateCardReason(raw)
    };
  }

  return { player: '', secondary: '', reason: '' };
}

function isGenericPlayerName(name, label, teamNames = []) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return true;
  if (n === String(label || '').trim().toLowerCase()) return true;
  for (let i = 0; i < teamNames.length; i++) {
    const tn = String(teamNames[i] || '').trim().toLowerCase();
    if (tn && n === tn) return true;
  }
  return ['golo', 'goal', 'penálti', 'penalty', 'autogolo', 'own goal', 'cartão amarelo', 'cartão vermelho', 'substituição', 'var', 'lance'].includes(n);
}

function normalizePlayerKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function kindGroupOf(kind) {
  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') return 'goal';
  return kind;
}

function scoreEventRichness(ev, teamNames = []) {
  let s = 0;
  if (ev.player && !isGenericPlayerName(ev.player, ev.label, teamNames)) s += 5;
  if (ev.secondary) s += 3;
  if (ev.reason) s += 2;
  if (ev.displayClock && ev.displayClock.includes('+')) s += 1;
  return s;
}

function mergeTimelineEventLists(lists, { teamNames = [], targetHomeGoals = null, targetAwayGoals = null } = {}) {
  const merged = [];
  let seqCounter = 0;

  for (let l = 0; l < lists.length; l++) {
    const arr = lists[l];
    if (!Array.isArray(arr)) continue;
    const matchedMergedIdxInPass = new Set();

    for (let i = 0; i < arr.length; i++) {
      const ev = arr[i];
      if (!ev || ev.kind === 'phase' || ev.kind === 'info') continue;
      const grp = kindGroupOf(ev.kind);
      const hasNamed = Boolean(ev.player) && !isGenericPlayerName(ev.player, ev.label, teamNames);
      const pKey = hasNamed ? normalizePlayerKey(ev.player) : '';

      let matchIdx = -1;
      for (let j = 0; j < merged.length; j++) {
        if (matchedMergedIdxInPass.has(j)) continue;
        const cur = merged[j];
        if (cur.side !== ev.side || kindGroupOf(cur.kind) !== grp) continue;

        const minDiff = Math.abs((cur.minute || 0) - (ev.minute || 0));
        const curHasNamed = Boolean(cur.player) && !isGenericPlayerName(cur.player, cur.label, teamNames);
        const curKey = curHasNamed ? normalizePlayerKey(cur.player) : '';

        if (minDiff <= 1) {
          // Match if same player, OR if either side lacks a real player name (e.g. unnamed comp.details goal)
          if (
            (pKey && curKey && (pKey === curKey || pKey.includes(curKey) || curKey.includes(pKey))) ||
            !pKey ||
            !curKey
          ) {
            matchIdx = j;
            break;
          }
        }
      }

      if (matchIdx === -1) {
        // Guardrail: never add an unnamed fallback goal from secondary lists if we already have all goals for that side
        if (grp === 'goal' && !hasNamed && l > 0) {
          const targetGoals = ev.side === 'home' ? targetHomeGoals : targetAwayGoals;
          if (typeof targetGoals === 'number' && !Number.isNaN(targetGoals)) {
            const currentSideGoals = merged.filter((m) => m.side === ev.side && kindGroupOf(m.kind) === 'goal').length;
            if (currentSideGoals >= targetGoals) continue;
          }
        }
        const newIdx = merged.length;
        merged.push({ ...ev, _seq: seqCounter++ });
        matchedMergedIdxInPass.add(newIdx);
      } else {
        matchedMergedIdxInPass.add(matchIdx);
        const prev = merged[matchIdx];
        const nextRicher = scoreEventRichness(ev, teamNames) > scoreEventRichness(prev, teamNames);
        const primary = nextRicher ? ev : prev;
        const fallback = nextRicher ? prev : ev;
        const primaryNamed = Boolean(primary.player) && !isGenericPlayerName(primary.player, primary.label, teamNames);
        const fallbackNamed = Boolean(fallback.player) && !isGenericPlayerName(fallback.player, fallback.label, teamNames);
        merged[matchIdx] = {
          ...primary,
          player: primaryNamed ? primary.player : fallbackNamed ? fallback.player : '',
          secondary: primary.secondary || fallback.secondary || '',
          reason: primary.reason || fallback.reason || '',
          displayClock: primary.displayClock || fallback.displayClock,
          _seq: prev._seq
        };
      }
    }
  }

  merged.sort((a, b) => (a.minute - b.minute) || (a._seq - b._seq));
  return merged;
}

function oppositeSide(side) {
  if (side === 'home') return 'away';
  if (side === 'away') return 'home';
  return 'neutral';
}

function normalizeLookupName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExpStr(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRosterSideLookup(rosters, homeTeamId, awayTeamId) {
  const byId = new Map();
  const byFull = new Map();
  const surnameSide = new Map();
  const surnameNames = new Map();

  if (!Array.isArray(rosters)) {
    return { byId, byFull, bySurname: new Map() };
  }

  for (let r = 0; r < rosters.length; r++) {
    const rObj = rosters[r];
    if (!rObj || !Array.isArray(rObj.roster)) continue;
    const tid = String(rObj?.team?.id || '');
    const side =
      rObj.homeAway === 'home' || (homeTeamId && tid === homeTeamId)
        ? 'home'
        : rObj.homeAway === 'away' || (awayTeamId && tid === awayTeamId)
        ? 'away'
        : '';
    if (!side) continue;

    for (let i = 0; i < rObj.roster.length; i++) {
      const ath = rObj.roster[i]?.athlete || {};
      const displayName = ath.displayName || ath.shortName || '';
      const athId = String(ath.id || '');
      if (athId) byId.set(athId, { side, name: displayName });

      const candidates = [ath.displayName, ath.shortName].filter(Boolean);
      for (let c = 0; c < candidates.length; c++) {
        const norm = normalizeLookupName(candidates[c]);
        if (norm.length >= 4) {
          byFull.set(norm, { side, name: displayName || candidates[c] });
        }
        const parts = norm.split(' ').filter(Boolean);
        const last = parts.length > 0 ? parts[parts.length - 1] : '';
        if (last.length >= 4) {
          const prev = surnameSide.get(last);
          if (!prev) {
            surnameSide.set(last, side);
            surnameNames.set(last, displayName || candidates[c]);
          } else if (prev !== side) {
            // Apelido existe nas duas equipas -> marcar ambíguo para não atribuir mal
            surnameSide.set(last, 'ambiguous');
          }
        }
      }
    }
  }

  const bySurname = new Map();
  for (const [key, side] of surnameSide.entries()) {
    if (side === 'home' || side === 'away') {
      bySurname.set(key, { side, name: surnameNames.get(key) || '' });
    }
  }

  return { byId, byFull, bySurname };
}

function findPlayerMatchInText(rawText, rosterLookup) {
  if (!rosterLookup || !rawText) return null;
  const normText = normalizeLookupName(rawText);
  if (!normText) return null;

  for (const [fullKey, info] of rosterLookup.byFull.entries()) {
    if (normText.includes(fullKey)) {
      const rx = new RegExp(`(?:^|\\s)${escapeRegExpStr(fullKey)}(?:$|\\s)`);
      if (rx.test(normText)) return info;
    }
  }

  for (const [surKey, info] of rosterLookup.bySurname.entries()) {
    if (normText.includes(surKey)) {
      const rx = new RegExp(`(?:^|\\s)${escapeRegExpStr(surKey)}(?:$|\\s)`);
      if (rx.test(normText)) return info;
    }
  }
  return null;
}

function resolveEventSide(rawTeamId, rawText, sideMeta, participants = null, rosterLookup = null) {
  const { homeTeamId = '', awayTeamId = '', homeNames = [], awayNames = [] } = sideMeta || {};
  const tid = String(rawTeamId || '').trim();
  if (tid) {
    if (awayTeamId && tid === awayTeamId) return 'away';
    if (homeTeamId && tid === homeTeamId) return 'home';
  }

  if (rosterLookup && Array.isArray(participants) && participants.length > 0) {
    for (let i = 0; i < participants.length; i++) {
      const pid = String(participants[i]?.athlete?.id || participants[i]?.id || '');
      if (pid && rosterLookup.byId.has(pid)) {
        return rosterLookup.byId.get(pid).side;
      }
    }
  }

  const txt = String(rawText || '').toLowerCase();
  if (txt) {
    for (let i = 0; i < awayNames.length; i++) {
      const n = awayNames[i];
      if (n.length >= 3 && (txt.includes(`(${n})`) || txt.includes(`, ${n}.`) || txt.includes(`, ${n},`))) return 'away';
    }
    for (let i = 0; i < homeNames.length; i++) {
      const n = homeNames[i];
      if (n.length >= 3 && (txt.includes(`(${n})`) || txt.includes(`, ${n}.`) || txt.includes(`, ${n},`))) return 'home';
    }
  }

  if (rosterLookup) {
    const matched = findPlayerMatchInText(rawText, rosterLookup);
    if (matched) return matched.side;
  }

  return 'neutral';
}

function parseStatNumber(val) {
  const n = parseFloat(String(val ?? '0').replace('%', '').trim());
  return Number.isFinite(n) ? n : 0;
}

function extractDeltaSnapshotStats(statsMap) {
  const m = statsMap || {};
  return {
    shotsOnTarget: parseStatNumber(m.shotsOnTarget),
    totalShots: parseStatNumber(m.totalShots),
    wonCorners: parseStatNumber(m.wonCorners),
    saves: parseStatNumber(m.saves),
    offsides: parseStatNumber(m.offsides),
    foulsCommitted: parseStatNumber(m.foulsCommitted)
  };
}

/**
 * Calcula deltas reais entre dois snapshots consecutivos do boxscore.
 * - Primeira amostra (prevSnapshot nulo) serve apenas como baseline (zero deltas)
 * - Intervalos > 3 minutos ou regressão de relógio reiniciam baseline sem inventar picos
 * - Quedas negativas (correções do operador) são ignoradas com Math.max(0, ...)
 * - Faltas cometidas e defesas do guarda-redes atribuem polaridade ofensiva ao adversário
 */
export function computeBoxscoreDelta(prevSnapshot, nextSnapshot) {
  if (!nextSnapshot || typeof nextSnapshot.minute !== 'number' || nextSnapshot.minute < 1) {
    return { nextSnapshot: prevSnapshot || null, deltaItems: [] };
  }

  if (!prevSnapshot || typeof prevSnapshot.minute !== 'number') {
    return { nextSnapshot, deltaItems: [] };
  }

  const gap = nextSnapshot.minute - prevSnapshot.minute;
  if (gap < 0 || gap > 3) {
    return { nextSnapshot, deltaItems: [] };
  }

  const deltaItems = [];
  const min = nextSnapshot.minute;

  const hPrev = prevSnapshot.home || {};
  const aPrev = prevSnapshot.away || {};
  const hCurr = nextSnapshot.home || {};
  const aCurr = nextSnapshot.away || {};

  const dHomeOn = Math.max(0, (hCurr.shotsOnTarget || 0) - (hPrev.shotsOnTarget || 0));
  const dAwayOn = Math.max(0, (aCurr.shotsOnTarget || 0) - (aPrev.shotsOnTarget || 0));

  const sides = [
    { side: 'home', opp: 'away', prev: hPrev, curr: hCurr, dOn: dHomeOn, oppDOn: dAwayOn },
    { side: 'away', opp: 'home', prev: aPrev, curr: aCurr, dOn: dAwayOn, oppDOn: dHomeOn }
  ];

  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    const dTotalShots = Math.max(0, (s.curr.totalShots || 0) - (s.prev.totalShots || 0));
    const dOtherShots = Math.max(0, dTotalShots - s.dOn);
    const dCorners = Math.max(0, (s.curr.wonCorners || 0) - (s.prev.wonCorners || 0));
    const dSaves = Math.max(0, (s.curr.saves || 0) - (s.prev.saves || 0));
    const dOffsides = Math.max(0, (s.curr.offsides || 0) - (s.prev.offsides || 0));
    const dFouls = Math.max(0, (s.curr.foulsCommitted || 0) - (s.prev.foulsCommitted || 0));

    if (s.dOn > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(90, s.dOn * 45),
        category: 'shot',
        label: s.dOn === 1 ? '+1 remate enquadrado' : `+${s.dOn} remates enquadrados`
      });
    }
    if (dOtherShots > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(72, dOtherShots * 24),
        category: 'shot',
        label: dOtherShots === 1 ? '+1 remate' : `+${dOtherShots} remates`
      });
    }
    if (dCorners > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(56, dCorners * 28),
        category: 'corner',
        label: dCorners === 1 ? '+1 canto' : `+${dCorners} cantos`
      });
    }
    // Defesa do guarda-redes de s.side indica remate perigoso de s.opp (só se shotsOnTarget de s.opp não subiu)
    if (dSaves > 0 && s.oppDOn === 0) {
      deltaItems.push({
        minute: min,
        side: s.opp,
        weight: Math.min(60, dSaves * 20),
        category: 'shot',
        label: dSaves === 1 ? '+1 defesa do guarda-redes' : `+${dSaves} defesas do guarda-redes`
      });
    }
    if (dOffsides > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(24, dOffsides * 12),
        category: 'offside',
        label: dOffsides === 1 ? '+1 fora de jogo' : `+${dOffsides} foras de jogo`
      });
    }
    // Falta cometida por s.side gera livre / impulso para s.opp
    if (dFouls > 0) {
      deltaItems.push({
        minute: min,
        side: s.opp,
        weight: Math.min(24, dFouls * 10),
        category: 'foul',
        label: dFouls === 1 ? 'Falta sofrida' : `+${dFouls} faltas sofridas`
      });
    }
  }

  return { nextSnapshot, deltaItems };
}

function classifyCommentaryEntry(item, sideMeta, rosterLookup) {
  const bodyText = String(item?.text || item?.shortText || '').trim();
  const bodyLower = bodyText.toLowerCase();
  const typeText = String(item?.play?.type?.text || item?.type?.text || '').toLowerCase();

  if (
    !bodyLower ||
    typeText.includes('kickoff') ||
    typeText.includes('halftime') ||
    typeText.includes('full time') ||
    bodyLower.startsWith('first half begins') ||
    bodyLower.startsWith('second half begins') ||
    bodyLower.startsWith('first half ends') ||
    bodyLower.startsWith('second half ends') ||
    bodyLower.startsWith('match ends') ||
    bodyLower.startsWith('lineups are announced') ||
    bodyLower.startsWith('delay in match') ||
    bodyLower.startsWith('delay over')
  ) {
    return null;
  }

  const participants = Array.isArray(item?.play?.participants)
    ? item.play.participants
    : Array.isArray(item?.participants)
    ? item.participants
    : [];

  let actorSide = item?.teamSide === 'home' || item?.teamSide === 'away' ? item.teamSide : '';
  if (!actorSide) {
    const resolved = resolveEventSide(
      item?.play?.team?.id || item?.team?.id,
      bodyText,
      sideMeta,
      participants,
      rosterLookup
    );
    if (resolved === 'home' || resolved === 'away') actorSide = resolved;
  }
  if (!actorSide) return null;

  let playerName =
    participants[0]?.athlete?.shortName ||
    participants[0]?.athlete?.displayName ||
    '';
  if (!playerName && rosterLookup) {
    const found = findPlayerMatchInText(bodyText, rosterLookup);
    if (found && found.name) playerName = found.name;
  }
  const suffix = playerName ? ` · ${playerName}` : '';

  if (bodyLower.includes('own goal') || typeText.includes('own goal')) {
    return { barSide: actorSide, weight: 95, category: 'goal', label: `Autogolo${suffix}` };
  }
  if (bodyLower.includes('goal!') || bodyLower.includes('converts the penalty') || typeText.includes('goal')) {
    return { barSide: actorSide, weight: 95, category: 'goal', label: `Golo${suffix}` };
  }
  if (
    bodyLower.includes('hits the bar') ||
    bodyLower.includes('hits the right post') ||
    bodyLower.includes('hits the left post') ||
    bodyLower.includes('hits the post') ||
    bodyLower.includes('crossbar')
  ) {
    return { barSide: actorSide, weight: 65, category: 'shot', label: `Bola aos ferros${suffix}` };
  }
  if (bodyLower.includes('penalty saved') || bodyLower.includes('missed penalty') || bodyLower.includes('penalty missed')) {
    return { barSide: actorSide, weight: 65, category: 'shot', label: `Penálti falhado${suffix}` };
  }
  if (bodyLower.includes('attempt saved') || bodyLower.includes('saved in the')) {
    return { barSide: actorSide, weight: 60, category: 'shot', label: `Remate defendido${suffix}` };
  }
  if (bodyLower.includes('attempt blocked')) {
    return { barSide: actorSide, weight: 35, category: 'shot', label: `Remate bloqueado${suffix}` };
  }
  if (bodyLower.includes('attempt missed') || bodyLower.includes('shot') || typeText.includes('shot')) {
    return { barSide: actorSide, weight: 32, category: 'shot', label: `Remate fora${suffix}` };
  }
  if (bodyLower.includes('corner') || typeText.includes('corner')) {
    return { barSide: actorSide, weight: 28, category: 'corner', label: 'Canto ganho' };
  }
  if (bodyLower.includes('red card') || bodyLower.includes('second yellow') || typeText.includes('red card')) {
    return { barSide: oppositeSide(actorSide), weight: 52, category: 'card', label: `Expulsão${suffix}` };
  }
  if (bodyLower.includes('yellow card') || typeText.includes('yellow card')) {
    return { barSide: oppositeSide(actorSide), weight: 18, category: 'card', label: `Cartão amarelo${suffix}` };
  }
  if (bodyLower.startsWith('substitution') || typeText.includes('substitution')) {
    return { barSide: actorSide, weight: 16, category: 'sub', label: `Substituição${suffix}` };
  }
  if (bodyLower.includes('wins a free kick') || bodyLower.includes('free kick in the attacking')) {
    return { barSide: actorSide, weight: 18, category: 'setpiece', label: `Livre ofensivo${suffix}` };
  }
  if (bodyLower.includes('offside') || typeText.includes('offside')) {
    return { barSide: actorSide, weight: 14, category: 'offside', label: `Fora de jogo${suffix}` };
  }
  if (bodyLower.includes('foul by') || bodyLower.includes('hand ball') || bodyLower.includes('handball') || typeText.includes('foul')) {
    return { barSide: oppositeSide(actorSide), weight: 14, category: 'foul', label: 'Falta sofrida' };
  }
  if (bodyLower.includes('var decision') || typeText.includes('var')) {
    return { barSide: actorSide, weight: 40, category: 'var', label: 'Revisão VAR' };
  }

  return null;
}

/**
 * Constrói a série de atividade minuto a minuto estritamente a partir de 3 camadas reais:
 *  1. Eventos confirmados (keyEvents + comp.details + stickyEvents em IndexedDB)
 *  2. Relato estruturado (commentary com cruzamento de rosters)
 *  3. Deltas reais do boxscore captados ao vivo e persistidos no IndexedDB
 * Zero ondas sintéticas (Math.sin/Math.cos) em minutos vazios.
 */
export function buildMatchActivitySeries({
  state,
  clock,
  events = [],
  commentary = [],
  minuteDeltas = {},
  sideMeta = null,
  rosterLookup = null
}) {
  if (state === 'pre') {
    return { series: [], activeMinutes: [], hasRealData: false, totalActions: 0, liveDeltasCount: 0 };
  }

  const evList = Array.isArray(events) ? events : [];
  const commList = Array.isArray(commentary) ? commentary : [];
  const deltaMap = minuteDeltas && typeof minuteDeltas === 'object' ? minuteDeltas : {};

  let maxDataMin = evList.reduce((acc, e) => Math.max(acc, e?.minute || 0), 0);
  for (const k of Object.keys(deltaMap)) {
    const mNum = Number(k) || 0;
    if (mNum > maxDataMin) maxDataMin = mNum;
  }
  for (let i = 0; i < commList.length; i++) {
    const mNum = parseClockMinute(commList[i]?.time?.displayValue || commList[i]?.clock?.displayValue || '');
    if (mNum > maxDataMin) maxDataMin = mNum;
  }

  const clockMin = parseClockMinute(clock);
  const currentMin =
    state === 'post'
      ? Math.max(90, maxDataMin)
      : Math.max(1, Math.min(120, Math.max(clockMin, maxDataMin)));
  const totalMins = Math.max(90, currentMin);

  const raw = new Float32Array(totalMins + 1);
  const detailsByMin = new Map();
  const coveredKeys = new Set();
  let totalActions = 0;
  let liveDeltasCount = 0;

  function markCovered(min, side, category) {
    coveredKeys.add(`${min}:${side}:${category}`);
  }

  function isCoveredNear(min, side, category) {
    return (
      coveredKeys.has(`${min}:${side}:${category}`) ||
      coveredKeys.has(`${min - 1}:${side}:${category}`) ||
      coveredKeys.has(`${min + 1}:${side}:${category}`)
    );
  }

  function pushDetail(min, side, label, source) {
    let arr = detailsByMin.get(min);
    if (!arr) {
      arr = [];
      detailsByMin.set(min, arr);
    }
    if (!arr.some((d) => d.side === side && d.label === label)) {
      if (arr.length < 5) arr.push({ side, label, source });
    }
  }

  // Camada 1: Eventos confirmados da cronologia (golos, cartões, substituições, VAR)
  for (let i = 0; i < evList.length; i++) {
    const ev = evList[i];
    if (!ev || (ev.side !== 'home' && ev.side !== 'away')) continue;
    const min = Math.max(1, Math.min(totalMins, ev.minute || 0));
    if (min < 1) continue;

    let barSide = ev.side;
    let weight = 28;
    let category = 'info';
    let label = ev.label || 'Lance';

    if (ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal') {
      weight = 96;
      category = 'goal';
      const goalLbl = ev.label || 'Golo';
      label = `⚽ ${goalLbl}${ev.player && ev.player !== goalLbl ? ` · ${ev.player}` : ''}`;
      markCovered(min, barSide, 'shot');
    } else if (ev.kind === 'red') {
      barSide = oppositeSide(ev.side);
      weight = 52;
      category = 'card';
      label = `🟥 Expulsão${ev.player ? ` (${ev.player})` : ''}`;
    } else if (ev.kind === 'yellow') {
      barSide = oppositeSide(ev.side);
      weight = 18;
      category = 'card';
      label = `🟨 Amarelo${ev.player ? ` (${ev.player})` : ''}`;
    } else if (ev.kind === 'sub') {
      weight = 16;
      category = 'sub';
      label = `⇄ ${ev.player || 'Substituição'}${ev.secondary ? ` (sai ${ev.secondary})` : ''}`;
    } else if (ev.kind === 'var') {
      weight = 40;
      category = 'var';
      label = `VAR${ev.player && ev.player !== 'VAR' ? ` · ${ev.player}` : ''}`;
    }

    const sign = barSide === 'home' ? 1 : -1;
    raw[min] += sign * weight;
    markCovered(min, barSide, category);
    pushDetail(min, barSide, label, 'event');
    totalActions += 1;
  }

  // Camada 2: Relato estruturado (commentary) com cruzamento de rosters
  for (let i = 0; i < commList.length; i++) {
    const item = commList[i];
    const min = parseClockMinute(item?.time?.displayValue || item?.clock?.displayValue || '');
    if (min < 1 || min > totalMins) continue;

    const parsed = classifyCommentaryEntry(item, sideMeta, rosterLookup);
    if (!parsed) continue;

    // Evitar dupla contagem de golos, cartões e substituições já trazidos pela Camada 1
    if (['goal', 'card', 'sub'].includes(parsed.category) && isCoveredNear(min, parsed.barSide, parsed.category)) {
      continue;
    }

    const sign = parsed.barSide === 'home' ? 1 : -1;
    raw[min] += sign * parsed.weight;
    markCovered(min, parsed.barSide, parsed.category);
    pushDetail(min, parsed.barSide, parsed.label, 'commentary');
    totalActions += 1;
  }

  // Camada 3: Deltas reais do boxscore captados ao vivo (IndexedDB)
  const deltaMins = Object.keys(deltaMap)
    .map((k) => Number(k))
    .filter((m) => m >= 1 && m <= totalMins)
    .sort((a, b) => a - b);

  for (let i = 0; i < deltaMins.length; i++) {
    const min = deltaMins[i];
    const bucket = deltaMap[String(min)] || deltaMap[min];
    const items = Array.isArray(bucket?.items) ? bucket.items : Array.isArray(bucket) ? bucket : [];
    let addedInMin = false;

    for (let j = 0; j < items.length; j++) {
      const d = items[j];
      if (!d || (d.side !== 'home' && d.side !== 'away')) continue;
      if (isCoveredNear(min, d.side, d.category)) continue;

      const sign = d.side === 'home' ? 1 : -1;
      raw[min] += sign * (Number(d.weight) || 20);
      markCovered(min, d.side, d.category);
      pushDetail(min, d.side, d.label || 'Lance', 'delta');
      totalActions += 1;
      addedInMin = true;
    }

    if (addedInMin) liveDeltasCount += 1;
  }

  if (totalActions === 0) {
    return { series: [], activeMinutes: [], hasRealData: false, totalActions: 0, liveDeltasCount: 0 };
  }

  let maxAbs = 1;
  for (let m = 1; m <= totalMins; m++) {
    const a = Math.abs(raw[m]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = 96 / Math.max(maxAbs, 60);

  const series = [];
  const activeMinutes = [];
  for (let m = 1; m <= totalMins; m++) {
    const v = raw[m];
    const items = detailsByMin.get(m) || [];
    if (v === 0 && items.length === 0) {
      series.push({ minute: m, value: 0, played: m <= currentMin, dominantSide: '', items: [] });
    } else {
      const scaled = Math.round(Math.max(-96, Math.min(96, v * scale)));
      const nonZero = scaled === 0 ? (v >= 0 ? 18 : -18) : scaled;
      const dominantSide = nonZero >= 0 ? 'home' : 'away';
      series.push({ minute: m, value: nonZero, played: true, dominantSide, items });
      activeMinutes.push(m);
    }
  }

  return { series, activeMinutes, hasRealData: true, totalActions, liveDeltasCount };
}

async function loadMatchObservation(slug, eventId) {
  const obsKey = `${MATCH_OBS_PREFIX}${slug}:${eventId}`;
  if (matchObsMemoryMap.has(obsKey)) {
    return matchObsMemoryMap.get(obsKey);
  }
  try {
    const saved = await getArtworkCacheByKey(obsKey);
    if (saved && Date.now() - (Number(saved.updatedAt) || 0) < MATCH_OBS_TTL_MS) {
      setBoundedMap(matchObsMemoryMap, obsKey, saved, MAX_OBS_CACHE_ENTRIES);
      return saved;
    }
  } catch (err) {
    logWarn('sportsArtwork.loadObs', err);
  }
  return null;
}

async function persistMatchObservation(obsRecord) {
  if (!obsRecord || !obsRecord.key) return;
  setBoundedMap(matchObsMemoryMap, obsRecord.key, obsRecord, MAX_OBS_CACHE_ENTRIES);
  try {
    await putArtworkCacheBatch([obsRecord]);
  } catch (err) {
    logWarn('sportsArtwork.saveObs', err);
  }
}

function normalizeMatchSummary(raw, leagueSlug, eventId, savedObs = null) {
  const header = raw?.header || {};
  const comp = header?.competitions?.[0] || {};
  const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};

  const homeTeamId = String(homeComp?.team?.id || homeComp?.id || '');
  const awayTeamId = String(awayComp?.team?.id || awayComp?.id || '');
  const homeTeamLabel = homeComp?.team?.shortDisplayName || homeComp?.team?.displayName || '';
  const awayTeamLabel = awayComp?.team?.shortDisplayName || awayComp?.team?.displayName || '';
  const sideMeta = {
    homeTeamId,
    awayTeamId,
    homeNames: [homeTeamLabel, homeComp?.team?.displayName || ''].map((s) => s.trim().toLowerCase()).filter(Boolean),
    awayNames: [awayTeamLabel, awayComp?.team?.displayName || ''].map((s) => s.trim().toLowerCase()).filter(Boolean)
  };

  const statusType = comp?.status?.type || {};
  const state = statusType.state || 'pre';
  const completed = Boolean(statusType.completed || state === 'post');
  let clock = comp?.status?.displayClock || statusType.shortDetail || '';
  if (completed) clock = 'Final';
  else if (/\b(ht|half)\b/i.test(String(statusType.shortDetail || ''))) clock = 'Int.';

  // 0. Parse Rosters first so athlete/name lookup enriches events and commentary
  const rosters = Array.isArray(raw?.rosters) ? raw.rosters : [];
  const rosterLookup = buildRosterSideLookup(rosters, homeTeamId, awayTeamId);

  function parseRosterSide(sideName, targetTeamId) {
    const rObj =
      rosters.find((r) => r?.homeAway === sideName || String(r?.team?.id || '') === targetTeamId) || null;
    if (!rObj || !Array.isArray(rObj.roster)) {
      return { formation: '', starters: [], bench: [] };
    }
    const starters = [];
    const bench = [];
    for (let i = 0; i < rObj.roster.length; i++) {
      const entry = rObj.roster[i];
      const ath = entry?.athlete || {};
      const playerObj = {
        name: ath.displayName || ath.shortName || 'Jogador',
        jersey: entry?.jersey ? String(entry.jersey) : '',
        position: entry?.position?.abbreviation || '',
        subbedIn: Boolean(entry?.subbedIn),
        subbedOut: Boolean(entry?.subbedOut)
      };
      if (entry?.starter) starters.push(playerObj);
      else bench.push(playerObj);
    }
    return {
      formation: rObj.formation || '',
      starters,
      bench
    };
  }

  const lineups = {
    home: parseRosterSide('home', homeTeamId),
    away: parseRosterSide('away', awayTeamId)
  };

  // 1. Timeline events: keyEvents FIRST, merged with comp.details + sticky memory (RAM & IndexedDB)
  const keyEventsParsed = [];
  if (Array.isArray(raw?.keyEvents)) {
    for (let i = 0; i < raw.keyEvents.length; i++) {
      const ke = raw.keyEvents[i];
      const { kind, label } = classifyDetailEvent(ke);
      if (kind === 'phase' || kind === 'info') continue;
      const participants = Array.isArray(ke?.participants) ? ke.participants : [];
      const side = resolveEventSide(ke?.team?.id, ke?.text || ke?.shortText || '', sideMeta, participants, rosterLookup);
      const displayClock = ke?.clock?.displayValue || '';
      const minute = parseClockMinute(displayClock);
      const fromText = extractPlayersFromText(kind, ke?.text || ke?.shortText || '');
      const rawP1 = participants[0]?.athlete?.displayName || participants[0]?.athlete?.shortName || fromText.player || '';
      const rawP2 = participants[1]?.athlete?.displayName || participants[1]?.athlete?.shortName || fromText.secondary || '';
      const reason = fromText.reason || '';

      keyEventsParsed.push({
        minute,
        displayClock: displayClock || (minute ? `${minute}'` : ''),
        side,
        kind,
        label,
        player: rawP1,
        secondary: rawP2,
        reason
      });
    }
  }

  const detailsParsed = [];
  const rawDetails = Array.isArray(comp?.details) ? comp.details : [];
  for (let i = 0; i < rawDetails.length; i++) {
    const det = rawDetails[i];
    const { kind, label } = classifyDetailEvent(det);
    if (kind === 'phase' || kind === 'info') continue;
    const athletes = Array.isArray(det?.athletesInvolved) ? det.athletesInvolved : [];
    const side = resolveEventSide(det?.team?.id, det?.text || '', sideMeta, athletes, rosterLookup);
    const displayClock = det?.clock?.displayValue || '';
    const minute = parseClockMinute(displayClock);
    const fromText = extractPlayersFromText(kind, det?.text || '');
    const rawP1 = athletes[0]?.displayName || athletes[0]?.shortName || fromText.player || '';
    const rawP2 = athletes[1]?.displayName || athletes[1]?.shortName || fromText.secondary || '';
    const reason = fromText.reason || '';

    detailsParsed.push({
      minute,
      displayClock: displayClock || (minute ? `${minute}'` : ''),
      side,
      kind,
      label,
      player: rawP1,
      secondary: rawP2,
      reason
    });
  }

  const homeScoreNum = isDefined(homeComp?.score) && homeComp.score !== '' ? Number(homeComp.score) : null;
  const awayScoreNum = isDefined(awayComp?.score) && awayComp.score !== '' ? Number(awayComp.score) : null;
  const teamNames = [homeTeamLabel, awayTeamLabel, homeComp?.team?.displayName || '', awayComp?.team?.displayName || ''].filter(Boolean);

  const stickyKey = `${leagueSlug}:${eventId}`;
  const prevStickyRam = stickyEventsByMatchId.get(stickyKey) || [];
  const prevStickyDb = Array.isArray(savedObs?.stickyEvents) ? savedObs.stickyEvents : [];
  const events = mergeTimelineEventLists([keyEventsParsed, detailsParsed, prevStickyRam, prevStickyDb], {
    teamNames,
    targetHomeGoals: homeScoreNum,
    targetAwayGoals: awayScoreNum
  });
  if (events.length > 0) {
    setBoundedMap(stickyEventsByMatchId, stickyKey, events, MAX_STICKY_EVENTS_ENTRIES);
  }

  for (let i = 0; i < events.length; i++) {
    if (!events[i].player) {
      events[i].player =
        events[i].side === 'home'
          ? homeTeamLabel || events[i].label
          : events[i].side === 'away'
          ? awayTeamLabel || events[i].label
          : events[i].label;
    }
  }

  // Compute sequential running score on goals (chronological order)
  let runHome = 0;
  let runAway = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal') {
      if (ev.side === 'home') {
        runHome += 1;
        ev.runningScore = `${runHome} - ${runAway}`;
      } else if (ev.side === 'away') {
        runAway += 1;
        ev.runningScore = `${runHome} - ${runAway}`;
      } else {
        ev.runningScore = '';
      }
    } else {
      ev.runningScore = '';
    }
  }

  // 2. Comparative Statistics
  const boxTeams = Array.isArray(raw?.boxscore?.teams) ? raw.boxscore.teams : [];
  const homeBox = boxTeams.find((t) => String(t?.team?.id || '') === homeTeamId || t?.homeAway === 'home') || boxTeams[0] || {};
  const awayBox = boxTeams.find((t) => String(t?.team?.id || '') === awayTeamId || t?.homeAway === 'away') || boxTeams[1] || {};

  const homeStatsMap = {};
  const awayStatsMap = {};
  const homeStatLabels = {};

  (homeBox.statistics || []).forEach((s) => {
    if (s?.name) {
      homeStatsMap[s.name] = s.displayValue ?? '0';
      homeStatLabels[s.name] = s.label || s.name;
    }
  });
  (awayBox.statistics || []).forEach((s) => {
    if (s?.name) {
      awayStatsMap[s.name] = s.displayValue ?? '0';
    }
  });

  const orderedKeys = [
    ...STAT_PRIORITY_KEYS.filter((k) => homeStatsMap[k] !== undefined || awayStatsMap[k] !== undefined),
    ...Object.keys(homeStatsMap).filter((k) => !STAT_PRIORITY_KEYS.includes(k))
  ];

  const stats = orderedKeys.map((key) => {
    const hRaw = homeStatsMap[key] ?? '0';
    const aRaw = awayStatsMap[key] ?? '0';
    const hNum = parseFloat(String(hRaw).replace('%', '')) || 0;
    const aNum = parseFloat(String(aRaw).replace('%', '')) || 0;
    const sum = hNum + aNum;
    const homePct = sum > 0 ? Math.round((hNum / sum) * 100) : 50;
    return {
      key,
      label: STAT_LABELS_PT[key] || homeStatLabels[key] || key,
      homeDisplay: String(hRaw),
      awayDisplay: String(aRaw),
      homePct,
      awayPct: 100 - homePct
    };
  });

  // 2b. Live Boxscore Delta Tracking (persisted in IndexedDB)
  const obsKey = `${MATCH_OBS_PREFIX}${leagueSlug}:${eventId}`;
  const minuteDeltas = savedObs?.minuteDeltas && typeof savedObs.minuteDeltas === 'object'
    ? { ...savedObs.minuteDeltas }
    : {};
  let lastSnapshot = savedObs?.lastSnapshot || null;
  let obsChanged = events.length > prevStickyDb.length;

  const hasBoxStats = Object.keys(homeStatsMap).length > 0 || Object.keys(awayStatsMap).length > 0;
  if (state === 'in' && hasBoxStats) {
    const curMin = parseClockMinute(clock);
    if (curMin >= 1) {
      const nextSnap = {
        minute: curMin,
        home: extractDeltaSnapshotStats(homeStatsMap),
        away: extractDeltaSnapshotStats(awayStatsMap)
      };
      const { nextSnapshot: resolvedSnap, deltaItems } = computeBoxscoreDelta(lastSnapshot, nextSnap);
      lastSnapshot = resolvedSnap;
      obsChanged = true;

      if (deltaItems.length > 0) {
        const mKey = String(curMin);
        const existingBucket = Array.isArray(minuteDeltas[mKey]?.items)
          ? [...minuteDeltas[mKey].items]
          : [];
        for (let i = 0; i < deltaItems.length; i++) {
          existingBucket.push(deltaItems[i]);
        }
        minuteDeltas[mKey] = { items: existingBucket.slice(0, 8) };
      }
    }
  }

  const nextObs =
    obsChanged || lastSnapshot || Object.keys(minuteDeltas).length > 0 || events.length > 0
      ? {
          key: obsKey,
          updatedAt: Date.now(),
          lastSnapshot,
          minuteDeltas,
          stickyEvents: events.map((e) => ({
            minute: e.minute,
            displayClock: e.displayClock,
            side: e.side,
            kind: e.kind,
            label: e.label,
            player: isGenericPlayerName(e.player, e.label, teamNames) ? '' : e.player,
            secondary: e.secondary || '',
            reason: e.reason || ''
          }))
        }
      : null;

  // 3. Venue, Officials, Form & Head-to-Head
  const gameInfo = raw?.gameInfo || {};
  const venue = gameInfo?.venue?.fullName || comp?.venue?.fullName || '';
  const city = gameInfo?.venue?.address?.city || comp?.venue?.address?.city || '';
  const attendance = gameInfo?.attendance ? Number(gameInfo.attendance) : null;
  const referee = Array.isArray(gameInfo?.officials) && gameInfo.officials[0]?.fullName ? gameInfo.officials[0].fullName : '';

  const formList = Array.isArray(raw?.boxscore?.form) ? raw.boxscore.form : [];
  function parseFormSide(targetTeamId, fallbackIdx) {
    const fObj = formList.find((f) => String(f?.team?.id || '') === targetTeamId) || formList[fallbackIdx] || null;
    const evs = Array.isArray(fObj?.events) ? fObj.events.slice(0, 5) : [];
    return evs.map((e) => ({
      result: String(e?.gameResult || '').toUpperCase(),
      score: e?.score || '',
      opponent: e?.opponent?.shortDisplayName || e?.opponent?.displayName || ''
    }));
  }

  const form = {
    home: parseFormSide(homeTeamId, 0),
    away: parseFormSide(awayTeamId, 1)
  };

  const h2hRaw = Array.isArray(raw?.headToHeadGames) ? raw.headToHeadGames : [];
  const h2h = h2hRaw.slice(0, 5).map((g) => ({
    date: g?.gameDate ? new Date(g.gameDate).toLocaleDateString('pt-PT') : '',
    score: g?.score || '',
    homeName: g?.homeTeam?.shortDisplayName || g?.homeTeam?.displayName || '',
    awayName: g?.awayTeam?.shortDisplayName || g?.awayTeam?.displayName || ''
  }));

  // 4. Activity Series (3 real layers: events + commentary/rosters + live IndexedDB deltas)
  const rawComm = Array.isArray(raw?.commentary) ? raw.commentary : [];
  const activity = buildMatchActivitySeries({
    state,
    clock,
    events,
    commentary: rawComm,
    minuteDeltas,
    sideMeta,
    rosterLookup
  });

  const summary = {
    eventId: String(eventId),
    leagueSlug: String(leagueSlug),
    state,
    completed,
    clock,
    homeScore: isDefined(homeComp?.score) ? String(homeComp.score) : '',
    awayScore: isDefined(awayComp?.score) ? String(awayComp.score) : '',
    venue,
    city,
    attendance,
    referee,
    events,
    activity,
    stats,
    lineups,
    form,
    h2h,
    fetchedAt: Date.now()
  };

  return { summary, nextObs, obsChanged };
}

export async function fetchMatchSummary(leagueSlug, eventId, { force = false } = {}) {
  const slug = String(leagueSlug || '').trim();
  const id = String(eventId || '').trim();
  if (!slug || !id || id.startsWith('custom:')) return null;

  const cacheKey = `${slug}:${id}`;
  const now = Date.now();
  const cached = summaryCacheMap.get(cacheKey);
  if (!force && cached) {
    const ttl = cached.state === 'in' ? SUMMARY_LIVE_TTL_MS : SUMMARY_STATIC_TTL_MS;
    if (now - cached.fetchedAt < ttl) {
      return cached;
    }
  }

  if (!force && summaryInFlightMap.has(cacheKey)) {
    return summaryInFlightMap.get(cacheKey);
  }

  const path = `/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/summary`;
  const reqPromise = (async () => {
    try {
      const [data, savedObs] = await Promise.all([
        (async () => {
          try {
            return await httpGetPublicJson(`https://site.api.espn.com${path}`, {
              params: { event: id },
              timeoutMs: 10000
            });
          } catch {
            return await httpGetPublicJson(`https://site.web.api.espn.com${path}`, {
              params: { event: id },
              timeoutMs: 10000
            });
          }
        })(),
        loadMatchObservation(slug, id)
      ]);

      if (!data) return cached || null;
      const { summary, nextObs, obsChanged } = normalizeMatchSummary(data, slug, id, savedObs);
      setBoundedMap(summaryCacheMap, cacheKey, summary, MAX_SUMMARY_CACHE_ENTRIES);
      if (nextObs && obsChanged) {
        persistMatchObservation(nextObs).catch(() => {});
      }
      return summary;
    } catch (err) {
      logWarn('sportsArtwork.summary', err);
      return cached || null;
    } finally {
      summaryInFlightMap.delete(cacheKey);
    }
  })();

  summaryInFlightMap.set(cacheKey, reqPromise);
  return reqPromise;
}

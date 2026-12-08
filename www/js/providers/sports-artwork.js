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
const stickyEventsByMatchId = new Map();
const MAX_CONCURRENT_REQUESTS = 4;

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

      const homeScore = homeObj?.score != null ? String(homeObj.score) : '';
      const awayScore = awayObj?.score != null ? String(awayObj.score) : '';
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
export async function fetchEspnSchedule(slugs, { force = false, onPartialUpdate = null } = {}) {
  const cleanSlugs = Array.from(new Set((slugs || []).filter(Boolean))).sort();
  if (cleanSlugs.length === 0) return [];

  const slugsKey = cleanSlugs.join(',');
  const now = Date.now();

  if (
    !force &&
    !lastFetchFailed &&
    cachedEvents.length > 0 &&
    slugsKey === lastFetchedSlugsKey &&
    now - lastFetchedAt < SCOREBOARD_TTL_MS
  ) {
    return cachedEvents;
  }

  if (inFlightPromise && slugsKey === inFlightSlugsKey && !force) {
    return inFlightPromise;
  }

  inFlightSlugsKey = slugsKey;
  inFlightPromise = (async () => {
    const dates = getScheduleDateStrings(now); // [Hoje, Amanhã, Ontem, +2d, +3d]
    const phase1Tasks = [];
    const phase2Tasks = [];

    for (let i = 0; i < cleanSlugs.length; i++) {
      const slug = cleanSlugs[i];
      phase1Tasks.push({ slug, dateStr: dates[0] });
      phase1Tasks.push({ slug, dateStr: dates[1] });
      phase2Tasks.push({ slug, dateStr: dates[2] });
      phase2Tasks.push({ slug, dateStr: dates[3] });
      phase2Tasks.push({ slug, dateStr: dates[4] });
    }

    const parsed = [];
    const seenIds = new Set();

    // Fase 1: Hoje + Amanhã (resposta rápida)
    const settled1 = await runWithConcurrency(phase1Tasks, MAX_CONCURRENT_REQUESTS, ({ slug, dateStr }) =>
      fetchSingleDaySlug(slug, dateStr)
    );
    const ok1 = parseSettledBatch(settled1, parsed, seenIds);

    if (parsed.length > 0 && typeof onPartialUpdate === 'function') {
      try {
        onPartialUpdate([...parsed]);
      } catch (err) { logWarn('sportsArtwork', err); }
    }

    // Fase 2: Dias +2 e +3
    const settled2 = await runWithConcurrency(phase2Tasks, MAX_CONCURRENT_REQUESTS, ({ slug, dateStr }) =>
      fetchSingleDaySlug(slug, dateStr)
    );
    const ok2 = parseSettledBatch(settled2, parsed, seenIds);

    const totalOk = ok1 + ok2;
    lastFetchFailed = totalOk === 0;

    if (!lastFetchFailed) {
      cachedEvents = parsed;
      lastFetchedAt = Date.now();
      lastFetchedSlugsKey = slugsKey;
      try {
        await putArtworkCacheBatch([
          { key: SCHEDULE_CACHE_KEY, events: parsed, updatedAt: lastFetchedAt }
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

function buildMatchMomentumSeries({ state, clock, events, commentary, homeStatsMap, awayStatsMap }) {
  if (state === 'pre') return [];

  const maxEvMin = (events || []).reduce((acc, e) => Math.max(acc, e.minute || 0), 0);
  const currentMin = state === 'post' ? Math.max(90, maxEvMin) : Math.max(12, Math.min(105, Math.max(parseClockMinute(clock) || 30, maxEvMin)));
  const totalMins = Math.max(90, currentMin);
  const raw = new Float32Array(totalMins + 1);

  const homePoss = parseFloat(homeStatsMap.possessionPct) || 50;
  const awayPoss = parseFloat(awayStatsMap.possessionPct) || 50;
  const possBias = Math.max(-24, Math.min(24, (homePoss - awayPoss) * 0.7));

  const homeShots = parseFloat(homeStatsMap.totalShots) || 0;
  const awayShots = parseFloat(awayStatsMap.totalShots) || 0;
  const shotRatio = homeShots + awayShots > 0 ? ((homeShots - awayShots) / (homeShots + awayShots)) * 28 : 0;

  // Expressive territorial rhythm seeded deterministically from possession & shot balance
  for (let m = 1; m <= currentMin; m++) {
    const wave =
      Math.sin(m * 0.24) * 20 +
      Math.cos(m * 0.14 + 0.7) * 15 +
      Math.sin(m * 0.57) * 10;
    raw[m] = possBias * 0.65 + shotRatio * 0.55 + wave;
  }

  // Weight real commentary / key events by minute
  const commList = Array.isArray(commentary) ? commentary : [];
  for (let i = 0; i < commList.length; i++) {
    const item = commList[i];
    const min = parseClockMinute(item?.time?.displayValue || item?.clock?.displayValue || '');
    if (min < 1 || min > currentMin) continue;
    const txt = String(item?.text || '').toLowerCase();
    const side = item?.teamSide === 'home' ? 1 : item?.teamSide === 'away' ? -1 : 0;
    if (!side) continue;

    let weight = 14;
    if (txt.includes('goal') || txt.includes('golo')) weight = 64;
    else if (txt.includes('saved') || txt.includes('post') || txt.includes('crossbar') || txt.includes('attempt')) weight = 36;
    else if (txt.includes('corner')) weight = 24;
    else if (txt.includes('free kick') || txt.includes('foul')) weight = 16;

    for (let d = -2; d <= 2; d++) {
      const idx = min + d;
      if (idx >= 1 && idx <= currentMin) {
        const decay = d === 0 ? 1 : Math.abs(d) === 1 ? 0.52 : 0.22;
        raw[idx] += side * weight * decay;
      }
    }
  }

  // Sharp peaks for confirmed timeline events (goals, red cards, penalties)
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const min = Math.max(1, Math.min(currentMin, ev.minute || 1));
    const side = ev.side === 'home' ? 1 : -1;
    let spike = 22;
    if (ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal') spike = 82;
    else if (ev.kind === 'red') spike = -46;
    else if (ev.kind === 'yellow') spike = -14;
    else if (ev.kind === 'sub') spike = 18;

    for (let d = -2; d <= 2; d++) {
      const idx = min + d;
      if (idx >= 1 && idx <= currentMin) {
        const decay = d === 0 ? 1 : Math.abs(d) === 1 ? 0.55 : 0.22;
        raw[idx] += side * spike * decay;
      }
    }
  }

  // Dynamic peak normalization so surges fill 85%-96% of the chart band cleanly
  let maxAbs = 1;
  for (let m = 1; m <= currentMin; m++) {
    const a = Math.abs(raw[m]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 0 ? 94 / Math.max(maxAbs, 48) : 1;

  const out = [];
  for (let m = 1; m <= totalMins; m++) {
    if (m > currentMin) {
      out.push({ minute: m, value: 0, played: false });
      continue;
    }
    const prev = raw[Math.max(1, m - 1)];
    const cur = raw[m];
    const next = raw[Math.min(currentMin, m + 1)];
    const blended = (prev * 0.18 + cur * 0.64 + next * 0.18) * scale;
    const clamped = Math.round(Math.max(-96, Math.min(96, blended)));
    out.push({ minute: m, value: clamped, played: true });
  }
  return out;
}

function normalizeMatchSummary(raw, leagueSlug, eventId) {
  const header = raw?.header || {};
  const comp = header?.competitions?.[0] || {};
  const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};

  const homeTeamId = String(homeComp?.team?.id || homeComp?.id || '');
  const awayTeamId = String(awayComp?.team?.id || awayComp?.id || '');
  const homeTeamLabel = homeComp?.team?.shortDisplayName || homeComp?.team?.displayName || '';
  const awayTeamLabel = awayComp?.team?.shortDisplayName || awayComp?.team?.displayName || '';

  const statusType = comp?.status?.type || {};
  const state = statusType.state || 'pre';
  const completed = Boolean(statusType.completed || state === 'post');
  let clock = comp?.status?.displayClock || statusType.shortDetail || '';
  if (completed) clock = 'Final';
  else if (/\b(ht|half)\b/i.test(String(statusType.shortDetail || ''))) clock = 'Int.';

  // 1. Timeline events: keyEvents FIRST (retains yellows, reds, subs, goals with scorers),
  //    merged with comp.details + sticky live memory so events stay fixed throughout the match.
  const keyEventsParsed = [];
  if (Array.isArray(raw?.keyEvents)) {
    for (let i = 0; i < raw.keyEvents.length; i++) {
      const ke = raw.keyEvents[i];
      const { kind, label } = classifyDetailEvent(ke);
      if (kind === 'phase' || kind === 'info') continue;
      const keTeamId = String(ke?.team?.id || '');
      const side = keTeamId && keTeamId === awayTeamId ? 'away' : 'home';
      const displayClock = ke?.clock?.displayValue || '';
      const minute = parseClockMinute(displayClock);
      const participants = Array.isArray(ke?.participants) ? ke.participants : [];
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
    const detTeamId = String(det?.team?.id || '');
    const side = detTeamId && detTeamId === awayTeamId ? 'away' : 'home';
    const displayClock = det?.clock?.displayValue || '';
    const minute = parseClockMinute(displayClock);
    const athletes = Array.isArray(det?.athletesInvolved) ? det.athletesInvolved : [];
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

  const homeScoreNum = homeComp?.score != null && homeComp.score !== '' ? Number(homeComp.score) : null;
  const awayScoreNum = awayComp?.score != null && awayComp.score !== '' ? Number(awayComp.score) : null;
  const teamNames = [homeTeamLabel, awayTeamLabel, homeComp?.team?.displayName || '', awayComp?.team?.displayName || ''].filter(Boolean);

  const stickyKey = `${leagueSlug}:${eventId}`;
  const prevSticky = stickyEventsByMatchId.get(stickyKey) || [];
  const events = mergeTimelineEventLists([keyEventsParsed, detailsParsed, prevSticky], {
    teamNames,
    targetHomeGoals: homeScoreNum,
    targetAwayGoals: awayScoreNum
  });
  if (events.length > 0) {
    stickyEventsByMatchId.set(stickyKey, events);
  }
  // Fill display fallback AFTER dedup (only if player truly missing everywhere)
  for (let i = 0; i < events.length; i++) {
    if (!events[i].player) {
      events[i].player = (events[i].side === 'home' ? homeTeamLabel : awayTeamLabel) || events[i].label;
    }
  }

  // Compute sequential running score on goals (chronological order)
  let runHome = 0;
  let runAway = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal') {
      if (ev.side === 'home') runHome += 1;
      else runAway += 1;
      ev.runningScore = `${runHome} - ${runAway}`;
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

  // 3. Lineups (Rosters)
  const rosters = Array.isArray(raw?.rosters) ? raw.rosters : [];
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

  // 4. Venue, Officials, Form & Head-to-Head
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
      result: String(e?.gameResult || '').toUpperCase(), // W, D, L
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

  // 5. Commentary tagged with home/away side for momentum curve
  const rawComm = Array.isArray(raw?.commentary) ? raw.commentary : [];
  const taggedComm = rawComm.map((c) => {
    const tid = String(c?.team?.id || '');
    return {
      ...c,
      teamSide: tid && tid === homeTeamId ? 'home' : tid && tid === awayTeamId ? 'away' : ''
    };
  });

  const momentum = buildMatchMomentumSeries({
    state,
    clock,
    events,
    commentary: taggedComm,
    homeStatsMap,
    awayStatsMap
  });

  return {
    eventId: String(eventId),
    leagueSlug: String(leagueSlug),
    state,
    completed,
    clock,
    homeScore: homeComp?.score != null ? String(homeComp.score) : '',
    awayScore: awayComp?.score != null ? String(awayComp.score) : '',
    venue,
    city,
    attendance,
    referee,
    events,
    momentum,
    stats,
    lineups,
    form,
    h2h,
    fetchedAt: Date.now()
  };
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
      let data = null;
      try {
        data = await httpGetPublicJson(`https://site.api.espn.com${path}`, {
          params: { event: id },
          timeoutMs: 10000
        });
      } catch {
        data = await httpGetPublicJson(`https://site.web.api.espn.com${path}`, {
          params: { event: id },
          timeoutMs: 10000
        });
      }
      if (!data) return cached || null;
      const normalized = normalizeMatchSummary(data, slug, id);
      summaryCacheMap.set(cacheKey, normalized);
      return normalized;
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

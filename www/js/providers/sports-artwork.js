import { logWarn } from '../core/logger.js';
/**
 * Motor Oficial de Calendário, Emblemas e Resultados em Direto via ESPN (VORTA)
 * - Carregamento por intervalo exato (?dates=YYYYMMDD-YYYYMMDD, -1d a +9d) com verificação de hoje e fallback diário
 * - Fallback automático de host (site.api.espn.com -> site.web.api.espn.com)
 * - Pool de concorrência limitado a 6 pedidos HTTPS simultâneos + cache O(1) no IndexedDB (TTL 12h)
 */

import { httpGetPublicJson } from '../core/http.js';
import { MATCH_OBS_TTL_MS, runWithConcurrency } from '../core/utils.js';
import { getArtworkCacheByKey, pruneLegacyArtworkCache, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey, getLeagueByEspnSlug } from './sports-matcher.js';
import { getCachedStadiumPhoto, fetchStadiumPhotosForMatches } from './sports-stadiums.js';
import { getPlayerCoords } from './formations.js';
import {
  parseClockMinute,
  classifyDetailEvent,
  extractPlayersFromText,
  isGenericPlayerName,
  mergeTimelineEventLists,
  buildRosterSideLookup,
  resolveEventSide,
  extractDeltaSnapshotStats,
  computeBoxscoreDelta,
  buildMatchActivitySeries
} from './sports-activity.js';

export { getCachedStadiumPhoto, fetchStadiumPhotosForMatches, computeBoxscoreDelta, buildMatchActivitySeries };

const SCOREBOARD_TTL_MS = 60 * 1000;
const SCHEDULE_DB_TTL_MS = 12 * 3600 * 1000;
const SCHEDULE_CACHE_KEY = '__espn_schedule_v10__';
const SUMMARY_LIVE_TTL_MS = 30 * 1000;
const SUMMARY_STATIC_TTL_MS = 10 * 60 * 1000;
const summaryCacheMap = new Map();
const summaryInFlightMap = new Map();
const MATCH_OBS_PREFIX = '__vorta_match_obs_v1__:';
const matchObsMemoryMap = new Map();
const stickyEventsByMatchId = new Map();
const MAX_CONCURRENT_REQUESTS = 6;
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
let inFlightSchedulePromise = null;
let inFlightScheduleKey = '';
let didPruneLegacy = false;
let lastFetchFailed = false;
let lastScheduleError = '';
let lastSummaryError = '';

export function didLastScheduleFetchFail() {
  return lastFetchFailed;
}

export function getLastScheduleError() {
  return lastScheduleError;
}

export function getLastSummaryError() {
  return lastSummaryError;
}

function formatEspnDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function getScheduleRangeString(nowMs) {
  const base = new Date(nowMs);
  base.setHours(12, 0, 0, 0);
  const start = new Date(base.getTime() - 1 * 24 * 3600 * 1000);
  const end = new Date(base.getTime() + 9 * 24 * 3600 * 1000);
  return `${formatEspnDate(start)}-${formatEspnDate(end)}`;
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

async function fetchEspnPathWithHostFallback(path, params, timeoutMs = 12000) {
  try {
    return await httpGetPublicJson(`https://site.api.espn.com${path}`, { params, timeoutMs });
  } catch (err1) {
    // Se o erro for HTTP 400/404 do endpoint (slug/data inválido), tentar o host secundário apenas se não for 400/404
    if (err1?.httpStatus === 400 || err1?.httpStatus === 404) {
      throw err1;
    }
    try {
      return await httpGetPublicJson(`https://site.web.api.espn.com${path}`, { params, timeoutMs });
    } catch (err2) {
      const msg = err2?.message || err1?.message || 'Erro de rede';
      const outErr = new Error(msg);
      outErr.httpStatus = err2?.httpStatus || err1?.httpStatus || 0;
      throw outErr;
    }
  }
}

function extractEspnLeagueLogo(data) {
  const logos = data?.leagues?.[0]?.logos;
  if (!Array.isArray(logos) || logos.length === 0) return '';
  const darkLogo = logos.find((l) => Array.isArray(l?.rel) && l.rel.includes('dark') && l.href);
  return darkLogo?.href || logos[0]?.href || '';
}

async function fetchSlugScheduleWindow(slug, dateRangeStr, fallbackDates) {
  const path = `/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/scoreboard`;
  const mergedRaw = [];
  let apiLeagueName = '';
  let apiLeagueLogo = '';
  let rangeHttpOk = false;
  let anyOk = false;
  let invalidSlugStatus = false;
  let errMsg = '';

  // 1. Pedido de intervalo exato (?dates=YYYYMMDD-YYYYMMDD, ontem até +9 dias) — evita truncagem de YYYYMM
  try {
    const data = await fetchEspnPathWithHostFallback(path, { dates: dateRangeStr, limit: 200 }, 12000);
    rangeHttpOk = true;
    anyOk = true;
    if (!apiLeagueName && data?.leagues?.[0]?.name) apiLeagueName = data.leagues[0].name;
    if (!apiLeagueLogo) apiLeagueLogo = extractEspnLeagueLogo(data);
    if (Array.isArray(data?.events) && data.events.length > 0) {
      for (let e = 0; e < data.events.length; e++) mergedRaw.push(data.events[e]);
    }
  } catch (err) {
    errMsg = err?.message || String(err);
    if (err?.httpStatus === 404) {
      invalidSlugStatus = true;
    }
  }

  // 2. Se o intervalo falhou ou veio vazio, verificar explicitamente o dia de HOJE (?dates=YYYYMMDD)
  if (!invalidSlugStatus && (!rangeHttpOk || mergedRaw.length === 0) && Array.isArray(fallbackDates) && fallbackDates.length > 0) {
    try {
      const todayData = await fetchEspnPathWithHostFallback(path, { dates: fallbackDates[0], limit: 100 }, 10000);
      anyOk = true;
      if (!apiLeagueName && todayData?.leagues?.[0]?.name) apiLeagueName = todayData.leagues[0].name;
      if (!apiLeagueLogo) apiLeagueLogo = extractEspnLeagueLogo(todayData);
      if (Array.isArray(todayData?.events) && todayData.events.length > 0) {
        for (let e = 0; e < todayData.events.length; e++) mergedRaw.push(todayData.events[e]);
      }
    } catch (err) {
      if (!errMsg) errMsg = err?.message || String(err);
      if (err?.httpStatus === 400 || err?.httpStatus === 404) {
        invalidSlugStatus = true;
      }
    }
  }

  // 3. Fallback jornada atual + dias próximos caso o intervalo YYYYMMDD-YYYYMMDD tenha falhado (ex.: HTTP 400)
  if (!rangeHttpOk && !invalidSlugStatus) {
    try {
      const defData = await fetchEspnPathWithHostFallback(path, { limit: 100 }, 10000);
      anyOk = true;
      if (!apiLeagueName && defData?.leagues?.[0]?.name) apiLeagueName = defData.leagues[0].name;
      if (!apiLeagueLogo) apiLeagueLogo = extractEspnLeagueLogo(defData);
      if (Array.isArray(defData?.events)) {
        for (let e = 0; e < defData.events.length; e++) mergedRaw.push(defData.events[e]);
      }
    } catch (err) {
      if (!errMsg) errMsg = err?.message || String(err);
    }

    if (anyOk && Array.isArray(fallbackDates) && fallbackDates.length > 1) {
      await runWithConcurrency(fallbackDates.slice(1), 2, async (dateStr) => {
        try {
          const data = await fetchEspnPathWithHostFallback(path, { dates: dateStr, limit: 100 }, 10000);
          if (!apiLeagueName && data?.leagues?.[0]?.name) apiLeagueName = data.leagues[0].name;
          if (!apiLeagueLogo) apiLeagueLogo = extractEspnLeagueLogo(data);
          if (Array.isArray(data?.events)) {
            for (let e = 0; e < data.events.length; e++) mergedRaw.push(data.events[e]);
          }
        } catch (err) {
          errMsg = err?.message || String(err);
        }
      });
    }
  }

  if (!anyOk && errMsg) {
    logWarn('sportsArtwork.scoreboard', `${slug}: ${errMsg}`);
  }
  return { ok: anyOk, slug, apiLeagueName, apiLeagueLogo, events: mergedRaw, error: anyOk ? '' : errMsg };
}

function parseSettledBatch(settled, targetList, seenIds) {
  let okCount = 0;

  for (let i = 0; i < settled.length; i++) {
    const { ok, slug, apiLeagueName, apiLeagueLogo = '', events } = settled[i];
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
        leagueLogo: apiLeagueLogo || '',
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

function mergeEventsById(baseList, incomingList, nowMs = Date.now()) {
  const minTs = nowMs - 36 * 3600 * 1000;
  const maxTs = nowMs + 11 * 24 * 3600 * 1000;
  const byId = new Map();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      if (!ev || !ev.id) continue;
      if (ev.startTs && (ev.startTs < minTs || ev.startTs > maxTs)) continue;
      byId.set(ev.id, ev);
    }
  };
  addList(baseList);
  addList(incomingList);
  return Array.from(byId.values());
}

export async function getCachedEspnSchedule() {
  const now = Date.now();
  if (cachedEvents.length > 0) {
    cachedEvents = mergeEventsById([], cachedEvents, now);
    if (cachedEvents.length > 0) return cachedEvents;
  }
  try {
    const saved = await getArtworkCacheByKey(SCHEDULE_CACHE_KEY);
    if (
      saved &&
      Array.isArray(saved.events) &&
      saved.events.length > 0 &&
      now - (Number(saved.updatedAt) || 0) < SCHEDULE_DB_TTL_MS
    ) {
      cachedEvents = mergeEventsById([], saved.events, now);
      return cachedEvents;
    }
  } catch (err) { logWarn('sportsArtwork', err); }
  return [];
}

/**
 * Descarrega os jogos oficiais da ESPN (ontem até +9 dias) por intervalo exato (?dates=YYYYMMDD-YYYYMMDD),
 * com verificação de hoje, fallback diário, jornada ativa (?limit=100) e /soccer/all/scoreboard.
 */
export async function fetchEspnSchedule(
  slugs,
  { force = false, onPartialUpdate = null } = {}
) {
  const cleanSlugs = Array.from(new Set((slugs || []).filter(Boolean))).sort();
  if (cleanSlugs.length === 0) return [];

  const slugsKey = cleanSlugs.join(',');
  const now = Date.now();
  const isFresh =
    !force &&
    !lastFetchFailed &&
    lastFetchedAt > 0 &&
    slugsKey === lastFetchedSlugsKey &&
    now - lastFetchedAt < SCOREBOARD_TTL_MS;

  if (isFresh) {
    return cachedEvents;
  }

  if (inFlightSchedulePromise && slugsKey === inFlightScheduleKey && !force) {
    return inFlightSchedulePromise;
  }

  const runPromise = (async () => {
    const dateRangeStr = getScheduleRangeString(now);
    const baseDay = new Date(now);
    baseDay.setHours(12, 0, 0, 0);
    const fallbackDates = [0, 1, 2, 3, -1].map((off) =>
      formatEspnDate(new Date(baseDay.getTime() + off * 24 * 3600 * 1000))
    );

    const settled = await runWithConcurrency(cleanSlugs, MAX_CONCURRENT_REQUESTS, (slug) =>
      fetchSlugScheduleWindow(slug, dateRangeStr, fallbackDates)
    );

    const fetched = [];
    const seenIds = new Set();
    let totalOk = parseSettledBatch(settled, fetched, seenIds);
    const firstErr = settled.find((r) => !r.ok && r.error)?.error || '';

    // Fallback global (/soccer/all/scoreboard) se todas as ligas individuais falharem
    if (totalOk === 0) {
      try {
        const allData = await fetchEspnPathWithHostFallback('/apis/site/v2/sports/soccer/all/scoreboard', {
          dates: fallbackDates[0],
          limit: 100
        }, 12000);
        if (Array.isArray(allData?.events)) {
          totalOk = parseSettledBatch(
            [{ ok: true, slug: 'all', apiLeagueName: 'Futebol', apiLeagueLogo: extractEspnLeagueLogo(allData), events: allData.events }],
            fetched,
            seenIds
          );
        }
      } catch (allErr) {
        logWarn('sportsArtwork.allFallback', allErr);
      }
    }

    lastFetchFailed = cleanSlugs.length > 0 && totalOk === 0;
    lastScheduleError = lastFetchFailed ? (firstErr || 'Sem resposta da ESPN') : '';

    if (!lastFetchFailed && totalOk > 0) {
      cachedEvents = mergeEventsById(cachedEvents, fetched, Date.now());
      lastFetchedAt = Date.now();
      lastFetchedSlugsKey = slugsKey;
      if (cachedEvents.length > 0 && typeof onPartialUpdate === 'function') {
        try {
          onPartialUpdate([...cachedEvents]);
        } catch (err) { logWarn('sportsArtwork', err); }
      }
      try {
        await putArtworkCacheBatch([
          { key: SCHEDULE_CACHE_KEY, events: cachedEvents, updatedAt: Date.now() }
        ]);
        if (!didPruneLegacy) {
          didPruneLegacy = true;
          pruneLegacyArtworkCache(SCHEDULE_CACHE_KEY).catch(() => {});
        }
      } catch (err) { logWarn('sportsArtwork', err); }
    }

    return cachedEvents;
  })();

  inFlightScheduleKey = slugsKey;
  inFlightSchedulePromise = runPromise.finally(() => {
    if (inFlightSchedulePromise === runPromise) {
      inFlightSchedulePromise = null;
      inFlightScheduleKey = '';
    }
  });
  return inFlightSchedulePromise;
}


/* ============================================================================
   ESTATÍSTICAS, EVENTOS, ONZES INICIAIS E SUMÁRIO DE JOGO (ESPN SUMMARY)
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
  clearances: 'Alívios',
  shotsOnGoal: 'Remates Enquadrados',
  cornerKicks: 'Cantos',
  fouls: 'Faltas Cometidas',
  passCompletionPct: 'Eficácia de Passe (%)',
  expectedGoals: 'Golos Esperados (xG)',
  blockedShots: 'Remates Bloqueados',
  accurateCrosses: 'Cruzamentos Certos'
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

export function assignUniqueFormationPlaces(starters) {
  if (!Array.isArray(starters) || starters.length === 0) return starters || [];
  const used = new Set();
  const pending = [];

  for (let i = 0; i < starters.length; i++) {
    const p = starters[i];
    const num = Number.parseInt(String(p?.formationPlace || '').trim(), 10);
    if (Number.isInteger(num) && num >= 1 && num <= 11 && !used.has(num)) {
      used.add(num);
      p.formationPlace = String(num);
    } else {
      p.formationPlace = '';
      pending.push(p);
    }
  }

  const pickFree = (preferGk) => {
    if (preferGk && !used.has(1)) {
      used.add(1);
      return 1;
    }
    for (let slot = 2; slot <= 11; slot++) {
      if (!used.has(slot)) {
        used.add(slot);
        return slot;
      }
    }
    if (!used.has(1)) {
      used.add(1);
      return 1;
    }
    return 11;
  };

  for (let i = 0; i < pending.length; i++) {
    const p = pending[i];
    const pos = String(p?.position || '').toUpperCase();
    const isGk = pos === 'G' || pos === 'GK';
    p.formationPlace = String(pickFree(isGk));
  }

  return starters;
}

export function normalizeMatchSummary(raw, leagueSlug, eventId, savedObs = null) {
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

  function buildShortPlayerName(fullName, rawShort) {
    const shortClean = String(rawShort || '').trim();
    if (shortClean) return shortClean;
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length <= 1) return parts[0] || 'Jogador';
    return `${parts[0][0]}. ${parts[parts.length - 1]}`;
  }

  function normMatchName(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

function detectInvertX(formation, starters) {
    let votesInvert = 0;
    let votesNormal = 0;
    for (let i = 0; i < starters.length; i++) {
      const p = starters[i];
      const pos = String(p.position || '').toUpperCase();
      if (!p.formationPlace || !pos) continue;
      const { x } = getPlayerCoords(formation, p.formationPlace, { mode: 'single', invertX: false });
      if (pos === 'LB' || pos === 'LWB' || pos === 'DL' || pos === 'LW' || pos === 'LM') {
        if (x > 55) votesInvert += 1;
        else if (x < 45) votesNormal += 1;
      } else if (pos === 'RB' || pos === 'RWB' || pos === 'DR' || pos === 'RW' || pos === 'RM') {
        if (x < 45) votesInvert += 1;
        else if (x > 55) votesNormal += 1;
      }
    }
    return votesInvert > votesNormal && votesInvert > 0;
  }

  function parseRosterSide(sideName, targetTeamId, fallbackTeamName, fallbackColor) {
    const rObj =
      rosters.find((r) => r?.homeAway === sideName || String(r?.team?.id || '') === targetTeamId) || null;
    const teamColor = sanitizeHexColor(rObj?.team?.color) || fallbackColor;
    if (!rObj || !Array.isArray(rObj.roster)) {
      return {
        teamId: targetTeamId,
        teamName: fallbackTeamName,
        primaryColor: teamColor,
        formation: '',
        invertX: false,
        starters: [],
        bench: []
      };
    }
    const formation = String(rObj.formation || '').trim();
    const starters = [];
    const bench = [];

    for (let i = 0; i < rObj.roster.length; i++) {
      const entry = rObj.roster[i];
      const ath = entry?.athlete || {};
      const fullName = ath.displayName || ath.shortName || 'Jogador';
      const athleteId = String(ath.id || '');
      const rawPlace = entry?.formationPlace !== undefined && entry?.formationPlace !== null && String(entry.formationPlace).trim() !== ''
        ? String(entry.formationPlace).trim()
        : '';
      const isStarter = Boolean(entry?.starter);
      const formationPlace = isStarter ? rawPlace : '';
      const headshotHref =
        typeof ath?.headshot === 'string'
          ? ath.headshot
          : String(ath?.headshot?.href || '').trim();

      const playerObj = {
        athleteId,
        name: fullName,
        shortName: buildShortPlayerName(fullName, ath.shortName),
        jersey: entry?.jersey ? String(entry.jersey) : '',
        position: entry?.position?.abbreviation || '',
        formationPlace,
        coords: null,
        photos: {
          cutout: '',
          espnHeadshot: headshotHref
        },
        subbedIn: Boolean(entry?.subbedIn),
        subbedOut: Boolean(entry?.subbedOut),
        events: {
          goals: 0,
          ownGoals: 0,
          assists: 0,
          yellowCards: 0,
          redCards: 0,
          subOutMinute: null,
          replacedBy: '',
          subInMinute: null,
          replacedPlayer: ''
        }
      };
      if (isStarter) starters.push(playerObj);
      else bench.push(playerObj);
    }

    assignUniqueFormationPlaces(starters);
    const invertX = detectInvertX(formation, starters);
    for (let i = 0; i < starters.length; i++) {
      const st = starters[i];
      st.coords = getPlayerCoords(formation, st.formationPlace || String(i + 1), {
        mode: 'single',
        invertX
      });
    }

    return {
      teamId: targetTeamId,
      teamName: rObj?.team?.shortDisplayName || rObj?.team?.displayName || fallbackTeamName,
      primaryColor: teamColor,
      formation,
      invertX,
      starters,
      bench
    };
  }

  const homePrimaryColor = sanitizeHexColor(homeComp?.team?.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(homeTeamLabel)] || '#6EC6F0';
  const awayPrimaryColor = sanitizeHexColor(awayComp?.team?.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(awayTeamLabel)] || '#94A3B8';

  const lineups = {
    available: false,
    home: parseRosterSide('home', homeTeamId, homeTeamLabel, homePrimaryColor),
    away: parseRosterSide('away', awayTeamId, awayTeamLabel, awayPrimaryColor)
  };
  lineups.available = lineups.home.starters.length > 0 || lineups.away.starters.length > 0;

  const playerById = new Map();
  const playerByNormName = new Map();
  for (const sideKey of ['home', 'away']) {
    const allSide = [...lineups[sideKey].starters, ...lineups[sideKey].bench];
    for (let i = 0; i < allSide.length; i++) {
      const pl = allSide[i];
      if (pl.athleteId) playerById.set(pl.athleteId, pl);
      const nFull = normMatchName(pl.name);
      const nShort = normMatchName(pl.shortName);
      if (nFull) playerByNormName.set(`${sideKey}:${nFull}`, pl);
      if (nShort) playerByNormName.set(`${sideKey}:${nShort}`, pl);
    }
  }

  function findRosterPlayer(athId, rawName, sideHint) {
    if (athId && playerById.has(String(athId))) return playerById.get(String(athId));
    const norm = normMatchName(rawName);
    if (!norm) return null;
    if (sideHint && playerByNormName.has(`${sideHint}:${norm}`)) {
      return playerByNormName.get(`${sideHint}:${norm}`);
    }
    const sides = sideHint ? [sideHint] : ['home', 'away'];
    const parts = norm.split(' ').filter(Boolean);
    const last = parts.length > 0 ? parts[parts.length - 1] : '';
    for (let s = 0; s < sides.length; s++) {
      const sideKey = sides[s];
      if (playerByNormName.has(`${sideKey}:${norm}`)) return playerByNormName.get(`${sideKey}:${norm}`);
      if (last.length >= 4) {
        const pool = [...lineups[sideKey].starters, ...lineups[sideKey].bench];
        const hits = pool.filter((pl) => {
          const pn = normMatchName(pl.name);
          return pn === last || pn.endsWith(` ${last}`);
        });
        if (hits.length === 1) return hits[0];
      }
    }
    return null;
  }

  function applyEventToLineups({ kind, minute, side, p1Id, p1Name, p2Id, p2Name }) {
    if (!lineups.available) return;
    const pl1 = findRosterPlayer(p1Id, p1Name, side);
    const pl2 = findRosterPlayer(p2Id, p2Name, side);

    if (kind === 'goal' || kind === 'penalty') {
      if (pl1) pl1.events.goals += 1;
      if (pl2 && pl2 !== pl1) pl2.events.assists += 1;
    } else if (kind === 'own-goal') {
      if (pl1) pl1.events.ownGoals += 1;
    } else if (kind === 'yellow') {
      if (pl1) pl1.events.yellowCards += 1;
    } else if (kind === 'red') {
      if (pl1) pl1.events.redCards += 1;
    } else if (kind === 'sub') {
      let playerIn = pl1;
      let playerOut = pl2;
      if (pl1 && pl2) {
        if (pl1.subbedOut && !pl2.subbedOut) {
          playerOut = pl1;
          playerIn = pl2;
        } else if (pl2.subbedIn && !pl1.subbedIn) {
          playerIn = pl2;
          playerOut = pl1;
        } else if (pl1.formationPlace && !pl2.formationPlace) {
          playerOut = pl1;
          playerIn = pl2;
        }
      } else if (pl1 && !pl2 && pl1.formationPlace) {
        playerOut = pl1;
        playerIn = null;
      }
      if (playerOut) {
        playerOut.subbedOut = true;
        if (minute > 0) playerOut.events.subOutMinute = minute;
        if (playerIn) playerOut.events.replacedBy = playerIn.shortName || playerIn.name;
      }
      if (playerIn) {
        playerIn.subbedIn = true;
        if (minute > 0) playerIn.events.subInMinute = minute;
        if (playerOut) playerIn.events.replacedPlayer = playerOut.shortName || playerOut.name;
      }
    }
  }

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

      applyEventToLineups({
        kind,
        minute,
        side,
        p1Id: participants[0]?.athlete?.id ? String(participants[0].athlete.id) : '',
        p1Name: rawP1,
        p2Id: participants[1]?.athlete?.id ? String(participants[1].athlete.id) : '',
        p2Name: rawP2
      });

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

    if (keyEventsParsed.length === 0) {
      applyEventToLineups({
        kind,
        minute,
        side,
        p1Id: athletes[0]?.id ? String(athletes[0].id) : '',
        p1Name: rawP1,
        p2Id: athletes[1]?.id ? String(athletes[1].id) : '',
        p2Name: rawP2
      });
    }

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

  // 2. Comparative Statistics (boxscore.teams com fallback para header.competitions[0].competitors[].statistics)
  const boxTeams = Array.isArray(raw?.boxscore?.teams) ? raw.boxscore.teams : [];
  const homeBox = boxTeams.find((t) => String(t?.team?.id || '') === homeTeamId || t?.homeAway === 'home') || boxTeams[0] || {};
  const awayBox = boxTeams.find((t) => String(t?.team?.id || '') === awayTeamId || t?.homeAway === 'away') || boxTeams[1] || {};

  const rawHomeStats =
    Array.isArray(homeBox.statistics) && homeBox.statistics.length > 0
      ? homeBox.statistics
      : Array.isArray(homeComp?.statistics)
      ? homeComp.statistics
      : [];
  const rawAwayStats =
    Array.isArray(awayBox.statistics) && awayBox.statistics.length > 0
      ? awayBox.statistics
      : Array.isArray(awayComp?.statistics)
      ? awayComp.statistics
      : [];

  const homeStatsMap = {};
  const awayStatsMap = {};
  const statLabels = {};

  rawHomeStats.forEach((s) => {
    if (s?.name) {
      homeStatsMap[s.name] = s.displayValue ?? (isDefined(s.value) ? String(s.value) : '0');
      statLabels[s.name] = s.label || s.displayName || s.name;
    }
  });
  rawAwayStats.forEach((s) => {
    if (s?.name) {
      awayStatsMap[s.name] = s.displayValue ?? (isDefined(s.value) ? String(s.value) : '0');
      if (!statLabels[s.name]) statLabels[s.name] = s.label || s.displayName || s.name;
    }
  });

  const extraStatKeys = Array.from(new Set([...Object.keys(homeStatsMap), ...Object.keys(awayStatsMap)])).filter(
    (k) => !STAT_PRIORITY_KEYS.includes(k)
  );
  const orderedKeys = [
    ...STAT_PRIORITY_KEYS.filter((k) => homeStatsMap[k] !== undefined || awayStatsMap[k] !== undefined),
    ...extraStatKeys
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
      label: STAT_LABELS_PT[key] || statLabels[key] || key,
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
  const allPath = '/apis/site/v2/sports/soccer/all/summary';
  const reqPromise = (async () => {
    try {
      lastSummaryError = '';
      const [data, savedObs] = await Promise.all([
        (async () => {
          try {
            return await fetchEspnPathWithHostFallback(path, { event: id }, 12000);
          } catch (primaryErr) {
            if (slug !== 'all') {
              try {
                return await fetchEspnPathWithHostFallback(allPath, { event: id }, 12000);
              } catch (fallbackErr) {
                throw fallbackErr || primaryErr;
              }
            }
            throw primaryErr;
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
      lastSummaryError = err?.message || 'Erro de rede ao contactar a ESPN';
      logWarn('sportsArtwork.summary', `${slug}/${id}: ${lastSummaryError}`);
      return cached || null;
    } finally {
      summaryInFlightMap.delete(cacheKey);
    }
  })();

  summaryInFlightMap.set(cacheKey, reqPromise);
  return reqPromise;
}

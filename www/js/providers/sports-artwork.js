/**
 * Motor de Emblemas Oficiais, Cores dos Clubes e Resultados em Direto (VORTA)
 * Fontes gratuitas sem chave privada:
 *  1. ESPN /teams (todos os clubes das principais ligas europeias + Liga Portugal -> cache 14 dias)
 *  2. ESPN /scoreboard (resultados e minuto em direto + emblemas do dia -> cache 60 s)
 *  3. TheSportsDB v1 (recurso para clubes fora das ligas ESPN)
 *  4. Tag <icon> do EPG XMLTV + palete local de cores
 */

import { httpGetPublicJson } from '../core/http.js';
import { getAllArtworkCache, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey, normalizeText } from './sports-matcher.js';

const ESPN_ROSTER_LEAGUES = [
  'por.1',
  'eng.1',
  'esp.1',
  'ita.1',
  'ger.1',
  'fra.1',
  'uefa.champions',
  'uefa.europa'
];

const ESPN_SCOREBOARD_LEAGUES = [
  'por.1',
  'uefa.champions',
  'uefa.europa',
  'uefa.europa.conf',
  'eng.1',
  'esp.1',
  'ita.1',
  'ger.1',
  'fra.1',
  'uefa.nations',
  'fifa.worldq.uefa'
];

const ROSTER_META_KEY = '__espn_rosters_v2__';
const ROSTER_TTL_MS = 14 * 24 * 3600 * 1000;
const ARTWORK_TTL_MS = 14 * 24 * 3600 * 1000;
const SCOREBOARD_TTL_MS = 60 * 1000;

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

let memoryArtworkCache = null;
let cachedScoreboardEvents = [];
let scoreboardFetchedAt = 0;
let scoreboardInFlight = null;
let rostersInFlight = null;
const sessionFailedLookups = new Set();

function formatEspnDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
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

function teamsLookEqual(nameA, nameB) {
  if (!nameA || !nameB) return false;
  const keyA = canonicalTeamKey(nameA);
  const keyB = canonicalTeamKey(nameB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  if (keyA.length >= 4 && keyB.length >= 4 && (keyA.includes(keyB) || keyB.includes(keyA))) {
    return true;
  }
  const tokA = keyA.split(' ').filter((t) => t.length >= 4);
  const tokB = new Set(keyB.split(' ').filter((t) => t.length >= 4));
  if (tokA.length > 0 && tokA.some((t) => tokB.has(t))) {
    return true;
  }
  return false;
}

function lookupInMemoryCache(teamName) {
  if (!memoryArtworkCache || !teamName) return null;
  const key = canonicalTeamKey(teamName);
  if (!key) return null;

  const exact = memoryArtworkCache.get(key);
  if (exact?.badge) return exact;

  // Pesquisa flexível por inclusão/token se a chave canónica não for exata
  if (key.length >= 4) {
    for (const [k, rec] of memoryArtworkCache.entries()) {
      if (!rec?.badge || k.startsWith('__')) continue;
      if (k === key || (k.length >= 4 && (k.includes(key) || key.includes(k)))) {
        return rec;
      }
    }
  }
  return null;
}

async function ensureMemoryCache() {
  if (memoryArtworkCache) return memoryArtworkCache;
  try {
    memoryArtworkCache = await getAllArtworkCache();
  } catch {
    memoryArtworkCache = new Map();
  }
  return memoryArtworkCache;
}

async function saveArtworkEntries(entries) {
  if (!entries || entries.length === 0) return;
  const cache = await ensureMemoryCache();
  const dedup = new Map();
  for (const entry of entries) {
    if (!entry?.key) continue;
    cache.set(entry.key, entry);
    dedup.set(entry.key, entry);
  }
  try {
    await putArtworkCacheBatch(Array.from(dedup.values()));
  } catch {}
}

function buildTeamCacheRecords(teamNames, badgeUrl, colorHex, ts) {
  if (!badgeUrl) return [];
  const records = [];
  const addedKeys = new Set();
  for (const name of teamNames) {
    if (!name) continue;
    const k = canonicalTeamKey(name);
    if (k && !addedKeys.has(k)) {
      addedKeys.add(k);
      records.push({
        key: k,
        name,
        badge: badgeUrl,
        color: colorHex || BUILTIN_TEAM_COLORS[k] || '',
        updatedAt: ts
      });
    }
  }
  return records;
}

/**
 * Descarrega os emblemas oficiais de TODOS os clubes das principais ligas via ESPN /teams.
 * Corre apenas uma vez a cada 14 dias e guarda no IndexedDB.
 */
async function ensureEspnLeagueRosters() {
  const cache = await ensureMemoryCache();
  const meta = cache.get(ROSTER_META_KEY);
  const now = Date.now();
  if (meta && now - (meta.updatedAt || 0) < ROSTER_TTL_MS && cache.size > 40) {
    return;
  }
  if (rostersInFlight) return rostersInFlight;

  rostersInFlight = (async () => {
    const requests = ESPN_ROSTER_LEAGUES.map(async (slug) => {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams`;
        const data = await httpGetPublicJson(url, { params: { limit: 100 }, timeoutMs: 12000 });
        return data?.sports?.[0]?.leagues?.[0]?.teams || [];
      } catch {
        return [];
      }
    });

    const settled = await Promise.all(requests);
    const records = [];
    const ts = Date.now();
    let totalFound = 0;

    for (const leagueTeams of settled) {
      for (const wrapper of leagueTeams) {
        const t = wrapper?.team || wrapper;
        if (!t) continue;
        const logo = t.logos?.[0]?.href || t.logo || '';
        if (!logo) continue;
        totalFound += 1;
        const color = sanitizeHexColor(t.color) || sanitizeHexColor(t.alternateColor) || '';
        const names = [t.displayName, t.shortDisplayName, t.name, t.location];
        records.push(...buildTeamCacheRecords(names, logo, color, ts));
      }
    }

    if (totalFound > 0) {
      records.push({ key: ROSTER_META_KEY, updatedAt: ts, count: totalFound });
      await saveArtworkEntries(records);
    }

    rostersInFlight = null;
  })();

  return rostersInFlight;
}

/**
 * Obtém jogos, resultados em direto e emblemas do dia via ESPN /scoreboard.
 */
async function fetchEspnScoreboards({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedScoreboardEvents.length > 0 && now - scoreboardFetchedAt < SCOREBOARD_TTL_MS) {
    return cachedScoreboardEvents;
  }
  if (scoreboardInFlight) return scoreboardInFlight;

  scoreboardInFlight = (async () => {
    const dStart = new Date(now - 6 * 3600 * 1000);
    const dEnd = new Date(now + 48 * 3600 * 1000);
    const dateRange = `${formatEspnDate(dStart)}-${formatEspnDate(dEnd)}`;

    const requests = ESPN_SCOREBOARD_LEAGUES.map(async (slug) => {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`;
        const data = await httpGetPublicJson(url, {
          params: { dates: dateRange },
          timeoutMs: 12000
        });
        return Array.isArray(data?.events) ? data.events : [];
      } catch {
        return [];
      }
    });

    const settled = await Promise.all(requests);
    const parsedEvents = [];
    const newCacheRecords = [];
    const ts = Date.now();

    for (const leagueEvents of settled) {
      for (const ev of leagueEvents) {
        const comp = ev?.competitions?.[0];
        const competitors = comp?.competitors;
        if (!Array.isArray(competitors) || competitors.length < 2) continue;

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
        const homeColor =
          sanitizeHexColor(homeTeamObj.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(homeFull)] || '';
        const awayColor =
          sanitizeHexColor(awayTeamObj.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(awayFull)] || '';

        const statusType = comp?.status?.type || ev?.status?.type || {};
        const state = statusType.state || 'pre';
        const clock = comp?.status?.displayClock || ev?.status?.displayClock || '';
        const shortDetail = statusType.shortDetail || statusType.detail || '';
        const completed = Boolean(statusType.completed);

        const startTs = ev?.date ? Date.parse(ev.date) : 0;

        parsedEvents.push({
          startTs: Number.isNaN(startTs) ? 0 : startTs,
          homeName,
          awayName,
          homeFull,
          awayFull,
          homeLogo,
          awayLogo,
          homeColor,
          awayColor,
          homeScore: homeObj?.score != null ? String(homeObj.score) : '',
          awayScore: awayObj?.score != null ? String(awayObj.score) : '',
          state,
          clock,
          shortDetail,
          completed
        });

        newCacheRecords.push(
          ...buildTeamCacheRecords([homeFull, homeName, homeTeamObj.name], homeLogo, homeColor, ts),
          ...buildTeamCacheRecords([awayFull, awayName, awayTeamObj.name], awayLogo, awayColor, ts)
        );
      }
    }

    if (newCacheRecords.length > 0) {
      await saveArtworkEntries(newCacheRecords);
    }

    if (parsedEvents.length > 0) {
      cachedScoreboardEvents = parsedEvents;
      scoreboardFetchedAt = Date.now();
    }
    scoreboardInFlight = null;
    return cachedScoreboardEvents;
  })();

  return scoreboardInFlight;
}

/**
 * Fallback no TheSportsDB v1 público para clubes fora das ligas da ESPN.
 * Nunca grava falhas vazias no IndexedDB (apenas em memória na sessão atual).
 */
async function querySportsDbSingle(queryName) {
  const data = await httpGetPublicJson('https://www.thesportsdb.com/api/v1/json/3/searchteams.php', {
    params: { t: queryName },
    timeoutMs: 9000
  });
  const teams = Array.isArray(data?.teams) ? data.teams : [];
  return (
    teams.find((t) => String(t.strSport || '').toLowerCase() === 'soccer' && t.strBadge) ||
    teams.find((t) => t.strBadge) ||
    null
  );
}

async function lookupTeamOnSportsDb(teamName) {
  const key = canonicalTeamKey(teamName);
  if (!key || key.length < 3 || sessionFailedLookups.has(key)) return null;

  await ensureMemoryCache();
  const cached = lookupInMemoryCache(teamName);
  if (cached?.badge && Date.now() - (cached.updatedAt || 0) < ARTWORK_TTL_MS) {
    return cached;
  }

  try {
    let pick = await querySportsDbSingle(teamName);
    if (!pick) {
      const stripped = String(teamName || '')
        .replace(/\b(?:fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|gd|ad|clube|club|acores|madeira)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length >= 3 && stripped.toLowerCase() !== String(teamName).toLowerCase()) {
        pick = await querySportsDbSingle(stripped);
      }
    }

    if (!pick?.strBadge) {
      sessionFailedLookups.add(key);
      return null;
    }

    const record = {
      key,
      name: pick.strTeam || teamName,
      badge: pick.strBadge,
      color: sanitizeHexColor(pick.strColour1) || BUILTIN_TEAM_COLORS[key] || '',
      updatedAt: Date.now()
    };

    await saveArtworkEntries([record]);
    return record;
  } catch {
    return null;
  }
}

function findMatchingEspnEvent(match, espnEvents) {
  if (!espnEvents || espnEvents.length === 0) return null;

  const home = match.homeTeam;
  const away = match.awayTeam;
  const matchStart = match.startTs || 0;

  for (const ev of espnEvents) {
    if (ev.startTs && matchStart && Math.abs(ev.startTs - matchStart) > 20 * 3600 * 1000) {
      continue;
    }

    if (home && away) {
      const direct =
        (teamsLookEqual(home, ev.homeFull) || teamsLookEqual(home, ev.homeName)) &&
        (teamsLookEqual(away, ev.awayFull) || teamsLookEqual(away, ev.awayName));
      if (direct) return { ev, swapped: false };

      const swapped =
        (teamsLookEqual(home, ev.awayFull) || teamsLookEqual(home, ev.awayName)) &&
        (teamsLookEqual(away, ev.homeFull) || teamsLookEqual(away, ev.homeName));
      if (swapped) return { ev, swapped: true };
    } else if (match.title) {
      const blob = normalizeText(`${match.title} ${match.desc || ''}`);
      const hKey = canonicalTeamKey(ev.homeFull);
      const aKey = canonicalTeamKey(ev.awayFull);
      if (hKey.length >= 4 && aKey.length >= 4 && blob.includes(hKey) && blob.includes(aKey)) {
        return { ev, swapped: false };
      }
    }
  }
  return null;
}

function formatScoreDetail(ev) {
  if (!ev || ev.state === 'pre') return null;
  let badge = ev.clock || '';
  const detail = String(ev.shortDetail || '');
  if (ev.completed || ev.state === 'post' || /ft|final/i.test(detail)) {
    badge = 'Final';
  } else if (/ht|half/i.test(detail)) {
    badge = 'Int.';
  } else if (!badge && detail) {
    badge = detail;
  }
  return {
    home: ev.homeScore !== '' ? ev.homeScore : '0',
    away: ev.awayScore !== '' ? ev.awayScore : '0',
    state: ev.state,
    clock: badge
  };
}

/**
 * Enriquecimento síncrono instantâneo a partir da cache em memória + cores locais.
 */
export function attachCachedArtworkSync(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return matches || [];

  return matches.map((m) => {
    const espnHit = findMatchingEspnEvent(m, cachedScoreboardEvents);
    const homeName = m.homeTeam || (espnHit ? (espnHit.swapped ? espnHit.ev.awayName : espnHit.ev.homeName) : '');
    const awayName = m.awayTeam || (espnHit ? (espnHit.swapped ? espnHit.ev.homeName : espnHit.ev.awayName) : '');

    const hKey = canonicalTeamKey(homeName);
    const aKey = canonicalTeamKey(awayName);
    const hCached = lookupInMemoryCache(homeName);
    const aCached = lookupInMemoryCache(awayName);

    let homeBadge = hCached?.badge || '';
    let awayBadge = aCached?.badge || '';
    let homeColor = hCached?.color || BUILTIN_TEAM_COLORS[hKey] || '';
    let awayColor = aCached?.color || BUILTIN_TEAM_COLORS[aKey] || '';
    let liveScore = null;

    if (espnHit) {
      const { ev, swapped } = espnHit;
      const eHomeLogo = swapped ? ev.awayLogo : ev.homeLogo;
      const eAwayLogo = swapped ? ev.homeLogo : ev.awayLogo;
      const eHomeColor = swapped ? ev.awayColor : ev.homeColor;
      const eAwayColor = swapped ? ev.homeColor : ev.awayColor;

      if (eHomeLogo) homeBadge = eHomeLogo;
      if (eAwayLogo) awayBadge = eAwayLogo;
      if (eHomeColor) homeColor = eHomeColor;
      if (eAwayColor) awayColor = eAwayColor;

      const rawScore = formatScoreDetail(ev);
      if (rawScore) {
        liveScore = swapped
          ? { ...rawScore, home: rawScore.away, away: rawScore.home }
          : rawScore;
      }
    }

    return {
      ...m,
      artwork: {
        homeName,
        awayName,
        homeBadge,
        awayBadge,
        homeColor: homeColor || '#2563EB',
        awayColor: awayColor || '#38BDF8',
        epgIcon: m.epgIcon || '',
        liveScore
      }
    };
  });
}

/**
 * Enriquecimento assíncrono completo:
 * 1) Carrega cache IndexedDB
 * 2) Carrega plantéis/emblemas ESPN (/teams) e placares em direto (/scoreboard) em paralelo
 * 3) Completa equipas ainda sem emblema via TheSportsDB
 */
export async function enrichMatchesWithArtwork(matches, { forceScoreboard = false } = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return [];

  await ensureMemoryCache();
  await Promise.all([
    ensureEspnLeagueRosters(),
    fetchEspnScoreboards({ force: forceScoreboard })
  ]);

  let enriched = attachCachedArtworkSync(matches);

  const missingTeams = new Map();
  for (const m of enriched) {
    const art = m.artwork;
    if (art.homeName && !art.homeBadge) {
      const k = canonicalTeamKey(art.homeName);
      if (k && !missingTeams.has(k) && !sessionFailedLookups.has(k)) missingTeams.set(k, art.homeName);
    }
    if (art.awayName && !art.awayBadge) {
      const k = canonicalTeamKey(art.awayName);
      if (k && !missingTeams.has(k) && !sessionFailedLookups.has(k)) missingTeams.set(k, art.awayName);
    }
    if (missingTeams.size >= 16) break;
  }

  if (missingTeams.size > 0) {
    const lookups = Array.from(missingTeams.values()).map((teamName) => lookupTeamOnSportsDb(teamName));
    await Promise.all(lookups);
    enriched = attachCachedArtworkSync(matches);
  }

  return enriched;
}

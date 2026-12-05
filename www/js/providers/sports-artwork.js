/**
 * Motor de Emblemas, Cores dos Clubes e Resultados em Direto (VORTA)
 * Fontes gratuitas sem chave privada (via CapacitorHttp sem CORS no APK):
 *  1. ESPN Public Scoreboard API (emblemas oficiais PNG, cores primárias e resultado/minuto em direto)
 *  2. TheSportsDB v1 API (recurso para clubes ou modalidades fora das ligas principais da ESPN)
 *  3. Tag <icon> do EPG XMLTV + Palete local de cores dos clubes
 * Tudo fica em cache no IndexedDB (7 dias para emblemas/cores; 60 s em memória para resultados ao vivo).
 */

import { httpGetJson } from '../core/http.js';
import { getAllArtworkCache, putArtworkCacheBatch } from '../core/db.js';
import { TEAM_CATALOG, normalizeText } from './sports-matcher.js';

const ESPN_LEAGUES = [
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

const ARTWORK_TTL_MS = 7 * 24 * 3600 * 1000;
const NEGATIVE_TTL_MS = 12 * 3600 * 1000;
const SCOREBOARD_TTL_MS = 60 * 1000;

// Cores primárias instantâneas para clubes principais (usadas no brilho subtil do vidro fumado)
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
  // Evitar cores demasiado pretas no vidro escuro: iluminar ligeiramente se luminância < 35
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

/**
 * Resolve uma chave canónica para comparar nomes de equipas vindos de EPG vs ESPN vs TheSportsDB.
 */
function canonicalTeamKey(name) {
  const norm = normalizeText(name)
    .replace(/\b(fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|rc|rcd|gd|ad|clube|club|de|do|da|dos|das)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const team of TEAM_CATALOG) {
    if (team.aliases.some((alias) => {
      const a = normalizeText(alias);
      return a === norm || norm === normalizeText(team.name) || (a.length >= 5 && norm.includes(a));
    })) {
      return team.id;
    }
  }
  return norm || normalizeText(name);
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
  // Token overlap (>= 1 significant token of len >= 4 matching)
  const tokA = keyA.split(' ').filter((t) => t.length >= 4);
  const tokB = new Set(keyB.split(' ').filter((t) => t.length >= 4));
  if (tokA.length > 0 && tokA.some((t) => tokB.has(t))) {
    return true;
  }
  return false;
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
  for (const entry of entries) {
    cache.set(entry.key, entry);
  }
  try {
    await putArtworkCacheBatch(entries);
  } catch {}
}

/**
 * Obtém os jogos + resultados + emblemas oficiais das ligas principais via ESPN (janela ontem..amanhã).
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

    const requests = ESPN_LEAGUES.map(async (slug) => {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`;
        const data = await httpGetJson(url, {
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

        const homeName = homeObj?.team?.shortDisplayName || homeObj?.team?.displayName || '';
        const awayName = awayObj?.team?.shortDisplayName || awayObj?.team?.displayName || '';
        const homeFull = homeObj?.team?.displayName || homeName;
        const awayFull = awayObj?.team?.displayName || awayName;
        const homeLogo = homeObj?.team?.logo || '';
        const awayLogo = awayObj?.team?.logo || '';
        const homeColor = sanitizeHexColor(homeObj?.team?.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(homeFull)] || '';
        const awayColor = sanitizeHexColor(awayObj?.team?.color) || BUILTIN_TEAM_COLORS[canonicalTeamKey(awayFull)] || '';

        const statusType = comp?.status?.type || ev?.status?.type || {};
        const state = statusType.state || 'pre'; // 'pre' | 'in' | 'post'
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

        // Guardar emblemas descobertos em cache persistente
        if (homeLogo) {
          const hk = canonicalTeamKey(homeFull);
          if (hk) {
            newCacheRecords.push({
              key: hk,
              name: homeName,
              badge: homeLogo,
              color: homeColor,
              updatedAt: ts
            });
          }
        }
        if (awayLogo) {
          const ak = canonicalTeamKey(awayFull);
          if (ak) {
            newCacheRecords.push({
              key: ak,
              name: awayName,
              badge: awayLogo,
              color: awayColor,
              updatedAt: ts
            });
          }
        }
      }
    }

    if (newCacheRecords.length > 0) {
      await saveArtworkEntries(newCacheRecords);
    }

    cachedScoreboardEvents = parsedEvents;
    scoreboardFetchedAt = Date.now();
    scoreboardInFlight = null;
    return parsedEvents;
  })();

  return scoreboardInFlight;
}

/**
 * Fallback no TheSportsDB v1 público para equipas fora das ligas da ESPN.
 */
async function querySportsDbSingle(queryName) {
  const data = await httpGetJson('https://www.thesportsdb.com/api/v1/json/3/searchteams.php', {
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
  if (!key || key.length < 3) return null;

  const cache = await ensureMemoryCache();
  const cached = cache.get(key);
  const now = Date.now();
  if (cached) {
    const ttl = cached.badge ? ARTWORK_TTL_MS : NEGATIVE_TTL_MS;
    if (now - (cached.updatedAt || 0) < ttl) {
      return cached;
    }
  }

  try {
    let pick = await querySportsDbSingle(teamName);
    if (!pick) {
      const stripped = String(teamName || '')
        .replace(/\b(?:fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|gd|ad|clube|club)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length >= 3 && stripped.toLowerCase() !== String(teamName).toLowerCase()) {
        pick = await querySportsDbSingle(stripped);
      }
    }

    const record = {
      key,
      name: pick?.strTeam || teamName,
      badge: pick?.strBadge || '',
      color: sanitizeHexColor(pick?.strColour1) || BUILTIN_TEAM_COLORS[key] || '',
      updatedAt: now
    };

    await saveArtworkEntries([record]);
    return record;
  } catch {
    return cached || null;
  }
}

function findMatchingEspnEvent(match, espnEvents) {
  if (!espnEvents || espnEvents.length === 0) return null;

  const home = match.homeTeam;
  const away = match.awayTeam;
  const matchStart = match.startTs || 0;

  for (const ev of espnEvents) {
    // Janela de tolerância de 18h entre o EPG e a ESPN (para absorver desvios de fuso horário)
    if (ev.startTs && matchStart && Math.abs(ev.startTs - matchStart) > 18 * 3600 * 1000) {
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
      // Fallback: ambas as equipas do evento ESPN aparecem no título/descrição do EPG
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
    state: ev.state, // 'in' | 'post'
    clock: badge
  };
}

/**
 * Enriquecimento síncrono instantâneo a partir da cache em memória + cores locais (zero latência na UI).
 */
export function attachCachedArtworkSync(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return matches || [];

  return matches.map((m) => {
    const espnHit = findMatchingEspnEvent(m, cachedScoreboardEvents);
    const homeName = m.homeTeam || (espnHit ? (espnHit.swapped ? espnHit.ev.awayName : espnHit.ev.homeName) : '');
    const awayName = m.awayTeam || (espnHit ? (espnHit.swapped ? espnHit.ev.homeName : espnHit.ev.awayName) : '');

    const hKey = canonicalTeamKey(homeName);
    const aKey = canonicalTeamKey(awayName);
    const hCached = memoryArtworkCache?.get(hKey);
    const aCached = memoryArtworkCache?.get(aKey);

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
 * Enriquecimento completo assíncrono:
 * 1) Carrega cache IndexedDB
 * 2) Atualiza placares e emblemas oficiais na ESPN (60s TTL)
 * 3) Preenche emblemas em falta via TheSportsDB (máx. 8 equipas por passagem)
 */
export async function enrichMatchesWithArtwork(matches, { forceScoreboard = false } = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return [];

  await ensureMemoryCache();
  await fetchEspnScoreboards({ force: forceScoreboard });

  let enriched = attachCachedArtworkSync(matches);

  // Recolher equipas que ainda não têm emblema (limitar a 8 pedidos simultâneos leves)
  const missingTeams = new Map();
  for (const m of enriched) {
    const art = m.artwork;
    if (art.homeName && !art.homeBadge) {
      const k = canonicalTeamKey(art.homeName);
      if (k && !missingTeams.has(k)) missingTeams.set(k, art.homeName);
    }
    if (art.awayName && !art.awayBadge) {
      const k = canonicalTeamKey(art.awayName);
      if (k && !missingTeams.has(k)) missingTeams.set(k, art.awayName);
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

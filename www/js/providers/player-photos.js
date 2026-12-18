/**
 * Cache mensal de fotos de plantéis (TheSportsDB strCutout) e resolução em cascata (VORTA v2.37.0)
 * Prioridade de avatar:
 *  1. Recorte strCutout da cache mensal de plantel (IndexedDB TTL 30 dias — nunca 1 pedido por jogador)
 *  2. Headshot oficial da ESPN (athlete.headshot.href)
 *  3. Fallback visual (círculo com cor principal da equipa + número da camisola) via handler global CSP-safe
 */

import { logWarn } from '../core/logger.js';
import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey } from './sports-matcher.js';

const SQUAD_CACHE_PREFIX = '__vorta_squad_photos_v1__:';
const SQUAD_TTL_MS = 30 * 24 * 3600 * 1000;
const SQUAD_EMPTY_RETRY_MS = 24 * 3600 * 1000;

const squadMemoryCache = new Map();
const squadInFlight = new Map();

const TEAM_SEARCH_OVERRIDES = {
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
  farense: 'SC Farense',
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
  napoli: 'SSC Napoli',
  ajax: 'Ajax'
};

export function normalizePlayerPhotoKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSurname(normName) {
  const parts = String(normName || '').split(' ').filter((p) => p.length >= 2);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function getTeamCacheKey(teamName) {
  const cKey = canonicalTeamKey(teamName);
  return cKey || normalizePlayerPhotoKey(teamName).replace(/\s+/g, '_');
}

function indexSquadPlayers(rawPlayers) {
  const byFull = {};
  const surnameCounts = new Map();
  const bySurnameTemp = new Map();

  for (let i = 0; i < rawPlayers.length; i++) {
    const p = rawPlayers[i];
    const cutout = String(p?.strCutout || p?.strThumb || '').trim();
    if (!cutout || !/^https?:\/\//i.test(cutout)) continue;
    const norm = normalizePlayerPhotoKey(p?.strPlayer || '');
    if (!norm) continue;
    byFull[norm] = cutout;
    const last = extractSurname(norm);
    if (last.length >= 4) {
      surnameCounts.set(last, (surnameCounts.get(last) || 0) + 1);
      bySurnameTemp.set(last, cutout);
    }
  }

  const bySurname = {};
  for (const [last, url] of bySurnameTemp.entries()) {
    if (surnameCounts.get(last) === 1) {
      bySurname[last] = url;
    }
  }
  return { byFull, bySurname };
}

async function fetchTeamSquadFromSportsDb(teamName, teamKey) {
  const queries = [];
  if (TEAM_SEARCH_OVERRIDES[teamKey]) queries.push(TEAM_SEARCH_OVERRIDES[teamKey]);
  if (teamName && !queries.some((q) => q.toLowerCase() === teamName.toLowerCase())) {
    queries.push(teamName);
  }

  let teamId = '';
  for (let i = 0; i < queries.length && !teamId; i++) {
    try {
      const data = await httpGetPublicJson('https://www.thesportsdb.com/api/v1/json/3/searchteams.php', {
        params: { t: queries[i] },
        timeoutMs: 8500
      });
      const teams = Array.isArray(data?.teams) ? data.teams : [];
      const match =
        teams.find((t) => String(t?.strSport || '').toLowerCase() === 'soccer' && t?.idTeam) ||
        teams.find((t) => t?.idTeam) ||
        null;
      if (match?.idTeam) teamId = String(match.idTeam);
    } catch {
      // Tentar próximo alias
    }
  }

  if (!teamId) return { byFull: {}, bySurname: {} };

  try {
    const squadData = await httpGetPublicJson('https://www.thesportsdb.com/api/v1/json/3/lookup_all_players.php', {
      params: { id: teamId },
      timeoutMs: 9000
    });
    const players = Array.isArray(squadData?.player) ? squadData.player : [];
    return indexSquadPlayers(players);
  } catch (err) {
    logWarn('playerPhotos.squad', err);
    return { byFull: {}, bySurname: {} };
  }
}

async function ensureTeamSquadCached(teamName) {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey) return null;

  const now = Date.now();
  const inMem = squadMemoryCache.get(teamKey);
  if (inMem && now - inMem.updatedAt < (inMem.hasItems ? SQUAD_TTL_MS : SQUAD_EMPTY_RETRY_MS)) {
    return inMem;
  }

  if (squadInFlight.has(teamKey)) {
    return squadInFlight.get(teamKey);
  }

  const promise = (async () => {
    const dbKey = `${SQUAD_CACHE_PREFIX}${teamKey}`;
    try {
      const saved = await getArtworkCacheByKey(dbKey);
      if (saved && saved.byFull && typeof saved.byFull === 'object') {
        const hasItems = Object.keys(saved.byFull).length > 0;
        const ttl = hasItems ? SQUAD_TTL_MS : SQUAD_EMPTY_RETRY_MS;
        if (now - (Number(saved.updatedAt) || 0) < ttl) {
          const rec = {
            byFull: saved.byFull,
            bySurname: saved.bySurname || {},
            hasItems,
            updatedAt: Number(saved.updatedAt) || now
          };
          squadMemoryCache.set(teamKey, rec);
          return rec;
        }
      }
    } catch (err) {
      logWarn('playerPhotos.dbRead', err);
    }

    const fetched = await fetchTeamSquadFromSportsDb(teamName, teamKey);
    const hasItems = Object.keys(fetched.byFull).length > 0;
    const rec = {
      byFull: fetched.byFull,
      bySurname: fetched.bySurname,
      hasItems,
      updatedAt: Date.now()
    };
    squadMemoryCache.set(teamKey, rec);

    try {
      await putArtworkCacheBatch([
        {
          key: dbKey,
          byFull: rec.byFull,
          bySurname: rec.bySurname,
          updatedAt: rec.updatedAt
        }
      ]);
    } catch (err) {
      logWarn('playerPhotos.dbWrite', err);
    }
    return rec;
  })().finally(() => {
    squadInFlight.delete(teamKey);
  });

  squadInFlight.set(teamKey, promise);
  return promise;
}

function getCachedPlayerCutout(teamName, playerName, shortName = '') {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey) return '';
  const rec = squadMemoryCache.get(teamKey);
  if (!rec || !rec.hasItems) return '';

  const candidates = [playerName, shortName].filter(Boolean);
  for (let i = 0; i < candidates.length; i++) {
    const norm = normalizePlayerPhotoKey(candidates[i]);
    if (norm && rec.byFull[norm]) return rec.byFull[norm];
    const last = extractSurname(norm);
    if (last && rec.bySurname[last]) return rec.bySurname[last];
  }
  return '';
}

/**
 * Resolve avatar em cascata:
 *  1. TheSportsDB strCutout (cache mensal)
 *  2. ESPN headshot.href
 *  3. Fallback visual (círculo com cor da equipa + número)
 */
export function resolvePlayerAvatar(player, teamName) {
  const cutout =
    String(player?.photos?.cutout || '').trim() ||
    getCachedPlayerCutout(teamName, player?.name || '', player?.shortName || '');
  const espnHeadshot = String(player?.photos?.espnHeadshot || '').trim();

  if (cutout) {
    return {
      primarySrc: cutout,
      fallbackSrc: espnHeadshot && espnHeadshot !== cutout ? espnHeadshot : '',
      isCutout: true
    };
  }
  if (espnHeadshot) {
    return {
      primarySrc: espnHeadshot,
      fallbackSrc: '',
      isCutout: false
    };
  }
  return {
    primarySrc: '',
    fallbackSrc: '',
    isCutout: false
  };
}

/**
 * Carrega em segundo plano (com cache mensal 30 dias) os plantéis das duas equipas de um jogo.
 */
export async function fetchSquadPhotosForMatch(homeTeamName, awayTeamName, onUpdated = null) {
  const names = [homeTeamName, awayTeamName].filter((s) => typeof s === 'string' && s.trim().length >= 2);
  if (names.length === 0) return;
  const results = await Promise.all(names.map((n) => ensureTeamSquadCached(n)));
  if (results.some((r) => r && r.hasItems) && typeof onUpdated === 'function') {
    onUpdated();
  }
}

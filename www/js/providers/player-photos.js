/**
 * Cache mensal de fotos de plantéis e resolução em cascata 4 níveis (VORTA)
 * Prioridade de avatar:
 *  1. Recorte strCutout / strRender / strThumb da TheSportsDB (cache IndexedDB TTL 30 dias)
 *  2. Headshot explícito da ESPN (athlete.headshot.href)
 *  3. Retrato Wikimedia / Wikipedia EN+PT para titulares em falta (cache IndexedDB TTL 30 dias)
 *  4. Headshot direto ESPN CDN por athleteId numérico (full/{id}.png)
 *  5. Fallback visual (círculo com cor principal da equipa + número da camisola) via handler global CSP-safe
 */

import { logWarn } from '../core/logger.js';
import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey } from './sports-matcher.js';

const SQUAD_CACHE_PREFIX = '__vorta_squad_photos_v1__:';
const SQUAD_TTL_MS = 30 * 24 * 3600 * 1000;
const SQUAD_EMPTY_RETRY_MS = 10 * 60 * 1000;
const WIKI_MISS_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_WIKI_LOOKUPS_PER_TEAM = 14;
const WIKI_BATCH_CONCURRENCY = 4;

const squadMemoryCache = new Map();
const squadInFlight = new Map();
const wikiMissMemory = new Map();
const wikiTeamInFlight = new Map();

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
  tondela: 'CD Tondela',
  chaves: 'GD Chaves',
  estrela: 'Estrela Amadora',
  avs: 'AVS Futebol SAD',
  vizela: 'FC Vizela',
  portimonense: 'Portimonense',
  maritimo: 'CS Maritimo',
  man_city: 'Manchester City',
  man_utd: 'Manchester United',
  arsenal: 'Arsenal',
  liverpool: 'Liverpool',
  chelsea: 'Chelsea',
  tottenham: 'Tottenham Hotspur',
  aston_villa: 'Aston Villa',
  newcastle: 'Newcastle United',
  brighton: 'Brighton',
  west_ham: 'West Ham United',
  real_madrid: 'Real Madrid',
  barcelona: 'FC Barcelona',
  atletico: 'Atletico Madrid',
  athletic: 'Athletic Bilbao',
  real_sociedad: 'Real Sociedad',
  villarreal: 'Villarreal',
  betis: 'Real Betis',
  sevilla: 'Sevilla',
  girona: 'Girona',
  bayern: 'Bayern Munich',
  dortmund: 'Borussia Dortmund',
  leverkusen: 'Bayer Leverkusen',
  leipzig: 'RB Leipzig',
  psg: 'Paris Saint-Germain',
  monaco: 'AS Monaco',
  lille: 'Lille',
  marseille: 'Marseille',
  lyon: 'Lyon',
  inter: 'Inter Milan',
  milan: 'AC Milan',
  juventus: 'Juventus',
  napoli: 'SSC Napoli',
  atalanta: 'Atalanta',
  roma: 'AS Roma',
  lazio: 'Lazio',
  fiorentina: 'Fiorentina',
  ajax: 'Ajax',
  psv: 'PSV Eindhoven',
  feyenoord: 'Feyenoord',
  celtic: 'Celtic',
  rangers: 'Rangers',
  galatasaray: 'Galatasaray',
  fenerbahce: 'Fenerbahce',
  besiktas: 'Besiktas',
  club_brugge: 'Club Brugge',
  olympiacos: 'Olympiacos'
};

const NON_PORTRAIT_URL_RE =
  /(?:\.svg(?:\?|$|\/|\.)|(?:^|[/_-])(?:logo|crest|badge|flag|kit|shirt|jersey|stadium|arena|map|coat_of_arms|silhouette|placeholder|default|no_image|blank|soccer_ball|football_iu)(?:[/_.-]|$))/i;

export function normalizePlayerPhotoKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildEspnDirectHeadshotUrl(athleteId) {
  const cleanId = String(athleteId || '').trim();
  if (!/^\d{2,12}$/.test(cleanId)) return '';
  return `https://a.espncdn.com/i/headshots/soccer/players/full/${cleanId}.png`;
}

export function isValidPortraitThumbUrl(url) {
  const clean = String(url || '').trim();
  if (!clean || !/^https?:\/\//i.test(clean)) return false;
  if (NON_PORTRAIT_URL_RE.test(clean)) return false;
  return true;
}

function splitNameTokens(normName) {
  return String(normName || '')
    .split(' ')
    .filter((p) => p.length >= 1);
}

function extractSurname(normName) {
  const parts = splitNameTokens(normName).filter((p) => p.length >= 2);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function extractFirstLastKey(normName) {
  const parts = splitNameTokens(normName).filter((p) => p.length >= 2);
  if (parts.length < 2) return '';
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

function extractInitialSurnameKey(normName) {
  const parts = splitNameTokens(normName);
  if (parts.length < 2) return '';
  const firstInitial = parts[0][0] || '';
  const last = parts[parts.length - 1] || '';
  if (!firstInitial || last.length < 2) return '';
  return `${firstInitial} ${last}`;
}

function getTeamCacheKey(teamName) {
  const cKey = canonicalTeamKey(teamName);
  return cKey || normalizePlayerPhotoKey(teamName).replace(/\s+/g, '_');
}

export function indexSquadPlayers(rawPlayers) {
  const byFull = {};
  const byFirstLast = {};
  const surnameCounts = new Map();
  const bySurnameTemp = new Map();
  const initSurnameCounts = new Map();
  const byInitSurnameTemp = new Map();

  for (let i = 0; i < rawPlayers.length; i++) {
    const p = rawPlayers[i];
    const cutout = String(p?.strCutout || p?.strRender || p?.strThumb || '').trim();
    if (!isValidPortraitThumbUrl(cutout)) continue;
    const norm = normalizePlayerPhotoKey(p?.strPlayer || '');
    if (!norm) continue;
    byFull[norm] = cutout;

    const firstLast = extractFirstLastKey(norm);
    if (firstLast && !byFirstLast[firstLast]) {
      byFirstLast[firstLast] = cutout;
    }

    const initLast = extractInitialSurnameKey(norm);
    if (initLast) {
      initSurnameCounts.set(initLast, (initSurnameCounts.get(initLast) || 0) + 1);
      byInitSurnameTemp.set(initLast, cutout);
    }

    const last = extractSurname(norm);
    if (last.length >= 3) {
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

  const byInitialSurname = {};
  for (const [key, url] of byInitSurnameTemp.entries()) {
    if (initSurnameCounts.get(key) === 1) {
      byInitialSurname[key] = url;
    }
  }

  return { byFull, byFirstLast, byInitialSurname, bySurname };
}

export function matchPlayerFromSquadIndex(index, playerName, shortName = '') {
  if (!index || typeof index !== 'object') return '';
  const byFull = index.byFull || {};
  const byFirstLast = index.byFirstLast || {};
  const byInitialSurname = index.byInitialSurname || {};
  const bySurname = index.bySurname || {};

  const candidates = [playerName, shortName].filter(Boolean);
  for (let i = 0; i < candidates.length; i++) {
    const norm = normalizePlayerPhotoKey(candidates[i]);
    if (!norm) continue;
    if (byFull[norm]) return byFull[norm];

    const firstLast = extractFirstLastKey(norm);
    if (firstLast && byFull[firstLast]) return byFull[firstLast];
    if (firstLast && byFirstLast[firstLast]) return byFirstLast[firstLast];

    const initLast = extractInitialSurnameKey(norm);
    if (initLast && byInitialSurname[initLast]) return byInitialSurname[initLast];

    const last = extractSurname(norm);
    if (last && byFull[last]) return byFull[last];
    if (last && bySurname[last]) return bySurname[last];
  }
  return '';
}

function buildTeamSearchQueries(teamName, teamKey) {
  const queries = [];
  const pushUnique = (q) => {
    const clean = String(q || '').trim();
    if (clean.length < 2) return;
    if (!queries.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean);
    }
  };

  if (TEAM_SEARCH_OVERRIDES[teamKey]) pushUnique(TEAM_SEARCH_OVERRIDES[teamKey]);
  pushUnique(teamName);

  const ascii = String(teamName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  pushUnique(ascii);

  const stripped = ascii
    .replace(/\b(?:fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|gd|ad|sad|clube|club|futebol)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 3) pushUnique(stripped);

  return queries;
}

async function fetchTeamSquadFromSportsDb(teamName, teamKey) {
  const queries = buildTeamSearchQueries(teamName, teamKey);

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
    } catch (err) {
      logWarn('playerPhotos.searchTeam', err);
    }
  }

  if (!teamId) {
    return { byFull: {}, byFirstLast: {}, byInitialSurname: {}, bySurname: {} };
  }

  try {
    const squadData = await httpGetPublicJson('https://www.thesportsdb.com/api/v1/json/3/lookup_all_players.php', {
      params: { id: teamId },
      timeoutMs: 9000
    });
    const players = Array.isArray(squadData?.player) ? squadData.player : [];
    return indexSquadPlayers(players);
  } catch (err) {
    logWarn('playerPhotos.squad', err);
    return { byFull: {}, byFirstLast: {}, byInitialSurname: {}, bySurname: {} };
  }
}

function hasAnyCachedPhotos(rec) {
  if (!rec || typeof rec !== 'object') return false;
  const fullCount = rec.byFull ? Object.keys(rec.byFull).length : 0;
  const wikiCount = rec.byWiki ? Object.keys(rec.byWiki).length : 0;
  return fullCount > 0 || wikiCount > 0;
}

async function persistSquadRecord(teamKey, rec) {
  if (!teamKey || !hasAnyCachedPhotos(rec)) return;
  const dbKey = `${SQUAD_CACHE_PREFIX}${teamKey}`;
  try {
    await putArtworkCacheBatch([
      {
        key: dbKey,
        byFull: rec.byFull || {},
        byFirstLast: rec.byFirstLast || {},
        byInitialSurname: rec.byInitialSurname || {},
        bySurname: rec.bySurname || {},
        byWiki: rec.byWiki || {},
        updatedAt: rec.updatedAt
      }
    ]);
  } catch (err) {
    logWarn('playerPhotos.dbWrite', err);
  }
}

async function ensureTeamSquadCached(teamName, { force = false } = {}) {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey) return null;

  const now = Date.now();
  const inMem = squadMemoryCache.get(teamKey);
  if (inMem) {
    const ttl = inMem.hasItems ? SQUAD_TTL_MS : SQUAD_EMPTY_RETRY_MS;
    if (!force || inMem.hasSquadItems) {
      if (now - inMem.updatedAt < ttl) {
        return inMem;
      }
    }
  }

  if (squadInFlight.has(teamKey)) {
    return squadInFlight.get(teamKey);
  }

  const promise = (async () => {
    const dbKey = `${SQUAD_CACHE_PREFIX}${teamKey}`;
    let preservedWiki = inMem?.byWiki ? { ...inMem.byWiki } : {};
    try {
      const saved = await getArtworkCacheByKey(dbKey);
      if (saved && typeof saved === 'object') {
        if (saved.byWiki && typeof saved.byWiki === 'object') {
          preservedWiki = { ...saved.byWiki, ...preservedWiki };
        }
        const savedFullCount = saved.byFull ? Object.keys(saved.byFull).length : 0;
        const savedHasItems = savedFullCount > 0 || Object.keys(preservedWiki).length > 0;
        // Ignora registos vazios antigos (corrige armadilha da cache negativa de 24h)
        if (savedFullCount > 0 && now - (Number(saved.updatedAt) || 0) < SQUAD_TTL_MS) {
          const rec = {
            byFull: saved.byFull,
            byFirstLast: saved.byFirstLast || {},
            byInitialSurname: saved.byInitialSurname || {},
            bySurname: saved.bySurname || {},
            byWiki: preservedWiki,
            hasSquadItems: true,
            hasItems: savedHasItems,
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
    const hasSquadItems = Object.keys(fetched.byFull).length > 0;
    const hasItems = hasSquadItems || Object.keys(preservedWiki).length > 0;
    const rec = {
      byFull: fetched.byFull,
      byFirstLast: fetched.byFirstLast,
      byInitialSurname: fetched.byInitialSurname,
      bySurname: fetched.bySurname,
      byWiki: preservedWiki,
      hasSquadItems,
      hasItems,
      updatedAt: Date.now()
    };
    squadMemoryCache.set(teamKey, rec);

    // Só persiste em IndexedDB quando existem fotos reais (nunca persiste resposta vazia)
    if (hasItems) {
      await persistSquadRecord(teamKey, rec);
    }
    return rec;
  })().finally(() => {
    squadInFlight.delete(teamKey);
  });

  squadInFlight.set(teamKey, promise);
  return promise;
}

async function queryWikipediaPlayerThumb(queryText, playerNorm, lang = 'en') {
  const q = String(queryText || '').trim();
  if (q.length < 3) return '';
  try {
    const data = await httpGetPublicJson(`https://${lang}.wikipedia.org/w/api.php`, {
      params: {
        action: 'query',
        generator: 'search',
        gsrsearch: q,
        gsrlimit: 3,
        prop: 'pageimages',
        piprop: 'thumbnail',
        pithumbsize: 240,
        format: 'json',
        origin: '*'
      },
      timeoutMs: 6500
    });
    const pagesObj = data?.query?.pages;
    if (!pagesObj || typeof pagesObj !== 'object') return '';
    const pages = Object.values(pagesObj).sort((a, b) => (a.index || 99) - (b.index || 99));
    const playerTokens = splitNameTokens(playerNorm).filter((t) => t.length >= 3);
    const surname = extractSurname(playerNorm);

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const titleNorm = normalizePlayerPhotoKey(page?.title || '');
      if (!titleNorm) continue;
      // O título da página deve partilhar o apelido ou pelo menos um token relevante do jogador
      const titleMatches =
        (surname && titleNorm.includes(surname)) ||
        playerTokens.some((tok) => titleNorm.includes(tok));
      if (!titleMatches) continue;
      // Evita páginas de clubes, épocas ou competições
      if (/\b(?:season|epoca|temporada|stadium|estadio|cup|league|derby|club|clube)\b/.test(titleNorm)) {
        continue;
      }
      const src = String(page?.thumbnail?.source || '').trim();
      if (isValidPortraitThumbUrl(src)) {
        return src;
      }
    }
    return '';
  } catch {
    return '';
  }
}

async function fetchSinglePlayerFromWikipedia(playerName, teamName) {
  const cleanName = String(playerName || '').trim();
  const norm = normalizePlayerPhotoKey(cleanName);
  if (!norm || norm.length < 3) return '';

  const cleanTeam = String(teamName || '').trim();
  const enQuery = cleanTeam ? `${cleanName} ${cleanTeam} footballer` : `${cleanName} footballer`;
  const hitTeamEn = await queryWikipediaPlayerThumb(enQuery, norm, 'en');
  if (hitTeamEn) return hitTeamEn;

  const hitEn = await queryWikipediaPlayerThumb(`${cleanName} footballer`, norm, 'en');
  if (hitEn) return hitEn;

  const hitPt = await queryWikipediaPlayerThumb(`${cleanName} futebolista`, norm, 'pt');
  if (hitPt) return hitPt;

  return '';
}

async function enrichTeamMissingPlayersFromWikipedia(teamName, players, { force = false } = {}) {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey || !Array.isArray(players) || players.length === 0) return false;

  if (wikiTeamInFlight.has(teamKey)) {
    return wikiTeamInFlight.get(teamKey);
  }

  const job = (async () => {
    const rec = squadMemoryCache.get(teamKey);
    if (!rec) return false;
    if (!rec.byWiki) rec.byWiki = {};

    const now = Date.now();
    const queue = [];
    const seenNorm = new Set();

    for (let i = 0; i < players.length && queue.length < MAX_WIKI_LOOKUPS_PER_TEAM; i++) {
      const p = players[i];
      if (!p) continue;
      const fullName = String(p.name || p.shortName || '').trim();
      const shortName = String(p.shortName || '').trim();
      const norm = normalizePlayerPhotoKey(fullName);
      if (!norm || norm === 'jogador' || seenNorm.has(norm)) continue;
      seenNorm.add(norm);

      if (String(p?.photos?.cutout || '').trim()) continue;
      if (String(p?.photos?.espnHeadshot || '').trim()) continue;
      if (matchPlayerFromSquadIndex(rec, fullName, shortName)) continue;
      if (rec.byWiki[norm]) continue;

      const missKey = `${teamKey}:${norm}`;
      const lastMiss = wikiMissMemory.get(missKey) || 0;
      if (!force && lastMiss && now - lastMiss < WIKI_MISS_COOLDOWN_MS) continue;

      queue.push({ fullName, shortName, norm, missKey });
    }

    if (queue.length === 0) return false;

    let added = 0;
    for (let i = 0; i < queue.length; i += WIKI_BATCH_CONCURRENCY) {
      const slice = queue.slice(i, i + WIKI_BATCH_CONCURRENCY);
      const urls = await Promise.all(
        slice.map((item) => fetchSinglePlayerFromWikipedia(item.fullName, teamName))
      );
      for (let j = 0; j < slice.length; j++) {
        const item = slice[j];
        const url = urls[j];
        if (url) {
          rec.byWiki[item.norm] = url;
          const shortNorm = normalizePlayerPhotoKey(item.shortName);
          if (shortNorm && !rec.byWiki[shortNorm]) {
            rec.byWiki[shortNorm] = url;
          }
          wikiMissMemory.delete(item.missKey);
          added += 1;
        } else {
          wikiMissMemory.set(item.missKey, Date.now());
        }
      }
    }

    if (added > 0) {
      rec.hasItems = true;
      rec.updatedAt = Date.now();
      await persistSquadRecord(teamKey, rec);
      return true;
    }
    return false;
  })().finally(() => {
    wikiTeamInFlight.delete(teamKey);
  });

  wikiTeamInFlight.set(teamKey, job);
  return job;
}

function getCachedPlayerCutout(teamName, playerName, shortName = '') {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey) return '';
  const rec = squadMemoryCache.get(teamKey);
  if (!rec || !rec.hasSquadItems) return '';
  return matchPlayerFromSquadIndex(rec, playerName, shortName);
}

function getCachedPlayerWikiPhoto(teamName, playerName, shortName = '') {
  const teamKey = getTeamCacheKey(teamName);
  if (!teamKey) return '';
  const rec = squadMemoryCache.get(teamKey);
  if (!rec || !rec.byWiki) return '';
  const candidates = [playerName, shortName].filter(Boolean);
  for (let i = 0; i < candidates.length; i++) {
    const norm = normalizePlayerPhotoKey(candidates[i]);
    if (norm && rec.byWiki[norm]) return rec.byWiki[norm];
  }
  return '';
}

/**
 * Resolve avatar em cascata:
 *  1. TheSportsDB strCutout / strRender / strThumb (cache mensal)
 *  2. ESPN headshot.href explícito
 *  3. Retrato Wikimedia / Wikipedia (cache mensal)
 *  4. ESPN headshot direto por athleteId numérico
 *  5. Fallback visual (círculo com cor da equipa + número)
 */
export function resolvePlayerAvatar(player, teamName) {
  const cutout =
    String(player?.photos?.cutout || '').trim() ||
    getCachedPlayerCutout(teamName, player?.name || '', player?.shortName || '');
  const espnHeadshot = String(player?.photos?.espnHeadshot || '').trim();
  const wikiThumb =
    String(player?.photos?.wikiThumb || '').trim() ||
    getCachedPlayerWikiPhoto(teamName, player?.name || '', player?.shortName || '');
  const espnDirect = buildEspnDirectHeadshotUrl(player?.athleteId);

  const uniqueSources = [];
  const pushSrc = (src) => {
    const clean = String(src || '').trim();
    if (!clean) return;
    if (!uniqueSources.includes(clean)) uniqueSources.push(clean);
  };

  pushSrc(cutout);
  pushSrc(espnHeadshot);
  pushSrc(wikiThumb);
  pushSrc(espnDirect);

  const primarySrc = uniqueSources[0] || '';
  const fallbackSrc = uniqueSources[1] || '';
  const extraFallbacks = uniqueSources.slice(2);

  return {
    primarySrc,
    fallbackSrc,
    extraFallbacks,
    isCutout: Boolean(cutout && primarySrc === cutout)
  };
}

/**
 * Carrega em segundo plano (com cache mensal 30 dias) os plantéis das duas equipas de um jogo
 * e completa titulares em falta via Wikimedia/Wikipedia sem bloquear a UI.
 */
export async function fetchSquadPhotosForMatch(
  homeTeamName,
  awayTeamName,
  onUpdated = null,
  { homePlayers = null, awayPlayers = null, force = false } = {}
) {
  const entries = [
    { name: homeTeamName, players: Array.isArray(homePlayers) ? homePlayers : [] },
    { name: awayTeamName, players: Array.isArray(awayPlayers) ? awayPlayers : [] }
  ].filter((e) => typeof e.name === 'string' && e.name.trim().length >= 2);

  if (entries.length === 0) return;

  const squadResults = await Promise.all(
    entries.map((e) => ensureTeamSquadCached(e.name, { force }))
  );
  if (squadResults.some((r) => r && r.hasItems) && typeof onUpdated === 'function') {
    onUpdated();
  }

  const hasRosterLists = entries.some((e) => e.players.length > 0);
  if (!hasRosterLists) return;

  const wikiResults = await Promise.all(
    entries.map((e) => enrichTeamMissingPlayersFromWikipedia(e.name, e.players, { force }))
  );
  if (wikiResults.some(Boolean) && typeof onUpdated === 'function') {
    onUpdated();
  }
}

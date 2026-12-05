/**
 * Motor Oficial de Calendário, Emblemas e Resultados em Direto via ESPN (VORTA v1.6)
 * - Leitura direta O(1) do calendário em cache (getArtworkCacheByKey)
 * - Pool de concorrência limitado a 4 pedidos HTTPS simultâneos (ideal para 4G/5G e Wi-Fi de boxes)
 * - Limpeza silenciosa de registos legados da cache
 */

import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, pruneLegacyArtworkCache, putArtworkCacheBatch } from '../core/db.js';
import { canonicalTeamKey, getLeagueByEspnSlug } from './sports-matcher.js';

const SCOREBOARD_TTL_MS = 60 * 1000;
const SCHEDULE_CACHE_KEY = '__espn_schedule_v5__';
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
let didPruneLegacy = false;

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

export async function getCachedEspnSchedule() {
  if (cachedEvents.length > 0) return cachedEvents;
  try {
    const saved = await getArtworkCacheByKey(SCHEDULE_CACHE_KEY);
    if (saved && Array.isArray(saved.events) && saved.events.length > 0) {
      cachedEvents = saved.events;
      return cachedEvents;
    }
  } catch {}
  return [];
}

export async function fetchEspnSchedule(slugs, { force = false } = {}) {
  const cleanSlugs = Array.from(new Set((slugs || []).filter(Boolean))).sort();
  if (cleanSlugs.length === 0) return [];

  const slugsKey = cleanSlugs.join(',');
  const now = Date.now();

  if (
    !force &&
    cachedEvents.length > 0 &&
    slugsKey === lastFetchedSlugsKey &&
    now - lastFetchedAt < SCOREBOARD_TTL_MS
  ) {
    return cachedEvents;
  }

  if (inFlightPromise && slugsKey === lastFetchedSlugsKey && !force) {
    return inFlightPromise;
  }

  inFlightPromise = (async () => {
    const dStart = new Date(now - 3 * 3600 * 1000);
    const dEnd = new Date(now + 4 * 24 * 3600 * 1000);
    const dateRange = `${formatEspnDate(dStart)}-${formatEspnDate(dEnd)}`;

    const settled = await runWithConcurrency(cleanSlugs, MAX_CONCURRENT_REQUESTS, async (slug) => {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`;
        const data = await httpGetPublicJson(url, {
          params: { dates: dateRange },
          timeoutMs: 12000
        });
        const events = Array.isArray(data?.events) ? data.events : [];
        const apiLeagueName = data?.leagues?.[0]?.name || '';
        return { slug, apiLeagueName, events };
      } catch {
        return { slug, apiLeagueName: '', events: [] };
      }
    });

    const parsed = [];
    const seenIds = new Set();

    for (let i = 0; i < settled.length; i++) {
      const { slug, apiLeagueName, events } = settled[i];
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

        parsed.push({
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
          liveScore: formatScoreDetail(ev, homeScore, awayScore)
        });
      }
    }

    if (parsed.length > 0) {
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
      } catch {}
    }

    inFlightPromise = null;
    return cachedEvents;
  })();

  return inFlightPromise;
}

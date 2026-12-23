/**
 * Motor Híbrido de Cinema & Séries VORTA (TMDB integrado/opcional + fallback automático Cinemeta + Addons Stremio/Real-Debrid + OpenSubtitles PT)
 * - Funciona imediatamente sem chave do utilizador: usa TMDB (pt-PT) quando existe token injetado no build ou no perfil,
 *   e cai automaticamente para o catálogo público Cinemeta (v3-cinemeta.strem.io) quando não há token ou a TMDB falha.
 */

import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { CINEMA_CONFIG } from '../core/cinema-config.js';
import { logWarn } from '../core/logger.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const METAHUB_BASE = 'https://images.metahub.space';
const OPENSUBS_BASE = 'https://opensubtitles-v3.strem.io';
const CACHE_PREFIX = '__vorta_cinema_cache_v1__:';
const HOME_TTL_MS = 6 * 3600 * 1000;
const DETAIL_TTL_MS = 24 * 3600 * 1000;

export function isImdbId(value) {
  return /^tt\d+$/i.test(String(value || '').trim());
}

export function resolveEffectiveTmdbToken(profileToken = '', builtInToken = CINEMA_CONFIG?.tmdbToken || '') {
  const userTok = String(profileToken || '').trim();
  if (userTok) return userTok;
  return String(builtInToken || '').trim();
}

export function normalizeAddonUrls(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((u) =>
      String(u || '')
        .trim()
        .replace(/^stremio:\/\//i, 'https://')
        .replace(/\/+$/, '')
        .replace(/\/manifest\.json$/i, '')
        .replace(/\/+$/, '')
    )
    .filter((u) => /^https?:\/\//i.test(u));
}

async function readCache(key, ttlMs) {
  try {
    const rec = await getArtworkCacheByKey(`${CACHE_PREFIX}${key}`);
    if (rec && rec.data && Date.now() - (Number(rec.updatedAt) || 0) < ttlMs) {
      return rec.data;
    }
  } catch (err) {
    logWarn('cinema.cache.read', err);
  }
  return null;
}

async function writeCache(key, data) {
  try {
    await putArtworkCacheBatch([{ key: `${CACHE_PREFIX}${key}`, data, updatedAt: Date.now() }]);
  } catch (err) {
    logWarn('cinema.cache.write', err);
  }
}

function mapMediaItem(item, forcedType = null) {
  const type = forcedType || (item.media_type === 'tv' ? 'series' : 'movie');
  return {
    tmdbId: Number(item.id),
    imdbId: '',
    type,
    title: item.title || item.name || 'Sem título',
    originalTitle: item.original_title || item.original_name || '',
    year: (item.release_date || item.first_air_date || '').slice(0, 4),
    rating: item.vote_average ? Number(item.vote_average).toFixed(1) : '',
    overview: item.overview || '',
    poster: item.poster_path ? `${IMG_BASE}/w500${item.poster_path}` : '',
    backdrop: item.backdrop_path ? `${IMG_BASE}/w1280${item.backdrop_path}` : ''
  };
}

export function mapCinemetaItem(raw, forcedType = null) {
  const id = String(raw?.imdb_id || raw?.id || '').trim();
  const type = forcedType || (raw?.type === 'series' ? 'series' : 'movie');
  const yearMatch = String(raw?.releaseInfo || raw?.year || '').match(/\d{4}/);
  const ratingNum = Number(raw?.imdbRating);
  const hasImdb = isImdbId(id);

  return {
    tmdbId: id,
    imdbId: hasImdb ? id : '',
    type,
    title: raw?.name || raw?.title || 'Sem título',
    originalTitle: raw?.name || raw?.title || '',
    year: yearMatch ? yearMatch[0] : '',
    rating: Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : '',
    overview: raw?.description || '',
    poster: raw?.poster || (hasImdb ? `${METAHUB_BASE}/poster/medium/${id}/img` : ''),
    backdrop: raw?.background || (hasImdb ? `${METAHUB_BASE}/background/medium/${id}/img` : '')
  };
}

function parseCinemetaRuntime(rawRuntime) {
  if (typeof rawRuntime === 'number' && Number.isFinite(rawRuntime)) return Math.round(rawRuntime);
  const m = String(rawRuntime || '').match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

export function mapCinemetaDetails(meta, fallbackType = 'movie', fallbackId = '') {
  const base = mapCinemetaItem(meta || { id: fallbackId, type: fallbackType }, fallbackType);
  const imdbId = base.imdbId || (isImdbId(fallbackId) ? String(fallbackId).trim() : '');

  const rawVideos = Array.isArray(meta?.videos) ? meta.videos : [];
  const episodesBySeason = {};
  for (let i = 0; i < rawVideos.length; i++) {
    const v = rawVideos[i];
    const sNum = Number(v?.season);
    const eNum = Number(v?.episode ?? v?.number);
    if (!Number.isInteger(sNum) || sNum <= 0 || !Number.isInteger(eNum) || eNum <= 0) continue;
    if (!episodesBySeason[sNum]) episodesBySeason[sNum] = [];
    episodesBySeason[sNum].push({
      number: eNum,
      season: sNum,
      name: v.title || v.name || `Episódio ${eNum}`,
      overview: v.overview || v.description || '',
      runtime: 0,
      still: v.thumbnail || ''
    });
  }

  const seasonNums = Object.keys(episodesBySeason)
    .map(Number)
    .sort((a, b) => a - b);

  const seasons = seasonNums.map((sNum) => {
    episodesBySeason[sNum].sort((a, b) => a.number - b.number);
    return {
      number: sNum,
      name: `Temporada ${sNum}`,
      episodeCount: episodesBySeason[sNum].length
    };
  });

  const rawCast = Array.isArray(meta?.cast) ? meta.cast : [];
  const cast = rawCast
    .slice(0, 8)
    .map((c) =>
      typeof c === 'string'
        ? { name: c.trim(), character: '', photo: '' }
        : { name: String(c?.name || '').trim(), character: String(c?.character || ''), photo: String(c?.photo || '') }
    )
    .filter((c) => c.name);

  const ytKey = meta?.trailers?.[0]?.source || meta?.trailerStreams?.[0]?.ytId || '';

  return {
    ...base,
    tmdbId: base.tmdbId || imdbId || fallbackId,
    imdbId,
    runtime: parseCinemetaRuntime(meta?.runtime),
    genres: Array.isArray(meta?.genres) ? meta.genres.filter(Boolean) : [],
    seasons,
    episodesBySeason,
    cast,
    trailerUrl: ytKey ? `https://www.youtube.com/watch?v=${encodeURIComponent(ytKey)}` : ''
  };
}

export function parseRdStream(rawStream, addonIdx = 0) {
  const name = String(rawStream.name || '');
  const desc = String(rawStream.title || rawStream.description || '');
  const combined = `${name} ${desc}`;
  const firstLine = (desc || name || 'Stream Real-Debrid').split('\n')[0].trim();

  const resolution = /2160p|4k|uhd/i.test(combined)
    ? '4K'
    : /1080p/i.test(combined)
    ? '1080p'
    : /720p/i.test(combined)
    ? '720p'
    : 'SD';

  const isExplicitUncached = /\b(?:un|not[\s_-]?)cached\b/i.test(combined);
  const cached =
    /\[RD\+\]|⚡/i.test(combined) ||
    (!isExplicitUncached && /\b(?:cached|instant)\b/i.test(combined));
  const hdr = /DV|Dolby\s?Vision/i.test(combined)
    ? 'DV'
    : /HDR10\+/i.test(combined)
    ? 'HDR10+'
    : /HDR/i.test(combined)
    ? 'HDR'
    : '';

  const audio = /Atmos/i.test(combined)
    ? 'Atmos'
    : /TrueHD/i.test(combined)
    ? 'TrueHD'
    : /DDP|EAC3|DD\+/i.test(combined)
    ? 'DDP 5.1'
    : /DTS/i.test(combined)
    ? 'DTS'
    : '';

  const sizeMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*(GB|MB)/i);
  let sizeLabel = '';
  let sizeGB = 0;
  if (sizeMatch) {
    const val = parseFloat(sizeMatch[1].replace(',', '.'));
    const unit = sizeMatch[2].toUpperCase();
    sizeLabel = `${val} ${unit}`;
    sizeGB = unit === 'GB' ? val : val / 1024;
  }

  const hasPT = /🇵🇹|🇧🇷|\bPT[- ]?(PT|BR)?\b|Portuguese|Portugu[eê]s/i.test(combined);

  return {
    id: `${addonIdx}_${firstLine.slice(0, 40)}_${sizeLabel}`,
    url: rawStream.url,
    filename: firstLine,
    cached,
    resolution,
    hdr,
    audio,
    sizeLabel,
    sizeGB,
    hasPT
  };
}

export class CinemaEngine {
  constructor(profile, { builtInTmdbToken = CINEMA_CONFIG?.tmdbToken || '' } = {}) {
    this.userTmdbToken = String(profile?.tmdbToken || '').trim();
    this.tmdbToken = resolveEffectiveTmdbToken(this.userTmdbToken, builtInTmdbToken);
    this.addonUrls = normalizeAddonUrls(profile?.rdAddons || []);
    this._cinemetaEpisodes = new Map();
  }

  hasTmdb() {
    return Boolean(this.tmdbToken);
  }

  hasAddons() {
    return this.addonUrls.length > 0;
  }

  getCatalogSource() {
    return this.hasTmdb() ? 'tmdb' : 'cinemeta';
  }

  async _tmdb(path, params = null) {
    if (!this.tmdbToken) {
      throw new Error('Token TMDB não disponível.');
    }
    return httpGetPublicJson(`${TMDB_BASE}${path}`, {
      params,
      headers: { Authorization: `Bearer ${this.tmdbToken}` },
      timeoutMs: 14000
    });
  }

  async _cinemeta(path) {
    return httpGetPublicJson(`${CINEMETA_BASE}${path}`, { timeoutMs: 14000 });
  }

  async _getTmdbHomeCatalog({ force = false } = {}) {
    if (!force) {
      const cached = await readCache('home_pt', HOME_TTL_MS);
      if (cached) return { configured: true, source: 'tmdb', ...cached };
    }

    const today = new Date().toISOString().split('T')[0];
    const [trending, digitalMovies, onAirSeries, topRatedMovies] = await Promise.all([
      this._tmdb('/trending/all/week', { language: 'pt-PT' }),
      this._tmdb('/discover/movie', {
        language: 'pt-PT',
        with_release_type: '4',
        'release_date.lte': today,
        sort_by: 'release_date.desc',
        'vote_count.gte': '30',
        include_adult: 'false'
      }),
      this._tmdb('/tv/on_the_air', { language: 'pt-PT' }),
      this._tmdb('/discover/movie', {
        language: 'pt-PT',
        watch_region: 'PT',
        with_watch_providers: '8|337|1899|119',
        sort_by: 'popularity.desc',
        include_adult: 'false'
      })
    ]);

    const trendingItems = (trending.results || [])
      .filter((i) => (i.media_type === 'movie' || i.media_type === 'tv') && !i.adult && i.poster_path)
      .map((i) => mapMediaItem(i));

    const digitalList = (digitalMovies.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'movie'));
    const onAirList = (onAirSeries.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'series'));
    const movieHeroes = [
      ...trendingItems.filter((i) => i.type === 'movie' && i.backdrop),
      ...digitalList.filter((i) => i.backdrop)
    ];
    const seriesHeroes = [
      ...trendingItems.filter((i) => i.type === 'series' && i.backdrop),
      ...onAirList.filter((i) => i.backdrop)
    ];
    const heroSeen = new Set();
    const heroPool = [];
    for (let i = 0; i < 4; i++) {
      for (const cand of [movieHeroes[i], seriesHeroes[i]]) {
        if (!cand) continue;
        const k = `${cand.type}:${cand.tmdbId}`;
        if (heroSeen.has(k)) continue;
        heroSeen.add(k);
        heroPool.push(cand);
      }
    }

    const payload = {
      hero: (heroPool.length ? heroPool : trendingItems.filter((i) => i.backdrop)).slice(0, 6),
      rows: [
        {
          id: 'digital',
          title: 'Últimos Lançamentos Digitais',
          items: digitalList
        },
        {
          id: 'trending',
          title: 'Tendências da Semana',
          items: trendingItems
        },
        {
          id: 'series',
          title: 'Séries com Novos Episódios',
          items: onAirList
        },
        {
          id: 'streaming_pt',
          title: 'Em Destaque no Streaming PT',
          items: (topRatedMovies.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'movie'))
        }
      ]
    };

    await writeCache('home_pt', payload);
    return { configured: true, source: 'tmdb', ...payload };
  }

  async _getCinemetaHomeCatalog({ force = false } = {}) {
    if (!force) {
      const cached = await readCache('home_cinemeta_v2', HOME_TTL_MS);
      if (cached) return { configured: true, source: 'cinemeta', ...cached };
    }

    const [topMoviesRes, topSeriesRes, ratedMoviesRes, ratedSeriesRes] = await Promise.allSettled([
      this._cinemeta('/catalog/movie/top.json'),
      this._cinemeta('/catalog/series/top.json'),
      this._cinemeta('/catalog/movie/imdbRating.json'),
      this._cinemeta('/catalog/series/imdbRating.json')
    ]);

    const extract = (settled, type) => {
      if (settled.status !== 'fulfilled') return [];
      const seen = new Set();
      return (settled.value?.metas || [])
        .map((m) => mapCinemetaItem(m, type))
        .filter((it) => {
          if (!it.tmdbId || !it.poster || seen.has(it.tmdbId)) return false;
          seen.add(it.tmdbId);
          return true;
        })
        .slice(0, 24);
    };

    const topMovies = extract(topMoviesRes, 'movie');
    const topSeries = extract(topSeriesRes, 'series');
    const ratedMovies = extract(ratedMoviesRes, 'movie');
    const ratedSeries = extract(ratedSeriesRes, 'series');

    const rows = [
      { id: 'cin_top_movies', title: 'Filmes Populares', items: topMovies },
      { id: 'cin_top_series', title: 'Séries Populares', items: topSeries },
      { id: 'cin_rated_movies', title: 'Filmes Mais Aclamados', items: ratedMovies },
      { id: 'cin_rated_series', title: 'Séries Mais Aclamadas', items: ratedSeries }
    ].filter((r) => r.items.length > 0);

    if (rows.length === 0) {
      throw new Error('Não foi possível carregar o catálogo Cinema.');
    }

    const maxYear = new Date().getFullYear();
    const isHeroReady = (it) => {
      if (!it || (!it.backdrop && !it.poster)) return false;
      const y = Number(it.year) || 0;
      const hasRating = Number(it.rating) > 0;
      if (y > maxYear && !hasRating) return false;
      return hasRating || Boolean(it.overview);
    };
    const readyMovies = topMovies.filter(isHeroReady);
    const readySeries = topSeries.filter(isHeroReady);
    const heroPool = [];
    for (let i = 0; i < 4; i++) {
      if (readyMovies[i]) heroPool.push(readyMovies[i]);
      if (readySeries[i]) heroPool.push(readySeries[i]);
    }
    if (heroPool.length === 0) {
      if (topMovies[0]) heroPool.push(topMovies[0]);
      if (topSeries[0]) heroPool.push(topSeries[0]);
    }
    const payload = {
      hero: heroPool.slice(0, 5),
      rows
    };

    await writeCache('home_cinemeta_v2', payload);
    return { configured: true, source: 'cinemeta', ...payload };
  }

  async getHomeCatalog({ force = false } = {}) {
    if (this.hasTmdb()) {
      try {
        return await this._getTmdbHomeCatalog({ force });
      } catch (err) {
        logWarn('cinema.tmdb.homeFallback', err);
      }
    }
    return this._getCinemetaHomeCatalog({ force });
  }

  async _searchCinemeta(q, filter = 'all') {
    const encoded = encodeURIComponent(q);
    const wantMovies = filter !== 'series';
    const wantSeries = filter !== 'movie';

    const [movRes, serRes] = await Promise.allSettled([
      wantMovies ? this._cinemeta(`/catalog/movie/top/search=${encoded}.json`) : Promise.resolve({ metas: [] }),
      wantSeries ? this._cinemeta(`/catalog/series/top/search=${encoded}.json`) : Promise.resolve({ metas: [] })
    ]);

    const movies =
      movRes.status === 'fulfilled'
        ? (movRes.value?.metas || []).map((m) => mapCinemetaItem(m, 'movie')).filter((i) => i.tmdbId && i.poster)
        : [];
    const series =
      serRes.status === 'fulfilled'
        ? (serRes.value?.metas || []).map((m) => mapCinemetaItem(m, 'series')).filter((i) => i.tmdbId && i.poster)
        : [];

    const merged = [];
    const maxLen = Math.max(movies.length, series.length);
    for (let i = 0; i < maxLen && merged.length < 30; i++) {
      if (movies[i]) merged.push(movies[i]);
      if (series[i] && merged.length < 30) merged.push(series[i]);
    }
    return merged;
  }

  async searchCatalog(query, filter = 'all') {
    const q = String(query || '').trim();
    if (!q) return [];

    if (this.hasTmdb()) {
      try {
        const path =
          filter === 'movie'
            ? '/search/movie'
            : filter === 'series'
            ? '/search/tv'
            : '/search/multi';

        const data = await this._tmdb(path, {
          query: q,
          language: 'pt-PT',
          include_adult: 'false'
        });

        return (data.results || [])
          .filter((i) => !i.adult && i.poster_path && i.media_type !== 'person')
          .map((i) => mapMediaItem(i, filter === 'all' ? null : filter));
      } catch (err) {
        logWarn('cinema.tmdb.searchFallback', err);
      }
    }

    return this._searchCinemeta(q, filter);
  }

  async _getCinemetaDetails(type, mediaId) {
    const metaType = type === 'series' ? 'series' : 'movie';
    const data = await this._cinemeta(`/meta/${metaType}/${encodeURIComponent(String(mediaId))}.json`);
    const details = mapCinemetaDetails(data?.meta || {}, metaType, mediaId);
    if (details.episodesBySeason && Object.keys(details.episodesBySeason).length > 0) {
      this._cinemetaEpisodes.set(String(mediaId), details.episodesBySeason);
    }
    return details;
  }

  async getDetails(type, mediaId) {
    const idStr = String(mediaId || '').trim();
    const cacheKey = `detail_${type}_${idStr}`;
    const cached = await readCache(cacheKey, DETAIL_TTL_MS);
    if (cached) {
      if (cached.episodesBySeason) {
        this._cinemetaEpisodes.set(idStr, cached.episodesBySeason);
      }
      return cached;
    }

    if (isImdbId(idStr) || !this.hasTmdb()) {
      const details = await this._getCinemetaDetails(type, idStr);
      await writeCache(cacheKey, details);
      return details;
    }

    const ep = type === 'series' ? 'tv' : 'movie';
    const data = await this._tmdb(`/${ep}/${idStr}`, {
      language: 'pt-PT',
      append_to_response: 'external_ids,credits,videos'
    });

    const videos = data.videos?.results || [];
    const trailer =
      videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      videos.find((v) => v.site === 'YouTube') ||
      null;

    const details = {
      ...mapMediaItem(data, type),
      imdbId: data.external_ids?.imdb_id || '',
      runtime: data.runtime || data.episode_run_time?.[0] || 0,
      genres: (data.genres || []).map((g) => g.name),
      seasons: (data.seasons || [])
        .filter((s) => s.season_number > 0)
        .map((s) => ({
          number: s.season_number,
          name: s.name || `Temporada ${s.season_number}`,
          episodeCount: s.episode_count || 0
        })),
      cast: (data.credits?.cast || []).slice(0, 8).map((c) => ({
        name: c.name,
        character: c.character || '',
        photo: c.profile_path ? `${IMG_BASE}/w185${c.profile_path}` : ''
      })),
      trailerUrl: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : ''
    };

    await writeCache(cacheKey, details);
    return details;
  }

  async getSeasonEpisodes(mediaId, seasonNumber) {
    const idStr = String(mediaId || '').trim();
    const sNum = Number(seasonNumber) || 1;
    const cacheKey = `season_${idStr}_${sNum}`;
    const cached = await readCache(cacheKey, DETAIL_TTL_MS);
    if (cached) return cached;

    if (isImdbId(idStr) || !this.hasTmdb()) {
      let bySeason = this._cinemetaEpisodes.get(idStr);
      if (!bySeason) {
        const det = await this._getCinemetaDetails('series', idStr);
        bySeason = det.episodesBySeason || {};
      }
      const episodes = bySeason[sNum] || [];
      await writeCache(cacheKey, episodes);
      return episodes;
    }

    const data = await this._tmdb(`/tv/${idStr}/season/${sNum}`, {
      language: 'pt-PT'
    });

    const episodes = (data.episodes || []).map((ep) => ({
      number: ep.episode_number,
      season: sNum,
      name: ep.name || `Episódio ${ep.episode_number}`,
      overview: ep.overview || '',
      runtime: ep.runtime || 0,
      still: ep.still_path ? `${IMG_BASE}/w500${ep.still_path}` : ''
    }));

    await writeCache(cacheKey, episodes);
    return episodes;
  }

  async getStreams(type, imdbId, season = null, episode = null) {
    if (!imdbId || !this.hasAddons()) return [];
    const mediaId = type === 'series' ? `${imdbId}:${season}:${episode}` : imdbId;

    const tasks = this.addonUrls.map(async (baseUrl, idx) => {
      try {
        const data = await httpGetPublicJson(`${baseUrl}/stream/${type}/${mediaId}.json`, {
          timeoutMs: 12000
        });
        return (data.streams || [])
          .filter((s) => typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
          .map((s) => parseRdStream(s, idx));
      } catch (err) {
        logWarn('cinema.addon', err);
        return [];
      }
    });

    const merged = (await Promise.all(tasks)).flat();
    const resOrder = { '4K': 4, '1080p': 3, '720p': 2, SD: 1 };

    return merged.sort((a, b) => {
      if (a.cached !== b.cached) return Number(b.cached) - Number(a.cached);
      if (resOrder[a.resolution] !== resOrder[b.resolution]) {
        return resOrder[b.resolution] - resOrder[a.resolution];
      }
      return b.sizeGB - a.sizeGB;
    });
  }

  async getSubtitlesPT(type, imdbId, season = null, episode = null) {
    if (!imdbId) return [];
    const mediaId = type === 'series' ? `${imdbId}:${season}:${episode}` : imdbId;
    try {
      const data = await httpGetPublicJson(`${OPENSUBS_BASE}/subtitles/${type}/${mediaId}.json`, {
        timeoutMs: 9000
      });
      return (data.subtitles || [])
        .filter((s) => s.lang === 'por' || s.lang === 'pob')
        .sort((a, b) => (a.lang === 'por' ? -1 : 1))
        .slice(0, 6)
        .map((s, i) => ({
          id: s.id || `pt_${i}`,
          langCode: 'pt',
          label: s.lang === 'por' ? `Português (PT) #${i + 1}` : `Português (BR) #${i + 1}`,
          url: s.url
        }));
    } catch {
      return [];
    }
  }
}

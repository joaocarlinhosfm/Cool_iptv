import { httpGetPublicJson } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { logWarn } from '../core/logger.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';
const OPENSUBS_BASE = 'https://opensubtitles-v3.strem.io';
const CACHE_PREFIX = '__vorta_cinema_cache_v1__:';
const HOME_TTL_MS = 6 * 3600 * 1000;
const DETAIL_TTL_MS = 24 * 3600 * 1000;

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
  constructor(profile) {
    this.tmdbToken = String(profile?.tmdbToken || '').trim();
    this.addonUrls = normalizeAddonUrls(profile?.rdAddons || []);
  }

  hasTmdb() {
    return Boolean(this.tmdbToken);
  }

  hasAddons() {
    return this.addonUrls.length > 0;
  }

  async _tmdb(path, params = null) {
    if (!this.tmdbToken) {
      throw new Error('Token TMDB não configurado em Perfil → Cinema & Séries.');
    }
    return httpGetPublicJson(`${TMDB_BASE}${path}`, {
      params,
      headers: { Authorization: `Bearer ${this.tmdbToken}` },
      timeoutMs: 14000
    });
  }

  async getHomeCatalog({ force = false } = {}) {
    if (!this.hasTmdb()) return { configured: false, hero: [], rows: [] };

    if (!force) {
      const cached = await readCache('home_pt', HOME_TTL_MS);
      if (cached) return { configured: true, ...cached };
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

    const payload = {
      hero: trendingItems.filter((i) => i.backdrop).slice(0, 5),
      rows: [
        {
          id: 'digital',
          title: 'Últimos Lançamentos Digitais',
          items: (digitalMovies.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'movie'))
        },
        {
          id: 'trending',
          title: 'Tendências da Semana',
          items: trendingItems
        },
        {
          id: 'series',
          title: 'Séries com Novos Episódios',
          items: (onAirSeries.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'series'))
        },
        {
          id: 'streaming_pt',
          title: 'Em Destaque no Streaming PT',
          items: (topRatedMovies.results || []).filter((i) => i.poster_path).map((i) => mapMediaItem(i, 'movie'))
        }
      ]
    };

    await writeCache('home_pt', payload);
    return { configured: true, ...payload };
  }

  async searchCatalog(query, filter = 'all') {
    const q = String(query || '').trim();
    if (!q || !this.hasTmdb()) return [];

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
  }

  async getDetails(type, tmdbId) {
    const cacheKey = `detail_${type}_${tmdbId}`;
    const cached = await readCache(cacheKey, DETAIL_TTL_MS);
    if (cached) return cached;

    const ep = type === 'series' ? 'tv' : 'movie';
    const data = await this._tmdb(`/${ep}/${tmdbId}`, {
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

  async getSeasonEpisodes(tmdbId, seasonNumber) {
    const cacheKey = `season_${tmdbId}_${seasonNumber}`;
    const cached = await readCache(cacheKey, DETAIL_TTL_MS);
    if (cached) return cached;

    const data = await this._tmdb(`/tv/${tmdbId}/season/${seasonNumber}`, {
      language: 'pt-PT'
    });

    const episodes = (data.episodes || []).map((ep) => ({
      number: ep.episode_number,
      season: seasonNumber,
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

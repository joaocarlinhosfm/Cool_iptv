/**
 * Motor de Golos ao Vivo e Resumos Oficiais (VORTA — Apenas Embeds Gratuitos)
 * Fontes gratuitas suportadas sem alojamento nem proxy de vídeo:
 *  1. Feeds RSS oficiais do YouTube (https://www.youtube.com/feeds/videos.xml?channel_id=...)
 *  2. ScoreBat Video API v3 (https://www.scorebat.com/video-api/v3/) — competições europeias e Top 5
 *  3. Cache unificada em memória + IndexedDB (TTL 5 min durante jogos ao vivo, 15 min pós-jogo, retenção 48h)
 */

import { logWarn } from '../core/logger.js';
import { httpGetPublicJson, httpGetPublicText } from '../core/http.js';
import { getArtworkCacheByKey, putArtworkCacheBatch } from '../core/db.js';
import { runWithConcurrency } from '../core/utils.js';
import { TEAM_CATALOG, canonicalTeamKey, normalizeText } from './sports-matcher.js';

const FEED_POOL_CACHE_KEY = '__vorta_match_videos_v1__:feed_pool';
const LIVE_FEED_TTL_MS = 5 * 60 * 1000;
const POST_FEED_TTL_MS = 15 * 60 * 1000;
const WINDOW_BEFORE_MS = 20 * 60 * 1000;
const WINDOW_AFTER_MS = 48 * 3600 * 1000;

/**
 * Canais oficiais detentores de direitos via YouTube RSS (custo zero, sem quota API).
 * Inclui os detentores PT (VSports, Sport TV, DAZN Portugal, RTP) e ligas europeias; novos canais podem ser adicionados com o respetivo channel_id.
 */
export const OFFICIAL_YT_CHANNELS = [
  // Portugal — detentores oficiais de direitos (golos rápidos e resumos)
  { id: 'UCuIlu5oGIj1RzHOYmeSV5Eg', name: 'VSports', leagues: ['liga_portugal'] },
  { id: 'UCe_huFJ0d9uhFxX74C-UkAg', name: 'VSports Allianz Cup', leagues: ['taca_liga'] },
  {
    id: 'UCINrlkmrXi4a-kOl6unb51A',
    name: 'Sport TV',
    leagues: [
      'liga_portugal', 'liga_portugal_2', 'taca_portugal', 'taca_liga',
      'europa_league', 'conference_league', 'serie_a',
      'fa_cup', 'efl_cup', 'copa_del_rey', 'coppa_italia', 'eredivisie', 'saudi_pro_league'
    ]
  },
  {
    id: 'UC1pS02BkdhdCAlzKjcZTksQ',
    name: 'DAZN Portugal',
    leagues: ['champions', 'premier_league', 'la_liga', 'bundesliga', 'ligue_1', 'dfb_pokal']
  },
  { id: 'UCBNIdz-HDsv_qB_oW1B0Zyw', name: 'RTP Desporto', leagues: ['taca_portugal', 'selecoes'] },
  { id: 'UCWPpeeDOykyH5ducPITCDPw', name: 'RTP', leagues: ['taca_portugal', 'selecoes'] },
  // Competições internacionais oficiais
  { id: 'UCyGa1YEx9ST66rYrJTGIKOw', name: 'UEFA', leagues: ['champions', 'europa_league', 'conference_league'] },
  { id: 'UCG5qGWdu8nIRZqJ_GgDwQ-w', name: 'Premier League', leagues: ['premier_league'] },
  { id: 'UCTv-XvfzLX3i4IGWAm4sbmA', name: 'LaLiga', leagues: ['la_liga'] },
  { id: 'UCBJeMCIeLQos7wacox4hmLQ', name: 'Serie A', leagues: ['serie_a'] },
  { id: 'UC6UL29enLNe4mqwTfAyeNuw', name: 'Bundesliga', leagues: ['bundesliga'] },
  { id: 'UCQsH5XtIc9hONE1UXjucm0g', name: 'Ligue 1', leagues: ['ligue_1'] }
];

const EXCLUDED_VIDEO_TITLE_RX =
  /\b(flash interview|press conference|conferencia de imprensa|pre-match|pre match|post-match|post match|antevisao|rescaldo|sorteio|entrevista|treino|training|podcast|goal disallowed|golo anulado|fora de jogo|playmakers)\b/i;

let poolMemory = null;
let poolInFlight = null;

function decodeXmlBasic(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

export function isSafeVideoEmbedUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;
    if ((host === 'www.youtube-nocookie.com' || host === 'www.youtube.com') && pathname.startsWith('/embed/')) {
      return true;
    }
    if ((host === 'www.scorebat.com' || host === 'scorebat.com') && pathname.startsWith('/embed/')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function extractSafeEmbedUrlFromHtml(embedHtml) {
  if (typeof embedHtml !== 'string') return '';
  const m = embedHtml.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
  if (!m || !m[1]) return '';
  const candidate = decodeXmlBasic(m[1]);
  return isSafeVideoEmbedUrl(candidate) ? candidate : '';
}

export function classifyMatchVideo(title, rawTypeHint = '') {
  const norm = normalizeText(title);
  const hint = normalizeText(rawTypeHint);
  const isHighlightWord =
    /\b(resumo|highlights?|extended|melhores momentos|compacto|full highlights?|all goals|todos os golos|resumen)\b/i.test(norm) ||
    /\b(highlights?|resumo)\b/i.test(hint);
  if (isHighlightWord) {
    return { type: 'highlight', minute: null };
  }

  const minMatch =
    String(title || '').match(/(?:\b|\()(\d{1,3})\s*(?:'|′|min\b)/i) ||
    String(title || '').match(/\b(\d{1,3})\s*\+\s*\d+\s*'/i);
  const parsedMin = minMatch ? Number(minMatch[1]) : null;
  const minute = parsedMin && parsedMin > 0 && parsedMin <= 130 ? parsedMin : null;

  const isGoalWord =
    /\b(golo|gol|goal|golaco|penalti|penalty|autogolo|own goal|lance|score)\b/i.test(norm) ||
    /\(\d+\)\s*-\s*\d+|\d+\s*-\s*\(\d+\)/.test(String(title || '')) ||
    /\b\d+\s*[-:]\s*\d+\b/.test(String(title || '')) ||
    minute !== null;

  return {
    type: isGoalWord ? 'goal' : 'highlight',
    minute
  };
}

export function parseYouTubeAtomFeed(xmlText, channelName = 'YouTube') {
  if (typeof xmlText !== 'string' || !xmlText.includes('<entry')) return [];
  const entries = [];
  const entryRx = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRx.exec(xmlText)) !== null) {
    const block = m[1];
    const vidM = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i);
    const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
    const pubM = block.match(/<published>([^<]+)<\/published>/i);
    const thumbM = block.match(/<media:thumbnail[^>]*\burl=["']([^"']+)["']/i);

    const videoId = vidM ? vidM[1].trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,16}$/.test(videoId)) continue;
    const title = decodeXmlBasic(titleM ? titleM[1] : '');
    if (!title || EXCLUDED_VIDEO_TITLE_RX.test(normalizeText(title))) continue;
    const publishedAt = pubM ? Date.parse(pubM[1].trim()) || 0 : 0;
    const { type, minute } = classifyMatchVideo(title);
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0&autoplay=1`;

    entries.push({
      id: `yt:${videoId}`,
      type,
      source: 'youtube_rss',
      channelName,
      title,
      competitionHint: '',
      publishedAt,
      minute,
      videoId,
      thumbnailUrl: thumbM ? decodeXmlBasic(thumbM[1]) : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      embedUrl,
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    });
  }
  return entries;
}

export function parseScoreBatResponse(data) {
  const list = Array.isArray(data?.response) ? data.response : Array.isArray(data) ? data : [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const matchTitle = String(item?.title || '').trim();
    if (!matchTitle) continue;
    const publishedAt = item?.date ? Date.parse(item.date) || 0 : 0;
    const thumbnail = String(item?.thumbnail || '').trim();
    const compName = String(item?.competition || '').trim();
    const videos = Array.isArray(item?.videos) ? item.videos : [];

    for (let v = 0; v < videos.length; v++) {
      const vid = videos[v];
      const embedUrl = extractSafeEmbedUrlFromHtml(vid?.embed || '');
      if (!embedUrl) continue;
      const vidTitle = String(vid?.title || '').trim();
      const combinedTitle = vidTitle && !normalizeText(vidTitle).includes(normalizeText(matchTitle))
        ? `${matchTitle} — ${vidTitle}`
        : matchTitle;
      const { type, minute } = classifyMatchVideo(vidTitle || matchTitle, vidTitle);

      out.push({
        id: `sb:${String(vid?.id || `${i}_${v}`)}`,
        type,
        source: 'scorebat',
        channelName: compName || 'ScoreBat',
        title: combinedTitle,
        competitionHint: compName,
        publishedAt,
        minute,
        videoId: null,
        thumbnailUrl: /^https?:\/\//i.test(thumbnail) ? thumbnail : '',
        embedUrl,
        watchUrl: /^https?:\/\//i.test(String(item?.matchviewUrl || '')) ? item.matchviewUrl : embedUrl
      });
    }
  }
  return out;
}

function buildTeamTokens(teamName) {
  const tokens = new Set();
  const norm = normalizeText(teamName);
  if (norm.length >= 3) tokens.add(norm);

  const stripped = norm
    .replace(/\b(?:fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|gd|ad|cp|afc|club|clube|sport|futebol|de|da|do)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 3) tokens.add(stripped);

  const key = canonicalTeamKey(teamName);
  if (key) {
    const catalogEntry = TEAM_CATALOG.find((t) => t.id === key || canonicalTeamKey(t.name) === key);
    if (catalogEntry) {
      tokens.add(normalizeText(catalogEntry.name));
      for (let i = 0; i < (catalogEntry.aliases || []).length; i++) {
        const al = normalizeText(catalogEntry.aliases[i]);
        if (al.length >= 3) tokens.add(al);
      }
    }
  }
  return Array.from(tokens).filter((t) => t.length >= 3);
}

function textMatchesAnyToken(normTitle, tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.length <= 3) {
      const rx = new RegExp(`(?:^|\\s)${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`);
      if (rx.test(normTitle)) return true;
    } else if (normTitle.includes(tok)) {
      return true;
    }
  }
  return false;
}

function extractScorerSurnames(summary) {
  const out = [];
  const evs = Array.isArray(summary?.events) ? summary.events : [];
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    if (e.kind !== 'goal' && e.kind !== 'penalty' && e.kind !== 'own-goal') continue;
    const norm = normalizeText(e.player || '');
    const parts = norm.split(' ').filter((p) => p.length >= 4);
    const last = parts.length > 0 ? parts[parts.length - 1] : '';
    if (last) out.push(last);
  }
  return Array.from(new Set(out));
}

export function matchVideosToGame(feedItems, match, summary = null) {
  if (!Array.isArray(feedItems) || feedItems.length === 0 || !match) return [];

  const homeName = match.artwork?.homeName || match.homeTeam || '';
  const awayName = match.artwork?.awayName || match.awayTeam || '';
  const homeTokens = buildTeamTokens(homeName);
  const awayTokens = buildTeamTokens(awayName);
  if (homeTokens.length === 0 || awayTokens.length === 0) return [];

  const startTs = Number(match.startTs) || 0;
  const scorerSurnames = extractScorerSurnames(summary);
  const matched = [];
  const seenIds = new Set();

  for (let i = 0; i < feedItems.length; i++) {
    const item = feedItems[i];
    if (!item || !item.id || seenIds.has(item.id) || !isSafeVideoEmbedUrl(item.embedUrl)) continue;

    if (startTs > 0 && item.publishedAt > 0) {
      if (item.publishedAt < startTs - WINDOW_BEFORE_MS) continue;
      if (item.publishedAt > startTs + WINDOW_AFTER_MS) continue;
    }

    const normTitle = normalizeText(item.title);
    if (EXCLUDED_VIDEO_TITLE_RX.test(normTitle)) continue;
    const hasHome = textMatchesAnyToken(normTitle, homeTokens);
    const hasAway = textMatchesAnyToken(normTitle, awayTokens);

    let scorerMatched = '';
    if (!hasHome || !hasAway) {
      if (item.type === 'goal' && (hasHome || hasAway) && scorerSurnames.length > 0) {
        scorerMatched = scorerSurnames.find((s) => normTitle.includes(s)) || '';
      }
      if (!scorerMatched) continue;
    }

    seenIds.add(item.id);
    matched.push({
      ...item,
      scorerHint: scorerMatched || item.scorerHint || ''
    });
  }

  const isLive = Boolean(match.isNow || summary?.state === 'in');
  matched.sort((a, b) => {
    if (a.type !== b.type) {
      if (isLive) return a.type === 'goal' ? -1 : 1;
      return a.type === 'highlight' ? -1 : 1;
    }
    return (b.publishedAt || 0) - (a.publishedAt || 0);
  });

  return matched.slice(0, 12);
}

export function findVideoForGoalEvent(goalEvent, videos) {
  if (!goalEvent || !Array.isArray(videos) || videos.length === 0) return null;
  const goalClips = videos.filter((v) => v.type === 'goal');
  if (goalClips.length === 0) return null;

  const normPlayer = normalizeText(goalEvent.player || '');
  const parts = normPlayer.split(' ').filter((p) => p.length >= 4);
  const surname = parts.length > 0 ? parts[parts.length - 1] : '';
  const evMin = Number(goalEvent.minute) || 0;

  if (surname && evMin > 0) {
    const exact = goalClips.find(
      (v) => normalizeText(v.title).includes(surname) && v.minute && Math.abs(v.minute - evMin) <= 2
    );
    if (exact) return exact;
  }
  if (surname) {
    const byName = goalClips.find((v) => normalizeText(v.title).includes(surname) || v.scorerHint === surname);
    if (byName) return byName;
  }
  if (evMin > 0) {
    const byMin = goalClips.find((v) => v.minute && Math.abs(v.minute - evMin) <= 1);
    if (byMin) return byMin;
  }
  return null;
}

async function fetchGlobalVideoPool({ force = false, isLive = false, leagueId = '' } = {}) {
  const now = Date.now();
  const ttl = isLive ? LIVE_FEED_TTL_MS : POST_FEED_TTL_MS;

  if (!force && poolMemory && now - poolMemory.updatedAt < ttl) {
    return poolMemory.items;
  }

  if (!force && !poolMemory) {
    try {
      const saved = await getArtworkCacheByKey(FEED_POOL_CACHE_KEY);
      if (saved && Array.isArray(saved.items) && now - (Number(saved.updatedAt) || 0) < ttl) {
        poolMemory = { items: saved.items, updatedAt: Number(saved.updatedAt) || now };
        return poolMemory.items;
      }
    } catch (err) {
      logWarn('matchVideos.dbRead', err);
    }
  }

  if (!force && poolInFlight) {
    return poolInFlight;
  }

  poolInFlight = (async () => {
    const collected = [];
    const seen = new Set();

    const addItems = (arr) => {
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (!it || !it.id || seen.has(it.id)) continue;
        seen.add(it.id);
        collected.push(it);
      }
    };

    const targetChannels = leagueId
      ? OFFICIAL_YT_CHANNELS.filter((c) => !c.leagues?.length || c.leagues.includes(leagueId))
      : OFFICIAL_YT_CHANNELS;
    const ytList = targetChannels.length > 0 ? targetChannels : OFFICIAL_YT_CHANNELS.slice(0, 3);

    const [scorebatRes, ytSettled] = await Promise.all([
      (async () => {
        try {
          const data = await httpGetPublicJson('https://www.scorebat.com/video-api/v3/', { timeoutMs: 10000 });
          return parseScoreBatResponse(data);
        } catch (err) {
          logWarn('matchVideos.scorebat', err);
          return [];
        }
      })(),
      runWithConcurrency(ytList, 3, async (ch) => {
        try {
          const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ch.id)}`;
          const xml = await httpGetPublicText(url, { timeoutMs: 9000 });
          return parseYouTubeAtomFeed(xml, ch.name);
        } catch (err) {
          logWarn('matchVideos.ytRss', `${ch.name}: ${err?.message || err}`);
          return [];
        }
      })
    ]);

    addItems(scorebatRes);
    for (let i = 0; i < ytSettled.length; i++) {
      addItems(ytSettled[i] || []);
    }

    const finalItems = collected.length > 0 ? collected : (poolMemory?.items || []);
    poolMemory = { items: finalItems, updatedAt: Date.now() };

    if (collected.length > 0) {
      try {
        await putArtworkCacheBatch([
          {
            key: FEED_POOL_CACHE_KEY,
            items: finalItems.slice(0, 220),
            updatedAt: poolMemory.updatedAt
          }
        ]);
      } catch (err) {
        logWarn('matchVideos.dbWrite', err);
      }
    }
    return finalItems;
  })().finally(() => {
    poolInFlight = null;
  });

  return poolInFlight;
}

export async function fetchMatchVideos(match, summary = null, { force = false } = {}) {
  if (!match || String(match.id || '').startsWith('custom:')) return [];
  const state = summary?.state || (match.isNow ? 'in' : match.isFinished ? 'post' : 'pre');
  if (state === 'pre') return [];

  const pool = await fetchGlobalVideoPool({
    force,
    isLive: state === 'in',
    leagueId: match.leagueId || ''
  });
  return matchVideosToGame(pool, match, summary);
}

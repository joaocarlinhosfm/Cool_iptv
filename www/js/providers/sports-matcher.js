/**
 * Motor de cruzamento desportivo ESPN <-> Canais IPTV & EPG XMLTV (VORTA)
 * Catálogos e preferências extraídos para ./sports-catalog.js
 */

import {
  COMPILED_BTV_SLOT,
  DEFAULT_FALLBACK_SLOTS,
  LIVE_HINT_REGEX,
  NEWS_TALK_CHANNEL_REGEX,
  NON_FOOTBALL_RX,
  REPLAY_EXCLUDE_RX,
  SPORTS_CHANNEL_HINT_REGEX,
  TEAM_BY_ID,
  canonicalTeamKey,
  getDefaultSportsPrefs,
  getLeagueByEspnSlug,
  hasWholePhrase,
  normalizeText,
  teamsLookEqual
} from './sports-catalog.js';

export {
  LEAGUE_CATALOG,
  TEAM_CATALOG,
  TOP_LEAGUE_IDS,
  buildOnboardingSportsPrefs,
  canonicalTeamKey,
  getLeagueByEspnSlug,
  getLeaguePriority,
  getOnboardingTeams,
  getRequiredEspnSlugs,
  getSportsPrefs,
  normalizeText,
  suggestLeaguesForTeams
} from './sports-catalog.js';

function cleanChannelBaseName(name) {
  let s = normalizeText(name);
  s = s.replace(/^(pt|por|portugal|uk|es|fr|it|de|br|us|eu|vip|raw|hevc|hq|uhd|fhd|fh|hd|sd)\s+/g, '');
  s = s.replace(/\b(\d+)(?:uhd|fhd|fh|hd|sd)\b/g, '$1');
  s = s.replace(/\b(4k|uhd|2160p?|fhd|fh|full hd|1080p?|hd|720p?|sd|480p?|hevc|h265|h 265|h264|h 264|50fps|60fps|25fps|30fps|fps|raw|vip|hq|lq|low|backup|bak|alt|opt|hdr10|hdr|dolby|pt|por|portugal)\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function scoreStreamResolution(channel) {
  const name = String(channel?.name || '');
  const u = name.toUpperCase();
  let score = 0;

  if (isPortugueseChannelName(name)) score += 30;
  else if (isForeignPrefixedChannel(name)) score -= 40;

  if (/\b(4K|UHD|2160P?)\b|\d+UHD\b/.test(u)) score += 100;
  else if (/\b(FHD|FH|FULL\s*HD|1080P?)\b|\d+(?:FHD|FH)\b/.test(u)) score += 75;
  else if (/\b(HD|720P?)\b|\d+HD\b/.test(u)) score += 50;
  else if (/\b(SD|480P?)\b|\d+SD\b/.test(u)) score += 15;
  else score += 30;

  if (/\b(50FPS|60FPS|RAW)\b/.test(u)) score += 12;
  if (/\b(HEVC|H265|H\.265)\b/.test(u)) score += 5;
  if (/\b(BACKUP|BAK|LOW|LQ)\b/.test(u)) score -= 25;
  return score;
}

/**
 * Normaliza a identidade canónica de um canal para colapsar variantes de qualidade
 * (ex.: "SPORT TV 1", "SPORT TV 1 FH", "PT: Sport TV 1 4K", "SPORT.TV 1 FHD", "SportTV1 HD")
 * na mesma chave, mantendo canais realmente diferentes separados (ex.: "Sport TV 1" vs "TVI" vs "Sport TV +").
 */
export function canonicalChannelIdentityKey(channelOrName) {
  const raw =
    typeof channelOrName === 'string'
      ? channelOrName
      : channelOrName?._slotLabel || channelOrName?.name || '';
  if (!raw) return '';

  // Preservar "+" explícito em canais como "Sport TV +" antes de normalizar pontuação
  const preservedPlus = String(raw).replace(/(sport\s*\.?\s*tv|sporttv)\s*\+/gi, '$1 plus ');
  let s = normalizeText(preservedPlus);
  s = s.replace(/^(?:pt|por|portugal|uk|es|fr|it|de|br|us|eu|vip|raw|hevc|hq|uhd|fhd|fh|hd|sd)\s+/g, '');
  s = s.replace(/\b(\d+)(?:uhd|fhd|fh|hd|sd)\b/g, '$1');
  s = s.replace(
    /\b(?:4k|uhd|2160p?|fhd|fh|full hd|1080p?|hd|720p?|sd|480p?|hevc|h265|h 265|h264|h 264|50fps|60fps|25fps|30fps|fps|raw|vip|hq|lq|low|backup|bak|alt|opt|hdr10|hdr|dolby|pt|por|portugal)\b/g,
    ' '
  );
  s = s.replace(/\s+/g, ' ').trim();

  // Normalizar variantes de espaçamento e rebrandings do mesmo canal
  s = s.replace(/\bsport\s*tv\s*plus\b|\bsporttv\s*plus\b/g, 'sport tv plus');
  s = s.replace(/\bsport\s*tv\s*(\d+)\b|\bsporttv\s*(\d+)\b/g, (_, n1, n2) => `sport tv ${n1 || n2}`);
  s = s.replace(/\b(?:eleven\s*sports?|eleven|dazn)\s*(\d+)\b/g, 'dazn $1');
  s = s.replace(/\b(?:benfica\s*tv|btv)(?:\s*1)?\b/g, 'btv');
  s = s.replace(/\brtp\s*(\d+)\b/g, 'rtp $1');
  s = s.replace(/\bcanal\s*11\b/g, 'canal 11');
  s = s.replace(/\bsporting\s*tv\b/g, 'sporting tv');
  s = s.replace(/\bporto\s*canal\b/g, 'porto canal');

  return s.replace(/\s+/g, ' ').trim() || normalizeText(raw);
}

/**
 * Devolve o nome limpo do canal sem prefixos de país nem etiquetas de qualidade (4K/FHD/FH/HD/SD).
 */
export function formatCleanChannelDisplayName(channel) {
  if (!channel) return '';
  if (channel._slotLabel) return String(channel._slotLabel).trim();
  let label = String(channel.name || '').trim();
  if (!label) return '';
  label = label.replace(/^(?:PT|POR|PORTUGAL|UK|ES|FR|IT|DE|BR|US|EU|VIP|RAW|HEVC)\s*[:|\-]\s*/i, '');
  label = label.replace(/^(?:PT|POR|PORTUGAL)\s+/i, '');
  label = label.replace(/\bsport\s*\.\s*tv/gi, 'Sport TV');
  label = label.replace(/\bsporttv\s*(\d+|\+)/gi, 'Sport TV $1');
  label = label.replace(/\b(\d+)(?:UHD|FHD|FH|HD|SD)\b/gi, '$1');
  label = label.replace(
    /[\[(]?\b(?:4K|UHD|2160P?|FHD|FH|FULL\s*HD|1080P?|HD|720P?|SD|480P?|HEVC|H\.?265|H\.?264|50FPS|60FPS|25FPS|30FPS|RAW|VIP|HQ|LQ|LOW|BACKUP|BAK|HDR10?|DOLBY)\b[\])]?/gi,
    ' '
  );
  label = label.replace(/\(\s*\)|\[\s*\]/g, ' ');
  label = label.replace(/[\s|:_\-]+$/g, '').replace(/\s+/g, ' ').trim();
  return label || String(channel.name || '').trim();
}

/**
 * Agrupa fontes de um jogo por canal distinto, elegendo automaticamente
 * a stream de maior qualidade em cada canal (sem repetir o mesmo canal em qualidades diferentes).
 */
export function groupMatchSourcesByChannel(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const groups = [];
  const byKey = new Map();

  for (let i = 0; i < sources.length; i++) {
    const ch = sources[i];
    if (!ch) continue;
    const key = canonicalChannelIdentityKey(ch) || String(ch.id || i);
    let grp = byKey.get(key);
    if (!grp) {
      grp = {
        key,
        label: formatCleanChannelDisplayName(ch),
        best: ch,
        variants: []
      };
      byKey.set(key, grp);
      groups.push(grp);
    }
    if (!grp.variants.some((v) => v.id === ch.id)) {
      grp.variants.push(ch);
    }
  }

  for (let i = 0; i < groups.length; i++) {
    const grp = groups[i];
    grp.variants.sort((a, b) => scoreStreamResolution(b) - scoreStreamResolution(a));
    grp.best = grp.variants[0];
    grp.label = formatCleanChannelDisplayName(grp.best) || grp.label;
  }

  return groups;
}

function isPortugueseChannelName(name) {
  const raw = String(name || '').trim();
  if (/^(?:PT|POR|PORTUGAL)\b/i.test(raw)) return true;
  if (/\b(?:SPORT\s*\.?\s*TV|SPORTTV|BTV|BENFICA\s*TV|PORTO\s*CANAL|SPORTING\s*TV|CANAL\s*11|RTP\s*1|SIC|TVI)\b/i.test(raw)) {
    return !/^(?:BR|UK|US|FR|DE|ES|IT|AR|TR|PL|NL|RO|GR|RU)\b/i.test(raw);
  }
  return false;
}

function isForeignPrefixedChannel(name) {
  return /^(?:UK|US|FR|DE|ES|IT|BR|AR|TR|PL|NL|RO|GR|RU|BE|CH|AT|SE|NO|DK|FI|CA|AU|MX|LAT|IN|ZA)\s*[:|\-\s]/i.test(
    String(name || '').trim()
  );
}

function scoreChannelQuality(channel, favoritesSet) {
  let score = 0;
  if (favoritesSet?.has(channel.id)) score += 600;
  if (isPortugueseChannelName(channel.name)) score += 160;
  else if (isForeignPrefixedChannel(channel.name)) score -= 180;

  const u = String(channel.name || '').toUpperCase();
  if (/\b(4K|UHD|2160P?)\b/.test(u)) score += 45;
  else if (/\b(FHD|FH|FULL\s*HD|1080P?)\b|\d+(?:FHD|FH)\b/.test(u)) score += 35;
  else if (/\b(HD|720P?)\b/.test(u)) score += 22;
  else if (/\b(SD|480P?)\b/.test(u)) score += 8;
  else score += 15;

  if (/\b(50FPS|60FPS|RAW)\b/.test(u)) score += 10;
  if (/\b(HEVC|H265)\b/.test(u)) score += 4;
  if (/\b(BACKUP|BAK|LOW|PLUS|\+)\b/.test(u)) score -= 14;
  return score;
}

// Cache do índice de canais em memória (evita reconstrução em cada tick de 60 s)
let cachedIndexChannelsRef = null;
let cachedIndexFavSig = '';
let cachedChannelIndex = null;

function computeFavSignature(favoritesSet) {
  if (!favoritesSet || favoritesSet.size === 0) return '';
  return Array.from(favoritesSet).sort().join('|');
}

function getOrBuildChannelIndex(channels, favoritesSet) {
  const list = channels || [];
  const favSig = computeFavSignature(favoritesSet);
  if (cachedChannelIndex && cachedIndexChannelsRef === list && cachedIndexFavSig === favSig) {
    return cachedChannelIndex;
  }

  const byTvgKey = new Map();
  const byCleanName = new Map();
  const byCompactName = new Map();
  const normalizedList = [];
  const qualityScoreMap = new Map();

  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    const clean = cleanChannelBaseName(ch.name);
    const compact = clean.replace(/\s+/g, '');
    const score = scoreChannelQuality(ch, favoritesSet);

    qualityScoreMap.set(ch.id, score);
    normalizedList.push({ ch, clean, compact, score });

    if (ch.tvgKey) {
      const k = ch.tvgKey.toLowerCase();
      let arr = byTvgKey.get(k);
      if (!arr) {
        arr = [];
        byTvgKey.set(k, arr);
      }
      arr.push(ch);
    }

    if (clean.length >= 2) {
      let arr = byCleanName.get(clean);
      if (!arr) {
        arr = [];
        byCleanName.set(clean, arr);
      }
      arr.push(ch);
    }

    if (compact.length >= 3) {
      let arr = byCompactName.get(compact);
      if (!arr) {
        arr = [];
        byCompactName.set(compact, arr);
      }
      arr.push(ch);
    }
  }

  normalizedList.sort((a, b) => b.score - a.score);

  const sortByQuality = (arr) =>
    [...arr].sort((a, b) => (qualityScoreMap.get(b.id) || 0) - (qualityScoreMap.get(a.id) || 0));

  const tvgResolutionCache = new Map();
  const slotResultCache = new Map();

  const index = {
    getScore(channelId) {
      return qualityScoreMap.get(channelId) || 0;
    },

    resolveByTvgKey(tvgKey) {
      const key = String(tvgKey || '').toLowerCase();
      if (!key) return [];
      const cached = tvgResolutionCache.get(key);
      if (cached) return cached;

      const found = [];
      const seen = new Set();
      const addAll = (arr) => {
        if (!arr) return;
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (!seen.has(c.id)) {
            seen.add(c.id);
            found.push(c);
          }
        }
      };

      addAll(byTvgKey.get(key));

      const bareTvg = cleanChannelBaseName(key.replace(/\.[a-z]{2,4}$/i, '').replace(/[_.-]+/g, ' '));
      if (bareTvg.length >= 3) {
        addAll(byCleanName.get(bareTvg));
        addAll(byCompactName.get(bareTvg.replace(/\s+/g, '')));
      }

      const sorted = sortByQuality(found);
      tvgResolutionCache.set(key, sorted);
      return sorted;
    },

    findBestForCompiledSlot(compiledSlot) {
      if (slotResultCache.has(compiledSlot.label)) {
        return slotResultCache.get(compiledSlot.label);
      }

      let picked = null;
      const pats = compiledSlot.compiled;
      for (let i = 0; i < normalizedList.length; i++) {
        const entry = normalizedList[i];
        let matched = false;
        for (let j = 0; j < pats.length; j++) {
          const pat = pats[j];
          if (
            entry.clean === pat.phrase ||
            entry.compact === pat.compact ||
            (pat.rx && pat.rx.test(entry.clean))
          ) {
            if (pat.strictGeneric && /\b(noticias|mulher|radical|caras|internacional|k|ficcao|reality|cnn)\b/.test(entry.clean)) {
              continue;
            }
            matched = true;
            break;
          }
        }
        if (matched) {
          picked = entry.ch;
          break;
        }
      }

      slotResultCache.set(compiledSlot.label, picked);
      return picked;
    }
  };

  cachedIndexChannelsRef = list;
  cachedIndexFavSig = favSig;
  cachedChannelIndex = index;
  return index;
}

function textMentionsTeam(textNorm, teamName, fullName) {
  if (!textNorm) return false;
  const k = canonicalTeamKey(fullName || teamName);
  const catalogEntry = k ? TEAM_BY_ID.get(k) : null;
  if (catalogEntry?.matchRx) {
    if (catalogEntry.matchRx.test(textNorm)) return true;
  } else if (k && k.length >= 4 && hasWholePhrase(textNorm, k)) {
    return true;
  }

  if (teamName) {
    const n = normalizeText(teamName);
    if (n.length >= 4 && hasWholePhrase(textNorm, n)) return true;
  }
  return false;
}

/**
 * Pré-filtra e pré-normaliza o EPG UMA ÚNICA VEZ por execução (ordenado por startTs para pesquisa binária).
 */
function buildSortedEpgEntries(epgMap, channelIndex, shiftMs, minTime, maxTime) {
  if (!epgMap || epgMap.size === 0) return [];
  const entries = [];

  for (const [tvgKey, programs] of epgMap.entries()) {
    const resolvedChannels = channelIndex.resolveByTvgKey(tvgKey);
    if (resolvedChannels.length === 0) continue;
    const isSportsChannel = resolvedChannels.some((c) => SPORTS_CHANNEL_HINT_REGEX.test(c.name));

    for (let i = 0; i < programs.length; i++) {
      const prog = programs[i];
      const pStart = prog.startTs + shiftMs;
      const pEnd = prog.endTs + shiftMs;
      if (pEnd <= minTime || pStart > maxTime || pEnd <= pStart) continue;

      const rawTitle = prog.title || '';
      const rawDesc = prog.desc || '';
      const combinedRaw = rawDesc ? `${rawTitle} ${rawDesc}` : rawTitle;
      const titleNorm = normalizeText(rawTitle);
      const combinedNorm = rawDesc ? normalizeText(combinedRaw) : titleNorm;

      const isLiveMarked = LIVE_HINT_REGEX.test(combinedRaw);
      const isReplay = Boolean(REPLAY_EXCLUDE_RX && REPLAY_EXCLUDE_RX.test(titleNorm));
      const isNonFootball = Boolean(NON_FOOTBALL_RX && NON_FOOTBALL_RX.test(combinedNorm));

      entries.push({
        tvgKey,
        pStart,
        pEnd,
        rawTitle,
        rawDesc,
        icon: prog.icon || '',
        titleNorm,
        combinedNorm,
        isLiveMarked,
        isReplay,
        isNonFootball,
        isSportsChannel,
        resolvedChannels
      });
    }
  }

  entries.sort((a, b) => a.pStart - b.pStart);
  return entries;
}

function lowerBoundByStart(entries, targetTs) {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].pStart < targetTs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Nível 1: Pesquisa binária O(log P) no índice EPG pré-normalizado para confirmar o canal exato do jogo.
 */
function findExactEpgChannelsForEvent(ev, sortedEpg, channelIndex) {
  if (!sortedEpg || sortedEpg.length === 0 || !ev.startTs) return [];

  const minStart = ev.startTs - 30 * 60000;
  const maxStart = ev.startTs + 30 * 60000;
  const startIdx = lowerBoundByStart(sortedEpg, minStart);
  const candidates = [];

  for (let i = startIdx; i < sortedEpg.length; i++) {
    const item = sortedEpg[i];
    if (item.pStart > maxStart) break;
    if (item.isNonFootball || item.isReplay) continue;

    const hasHome = textMentionsTeam(item.combinedNorm, ev.homeName, ev.homeFull);
    const hasAway = textMentionsTeam(item.combinedNorm, ev.awayName, ev.awayFull);
    if (!hasHome && !hasAway) continue;

    const exactBoth = Boolean(hasHome && hasAway);
    const timeDeltaMin = Math.abs(item.pStart - ev.startTs) / 60000;
    if (!exactBoth) {
      if (!item.isSportsChannel || timeDeltaMin > 20) continue;
    }

    const matchConfidence = (exactBoth ? 200 : 80) + (item.isLiveMarked ? 30 : 0) - timeDeltaMin;
    const chs = item.resolvedChannels;
    for (let j = 0; j < chs.length; j++) {
      const ch = chs[j];
      const isNews = NEWS_TALK_CHANNEL_REGEX.test(ch.name || '');
      if (!exactBoth && isNews) continue;
      candidates.push({
        ch,
        exactBoth,
        isNews,
        isPt: isPortugueseChannelName(ch.name),
        rank: matchConfidence * 10 + channelIndex.getScore(ch.id)
      });
    }
  }

  if (candidates.length === 0) return [];

  let filtered = candidates;
  if (filtered.some((c) => c.exactBoth)) {
    filtered = filtered.filter((c) => c.exactBoth);
  }
  if (filtered.some((c) => !c.isNews)) {
    filtered = filtered.filter((c) => !c.isNews);
  }
  if (filtered.some((c) => c.isPt)) {
    filtered = filtered.filter((c) => c.isPt);
  }

  filtered.sort((a, b) => b.rank - a.rank);

  const unique = [];
  const seen = new Set();
  for (let i = 0; i < filtered.length; i++) {
    const ch = filtered[i].ch;
    if (!seen.has(ch.id)) {
      seen.add(ch.id);
      unique.push(ch);
    }
  }
  return unique;
}

/**
 * Nível 2: Fallback por direitos televisivos em Portugal (com cache de slots).
 */
function findRightsFallbackChannels(ev, league, channelIndex) {
  const slots = [];
  const homeKey = canonicalTeamKey(ev.homeFull || ev.homeName);

  if (league?.id === 'liga_portugal' && homeKey === 'benfica') {
    const bestBtv = channelIndex.findBestForCompiledSlot(COMPILED_BTV_SLOT);
    if (bestBtv) {
      return [{ ...bestBtv, _slotLabel: COMPILED_BTV_SLOT.label }];
    }
  }

  if (league?._compiledSlots) {
    slots.push(...league._compiledSlots);
  } else {
    slots.push(...DEFAULT_FALLBACK_SLOTS);
  }

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const best = channelIndex.findBestForCompiledSlot(slot);
    if (best) {
      return [{ ...best, _slotLabel: slot.label }];
    }
  }

  return [];
}

export function formatMatchCountdown(startTs, endTs, nowTs = Date.now()) {
  if (nowTs >= startTs && nowTs < endTs) {
    const elapsedMin = Math.max(1, Math.floor((nowTs - startTs) / 60000));
    const remainMin = Math.max(1, Math.ceil((endTs - nowTs) / 60000));
    return {
      isLive: true,
      label: `${elapsedMin} min`,
      sub: `Faltam ~${remainMin} min`,
      progressPct: Math.max(2, Math.min(100, Math.round(((nowTs - startTs) / Math.max(1, endTs - startTs)) * 100)))
    };
  }

  if (nowTs >= endTs) {
    return {
      isLive: false,
      label: 'Terminado',
      sub: 'Final',
      progressPct: 100
    };
  }

  const diffMin = Math.max(1, Math.round((startTs - nowTs) / 60000));
  let countdown = '';
  if (diffMin < 60) {
    countdown = `Começa em ${diffMin} min`;
  } else {
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    countdown = h < 24 ? (m > 0 ? `Em ${h}h ${m}m` : `Em ${h}h`) : `Em ${Math.floor(h / 24)} dia(s)`;
  }

  const dStart = new Date(startTs);
  const dNow = new Date(nowTs);
  const hhmm = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
  const isToday =
    dStart.getDate() === dNow.getDate() &&
    dStart.getMonth() === dNow.getMonth() &&
    dStart.getFullYear() === dNow.getFullYear();

  const tomorrow = new Date(dNow);
  tomorrow.setDate(dNow.getDate() + 1);
  const isTomorrow =
    dStart.getDate() === tomorrow.getDate() &&
    dStart.getMonth() === tomorrow.getMonth() &&
    dStart.getFullYear() === tomorrow.getFullYear();

  const dayPrefix = isToday
    ? 'Hoje'
    : isTomorrow
    ? 'Amanhã'
    : dStart.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit' });

  return {
    isLive: false,
    label: `${dayPrefix} · ${hhmm}`,
    sub: countdown,
    progressPct: 0
  };
}

/**
 * Constrói a lista final de jogos REAIS (da ESPN) filtrados pelas preferências do utilizador
 * e ligados automaticamente aos canais da sua lista IPTV (Nível 1: EPG -> Nível 2: Direitos PT).
 */
export function buildMatchesFromEspn({
  espnEvents,
  epgMap,
  channels,
  favoritesSet,
  sportsPrefs,
  shiftHours = 0,
  nowTs = Date.now()
}) {
  const prefs = sportsPrefs || getDefaultSportsPrefs();
  const selectedLeagueIds = new Set(prefs.leagues || []);
  const selectedTeams = (prefs.teams || []).map((id) => TEAM_BY_ID.get(id)).filter(Boolean);
  const customTerms = (prefs.customTerms || []).map((t) => String(t || '').trim()).filter(Boolean);

  if (selectedLeagueIds.size === 0 && selectedTeams.length === 0 && customTerms.length === 0) {
    return [];
  }

  const channelIndex = getOrBuildChannelIndex(channels || [], favoritesSet);
  const shiftMs = (Number(shiftHours) || 0) * 3600000;
  const maxHorizon = nowTs + 10 * 24 * 3600 * 1000;

  // Pré-indexação única do EPG para todo o lote de jogos (evita O(E * P))
  const sortedEpg = buildSortedEpgEntries(epgMap, channelIndex, shiftMs, nowTs - 2 * 3600000, maxHorizon);

  const results = [];
  const seenEventIds = new Set();

  // 1. Jogos oficiais de Futebol (ESPN)
  const eventsList = espnEvents || [];
  for (let i = 0; i < eventsList.length; i++) {
    const ev = eventsList[i];
    if (!ev || seenEventIds.has(ev.id)) continue;

    const estimatedEnd = ev.startTs + 115 * 60000;
    if (ev.startTs < nowTs - 36 * 3600 * 1000) continue;
    if (ev.startTs > maxHorizon) continue;

    const league = getLeagueByEspnSlug(ev.leagueSlug);
    const leagueId = league?.id || ev.leagueSlug;
    const leagueMatched = selectedLeagueIds.has(leagueId);

    const matchedTeams = [];
    for (let j = 0; j < selectedTeams.length; j++) {
      const team = selectedTeams[j];
      if (
        teamsLookEqual(team.name, ev.homeFull) ||
        teamsLookEqual(team.name, ev.homeName) ||
        teamsLookEqual(team.name, ev.awayFull) ||
        teamsLookEqual(team.name, ev.awayName)
      ) {
        matchedTeams.push(team.name);
      }
    }

    let matchedCustom = [];
    if (customTerms.length > 0) {
      const combinedEventNorm = normalizeText(`${ev.homeFull} ${ev.awayFull} ${league?.name || ev.leagueName || ''}`);
      matchedCustom = customTerms.filter((term) => hasWholePhrase(combinedEventNorm, term));
    }

    if (!leagueMatched && matchedTeams.length === 0 && matchedCustom.length === 0) {
      continue;
    }

    seenEventIds.add(ev.id);

    let sources = findExactEpgChannelsForEvent(ev, sortedEpg, channelIndex);
    let matchMode = 'epg';

    if (sources.length === 0) {
      sources = findRightsFallbackChannels(ev, league, channelIndex);
      matchMode = sources.length > 0 ? 'rights' : 'none';
    }

    const channelOptions = groupMatchSourcesByChannel(sources);
    const orderedSources = [];
    const seenSrcIds = new Set();
    for (let c = 0; c < channelOptions.length; c++) {
      const best = channelOptions[c].best;
      if (best && !seenSrcIds.has(best.id)) {
        seenSrcIds.add(best.id);
        orderedSources.push(best);
      }
    }
    for (let c = 0; c < channelOptions.length; c++) {
      const vars = channelOptions[c].variants || [];
      for (let v = 0; v < vars.length; v++) {
        if (vars[v] && !seenSrcIds.has(vars[v].id)) {
          seenSrcIds.add(vars[v].id);
          orderedSources.push(vars[v]);
        }
      }
    }

    const isNow = ev.state === 'in';
    const isFinished = ev.state === 'post' || ev.completed;

    results.push({
      id: ev.id,
      title: `${ev.homeName} x ${ev.awayName}`,
      desc: '',
      homeTeam: ev.homeName,
      awayTeam: ev.awayName,
      leagueId,
      leagueSlug: ev.leagueSlug || '',
      leagueName: league?.name || ev.leagueName || 'Futebol',
      leagueLogo: ev.leagueLogo || '',
      venueName: ev.venueName || '',
      venueCity: ev.venueCity || '',
      homeRedCards: ev.homeRedCards || 0,
      awayRedCards: ev.awayRedCards || 0,
      homeRecord: ev.homeRecord || '',
      awayRecord: ev.awayRecord || '',
      startTs: ev.startTs,
      endTs: estimatedEnd,
      isNow,
      isFinished,
      matchMode,
      matchedTeams,
      matchedLeagues: [league?.name || ev.leagueName || 'Futebol'],
      matchedCustom,
      hasTeamMatch: matchedTeams.length > 0 || matchedCustom.length > 0,
      sources: orderedSources,
      channelOptions,
      artwork: {
        homeName: ev.homeName,
        awayName: ev.awayName,
        homeBadge: ev.homeLogo || '',
        awayBadge: ev.awayLogo || '',
        homeColor: ev.homeColor || '#2563EB',
        awayColor: ev.awayColor || '#38BDF8',
        epgIcon: '',
        liveScore: ev.liveScore || null
      }
    });
  }

  // 2. Termos livres fora do futebol (ex.: Formula 1, MotoGP) usando o sortedEpg já normalizado
  if (customTerms.length > 0 && sortedEpg.length > 0) {
    const customHorizon = nowTs + 48 * 3600 * 1000;
    const seenCustom = new Set();

    for (let i = 0; i < sortedEpg.length; i++) {
      const item = sortedEpg[i];
      if (item.pStart > customHorizon) break;
      if (item.pEnd <= nowTs || item.isReplay) continue;

      const hits = customTerms.filter((term) => hasWholePhrase(item.combinedNorm, term));
      if (hits.length === 0) continue;

      const alreadyInEspn = results.some(
        (r) =>
          Math.abs(r.startTs - item.pStart) < 2 * 3600000 &&
          (textMentionsTeam(item.combinedNorm, r.homeTeam, r.homeTeam) ||
            textMentionsTeam(item.combinedNorm, r.awayTeam, r.awayTeam))
      );
      if (alreadyInEspn) continue;

      const cKey = `${Math.round(item.pStart / (30 * 60000))}::${item.titleNorm.slice(0, 42)}`;
      if (seenCustom.has(cKey)) continue;
      seenCustom.add(cKey);

      const isNow = nowTs >= item.pStart && nowTs < item.pEnd;
      results.push({
        id: `custom:${item.tvgKey}:${item.pStart}`,
        title: item.rawTitle,
        desc: item.rawDesc,
        homeTeam: '',
        awayTeam: '',
        leagueId: 'custom',
        leagueName: hits[0],
        startTs: item.pStart,
        endTs: item.pEnd,
        isNow,
        isFinished: false,
        matchMode: 'epg',
        matchedTeams: [],
        matchedLeagues: [],
        matchedCustom: hits,
        hasTeamMatch: true,
        sources: item.resolvedChannels.slice(0, 8),
        channelOptions: groupMatchSourcesByChannel(item.resolvedChannels.slice(0, 8)),
        artwork: {
          homeName: '',
          awayName: '',
          homeBadge: '',
          awayBadge: '',
          homeColor: '#2563EB',
          awayColor: '#38BDF8',
          epgIcon: item.icon,
          liveScore: null
        }
      });
    }
  }

  results.sort((a, b) => {
    const rankA = a.isNow ? 0 : a.isFinished ? 2 : 1;
    const rankB = b.isNow ? 0 : b.isFinished ? 2 : 1;
    if (rankA !== rankB) return rankA - rankB;
    if (a.isNow && b.isNow && a.hasTeamMatch !== b.hasTeamMatch) {
      return a.hasTeamMatch ? -1 : 1;
    }
    if (a.startTs !== b.startTs) return a.startTs - b.startTs;
    if (a.hasTeamMatch !== b.hasTeamMatch) return a.hasTeamMatch ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return results;
}

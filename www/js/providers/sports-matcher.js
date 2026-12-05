/**
 * Motor Inteligente de Futebol & EPG (VORTA)
 * - Dicionário de ligas e clubes (Portugal + Europa + Seleções + termos livres)
 * - Filtra repetições/resumos e prioriza transmissões em direto
 * - Mapeia canais em 2 níveis (tvgKey exato + nome limpo) com ranking de qualidade (Fav > 4K > FHD > HD)
 */

export const LEAGUE_CATALOG = [
  {
    id: 'liga_portugal',
    name: 'Liga Portugal',
    aliases: ['liga portugal', 'liga betclic', 'primeira liga', 'liga portugal betclic', 'liga bwin', 'campeonato portugues']
  },
  {
    id: 'taca_portugal',
    name: 'Taça de Portugal',
    aliases: ['taca de portugal', 'taca portugal', 'taca de portugal placard']
  },
  {
    id: 'taca_liga',
    name: 'Taça da Liga',
    aliases: ['taca da liga', 'allianz cup']
  },
  {
    id: 'champions',
    name: 'Champions League',
    aliases: ['champions league', 'liga dos campeoes', 'uefa champions', 'ucl']
  },
  {
    id: 'europa_league',
    name: 'Liga Europa',
    aliases: ['liga europa', 'europa league', 'uefa europa']
  },
  {
    id: 'conference_league',
    name: 'Conference League',
    aliases: ['conference league', 'liga conferencia', 'uefa conference']
  },
  {
    id: 'premier_league',
    name: 'Premier League',
    aliases: ['premier league', 'liga inglesa', 'campeonato ingles']
  },
  {
    id: 'la_liga',
    name: 'La Liga',
    aliases: ['la liga', 'laliga', 'liga espanhola', 'campeonato espanhol']
  },
  {
    id: 'serie_a',
    name: 'Serie A',
    aliases: ['serie a', 'liga italiana', 'calcio']
  },
  {
    id: 'bundesliga',
    name: 'Bundesliga',
    aliases: ['bundesliga', 'liga alema']
  },
  {
    id: 'ligue_1',
    name: 'Ligue 1',
    aliases: ['ligue 1', 'liga francesa']
  },
  {
    id: 'selecoes',
    name: 'Seleções',
    aliases: ['selecao portuguesa', 'liga das nacoes', 'nations league', 'euro 202', 'mundial 202', 'qualificacao mundial', 'qualificacao euro']
  }
];

export const TEAM_CATALOG = [
  // Portugal
  { id: 'sporting', name: 'Sporting CP', group: 'Portugal', aliases: ['sporting cp', 'sporting lisboa', 'sporting clube de portugal', 'sporting', 'scp'] },
  { id: 'benfica', name: 'SL Benfica', group: 'Portugal', aliases: ['sl benfica', 'benfica', 'slb'] },
  { id: 'porto', name: 'FC Porto', group: 'Portugal', aliases: ['fc porto', 'porto', 'fcp'] },
  { id: 'braga', name: 'SC Braga', group: 'Portugal', aliases: ['sc braga', 'sporting de braga', 'sp braga', 'braga'] },
  { id: 'vitoria_sc', name: 'Vitória SC', group: 'Portugal', aliases: ['vitoria sc', 'vitoria de guimaraes', 'vitoria guimaraes', 'vit guimaraes'] },
  { id: 'famalicao', name: 'FC Famalicão', group: 'Portugal', aliases: ['fc famalicao', 'famalicao'] },
  { id: 'boavista', name: 'Boavista', group: 'Portugal', aliases: ['boavista fc', 'boavista'] },
  { id: 'rio_ave', name: 'Rio Ave', group: 'Portugal', aliases: ['rio ave fc', 'rio ave'] },
  { id: 'gil_vicente', name: 'Gil Vicente', group: 'Portugal', aliases: ['gil vicente fc', 'gil vicente'] },
  { id: 'estoril', name: 'Estoril Praia', group: 'Portugal', aliases: ['estoril praia', 'estoril'] },
  { id: 'moreirense', name: 'Moreirense', group: 'Portugal', aliases: ['moreirense fc', 'moreirense'] },
  { id: 'santa_clara', name: 'Santa Clara', group: 'Portugal', aliases: ['cd santa clara', 'santa clara'] },
  { id: 'portugal', name: 'Seleção Portugal', group: 'Portugal', aliases: ['selecao de portugal', 'portugal x', 'x portugal', 'portugal vs', 'vs portugal', 'portugal -', '- portugal'] },

  // Europa
  { id: 'real_madrid', name: 'Real Madrid', group: 'Europa', aliases: ['real madrid'] },
  { id: 'barcelona', name: 'FC Barcelona', group: 'Europa', aliases: ['fc barcelona', 'barcelona', 'barca'] },
  { id: 'atletico', name: 'Atlético Madrid', group: 'Europa', aliases: ['atletico de madrid', 'atletico madrid', 'atl madrid'] },
  { id: 'man_city', name: 'Manchester City', group: 'Europa', aliases: ['manchester city', 'man city'] },
  { id: 'arsenal', name: 'Arsenal', group: 'Europa', aliases: ['arsenal fc', 'arsenal'] },
  { id: 'liverpool', name: 'Liverpool', group: 'Europa', aliases: ['liverpool fc', 'liverpool'] },
  { id: 'man_utd', name: 'Manchester Utd', group: 'Europa', aliases: ['manchester united', 'man united', 'man utd'] },
  { id: 'chelsea', name: 'Chelsea', group: 'Europa', aliases: ['chelsea fc', 'chelsea'] },
  { id: 'tottenham', name: 'Tottenham', group: 'Europa', aliases: ['tottenham hotspur', 'tottenham', 'spurs'] },
  { id: 'bayern', name: 'Bayern Munique', group: 'Europa', aliases: ['bayern munique', 'bayern munich', 'fc bayern', 'bayern'] },
  { id: 'dortmund', name: 'B. Dortmund', group: 'Europa', aliases: ['borussia dortmund', 'dortmund', 'bvb'] },
  { id: 'psg', name: 'PSG', group: 'Europa', aliases: ['paris saint-germain', 'paris saint germain', 'paris sg', 'psg'] },
  { id: 'inter', name: 'Inter Milão', group: 'Europa', aliases: ['inter milao', 'inter milan', 'inter de milao', 'fc internazionale'] },
  { id: 'milan', name: 'AC Milan', group: 'Europa', aliases: ['ac milan', 'milan'] },
  { id: 'juventus', name: 'Juventus', group: 'Europa', aliases: ['juventus', 'juve'] },
  { id: 'napoli', name: 'Napoli', group: 'Europa', aliases: ['ssc napoli', 'napoli', 'napoles'] }
];

const REPLAY_EXCLUDE_TERMS = [
  'resumo',
  'resumos',
  'compacto',
  'repeticao',
  'replay',
  'melhores momentos',
  'highlights',
  'magazine',
  'documentario',
  'historia do',
  'classicos',
  'memorias',
  'retro',
  'flashback',
  'antevisao',
  'pos-jogo',
  'pos jogo',
  'debate',
  'tertulia',
  'estudo',
  'jornada em revista',
  'noticiario',
  'noticias'
];

const LIVE_HINT_REGEX = /(?:\(direto\)|direto|ao vivo|\(live\)|live|em direto)/i;
const MATCH_SEPARATOR_REGEX = /(?:\s+vs\.?\s+|\s+x\s+|\s+-\s+)/i;

export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholePhrase(haystackNorm, alias) {
  const needle = normalizeText(alias);
  if (!needle) return false;
  const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(needle)}(?:$|[^a-z0-9])`, 'i');
  return rx.test(haystackNorm);
}

export function getDefaultSportsPrefs() {
  return {
    leagues: ['liga_portugal', 'champions'],
    teams: [],
    customTerms: []
  };
}

export function getSportsPrefs(profile) {
  const saved = profile?.preferences?.sports;
  if (!saved) return getDefaultSportsPrefs();
  return {
    leagues: Array.isArray(saved.leagues) ? saved.leagues : [],
    teams: Array.isArray(saved.teams) ? saved.teams : [],
    customTerms: Array.isArray(saved.customTerms) ? saved.customTerms : []
  };
}

/**
 * Normaliza o nome de um canal IPTV removendo prefixos de país e etiquetas de qualidade
 * para mapear várias fontes (4K, FHD, HD, SD) do mesmo canal.
 */
export function cleanChannelBaseName(name) {
  let s = normalizeText(name);
  s = s.replace(/^(pt|uk|es|fr|it|de|br|us|eu|vip|raw|hevc)\s+/g, '');
  s = s.replace(/\b(4k|uhd|fhd|full hd|hd|sd|hevc|h265|h264|50fps|60fps|raw|vip|backup|bak|pt|por|portugal|tv)\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function extractQualityBadge(channelName) {
  const u = String(channelName || '').toUpperCase();
  if (/\b(4K|UHD|2160P?)\b/.test(u)) return '4K';
  if (/\b(FHD|1080P?)\b/.test(u)) return 'FHD';
  if (/\b(HD|720P?)\b/.test(u)) return 'HD';
  if (/\b(SD|480P?)\b/.test(u)) return 'SD';
  return 'STD';
}

function scoreChannelQuality(channel, favoritesSet) {
  let score = 0;
  if (favoritesSet?.has(channel.id)) score += 500;
  const u = String(channel.name || '').toUpperCase();
  if (/\b(4K|UHD|2160P?)\b/.test(u)) score += 45;
  else if (/\b(FHD|1080P?)\b/.test(u)) score += 35;
  else if (/\b(HD|720P?)\b/.test(u)) score += 22;
  else if (/\b(SD|480P?)\b/.test(u)) score += 8;
  else score += 15;

  if (/\b(50FPS|60FPS|RAW)\b/.test(u)) score += 10;
  if (/\b(HEVC|H265)\b/.test(u)) score += 4;
  if (/\b(BACKUP|BAK|LOW)\b/.test(u)) score -= 12;
  return score;
}

function buildChannelResolver(channels, favoritesSet) {
  const byTvgKey = new Map();
  const byCleanName = new Map();

  for (const ch of channels || []) {
    if (ch.tvgKey) {
      const k = ch.tvgKey.toLowerCase();
      let arr = byTvgKey.get(k);
      if (!arr) {
        arr = [];
        byTvgKey.set(k, arr);
      }
      arr.push(ch);
    }

    const clean = cleanChannelBaseName(ch.name);
    if (clean.length >= 3) {
      let arr = byCleanName.get(clean);
      if (!arr) {
        arr = [];
        byCleanName.set(clean, arr);
      }
      arr.push(ch);
    }
  }

  const sortByQuality = (list) =>
    [...list].sort((a, b) => scoreChannelQuality(b, favoritesSet) - scoreChannelQuality(a, favoritesSet));

  return {
    resolve(tvgKey) {
      const key = String(tvgKey || '').toLowerCase();
      const found = [];
      const seen = new Set();

      const addAll = (arr) => {
        if (!arr) return;
        for (const c of arr) {
          if (!seen.has(c.id)) {
            seen.add(c.id);
            found.push(c);
          }
        }
      };

      // 1. Match exato por tvg-id
      addAll(byTvgKey.get(key));

      // 2. Fallback por nome limpo (extraído do tvg-id sem domínio ex.: "sporttv1.pt" -> "sporttv1")
      const bareTvg = cleanChannelBaseName(key.replace(/\.[a-z]{2,4}$/i, '').replace(/[_.-]+/g, ' '));
      if (bareTvg.length >= 3) {
        addAll(byCleanName.get(bareTvg));
        // Também tenta juntar/separar dígitos finais (ex.: "sport tv 1" <-> "sporttv 1")
        const compactTvg = bareTvg.replace(/\s+/g, '');
        for (const [cleanName, list] of byCleanName.entries()) {
          if (cleanName.replace(/\s+/g, '') === compactTvg) {
            addAll(list);
          }
        }
      }

      return sortByQuality(found);
    }
  };
}

export function formatMatchCountdown(startTs, endTs, nowTs = Date.now()) {
  if (nowTs >= startTs && nowTs < endTs) {
    const elapsedMin = Math.max(1, Math.floor((nowTs - startTs) / 60000));
    const remainMin = Math.max(1, Math.ceil((endTs - nowTs) / 60000));
    return {
      isLive: true,
      label: `${elapsedMin} min decorridos`,
      sub: `Faltam ${remainMin} min`,
      progressPct: Math.max(2, Math.min(100, Math.round(((nowTs - startTs) / Math.max(1, endTs - startTs)) * 100)))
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

  const dayPrefix = isToday ? 'Hoje' : isTomorrow ? 'Amanhã' : dStart.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit' });

  return {
    isLive: false,
    label: `${dayPrefix} · ${hhmm}`,
    sub: countdown,
    progressPct: 0
  };
}

export function matchGamesFromEpg({
  epgMap,
  channels,
  favoritesSet,
  sportsPrefs,
  shiftHours = 0,
  nowTs = Date.now()
}) {
  if (!epgMap || epgMap.size === 0 || !channels || channels.length === 0) {
    return [];
  }

  const prefs = sportsPrefs || getDefaultSportsPrefs();
  const selectedLeagues = LEAGUE_CATALOG.filter((l) => prefs.leagues.includes(l.id));
  const selectedTeams = TEAM_CATALOG.filter((t) => prefs.teams.includes(t.id));
  const customTerms = (prefs.customTerms || []).map((t) => String(t || '').trim()).filter(Boolean);

  if (selectedLeagues.length === 0 && selectedTeams.length === 0 && customTerms.length === 0) {
    return [];
  }

  const resolver = buildChannelResolver(channels, favoritesSet);
  const shiftMs = (Number(shiftHours) || 0) * 3600000;
  const maxHorizon = nowTs + 48 * 3600 * 1000;
  const dedupMap = new Map();

  for (const [tvgKey, programs] of epgMap.entries()) {
    const matchedChannels = resolver.resolve(tvgKey);
    if (matchedChannels.length === 0) continue;

    for (const prog of programs) {
      const startTs = prog.startTs + shiftMs;
      const endTs = prog.endTs + shiftMs;

      // Apenas a dar agora ou nas próximas 48h
      if (endTs <= nowTs || startTs > maxHorizon) continue;

      const rawTitle = prog.title || '';
      const rawDesc = prog.desc || '';
      const rawCat = prog.category || '';
      const combinedRaw = `${rawTitle} ${rawDesc} ${rawCat}`;
      const combinedNorm = normalizeText(combinedRaw);
      const titleNorm = normalizeText(rawTitle);

      // Filtrar resumos, repetições e debates (a menos que indique explicitamente Direto/Live)
      const isLiveMarked = LIVE_HINT_REGEX.test(combinedRaw);
      const isReplay = !isLiveMarked && REPLAY_EXCLUDE_TERMS.some((term) => hasWholePhrase(titleNorm, term));
      if (isReplay) continue;

      // Verificar correspondência com Equipas, Ligas ou Termos personalizados
      const matchedTeams = [];
      for (const team of selectedTeams) {
        if (team.aliases.some((alias) => hasWholePhrase(combinedNorm, alias))) {
          matchedTeams.push(team.name);
        }
      }

      const matchedLeagues = [];
      for (const league of selectedLeagues) {
        if (league.aliases.some((alias) => hasWholePhrase(combinedNorm, alias))) {
          matchedLeagues.push(league.name);
        }
      }

      const matchedCustom = [];
      for (const term of customTerms) {
        if (hasWholePhrase(combinedNorm, term)) {
          matchedCustom.push(term);
        }
      }

      if (matchedTeams.length === 0 && matchedLeagues.length === 0 && matchedCustom.length === 0) {
        continue;
      }

      // Em matches só de liga (sem equipa específica), exigir duração típica de jogo (>= 50 min) ou separador "x / vs / -" ou "(Direto)"
      const durationMin = (endTs - startTs) / 60000;
      if (matchedTeams.length === 0 && matchedCustom.length === 0) {
        const looksLikeMatch = isLiveMarked || MATCH_SEPARATOR_REGEX.test(rawTitle) || MATCH_SEPARATOR_REGEX.test(rawDesc);
        if (!looksLikeMatch && durationMin < 55) continue;
      }

      // Deduplicar o mesmo jogo que aparece em vários feeds (ex.: Sport TV 1 HD + Sport TV 1 4K)
      const cleanTitleKey = titleNorm.replace(/\b(direto|live|ao vivo|fhd|hd|4k|uhd)\b/g, '').replace(/\s+/g, ' ').trim();
      const bucketStart = Math.round(startTs / (15 * 60000));
      const dedupKey = `${bucketStart}::${cleanTitleKey.slice(0, 48)}`;

      const existing = dedupMap.get(dedupKey);
      if (existing) {
        // Mesclar canais alternativos preservando ordem de qualidade
        const seenIds = new Set(existing.sources.map((c) => c.id));
        for (const ch of matchedChannels) {
          if (!seenIds.has(ch.id)) {
            seenIds.add(ch.id);
            existing.sources.push(ch);
          }
        }
        existing.sources.sort((a, b) => scoreChannelQuality(b, favoritesSet) - scoreChannelQuality(a, favoritesSet));
        if (isLiveMarked) existing.isLiveMarked = true;
        continue;
      }

      const isNow = nowTs >= startTs && nowTs < endTs;
      dedupMap.set(dedupKey, {
        id: `${tvgKey}:${startTs}`,
        title: rawTitle.replace(/\s*\((?:direto|live|ao vivo)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim(),
        desc: rawDesc,
        startTs,
        endTs,
        isNow,
        isLiveMarked,
        matchedTeams,
        matchedLeagues,
        matchedCustom,
        hasTeamMatch: matchedTeams.length > 0 || matchedCustom.length > 0,
        sources: [...matchedChannels]
      });
    }
  }

  const results = Array.from(dedupMap.values());
  results.sort((a, b) => {
    // 1. Jogos a dar agora primeiro
    if (a.isNow !== b.isNow) return a.isNow ? -1 : 1;
    // 2. Entre jogos a dar agora, equipas preferidas primeiro
    if (a.isNow && b.isNow && a.hasTeamMatch !== b.hasTeamMatch) {
      return a.hasTeamMatch ? -1 : 1;
    }
    // 3. Ordem cronológica por hora de início
    if (a.startTs !== b.startTs) return a.startTs - b.startTs;
    // 4. Desempate por prioridade de equipa
    if (a.hasTeamMatch !== b.hasTeamMatch) return a.hasTeamMatch ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return results;
}

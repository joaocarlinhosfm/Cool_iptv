/**
 * Motor de Ligas, Equipas e Mapeamento de Canais IPTV (VORTA v1.5 — Alta Performance)
 * Otimizações:
 *  - Regexes pré-compilados no arranque (zero new RegExp em loops)
 *  - Memoização de canonicalTeamKey()
 *  - Cache em memória do channelIndex (reconstruído apenas quando canais/favoritos mudam)
 *  - Pré-indexação do EPG com pesquisa binária por janela horária (O(log P) por jogo)
 */

export const LEAGUE_CATALOG = [
  {
    id: 'liga_portugal',
    name: 'Liga Portugal',
    espnSlugs: ['por.1'],
    aliases: ['liga portugal', 'liga betclic', 'primeira liga', 'liga portugal betclic', 'liga bwin'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1', 'sport.tv1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2', 'sport.tv2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3', 'sport.tv3'] },
      { label: 'Sport TV 4', patterns: ['sport tv 4', 'sporttv 4', 'sporttv4', 'sport.tv 4', 'sport.tv4'] },
      { label: 'Sport TV 5', patterns: ['sport tv 5', 'sporttv 5', 'sporttv5', 'sport.tv 5', 'sport.tv5'] }
    ]
  },
  {
    id: 'taca_portugal',
    name: 'Taça de Portugal',
    espnSlugs: ['por.taca.portugal'],
    aliases: ['taca de portugal', 'taca portugal', 'taca de portugal placard'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'RTP 1', patterns: ['rtp 1', 'rtp1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'TVI', patterns: ['tvi'] },
      { label: 'Canal 11', patterns: ['canal 11', 'canal11'] }
    ]
  },
  {
    id: 'taca_liga',
    name: 'Taça da Liga',
    espnSlugs: ['por.taca.liga'],
    aliases: ['taca da liga', 'allianz cup'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'SIC', patterns: ['sic'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'TVI', patterns: ['tvi'] }
    ]
  },
  {
    id: 'champions',
    name: 'Champions League',
    espnSlugs: ['uefa.champions'],
    aliases: ['champions league', 'liga dos campeoes', 'uefa champions', 'ucl'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] },
      { label: 'DAZN 3', patterns: ['dazn 3', 'dazn3', 'eleven 3', 'eleven sports 3'] },
      { label: 'DAZN 4', patterns: ['dazn 4', 'dazn4', 'eleven 4', 'eleven sports 4'] },
      { label: 'Sport TV 5', patterns: ['sport tv 5', 'sporttv 5', 'sporttv5', 'sport.tv 5'] },
      { label: 'DAZN 5', patterns: ['dazn 5', 'dazn5', 'eleven 5', 'eleven sports 5'] }
    ]
  },
  {
    id: 'europa_league',
    name: 'Liga Europa',
    espnSlugs: ['uefa.europa'],
    aliases: ['liga europa', 'europa league', 'uefa europa'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] },
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] }
    ]
  },
  {
    id: 'conference_league',
    name: 'Conference League',
    espnSlugs: ['uefa.europa.conf'],
    aliases: ['conference league', 'liga conferencia', 'uefa conference'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] },
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] }
    ]
  },
  {
    id: 'premier_league',
    name: 'Premier League',
    espnSlugs: ['eng.1'],
    aliases: ['premier league', 'liga inglesa', 'campeonato ingles'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] },
      { label: 'DAZN 3', patterns: ['dazn 3', 'dazn3', 'eleven 3', 'eleven sports 3'] },
      { label: 'DAZN 4', patterns: ['dazn 4', 'dazn4', 'eleven 4', 'eleven sports 4'] },
      { label: 'DAZN 5', patterns: ['dazn 5', 'dazn5', 'eleven 5', 'eleven sports 5'] }
    ]
  },
  {
    id: 'la_liga',
    name: 'La Liga',
    espnSlugs: ['esp.1'],
    aliases: ['la liga', 'laliga', 'liga espanhola', 'campeonato espanhol'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] },
      { label: 'DAZN 3', patterns: ['dazn 3', 'dazn3', 'eleven 3', 'eleven sports 3'] },
      { label: 'DAZN 4', patterns: ['dazn 4', 'dazn4', 'eleven 4', 'eleven sports 4'] }
    ]
  },
  {
    id: 'serie_a',
    name: 'Serie A',
    espnSlugs: ['ita.1'],
    aliases: ['serie a', 'liga italiana', 'calcio'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] },
      { label: 'Sport TV 4', patterns: ['sport tv 4', 'sporttv 4', 'sporttv4', 'sport.tv 4'] }
    ]
  },
  {
    id: 'bundesliga',
    name: 'Bundesliga',
    espnSlugs: ['ger.1'],
    aliases: ['bundesliga', 'liga alema'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] },
      { label: 'DAZN 3', patterns: ['dazn 3', 'dazn3', 'eleven 3', 'eleven sports 3'] },
      { label: 'DAZN 4', patterns: ['dazn 4', 'dazn4', 'eleven 4', 'eleven sports 4'] }
    ]
  },
  {
    id: 'ligue_1',
    name: 'Ligue 1',
    espnSlugs: ['fra.1'],
    aliases: ['ligue 1', 'liga francesa'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'selecoes',
    name: 'Seleções',
    espnSlugs: ['uefa.nations', 'fifa.worldq.uefa', 'fifa.friendly', 'uefa.euro', 'fifa.world'],
    aliases: ['selecao portuguesa', 'liga das nacoes', 'nations league', 'euro', 'mundial'],
    rightsChannels: [
      { label: 'RTP 1', patterns: ['rtp 1', 'rtp1'] },
      { label: 'TVI', patterns: ['tvi'] },
      { label: 'SIC', patterns: ['sic'] },
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Canal 11', patterns: ['canal 11', 'canal11'] }
    ]
  }
];

const BTV_RIGHTS_SLOT = {
  label: 'BTV',
  patterns: ['btv 1', 'btv1', 'benfica tv 1', 'benfica tv', 'btv']
};

const PT_CLUB_LEAGUES = ['liga_portugal', 'taca_portugal', 'taca_liga', 'champions', 'europa_league', 'conference_league'];
const EN_CLUB_LEAGUES = ['premier_league', 'champions', 'europa_league', 'conference_league'];
const ES_CLUB_LEAGUES = ['la_liga', 'champions', 'europa_league', 'conference_league'];
const IT_CLUB_LEAGUES = ['serie_a', 'champions', 'europa_league', 'conference_league'];
const DE_CLUB_LEAGUES = ['bundesliga', 'champions', 'europa_league', 'conference_league'];
const FR_CLUB_LEAGUES = ['ligue_1', 'champions', 'europa_league', 'conference_league'];

export const TEAM_CATALOG = [
  // Portugal
  { id: 'sporting', name: 'Sporting CP', group: 'Portugal', leagueIds: PT_CLUB_LEAGUES, aliases: ['sporting cp', 'sporting lisboa', 'sporting lisbon', 'sporting clube de portugal', 'sporting', 'scp'] },
  { id: 'benfica', name: 'SL Benfica', group: 'Portugal', leagueIds: PT_CLUB_LEAGUES, aliases: ['sl benfica', 'benfica', 'slb'] },
  { id: 'porto', name: 'FC Porto', group: 'Portugal', leagueIds: PT_CLUB_LEAGUES, aliases: ['fc porto', 'porto', 'fcp'] },
  { id: 'braga', name: 'SC Braga', group: 'Portugal', leagueIds: PT_CLUB_LEAGUES, aliases: ['sc braga', 'sporting de braga', 'sp braga', 'braga'] },
  { id: 'vitoria_sc', name: 'Vitória SC', group: 'Portugal', leagueIds: PT_CLUB_LEAGUES, aliases: ['vitoria sc', 'vitoria de guimaraes', 'vitoria guimaraes', 'vit guimaraes', 'guimaraes'] },
  { id: 'famalicao', name: 'FC Famalicão', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc famalicao', 'famalicao'] },
  { id: 'boavista', name: 'Boavista', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['boavista fc', 'boavista'] },
  { id: 'rio_ave', name: 'Rio Ave', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['rio ave fc', 'rio ave'] },
  { id: 'gil_vicente', name: 'Gil Vicente', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['gil vicente fc', 'gil vicente'] },
  { id: 'estoril', name: 'Estoril Praia', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['estoril praia', 'estoril'] },
  { id: 'moreirense', name: 'Moreirense', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['moreirense fc', 'moreirense'] },
  { id: 'santa_clara', name: 'Santa Clara', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd santa clara', 'santa clara acores', 'santa clara'] },
  { id: 'arouca', name: 'FC Arouca', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc arouca', 'arouca'] },
  { id: 'casa_pia', name: 'Casa Pia AC', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['casa pia ac', 'casa pia'] },
  { id: 'nacional', name: 'CD Nacional', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd nacional', 'nacional da madeira', 'nacional madeira', 'nacional'] },
  { id: 'estrela', name: 'Estrela Amadora', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['estrela da amadora', 'estrela amadora', 'cf estrela'] },
  { id: 'avs', name: 'AVS', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['avs futebol', 'avs sad', 'aves'] },
  { id: 'farense', name: 'SC Farense', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['sc farense', 'farense'] },
  { id: 'alverca', name: 'FC Alverca', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc alverca', 'alverca'] },
  { id: 'tondela', name: 'CD Tondela', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd tondela', 'tondela'] },
  { id: 'vizela', name: 'FC Vizela', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc vizela', 'vizela'] },
  { id: 'chaves', name: 'GD Chaves', group: 'Portugal', leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['gd chaves', 'chaves'] },
  { id: 'portugal', name: 'Seleção Portugal', group: 'Portugal', leagueIds: ['selecoes'], aliases: ['selecao de portugal', 'portugal'] },

  // Europa
  { id: 'real_madrid', name: 'Real Madrid', group: 'Europa', leagueIds: ES_CLUB_LEAGUES, aliases: ['real madrid'] },
  { id: 'barcelona', name: 'FC Barcelona', group: 'Europa', leagueIds: ES_CLUB_LEAGUES, aliases: ['fc barcelona', 'barcelona', 'barca'] },
  { id: 'atletico', name: 'Atlético Madrid', group: 'Europa', leagueIds: ES_CLUB_LEAGUES, aliases: ['atletico de madrid', 'atletico madrid', 'atl madrid'] },
  { id: 'man_city', name: 'Manchester City', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['manchester city', 'man city'] },
  { id: 'arsenal', name: 'Arsenal', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['arsenal fc', 'arsenal'] },
  { id: 'liverpool', name: 'Liverpool', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['liverpool fc', 'liverpool'] },
  { id: 'man_utd', name: 'Manchester Utd', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['manchester united', 'man united', 'man utd'] },
  { id: 'chelsea', name: 'Chelsea', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['chelsea fc', 'chelsea'] },
  { id: 'tottenham', name: 'Tottenham', group: 'Europa', leagueIds: EN_CLUB_LEAGUES, aliases: ['tottenham hotspur', 'tottenham', 'spurs'] },
  { id: 'bayern', name: 'Bayern Munique', group: 'Europa', leagueIds: DE_CLUB_LEAGUES, aliases: ['bayern munique', 'bayern munich', 'fc bayern', 'bayern'] },
  { id: 'dortmund', name: 'B. Dortmund', group: 'Europa', leagueIds: DE_CLUB_LEAGUES, aliases: ['borussia dortmund', 'dortmund', 'bvb'] },
  { id: 'psg', name: 'PSG', group: 'Europa', leagueIds: FR_CLUB_LEAGUES, aliases: ['paris saint-germain', 'paris saint germain', 'paris sg', 'psg'] },
  { id: 'inter', name: 'Inter Milão', group: 'Europa', leagueIds: IT_CLUB_LEAGUES, aliases: ['inter milao', 'inter milan', 'inter de milao', 'fc internazionale', 'internazionale'] },
  { id: 'milan', name: 'AC Milan', group: 'Europa', leagueIds: IT_CLUB_LEAGUES, aliases: ['ac milan', 'milan'] },
  { id: 'juventus', name: 'Juventus', group: 'Europa', leagueIds: IT_CLUB_LEAGUES, aliases: ['juventus', 'juve'] },
  { id: 'napoli', name: 'Napoli', group: 'Europa', leagueIds: IT_CLUB_LEAGUES, aliases: ['ssc napoli', 'napoli', 'napoles'] }
];

const REPLAY_EXCLUDE_TERMS = [
  'resumo', 'resumos', 'compacto', 'repeticao', 'replay', 'melhores momentos',
  'highlights', 'magazine', 'documentario', 'historia do', 'classicos',
  'memorias', 'retro', 'flashback', 'antevisao', 'pos-jogo', 'pos jogo',
  'debate', 'tertulia', 'jornada em revista', 'noticiario', 'noticias'
];

const NON_FOOTBALL_SPORTS = [
  'basquetebol', 'basketball', 'basket', 'andebol', 'handball', 'hoquei',
  'hockey', 'voleibol', 'volleyball', 'volei', 'futsal', 'futebol de praia',
  'beach soccer', 'rugby', 'raguebi', 'tenis', 'tennis', 'padel',
  'polo aquatico', 'water polo', 'atletismo', 'natacao', 'ciclismo',
  'motogp', 'formula 1', 'boxe', 'mma', 'ufc', 'golfe', 'snooker'
];

const LIVE_HINT_REGEX = /(?:\(direto\)|\bdireto\b|\bao vivo\b|\(live\)|\blive\b|\bem direto\b)/i;
const SPORTS_CHANNEL_HINT_REGEX = /\b(sport\s*tv|sporttv|dazn|eleven|btv|benfica\s*tv|canal\s*11|porto\s*canal|sporting\s*tv|rtp\s*1|sic|tvi|eurosport|espn|sky\s*sports|tnt\s*sports|bein|movistar)\b/i;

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

function compileAlternationRx(terms) {
  const parts = terms.map((t) => normalizeText(t)).filter(Boolean).map(escapeRegex);
  if (parts.length === 0) return null;
  return new RegExp(`(?:^|[^a-z0-9])(?:${parts.join('|')})(?:$|[^a-z0-9])`, 'i');
}

// Pré-compilação única no arranque do módulo (elimina milhares de new RegExp em runtime)
const REPLAY_EXCLUDE_RX = compileAlternationRx(REPLAY_EXCLUDE_TERMS);
const NON_FOOTBALL_RX = compileAlternationRx(NON_FOOTBALL_SPORTS);

const phraseRxCache = new Map();
function getPhraseRx(term) {
  const needle = normalizeText(term);
  if (!needle) return null;
  let rx = phraseRxCache.get(needle);
  if (!rx) {
    if (phraseRxCache.size > 1200) phraseRxCache.clear();
    rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(needle)}(?:$|[^a-z0-9])`, 'i');
    phraseRxCache.set(needle, rx);
  }
  return rx;
}

function hasWholePhrase(haystackNorm, term) {
  if (!haystackNorm) return false;
  const rx = getPhraseRx(term);
  return rx ? rx.test(haystackNorm) : false;
}

// Pré-normalizar catálogo de equipas + regex único por clube
const TEAM_BY_ID = new Map();
const TEAM_COMPILED = TEAM_CATALOG.map((team) => {
  const nameNorm = normalizeText(team.name);
  const aliasesNorm = team.aliases.map(normalizeText).filter(Boolean);
  const compiled = {
    ...team,
    nameNorm,
    aliasesNorm,
    matchRx: compileAlternationRx([team.name, ...team.aliases])
  };
  TEAM_BY_ID.set(team.id, compiled);
  return compiled;
});

// Pré-compilar padrões de canais de direitos por liga
function compileSlot(slot) {
  return {
    label: slot.label,
    compiled: slot.patterns.map((p) => {
      const phrase = normalizeText(p);
      return {
        phrase,
        compact: phrase.replace(/\s+/g, ''),
        rx: getPhraseRx(phrase),
        strictGeneric: /^(sic|tvi|btv)$/.test(phrase)
      };
    })
  };
}

const COMPILED_BTV_SLOT = compileSlot(BTV_RIGHTS_SLOT);
const DEFAULT_FALLBACK_SLOTS = [
  { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
  { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
  { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
  { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] }
].map(compileSlot);

const LEAGUE_BY_ID = new Map();
const LEAGUE_BY_SLUG = new Map();
for (const league of LEAGUE_CATALOG) {
  league._compiledSlots = league.rightsChannels.map(compileSlot);
  LEAGUE_BY_ID.set(league.id, league);
  for (const slug of league.espnSlugs) {
    LEAGUE_BY_SLUG.set(slug, league);
  }
}

// Memoização de canonicalTeamKey()
const canonicalKeyCache = new Map();
export function canonicalTeamKey(name) {
  if (!name) return '';
  const raw = String(name);
  const cached = canonicalKeyCache.get(raw);
  if (cached !== undefined) return cached;

  const norm = normalizeText(raw)
    .replace(/\b(fc|cf|sc|cd|ud|sd|ac|as|sl|ss|ssc|rc|rcd|gd|ad|clube|club|de|do|da|dos|das|acores|madeira|lisboa|lisbon|sad|cp)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let result = norm;
  if (norm) {
    for (let i = 0; i < TEAM_COMPILED.length; i++) {
      const team = TEAM_COMPILED[i];
      if (norm === team.nameNorm) {
        result = team.id;
        break;
      }
      if (team.aliasesNorm.some((a) => a === norm || (a.length >= 5 && norm.includes(a)))) {
        result = team.id;
        break;
      }
    }
  }

  if (canonicalKeyCache.size > 2000) canonicalKeyCache.clear();
  canonicalKeyCache.set(raw, result);
  return result;
}

export function teamsLookEqual(nameA, nameB) {
  if (!nameA || !nameB) return false;
  const keyA = canonicalTeamKey(nameA);
  const keyB = canonicalTeamKey(nameB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  if (keyA.length >= 4 && keyB.length >= 4 && (keyA.includes(keyB) || keyB.includes(keyA))) {
    return true;
  }
  const tokA = keyA.split(' ').filter((t) => t.length >= 4);
  if (tokA.length === 0) return false;
  const tokB = new Set(keyB.split(' ').filter((t) => t.length >= 4));
  return tokA.some((t) => tokB.has(t));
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


export function getLeagueByEspnSlug(slug) {
  return LEAGUE_BY_SLUG.get(slug) || null;
}

export function getRequiredEspnSlugs(sportsPrefs) {
  const prefs = sportsPrefs || getDefaultSportsPrefs();
  const leagueIds = new Set(prefs.leagues || []);

  for (const teamId of prefs.teams || []) {
    const team = TEAM_BY_ID.get(teamId);
    if (team?.leagueIds) {
      for (const lid of team.leagueIds) leagueIds.add(lid);
    }
  }

  // Se existem termos livres sem ligas/equipas específicas, incluir as ligas principais
  if ((prefs.customTerms || []).length > 0 && leagueIds.size === 0) {
    for (const league of LEAGUE_CATALOG) leagueIds.add(league.id);
  }

  const slugs = new Set();
  for (const lid of leagueIds) {
    const l = LEAGUE_BY_ID.get(lid);
    if (l) {
      for (const s of l.espnSlugs) slugs.add(s);
    }
  }
  return Array.from(slugs);
}

export function cleanChannelBaseName(name) {
  let s = normalizeText(name);
  s = s.replace(/^(pt|por|portugal|uk|es|fr|it|de|br|us|eu|vip|raw|hevc)\s+/g, '');
  s = s.replace(/\b(4k|uhd|fhd|full hd|hd|sd|hevc|h265|h264|50fps|60fps|raw|vip|backup|bak|pt|por|portugal)\b/g, ' ');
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
  else if (/\b(FHD|1080P?)\b/.test(u)) score += 35;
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
      const isReplay = !isLiveMarked && Boolean(REPLAY_EXCLUDE_RX && REPLAY_EXCLUDE_RX.test(titleNorm));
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

  const minStart = ev.startTs - 75 * 60000;
  const maxStart = ev.startTs + 75 * 60000;
  const startIdx = lowerBoundByStart(sortedEpg, minStart);
  const candidates = [];

  for (let i = startIdx; i < sortedEpg.length; i++) {
    const item = sortedEpg[i];
    if (item.pStart > maxStart) break;
    if (item.isNonFootball || item.isReplay) continue;

    const hasHome = textMentionsTeam(item.combinedNorm, ev.homeName, ev.homeFull);
    const hasAway = textMentionsTeam(item.combinedNorm, ev.awayName, ev.awayFull);
    if (!hasHome && !hasAway) continue;

    const timeDeltaMin = Math.abs(item.pStart - ev.startTs) / 60000;
    if (!(hasHome && hasAway)) {
      if (!item.isSportsChannel || timeDeltaMin > 35) continue;
    }

    const matchConfidence = (hasHome && hasAway ? 200 : 80) + (item.isLiveMarked ? 30 : 0) - timeDeltaMin;
    const chs = item.resolvedChannels;
    for (let j = 0; j < chs.length; j++) {
      const ch = chs[j];
      candidates.push({
        ch,
        rank: matchConfidence * 10 + channelIndex.getScore(ch.id)
      });
    }
  }

  if (candidates.length === 0) return [];
  candidates.sort((a, b) => b.rank - a.rank);

  const unique = [];
  const seen = new Set();
  for (let i = 0; i < candidates.length; i++) {
    const ch = candidates[i].ch;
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
    slots.push(COMPILED_BTV_SLOT);
  }

  if (league?._compiledSlots) {
    slots.push(...league._compiledSlots);
  } else {
    slots.push(...DEFAULT_FALLBACK_SLOTS);
  }

  const found = [];
  const seenIds = new Set();
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const best = channelIndex.findBestForCompiledSlot(slot);
    if (best && !seenIds.has(best.id)) {
      seenIds.add(best.id);
      found.push({
        ...best,
        _slotLabel: slot.label
      });
    }
    if (found.length >= 5) break;
  }

  return found;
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
  const maxHorizon = nowTs + 5 * 24 * 3600 * 1000;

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
      sources,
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
        sources: item.resolvedChannels.slice(0, 4),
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

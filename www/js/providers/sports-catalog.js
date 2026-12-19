/**
 * Motor de Ligas, Equipas e Mapeamento de Canais IPTV (VORTA v2.33.0 — Alta Performance)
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
    country: 'Portugal',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/14.png',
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
    id: 'liga_portugal_2',
    name: 'Liga Portugal 2',
    country: 'Portugal',
    logoUrl: '',
    espnSlugs: ['por.2'],
    aliases: ['liga portugal 2', 'segunda liga', 'liga sabseg', 'liga 2', 'meu super'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] },
      { label: 'Sport TV+', patterns: ['sport tv+', 'sport tv +', 'sporttv+', 'sporttv plus', 'sport tv plus'] }
    ]
  },
  {
    id: 'taca_portugal',
    name: 'Taça de Portugal',
    country: 'Portugal',
    logoUrl: '',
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
    country: 'Portugal',
    logoUrl: '',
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
    country: 'Europa',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png',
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
    country: 'Europa',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2310.png',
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
    country: 'Europa',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/20296.png',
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
    country: 'Inglaterra',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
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
    country: 'Espanha',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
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
    country: 'Itália',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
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
    country: 'Alemanha',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png',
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
    country: 'França',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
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
    id: 'fa_cup',
    name: 'FA Cup',
    country: 'Inglaterra',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/40.png',
    espnSlugs: ['eng.fa'],
    aliases: ['fa cup', 'taca de inglaterra', 'emirates fa cup'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'efl_cup',
    name: 'Carabao Cup',
    country: 'Inglaterra',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/41.png',
    espnSlugs: ['eng.league_cup'],
    aliases: ['carabao cup', 'efl cup', 'taca da liga inglesa'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'copa_del_rey',
    name: 'Copa del Rey',
    country: 'Espanha',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/80.png',
    espnSlugs: ['esp.copa_del_rey'],
    aliases: ['copa del rey', 'taca do rei', 'taca de espanha'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'coppa_italia',
    name: 'Coppa Italia',
    country: 'Itália',
    logoUrl: '',
    espnSlugs: ['ita.coppa_italia'],
    aliases: ['coppa italia', 'taca de italia'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'dfb_pokal',
    name: 'DFB-Pokal',
    country: 'Alemanha',
    logoUrl: '',
    espnSlugs: ['ger.dfb_pokal'],
    aliases: ['dfb pokal', 'taca da alemanha'],
    rightsChannels: [
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] },
      { label: 'DAZN 2', patterns: ['dazn 2', 'dazn2', 'eleven 2', 'eleven sports 2'] }
    ]
  },
  {
    id: 'eredivisie',
    name: 'Eredivisie',
    country: 'Países Baixos',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/11.png',
    espnSlugs: ['ned.1'],
    aliases: ['eredivisie', 'liga holandesa', 'liga neerlandesa'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'DAZN 1', patterns: ['dazn 1', 'dazn1', 'eleven 1', 'eleven sports 1'] }
    ]
  },
  {
    id: 'saudi_pro_league',
    name: 'Liga Saudita',
    country: 'Arábia Saudita',
    logoUrl: '',
    espnSlugs: ['ksa.1'],
    aliases: ['saudi pro league', 'liga saudita', 'roshn saudi league'],
    rightsChannels: [
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] },
      { label: 'Sport TV 2', patterns: ['sport tv 2', 'sporttv 2', 'sporttv2', 'sport.tv 2'] },
      { label: 'Sport TV 3', patterns: ['sport tv 3', 'sporttv 3', 'sporttv3', 'sport.tv 3'] }
    ]
  },
  {
    id: 'brasileirao',
    name: 'Brasileirão',
    country: 'Brasil',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/85.png',
    espnSlugs: ['bra.1'],
    aliases: ['brasileirao', 'serie a brasil', 'campeonato brasileiro'],
    rightsChannels: [
      { label: 'Canal 11', patterns: ['canal 11', 'canal11'] },
      { label: 'PFC', patterns: ['pfc', 'premiere'] },
      { label: 'Sport TV 1', patterns: ['sport tv 1', 'sporttv 1', 'sporttv1', 'sport.tv 1'] }
    ]
  },
  {
    id: 'selecoes',
    name: 'Seleções',
    country: 'Internacional',
    logoUrl: '',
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
const EN_CLUB_LEAGUES = ['premier_league', 'fa_cup', 'efl_cup', 'champions', 'europa_league', 'conference_league'];
const ES_CLUB_LEAGUES = ['la_liga', 'copa_del_rey', 'champions', 'europa_league', 'conference_league'];
const IT_CLUB_LEAGUES = ['serie_a', 'coppa_italia', 'champions', 'europa_league', 'conference_league'];
const DE_CLUB_LEAGUES = ['bundesliga', 'dfb_pokal', 'champions', 'europa_league', 'conference_league'];
const FR_CLUB_LEAGUES = ['ligue_1', 'champions', 'europa_league', 'conference_league'];

export const TEAM_CATALOG = [
  // Portugal
  { id: 'sporting', name: 'Sporting CP', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/2250.png', featuredOrder: 5, leagueIds: PT_CLUB_LEAGUES, aliases: ['sporting cp', 'sporting lisboa', 'sporting lisbon', 'sporting clube de portugal', 'sporting', 'scp'] },
  { id: 'benfica', name: 'SL Benfica', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/1929.png', featuredOrder: 3, leagueIds: PT_CLUB_LEAGUES, aliases: ['sl benfica', 'benfica', 'slb'] },
  { id: 'porto', name: 'FC Porto', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/437.png', featuredOrder: 1, leagueIds: PT_CLUB_LEAGUES, aliases: ['fc porto', 'porto', 'fcp'] },
  { id: 'braga', name: 'SC Braga', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/2994.png', featuredOrder: 9, leagueIds: PT_CLUB_LEAGUES, aliases: ['sc braga', 'sporting de braga', 'sp braga', 'braga'] },
  { id: 'vitoria_sc', name: 'Vitória SC', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/5309.png', featuredOrder: 10, leagueIds: PT_CLUB_LEAGUES, aliases: ['vitoria sc', 'vitoria de guimaraes', 'vitoria guimaraes', 'vit guimaraes', 'guimaraes'] },
  { id: 'famalicao', name: 'FC Famalicão', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/12698.png', featuredOrder: 30, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc famalicao', 'famalicao'] },
  { id: 'boavista', name: 'Boavista', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3692.png', featuredOrder: 31, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['boavista fc', 'boavista'] },
  { id: 'rio_ave', name: 'Rio Ave', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3822.png', featuredOrder: 32, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['rio ave fc', 'rio ave'] },
  { id: 'gil_vicente', name: 'Gil Vicente', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3699.png', featuredOrder: 33, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['gil vicente fc', 'gil vicente'] },
  { id: 'estoril', name: 'Estoril Praia', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/12216.png', featuredOrder: 34, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['estoril praia', 'estoril'] },
  { id: 'moreirense', name: 'Moreirense', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3696.png', featuredOrder: 35, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['moreirense fc', 'moreirense'] },
  { id: 'santa_clara', name: 'Santa Clara', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/12215.png', featuredOrder: 36, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd santa clara', 'santa clara acores', 'santa clara'] },
  { id: 'arouca', name: 'FC Arouca', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/15784.png', featuredOrder: 37, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc arouca', 'arouca'] },
  { id: 'casa_pia', name: 'Casa Pia AC', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/21581.png', featuredOrder: 38, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['casa pia ac', 'casa pia'] },
  { id: 'nacional', name: 'CD Nacional', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3472.png', featuredOrder: 39, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd nacional', 'nacional da madeira', 'nacional madeira', 'nacional'] },
  { id: 'estrela', name: 'Estrela Amadora', group: 'Portugal', country: 'Portugal', logoUrl: '', featuredOrder: 43, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['estrela da amadora', 'estrela amadora', 'cf estrela'] },
  { id: 'avs', name: 'AVS', group: 'Portugal', country: 'Portugal', logoUrl: '', featuredOrder: 44, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['avs futebol', 'avs sad', 'aves'] },
  { id: 'farense', name: 'SC Farense', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/6006.png', featuredOrder: 40, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['sc farense', 'farense'] },
  { id: 'alverca', name: 'FC Alverca', group: 'Portugal', country: 'Portugal', logoUrl: '', featuredOrder: 45, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc alverca', 'alverca'] },
  { id: 'tondela', name: 'CD Tondela', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/12706.png', featuredOrder: 41, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['cd tondela', 'tondela'] },
  { id: 'vizela', name: 'FC Vizela', group: 'Portugal', country: 'Portugal', logoUrl: '', featuredOrder: 46, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['fc vizela', 'vizela'] },
  { id: 'chaves', name: 'GD Chaves', group: 'Portugal', country: 'Portugal', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/3702.png', featuredOrder: 42, leagueIds: ['liga_portugal', 'taca_portugal', 'taca_liga'], aliases: ['gd chaves', 'chaves'] },
  { id: 'portugal', name: 'Seleção Portugal', group: 'Portugal', country: 'Seleção', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/482.png', featuredOrder: 22, leagueIds: ['selecoes'], aliases: ['selecao de portugal', 'portugal'] },

  // Europa
  { id: 'real_madrid', name: 'Real Madrid', group: 'Europa', country: 'Espanha', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/86.png', featuredOrder: 2, leagueIds: ES_CLUB_LEAGUES, aliases: ['real madrid'] },
  { id: 'barcelona', name: 'FC Barcelona', group: 'Europa', country: 'Espanha', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/83.png', featuredOrder: 4, leagueIds: ES_CLUB_LEAGUES, aliases: ['fc barcelona', 'barcelona', 'barca'] },
  { id: 'atletico', name: 'Atlético Madrid', group: 'Europa', country: 'Espanha', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/1068.png', featuredOrder: 18, leagueIds: ES_CLUB_LEAGUES, aliases: ['atletico de madrid', 'atletico madrid', 'atl madrid'] },
  { id: 'man_city', name: 'Manchester City', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/382.png', featuredOrder: 8, leagueIds: EN_CLUB_LEAGUES, aliases: ['manchester city', 'man city'] },
  { id: 'arsenal', name: 'Arsenal', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png', featuredOrder: 11, leagueIds: EN_CLUB_LEAGUES, aliases: ['arsenal fc', 'arsenal'] },
  { id: 'liverpool', name: 'Liverpool', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/364.png', featuredOrder: 7, leagueIds: EN_CLUB_LEAGUES, aliases: ['liverpool fc', 'liverpool'] },
  { id: 'man_utd', name: 'Manchester Utd', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/360.png', featuredOrder: 6, leagueIds: EN_CLUB_LEAGUES, aliases: ['manchester united', 'man united', 'man utd'] },
  { id: 'chelsea', name: 'Chelsea', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/363.png', featuredOrder: 12, leagueIds: EN_CLUB_LEAGUES, aliases: ['chelsea fc', 'chelsea'] },
  { id: 'tottenham', name: 'Tottenham', group: 'Europa', country: 'Inglaterra', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/367.png', featuredOrder: 21, leagueIds: EN_CLUB_LEAGUES, aliases: ['tottenham hotspur', 'tottenham', 'spurs'] },
  { id: 'bayern', name: 'Bayern Munique', group: 'Europa', country: 'Alemanha', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/132.png', featuredOrder: 13, leagueIds: DE_CLUB_LEAGUES, aliases: ['bayern munique', 'bayern munich', 'fc bayern', 'bayern'] },
  { id: 'dortmund', name: 'B. Dortmund', group: 'Europa', country: 'Alemanha', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/124.png', featuredOrder: 20, leagueIds: DE_CLUB_LEAGUES, aliases: ['borussia dortmund', 'dortmund', 'bvb'] },
  { id: 'psg', name: 'PSG', group: 'Europa', country: 'França', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/160.png', featuredOrder: 14, leagueIds: FR_CLUB_LEAGUES, aliases: ['paris saint-germain', 'paris saint germain', 'paris sg', 'psg'] },
  { id: 'inter', name: 'Inter Milão', group: 'Europa', country: 'Itália', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/110.png', featuredOrder: 15, leagueIds: IT_CLUB_LEAGUES, aliases: ['inter milao', 'inter milan', 'inter de milao', 'fc internazionale', 'internazionale'] },
  { id: 'milan', name: 'AC Milan', group: 'Europa', country: 'Itália', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/103.png', featuredOrder: 16, leagueIds: IT_CLUB_LEAGUES, aliases: ['ac milan', 'milan'] },
  { id: 'juventus', name: 'Juventus', group: 'Europa', country: 'Itália', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/111.png', featuredOrder: 17, leagueIds: IT_CLUB_LEAGUES, aliases: ['juventus', 'juve'] },
  { id: 'napoli', name: 'Napoli', group: 'Europa', country: 'Itália', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/114.png', featuredOrder: 19, leagueIds: IT_CLUB_LEAGUES, aliases: ['ssc napoli', 'napoli', 'napoles'] },
  { id: 'ajax', name: 'Ajax', group: 'Europa', country: 'Países Baixos', logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/139.png', featuredOrder: 23, leagueIds: ['eredivisie', 'champions', 'europa_league', 'conference_league'], aliases: ['afc ajax', 'ajax amsterdam', 'ajax'] },
  { id: 'al_nassr', name: 'Al-Nassr', group: 'Internacional', country: 'Arábia Saudita', logoUrl: '', featuredOrder: 24, leagueIds: ['saudi_pro_league'], aliases: ['al nassr', 'al-nassr', 'cristiano ronaldo'] }
];

const REPLAY_EXCLUDE_TERMS = [
  'resumo', 'resumos', 'compacto', 'repeticao', 'replay', 'melhores momentos',
  'highlights', 'magazine', 'documentario', 'historia do', 'classicos',
  'memorias', 'retro', 'flashback', 'antevisao', 'pre-jogo', 'pre jogo',
  'pos-jogo', 'pos jogo', 'rescaldo', 'emissao especial', 'juizo final',
  'relato', 'debate', 'tertulia', 'jornada em revista', 'noticiario',
  'noticias', 'especial informacao', 'liga d ouro', 'grande area',
  'trio d ataque', 'futebol total', 'dia seguinte', 'prolongamento',
  'tempo extra', 'zona mista', 'banca desportiva', 'agora sport',
  'jornal de desporto', 'conferencia de imprensa', 'treino', 'apresentacao'
];

const NON_FOOTBALL_SPORTS = [
  'basquetebol', 'basketball', 'basket', 'andebol', 'handball', 'hoquei',
  'hockey', 'voleibol', 'volleyball', 'volei', 'futsal', 'futebol de praia',
  'beach soccer', 'rugby', 'raguebi', 'tenis', 'tennis', 'padel',
  'polo aquatico', 'water polo', 'atletismo', 'natacao', 'ciclismo',
  'motogp', 'formula 1', 'boxe', 'mma', 'ufc', 'golfe', 'snooker'
];

export const LIVE_HINT_REGEX = /(?:\(direto\)|\bdireto\b|\bao vivo\b|\(live\)|\blive\b|\bem direto\b)/i;
export const SPORTS_CHANNEL_HINT_REGEX = /\b(sport\s*tv|sporttv|dazn|eleven|btv|benfica\s*tv|canal\s*11|porto\s*canal|sporting\s*tv|rtp\s*1|sic|tvi|eurosport|espn|sky\s*sports|tnt\s*sports|bein|movistar)\b/i;
export const NEWS_TALK_CHANNEL_REGEX = /(?:sport\s*\.?\s*tv\s*(?:\+|plus)|sporttv\s*(?:\+|plus)|\b(?:cmtv|cnn|sic\s*noticias|rtp\s*3|tvi\s*24|a\s*bola\s*tv)\b)/i;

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
export const REPLAY_EXCLUDE_RX = compileAlternationRx(REPLAY_EXCLUDE_TERMS);
export const NON_FOOTBALL_RX = compileAlternationRx(NON_FOOTBALL_SPORTS);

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

export function hasWholePhrase(haystackNorm, term) {
  if (!haystackNorm) return false;
  const rx = getPhraseRx(term);
  return rx ? rx.test(haystackNorm) : false;
}

// Pré-normalizar catálogo de equipas + regex único por clube
export const TEAM_BY_ID = new Map();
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

export const COMPILED_BTV_SLOT = compileSlot(BTV_RIGHTS_SLOT);
export const DEFAULT_FALLBACK_SLOTS = [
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

const LEAGUE_PRIORITY_MAP = {
  champions: 0,
  liga_portugal: 1,
  europa_league: 2,
  conference_league: 3,
  taca_portugal: 4,
  taca_liga: 5,
  premier_league: 6,
  la_liga: 7,
  serie_a: 8,
  bundesliga: 9,
  ligue_1: 10,
  liga_portugal_2: 11,
  fa_cup: 12,
  efl_cup: 13,
  copa_del_rey: 14,
  coppa_italia: 15,
  dfb_pokal: 16,
  eredivisie: 17,
  saudi_pro_league: 18,
  brasileirao: 19,
  selecoes: 20
};

export function getLeaguePriority(leagueId, leagueName = '') {
  if (leagueId && LEAGUE_PRIORITY_MAP[leagueId] !== undefined) {
    return LEAGUE_PRIORITY_MAP[leagueId];
  }
  const norm = normalizeText(leagueName);
  for (let i = 0; i < LEAGUE_CATALOG.length; i++) {
    const l = LEAGUE_CATALOG[i];
    if (normalizeText(l.name) === norm && LEAGUE_PRIORITY_MAP[l.id] !== undefined) {
      return LEAGUE_PRIORITY_MAP[l.id];
    }
  }
  return 50;
}

export const TOP_LEAGUE_IDS = [
  'liga_portugal',
  'taca_portugal',
  'taca_liga',
  'champions',
  'europa_league',
  'conference_league',
  'premier_league',
  'la_liga',
  'serie_a',
  'bundesliga',
  'ligue_1'
];

const SPORTS_PREFS_VERSION = 2;

export function getDefaultSportsPrefs() {
  return {
    version: SPORTS_PREFS_VERSION,
    leagues: [...TOP_LEAGUE_IDS],
    teams: [],
    customTerms: []
  };
}

export function getOnboardingTeams() {
  return TEAM_CATALOG.slice().sort(
    (a, b) => (a.featuredOrder ?? 999) - (b.featuredOrder ?? 999) || a.name.localeCompare(b.name)
  );
}

export function suggestLeaguesForTeams(teamIds = []) {
  const leagues = new Set(TOP_LEAGUE_IDS);
  for (let i = 0; i < teamIds.length; i++) {
    const team = TEAM_BY_ID.get(teamIds[i]);
    if (team?.leagueIds) {
      for (let j = 0; j < team.leagueIds.length; j++) {
        leagues.add(team.leagueIds[j]);
      }
    }
  }
  return Array.from(leagues);
}

export function buildOnboardingSportsPrefs({ teams = [], leagues = [], customTerms = [] } = {}) {
  const cleanTeams = Array.from(new Set((teams || []).filter((id) => TEAM_BY_ID.has(id))));
  const validLeagues = Array.from(new Set((leagues || []).filter((id) => LEAGUE_BY_ID.has(id))));
  const finalLeagues = validLeagues.length > 0 ? validLeagues : suggestLeaguesForTeams(cleanTeams);
  const cleanCustom = Array.from(new Set((customTerms || []).map((t) => String(t || '').trim()).filter(Boolean)));
  return {
    version: SPORTS_PREFS_VERSION,
    leagues: finalLeagues,
    teams: cleanTeams,
    customTerms: cleanCustom
  };
}

export function getSportsPrefs(profile) {
  const saved = profile?.preferences?.sports;
  if (!saved) return getDefaultSportsPrefs();

  const savedLeagues = Array.isArray(saved.leagues) ? saved.leagues.slice() : [];
  // Migração suave para perfis anteriores à v2.36.3: ativar automaticamente Conference League e Taças PT
  // se o perfil já seguia provas europeias ou Liga Portugal e ainda não foi gravado com version >= 2.
  if (Number(saved.version || 0) < SPORTS_PREFS_VERSION && savedLeagues.length > 0) {
    const leagueSet = new Set(savedLeagues);
    if (leagueSet.has('champions') || leagueSet.has('europa_league')) {
      leagueSet.add('conference_league');
    }
    if (leagueSet.has('liga_portugal')) {
      leagueSet.add('taca_portugal');
      leagueSet.add('taca_liga');
    }
    return {
      version: SPORTS_PREFS_VERSION,
      leagues: Array.from(leagueSet),
      teams: Array.isArray(saved.teams) ? saved.teams : [],
      customTerms: Array.isArray(saved.customTerms) ? saved.customTerms : []
    };
  }

  return {
    version: Number(saved.version || SPORTS_PREFS_VERSION),
    leagues: savedLeagues,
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


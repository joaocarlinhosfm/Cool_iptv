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

const LIVE_HINT_REGEX = /(?:\(direto\)|\bdireto\b|\bao vivo\b|\(live\)|\blive\b|\bem direto\b)/i;
const SPORTS_CHANNEL_HINT_REGEX = /\b(sport\s*tv|sporttv|dazn|eleven|btv|benfica\s*tv|canal\s*11|porto\s*canal|sporting\s*tv|rtp\s*1|sic|tvi|eurosport|espn|sky\s*sports|tnt\s*sports|bein|movistar)\b/i;
const NEWS_TALK_CHANNEL_REGEX = /(?:sport\s*\.?\s*tv\s*(?:\+|plus)|sporttv\s*(?:\+|plus)|\b(?:cmtv|cnn|sic\s*noticias|rtp\s*3|tvi\s*24|a\s*bola\s*tv)\b)/i;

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

function teamsLookEqual(nameA, nameB) {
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

function getDefaultSportsPrefs() {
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

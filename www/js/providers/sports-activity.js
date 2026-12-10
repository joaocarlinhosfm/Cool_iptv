/**
 * Motor de Cronologia e Série de Atividade Minuto-a-Minuto (VORTA v2.24.0)
 * Funções puras extraídas de sports-artwork.js (zero I/O, zero estado global).
 */

export function parseClockMinute(clockStr) {
  const s = String(clockStr || '').trim();
  const m = s.match(/(\d+)/);
  if (!m) return 0;
  const base = Number(m[1]) || 0;
  const extra = s.match(/\+(\d+)/);
  return extra ? Math.min(120, base + (Number(extra[1]) || 0)) : Math.min(120, base);
}

export function classifyDetailEvent(det) {
  const typeText = String(det?.type?.text || det?.type?.id || '').toLowerCase();
  const bodyText = String(det?.text || det?.shortText || '').toLowerCase();

  if (
    typeText.includes('kickoff') ||
    typeText.includes('start') ||
    typeText.includes('halftime') ||
    typeText.includes('half time') ||
    typeText.includes('full time') ||
    typeText.includes('end regular') ||
    typeText.includes('match end') ||
    bodyText.startsWith('first half begins') ||
    bodyText.startsWith('second half begins') ||
    bodyText.startsWith('first half ends') ||
    bodyText.startsWith('second half ends') ||
    bodyText.startsWith('match ends')
  ) {
    return { kind: 'phase', label: 'Fase' };
  }

  if (det?.ownGoal || typeText.includes('own goal') || bodyText.includes('own goal')) {
    return { kind: 'own-goal', label: 'Autogolo' };
  }
  if (det?.penaltyKick || typeText.includes('penalty') || bodyText.includes('converts the penalty')) {
    return { kind: 'penalty', label: 'Penálti' };
  }
  if (det?.scoringPlay || typeText.includes('goal')) {
    return { kind: 'goal', label: 'Golo' };
  }
  if (det?.redCard || typeText.includes('red card') || typeText.includes('second yellow')) {
    return { kind: 'red', label: 'Cartão Vermelho' };
  }
  if (det?.yellowCard || typeText.includes('yellow card')) {
    return { kind: 'yellow', label: 'Cartão Amarelo' };
  }
  if (typeText.includes('sub') || bodyText.startsWith('substitution')) {
    return { kind: 'sub', label: 'Substituição' };
  }
  if (
    typeText.includes('var') ||
    typeText.includes('disallowed') ||
    typeText.includes('overturned') ||
    bodyText.includes('var decision') ||
    bodyText.includes('video assistant')
  ) {
    return { kind: 'var', label: 'VAR' };
  }
  return { kind: 'info', label: det?.type?.text || 'Lance' };
}

function translateCardReason(rawText) {
  const t = String(rawText || '').toLowerCase();
  if (!t) return '';
  if (t.includes('bad foul') || t.includes('dangerous play') || t.includes('foul')) return 'Falta';
  if (t.includes('handball') || t.includes('hand ball')) return 'Mão na bola';
  if (t.includes('dissent') || t.includes('argument')) return 'Protestos';
  if (t.includes('unsporting') || t.includes('unsportsmanlike')) return 'Conduta antidesportiva';
  if (t.includes('time wasting') || t.includes('delay')) return 'Perda de tempo';
  if (t.includes('simulation') || t.includes('diving')) return 'Simulação';
  if (t.includes('violent') || t.includes('serious foul')) return 'Jogo violento';
  if (t.includes('excessive celebration')) return 'Celebração excessiva';
  if (t.includes('entering the field') || t.includes('re-entering')) return 'Entrada em campo';
  return '';
}

export function extractPlayersFromText(kind, text) {
  const raw = String(text || '').trim();
  if (!raw) return { player: '', secondary: '', reason: '' };

  if (kind === 'sub') {
    // "Substitution, Alverca. Matheus França replaces A. Vidigal."
    const mSub = raw.match(/substitution[^.]*\.\s*([^.(]+?)\s+replaces\s+([^.(]+)/i);
    if (mSub) {
      return {
        player: mSub[1].trim().replace(/\.$/, ''),
        secondary: mSub[2].trim().replace(/\.$/, ''),
        reason: ''
      };
    }
  }

  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') {
    // "Goal! Alverca 1, Moreirense 0. Matheus França (Alverca) right footed shot... Assisted by S. Gómez."
    let player = '';
    let secondary = '';
    const mOwn = raw.match(/own goal by\s+([^,(]+)/i);
    if (mOwn) {
      player = mOwn[1].trim();
    } else {
      const mGoal = raw.match(/\.\s*([^.(]+?)\s*\([^)]+\)/);
      if (mGoal) player = mGoal[1].trim();
    }
    const mAssist = raw.match(/assisted by\s+([^.(]+?)(?:\s+with|\s+following|\.|,|$)/i);
    if (mAssist) secondary = mAssist[1].trim();
    return { player, secondary, reason: '' };
  }

  if (kind === 'yellow' || kind === 'red') {
    // "Kevyn (Moreirense) is shown the yellow card for a bad foul."
    const mCard = raw.match(/^([^.(]+?)\s*\([^)]+\)\s+is shown/i);
    return {
      player: mCard ? mCard[1].trim() : '',
      secondary: '',
      reason: translateCardReason(raw)
    };
  }

  return { player: '', secondary: '', reason: '' };
}

export function isGenericPlayerName(name, label, teamNames = []) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return true;
  if (n === String(label || '').trim().toLowerCase()) return true;
  for (let i = 0; i < teamNames.length; i++) {
    const tn = String(teamNames[i] || '').trim().toLowerCase();
    if (tn && n === tn) return true;
  }
  return ['golo', 'goal', 'penálti', 'penalty', 'autogolo', 'own goal', 'cartão amarelo', 'cartão vermelho', 'substituição', 'var', 'lance'].includes(n);
}

function normalizePlayerKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function kindGroupOf(kind) {
  if (kind === 'goal' || kind === 'penalty' || kind === 'own-goal') return 'goal';
  return kind;
}

function scoreEventRichness(ev, teamNames = []) {
  let s = 0;
  if (ev.player && !isGenericPlayerName(ev.player, ev.label, teamNames)) s += 5;
  if (ev.secondary) s += 3;
  if (ev.reason) s += 2;
  if (ev.displayClock && ev.displayClock.includes('+')) s += 1;
  return s;
}

export function mergeTimelineEventLists(lists, { teamNames = [], targetHomeGoals = null, targetAwayGoals = null } = {}) {
  const merged = [];
  let seqCounter = 0;

  for (let l = 0; l < lists.length; l++) {
    const arr = lists[l];
    if (!Array.isArray(arr)) continue;
    const matchedMergedIdxInPass = new Set();

    for (let i = 0; i < arr.length; i++) {
      const ev = arr[i];
      if (!ev || ev.kind === 'phase' || ev.kind === 'info') continue;
      const grp = kindGroupOf(ev.kind);
      const hasNamed = Boolean(ev.player) && !isGenericPlayerName(ev.player, ev.label, teamNames);
      const pKey = hasNamed ? normalizePlayerKey(ev.player) : '';

      let matchIdx = -1;
      for (let j = 0; j < merged.length; j++) {
        if (matchedMergedIdxInPass.has(j)) continue;
        const cur = merged[j];
        if (cur.side !== ev.side || kindGroupOf(cur.kind) !== grp) continue;

        const minDiff = Math.abs((cur.minute || 0) - (ev.minute || 0));
        const curHasNamed = Boolean(cur.player) && !isGenericPlayerName(cur.player, cur.label, teamNames);
        const curKey = curHasNamed ? normalizePlayerKey(cur.player) : '';

        if (minDiff <= 1) {
          // Match if same player, OR if either side lacks a real player name (e.g. unnamed comp.details goal)
          if (
            (pKey && curKey && (pKey === curKey || pKey.includes(curKey) || curKey.includes(pKey))) ||
            !pKey ||
            !curKey
          ) {
            matchIdx = j;
            break;
          }
        }
      }

      if (matchIdx === -1) {
        // Guardrail: never add an unnamed fallback goal from secondary lists if we already have all goals for that side
        if (grp === 'goal' && !hasNamed && l > 0) {
          const targetGoals = ev.side === 'home' ? targetHomeGoals : targetAwayGoals;
          if (typeof targetGoals === 'number' && !Number.isNaN(targetGoals)) {
            const currentSideGoals = merged.filter((m) => m.side === ev.side && kindGroupOf(m.kind) === 'goal').length;
            if (currentSideGoals >= targetGoals) continue;
          }
        }
        const newIdx = merged.length;
        merged.push({ ...ev, _seq: seqCounter++ });
        matchedMergedIdxInPass.add(newIdx);
      } else {
        matchedMergedIdxInPass.add(matchIdx);
        const prev = merged[matchIdx];
        const nextRicher = scoreEventRichness(ev, teamNames) > scoreEventRichness(prev, teamNames);
        const primary = nextRicher ? ev : prev;
        const fallback = nextRicher ? prev : ev;
        const primaryNamed = Boolean(primary.player) && !isGenericPlayerName(primary.player, primary.label, teamNames);
        const fallbackNamed = Boolean(fallback.player) && !isGenericPlayerName(fallback.player, fallback.label, teamNames);
        merged[matchIdx] = {
          ...primary,
          player: primaryNamed ? primary.player : fallbackNamed ? fallback.player : '',
          secondary: primary.secondary || fallback.secondary || '',
          reason: primary.reason || fallback.reason || '',
          displayClock: primary.displayClock || fallback.displayClock,
          _seq: prev._seq
        };
      }
    }
  }

  merged.sort((a, b) => (a.minute - b.minute) || (a._seq - b._seq));
  return merged;
}

function oppositeSide(side) {
  if (side === 'home') return 'away';
  if (side === 'away') return 'home';
  return 'neutral';
}

function normalizeLookupName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExpStr(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildRosterSideLookup(rosters, homeTeamId, awayTeamId) {
  const byId = new Map();
  const byFull = new Map();
  const surnameSide = new Map();
  const surnameNames = new Map();

  if (!Array.isArray(rosters)) {
    return { byId, byFull, bySurname: new Map() };
  }

  for (let r = 0; r < rosters.length; r++) {
    const rObj = rosters[r];
    if (!rObj || !Array.isArray(rObj.roster)) continue;
    const tid = String(rObj?.team?.id || '');
    const side =
      rObj.homeAway === 'home' || (homeTeamId && tid === homeTeamId)
        ? 'home'
        : rObj.homeAway === 'away' || (awayTeamId && tid === awayTeamId)
        ? 'away'
        : '';
    if (!side) continue;

    for (let i = 0; i < rObj.roster.length; i++) {
      const ath = rObj.roster[i]?.athlete || {};
      const displayName = ath.displayName || ath.shortName || '';
      const athId = String(ath.id || '');
      if (athId) byId.set(athId, { side, name: displayName });

      const candidates = [ath.displayName, ath.shortName].filter(Boolean);
      for (let c = 0; c < candidates.length; c++) {
        const norm = normalizeLookupName(candidates[c]);
        if (norm.length >= 4) {
          byFull.set(norm, { side, name: displayName || candidates[c] });
        }
        const parts = norm.split(' ').filter(Boolean);
        const last = parts.length > 0 ? parts[parts.length - 1] : '';
        if (last.length >= 4) {
          const prev = surnameSide.get(last);
          if (!prev) {
            surnameSide.set(last, side);
            surnameNames.set(last, displayName || candidates[c]);
          } else if (prev !== side) {
            // Apelido existe nas duas equipas -> marcar ambíguo para não atribuir mal
            surnameSide.set(last, 'ambiguous');
          }
        }
      }
    }
  }

  const bySurname = new Map();
  for (const [key, side] of surnameSide.entries()) {
    if (side === 'home' || side === 'away') {
      bySurname.set(key, { side, name: surnameNames.get(key) || '' });
    }
  }

  return { byId, byFull, bySurname };
}

function findPlayerMatchInText(rawText, rosterLookup) {
  if (!rosterLookup || !rawText) return null;
  const normText = normalizeLookupName(rawText);
  if (!normText) return null;

  for (const [fullKey, info] of rosterLookup.byFull.entries()) {
    if (normText.includes(fullKey)) {
      const rx = new RegExp(`(?:^|\\s)${escapeRegExpStr(fullKey)}(?:$|\\s)`);
      if (rx.test(normText)) return info;
    }
  }

  for (const [surKey, info] of rosterLookup.bySurname.entries()) {
    if (normText.includes(surKey)) {
      const rx = new RegExp(`(?:^|\\s)${escapeRegExpStr(surKey)}(?:$|\\s)`);
      if (rx.test(normText)) return info;
    }
  }
  return null;
}

export function resolveEventSide(rawTeamId, rawText, sideMeta, participants = null, rosterLookup = null) {
  const { homeTeamId = '', awayTeamId = '', homeNames = [], awayNames = [] } = sideMeta || {};
  const tid = String(rawTeamId || '').trim();
  if (tid) {
    if (awayTeamId && tid === awayTeamId) return 'away';
    if (homeTeamId && tid === homeTeamId) return 'home';
  }

  if (rosterLookup && Array.isArray(participants) && participants.length > 0) {
    for (let i = 0; i < participants.length; i++) {
      const pid = String(participants[i]?.athlete?.id || participants[i]?.id || '');
      if (pid && rosterLookup.byId.has(pid)) {
        return rosterLookup.byId.get(pid).side;
      }
    }
  }

  const txt = String(rawText || '').toLowerCase();
  if (txt) {
    for (let i = 0; i < awayNames.length; i++) {
      const n = awayNames[i];
      if (n.length >= 3 && (txt.includes(`(${n})`) || txt.includes(`, ${n}.`) || txt.includes(`, ${n},`))) return 'away';
    }
    for (let i = 0; i < homeNames.length; i++) {
      const n = homeNames[i];
      if (n.length >= 3 && (txt.includes(`(${n})`) || txt.includes(`, ${n}.`) || txt.includes(`, ${n},`))) return 'home';
    }
  }

  if (rosterLookup) {
    const matched = findPlayerMatchInText(rawText, rosterLookup);
    if (matched) return matched.side;
  }

  return 'neutral';
}

function parseStatNumber(val) {
  const n = parseFloat(String(val ?? '0').replace('%', '').trim());
  return Number.isFinite(n) ? n : 0;
}

export function extractDeltaSnapshotStats(statsMap) {
  const m = statsMap || {};
  return {
    shotsOnTarget: parseStatNumber(m.shotsOnTarget),
    totalShots: parseStatNumber(m.totalShots),
    wonCorners: parseStatNumber(m.wonCorners),
    saves: parseStatNumber(m.saves),
    offsides: parseStatNumber(m.offsides),
    foulsCommitted: parseStatNumber(m.foulsCommitted)
  };
}

/**
 * Calcula deltas reais entre dois snapshots consecutivos do boxscore.
 * - Primeira amostra (prevSnapshot nulo) serve apenas como baseline (zero deltas)
 * - Intervalos > 3 minutos ou regressão de relógio reiniciam baseline sem inventar picos
 * - Quedas negativas (correções do operador) são ignoradas com Math.max(0, ...)
 * - Faltas cometidas e defesas do guarda-redes atribuem polaridade ofensiva ao adversário
 */
export function computeBoxscoreDelta(prevSnapshot, nextSnapshot) {
  if (!nextSnapshot || typeof nextSnapshot.minute !== 'number' || nextSnapshot.minute < 1) {
    return { nextSnapshot: prevSnapshot || null, deltaItems: [] };
  }

  if (!prevSnapshot || typeof prevSnapshot.minute !== 'number') {
    return { nextSnapshot, deltaItems: [] };
  }

  const gap = nextSnapshot.minute - prevSnapshot.minute;
  if (gap < 0 || gap > 3) {
    return { nextSnapshot, deltaItems: [] };
  }

  const deltaItems = [];
  const min = nextSnapshot.minute;

  const hPrev = prevSnapshot.home || {};
  const aPrev = prevSnapshot.away || {};
  const hCurr = nextSnapshot.home || {};
  const aCurr = nextSnapshot.away || {};

  const dHomeOn = Math.max(0, (hCurr.shotsOnTarget || 0) - (hPrev.shotsOnTarget || 0));
  const dAwayOn = Math.max(0, (aCurr.shotsOnTarget || 0) - (aPrev.shotsOnTarget || 0));

  const sides = [
    { side: 'home', opp: 'away', prev: hPrev, curr: hCurr, dOn: dHomeOn, oppDOn: dAwayOn },
    { side: 'away', opp: 'home', prev: aPrev, curr: aCurr, dOn: dAwayOn, oppDOn: dHomeOn }
  ];

  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    const dTotalShots = Math.max(0, (s.curr.totalShots || 0) - (s.prev.totalShots || 0));
    const dOtherShots = Math.max(0, dTotalShots - s.dOn);
    const dCorners = Math.max(0, (s.curr.wonCorners || 0) - (s.prev.wonCorners || 0));
    const dSaves = Math.max(0, (s.curr.saves || 0) - (s.prev.saves || 0));
    const dOffsides = Math.max(0, (s.curr.offsides || 0) - (s.prev.offsides || 0));
    const dFouls = Math.max(0, (s.curr.foulsCommitted || 0) - (s.prev.foulsCommitted || 0));

    if (s.dOn > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(90, s.dOn * 45),
        category: 'shot',
        label: s.dOn === 1 ? '+1 remate enquadrado' : `+${s.dOn} remates enquadrados`
      });
    }
    if (dOtherShots > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(72, dOtherShots * 24),
        category: 'shot',
        label: dOtherShots === 1 ? '+1 remate' : `+${dOtherShots} remates`
      });
    }
    if (dCorners > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(56, dCorners * 28),
        category: 'corner',
        label: dCorners === 1 ? '+1 canto' : `+${dCorners} cantos`
      });
    }
    // Defesa do guarda-redes de s.side indica remate perigoso de s.opp (só se shotsOnTarget de s.opp não subiu)
    if (dSaves > 0 && s.oppDOn === 0) {
      deltaItems.push({
        minute: min,
        side: s.opp,
        weight: Math.min(60, dSaves * 20),
        category: 'shot',
        label: dSaves === 1 ? '+1 defesa do guarda-redes' : `+${dSaves} defesas do guarda-redes`
      });
    }
    if (dOffsides > 0) {
      deltaItems.push({
        minute: min,
        side: s.side,
        weight: Math.min(24, dOffsides * 12),
        category: 'offside',
        label: dOffsides === 1 ? '+1 fora de jogo' : `+${dOffsides} foras de jogo`
      });
    }
    // Falta cometida por s.side gera livre / impulso para s.opp
    if (dFouls > 0) {
      deltaItems.push({
        minute: min,
        side: s.opp,
        weight: Math.min(24, dFouls * 10),
        category: 'foul',
        label: dFouls === 1 ? 'Falta sofrida' : `+${dFouls} faltas sofridas`
      });
    }
  }

  return { nextSnapshot, deltaItems };
}

function classifyCommentaryEntry(item, sideMeta, rosterLookup) {
  const bodyText = String(item?.text || item?.shortText || '').trim();
  const bodyLower = bodyText.toLowerCase();
  const typeText = String(item?.play?.type?.text || item?.type?.text || '').toLowerCase();

  if (
    !bodyLower ||
    typeText.includes('kickoff') ||
    typeText.includes('halftime') ||
    typeText.includes('full time') ||
    bodyLower.startsWith('first half begins') ||
    bodyLower.startsWith('second half begins') ||
    bodyLower.startsWith('first half ends') ||
    bodyLower.startsWith('second half ends') ||
    bodyLower.startsWith('match ends') ||
    bodyLower.startsWith('lineups are announced') ||
    bodyLower.startsWith('delay in match') ||
    bodyLower.startsWith('delay over')
  ) {
    return null;
  }

  const participants = Array.isArray(item?.play?.participants)
    ? item.play.participants
    : Array.isArray(item?.participants)
    ? item.participants
    : [];

  let actorSide = item?.teamSide === 'home' || item?.teamSide === 'away' ? item.teamSide : '';
  if (!actorSide) {
    const resolved = resolveEventSide(
      item?.play?.team?.id || item?.team?.id,
      bodyText,
      sideMeta,
      participants,
      rosterLookup
    );
    if (resolved === 'home' || resolved === 'away') actorSide = resolved;
  }
  if (!actorSide) return null;

  let playerName =
    participants[0]?.athlete?.shortName ||
    participants[0]?.athlete?.displayName ||
    '';
  if (!playerName && rosterLookup) {
    const found = findPlayerMatchInText(bodyText, rosterLookup);
    if (found && found.name) playerName = found.name;
  }
  const suffix = playerName ? ` · ${playerName}` : '';

  if (bodyLower.includes('own goal') || typeText.includes('own goal')) {
    return { barSide: actorSide, weight: 95, category: 'goal', label: `Autogolo${suffix}` };
  }
  if (bodyLower.includes('goal!') || bodyLower.includes('converts the penalty') || typeText.includes('goal')) {
    return { barSide: actorSide, weight: 95, category: 'goal', label: `Golo${suffix}` };
  }
  if (
    bodyLower.includes('hits the bar') ||
    bodyLower.includes('hits the right post') ||
    bodyLower.includes('hits the left post') ||
    bodyLower.includes('hits the post') ||
    bodyLower.includes('crossbar')
  ) {
    return { barSide: actorSide, weight: 65, category: 'shot', label: `Bola aos ferros${suffix}` };
  }
  if (bodyLower.includes('penalty saved') || bodyLower.includes('missed penalty') || bodyLower.includes('penalty missed')) {
    return { barSide: actorSide, weight: 65, category: 'shot', label: `Penálti falhado${suffix}` };
  }
  if (bodyLower.includes('attempt saved') || bodyLower.includes('saved in the')) {
    return { barSide: actorSide, weight: 60, category: 'shot', label: `Remate defendido${suffix}` };
  }
  if (bodyLower.includes('attempt blocked')) {
    return { barSide: actorSide, weight: 35, category: 'shot', label: `Remate bloqueado${suffix}` };
  }
  if (bodyLower.includes('attempt missed') || bodyLower.includes('shot') || typeText.includes('shot')) {
    return { barSide: actorSide, weight: 32, category: 'shot', label: `Remate fora${suffix}` };
  }
  if (bodyLower.includes('corner') || typeText.includes('corner')) {
    return { barSide: actorSide, weight: 28, category: 'corner', label: 'Canto ganho' };
  }
  if (bodyLower.includes('red card') || bodyLower.includes('second yellow') || typeText.includes('red card')) {
    return { barSide: oppositeSide(actorSide), weight: 52, category: 'card', label: `Expulsão${suffix}` };
  }
  if (bodyLower.includes('yellow card') || typeText.includes('yellow card')) {
    return { barSide: oppositeSide(actorSide), weight: 18, category: 'card', label: `Cartão amarelo${suffix}` };
  }
  if (bodyLower.startsWith('substitution') || typeText.includes('substitution')) {
    return { barSide: actorSide, weight: 16, category: 'sub', label: `Substituição${suffix}` };
  }
  if (bodyLower.includes('wins a free kick') || bodyLower.includes('free kick in the attacking')) {
    return { barSide: actorSide, weight: 18, category: 'setpiece', label: `Livre ofensivo${suffix}` };
  }
  if (bodyLower.includes('offside') || typeText.includes('offside')) {
    return { barSide: actorSide, weight: 14, category: 'offside', label: `Fora de jogo${suffix}` };
  }
  if (bodyLower.includes('foul by') || bodyLower.includes('hand ball') || bodyLower.includes('handball') || typeText.includes('foul')) {
    return { barSide: oppositeSide(actorSide), weight: 14, category: 'foul', label: 'Falta sofrida' };
  }
  if (bodyLower.includes('var decision') || typeText.includes('var')) {
    return { barSide: actorSide, weight: 40, category: 'var', label: 'Revisão VAR' };
  }

  return null;
}

/**
 * Constrói a série de atividade minuto a minuto estritamente a partir de 3 camadas reais:
 *  1. Eventos confirmados (keyEvents + comp.details + stickyEvents em IndexedDB)
 *  2. Relato estruturado (commentary com cruzamento de rosters)
 *  3. Deltas reais do boxscore captados ao vivo e persistidos no IndexedDB
 * Zero ondas sintéticas (Math.sin/Math.cos) em minutos vazios.
 */
export function buildMatchActivitySeries({
  state,
  clock,
  events = [],
  commentary = [],
  minuteDeltas = {},
  sideMeta = null,
  rosterLookup = null
}) {
  if (state === 'pre') {
    return { series: [], activeMinutes: [], hasRealData: false, totalActions: 0, liveDeltasCount: 0 };
  }

  const evList = Array.isArray(events) ? events : [];
  const commList = Array.isArray(commentary) ? commentary : [];
  const deltaMap = minuteDeltas && typeof minuteDeltas === 'object' ? minuteDeltas : {};

  let maxDataMin = evList.reduce((acc, e) => Math.max(acc, e?.minute || 0), 0);
  for (const k of Object.keys(deltaMap)) {
    const mNum = Number(k) || 0;
    if (mNum > maxDataMin) maxDataMin = mNum;
  }
  for (let i = 0; i < commList.length; i++) {
    const mNum = parseClockMinute(commList[i]?.time?.displayValue || commList[i]?.clock?.displayValue || '');
    if (mNum > maxDataMin) maxDataMin = mNum;
  }

  const clockMin = parseClockMinute(clock);
  const currentMin =
    state === 'post'
      ? Math.max(90, maxDataMin)
      : Math.max(1, Math.min(120, Math.max(clockMin, maxDataMin)));
  const totalMins = Math.max(90, currentMin);

  const raw = new Float32Array(totalMins + 1);
  const detailsByMin = new Map();
  const coveredKeys = new Set();
  let totalActions = 0;
  let liveDeltasCount = 0;

  function markCovered(min, side, category) {
    coveredKeys.add(`${min}:${side}:${category}`);
  }

  function isCoveredNear(min, side, category) {
    return (
      coveredKeys.has(`${min}:${side}:${category}`) ||
      coveredKeys.has(`${min - 1}:${side}:${category}`) ||
      coveredKeys.has(`${min + 1}:${side}:${category}`)
    );
  }

  function pushDetail(min, side, label, source) {
    let arr = detailsByMin.get(min);
    if (!arr) {
      arr = [];
      detailsByMin.set(min, arr);
    }
    if (!arr.some((d) => d.side === side && d.label === label)) {
      if (arr.length < 5) arr.push({ side, label, source });
    }
  }

  // Camada 1: Eventos confirmados da cronologia (golos, cartões, substituições, VAR)
  for (let i = 0; i < evList.length; i++) {
    const ev = evList[i];
    if (!ev || (ev.side !== 'home' && ev.side !== 'away')) continue;
    const min = Math.max(1, Math.min(totalMins, ev.minute || 0));
    if (min < 1) continue;

    let barSide = ev.side;
    let weight = 28;
    let category = 'info';
    let label = ev.label || 'Lance';

    if (ev.kind === 'goal' || ev.kind === 'penalty' || ev.kind === 'own-goal') {
      weight = 96;
      category = 'goal';
      const goalLbl = ev.label || 'Golo';
      label = `⚽ ${goalLbl}${ev.player && ev.player !== goalLbl ? ` · ${ev.player}` : ''}`;
      markCovered(min, barSide, 'shot');
    } else if (ev.kind === 'red') {
      barSide = oppositeSide(ev.side);
      weight = 52;
      category = 'card';
      label = `🟥 Expulsão${ev.player ? ` (${ev.player})` : ''}`;
    } else if (ev.kind === 'yellow') {
      barSide = oppositeSide(ev.side);
      weight = 18;
      category = 'card';
      label = `🟨 Amarelo${ev.player ? ` (${ev.player})` : ''}`;
    } else if (ev.kind === 'sub') {
      weight = 16;
      category = 'sub';
      label = `⇄ ${ev.player || 'Substituição'}${ev.secondary ? ` (sai ${ev.secondary})` : ''}`;
    } else if (ev.kind === 'var') {
      weight = 40;
      category = 'var';
      label = `VAR${ev.player && ev.player !== 'VAR' ? ` · ${ev.player}` : ''}`;
    }

    const sign = barSide === 'home' ? 1 : -1;
    raw[min] += sign * weight;
    markCovered(min, barSide, category);
    pushDetail(min, barSide, label, 'event');
    totalActions += 1;
  }

  // Camada 2: Relato estruturado (commentary) com cruzamento de rosters
  for (let i = 0; i < commList.length; i++) {
    const item = commList[i];
    const min = parseClockMinute(item?.time?.displayValue || item?.clock?.displayValue || '');
    if (min < 1 || min > totalMins) continue;

    const parsed = classifyCommentaryEntry(item, sideMeta, rosterLookup);
    if (!parsed) continue;

    // Evitar dupla contagem de golos, cartões e substituições já trazidos pela Camada 1
    if (['goal', 'card', 'sub'].includes(parsed.category) && isCoveredNear(min, parsed.barSide, parsed.category)) {
      continue;
    }

    const sign = parsed.barSide === 'home' ? 1 : -1;
    raw[min] += sign * parsed.weight;
    markCovered(min, parsed.barSide, parsed.category);
    pushDetail(min, parsed.barSide, parsed.label, 'commentary');
    totalActions += 1;
  }

  // Camada 3: Deltas reais do boxscore captados ao vivo (IndexedDB)
  const deltaMins = Object.keys(deltaMap)
    .map((k) => Number(k))
    .filter((m) => m >= 1 && m <= totalMins)
    .sort((a, b) => a - b);

  for (let i = 0; i < deltaMins.length; i++) {
    const min = deltaMins[i];
    const bucket = deltaMap[String(min)] || deltaMap[min];
    const items = Array.isArray(bucket?.items) ? bucket.items : Array.isArray(bucket) ? bucket : [];
    let addedInMin = false;

    for (let j = 0; j < items.length; j++) {
      const d = items[j];
      if (!d || (d.side !== 'home' && d.side !== 'away')) continue;
      if (isCoveredNear(min, d.side, d.category)) continue;

      const sign = d.side === 'home' ? 1 : -1;
      raw[min] += sign * (Number(d.weight) || 20);
      markCovered(min, d.side, d.category);
      pushDetail(min, d.side, d.label || 'Lance', 'delta');
      totalActions += 1;
      addedInMin = true;
    }

    if (addedInMin) liveDeltasCount += 1;
  }

  if (totalActions === 0) {
    return { series: [], activeMinutes: [], hasRealData: false, totalActions: 0, liveDeltasCount: 0 };
  }

  let maxAbs = 1;
  for (let m = 1; m <= totalMins; m++) {
    const a = Math.abs(raw[m]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = 96 / Math.max(maxAbs, 60);

  const series = [];
  const activeMinutes = [];
  for (let m = 1; m <= totalMins; m++) {
    const v = raw[m];
    const items = detailsByMin.get(m) || [];
    if (v === 0 && items.length === 0) {
      series.push({ minute: m, value: 0, played: m <= currentMin, dominantSide: '', items: [] });
    } else {
      const scaled = Math.round(Math.max(-96, Math.min(96, v * scale)));
      const nonZero = scaled === 0 ? (v >= 0 ? 18 : -18) : scaled;
      const dominantSide = nonZero >= 0 ? 'home' : 'away';
      series.push({ minute: m, value: nonZero, played: true, dominantSide, items });
      activeMinutes.push(m);
    }
  }

  return { series, activeMinutes, hasRealData: true, totalActions, liveDeltasCount };
}


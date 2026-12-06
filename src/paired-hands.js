import {parseCards, score} from './engine/cards.js';

// The two hands must come from the same public decision in the same solves.
// Opponent combo weights and hero EVs can change when the hero cards change.
function publicSpotKey(hand) {
  const s = hand.stages[0];
  return JSON.stringify([
    hand.bankVersion, hand.assumptions, s.method.sourceHash, s.method.requiredSolves, s.method.node,
    hand.hero.position, hand.villain.position, hand.heroPostflopPosition, hand.potType,
    s.street, s.board, s.pot, s.toCall, s.heroStack, s.villainStack, s.heroStreetCommitted,
    s.history.map(a => [a.street, a.actor, a.action, a.amount, Boolean(a.allIn)]),
    s.options.map(o => [o.id, o.type, o.amount, Boolean(o.allIn)]),
  ]);
}

function handContext(stage) {
  const text = stage.explanation.handContext;
  const separator = text.indexOf(' · ');
  return separator < 0 ? text : text.slice(separator + 3);
}

const rankNames = '23456789TJQKA';
const rankValue = card => rankNames.indexOf(card[0]) + 2;
const rankLabel = rank => rank === 10 ? '10' : rankNames[rank - 2];
const suitNames = {s: '스페이드', h: '하트', d: '다이아몬드', c: '클럽'};
const straightRuns = Array.from({length: 10}, (_, i) =>
  Array.from({length: 5}, (_, offset) => i + offset + 1 === 1 ? 14 : i + offset + 1));

function straightDrawText(board, cards) {
  const seen = new Set(cards.map(rankValue)), publicRanks = new Set(board.map(rankValue));
  const completions = [];
  for (const [i, run] of straightRuns.entries()) {
    const missing = run.filter(rank => !seen.has(rank));
    if (missing.length !== 1) continue;
    const rank = missing[0];
    // A river that gives the board the same or a higher straight is not a
    // private draw completion. A higher straight made with a hole card is.
    const boardPlays = straightRuns.slice(i).some(sequence => sequence.every(r => publicRanks.has(r) || r === rank));
    if (!boardPlays) completions.push({i, rank});
  }
  if (!completions.length) return '';
  const openEnded = completions.some(({i, rank}) => rank === straightRuns[i][0] &&
    completions.some(next => next.i === i + 1 && next.rank === straightRuns[next.i][4]));
  const ranks = [...new Set(completions.map(c => c.rank))].sort((a, b) => a - b).map(rankLabel).join(' 또는 ');
  return `${openEnded ? '양끝이 열려 있어 ' : ''}다음 카드가 ${ranks}일 때 스트레이트를 완성해요.`;
}

export function describeComparisonCards(stage) {
  const {board, heroCards} = stage;
  const cards = [...heroCards, ...board];
  const category = Math.floor(score(parseCards(cards.join(''))) / 15 ** 5);
  const boardRanks = [...new Set(board.map(rankValue))].sort((a, b) => b - a);
  const hole = heroCards.map(rankValue);
  // The stored sentence still covers shared board pairs, sets and made
  // straights or better. Replace its generic draws with exact visible ranks.
  let made = handContext(stage).replace(/\s+(?:플러시와 스트레이트를 노리는 드로우|플러시 드로우|스트레이트 드로우)도 있어요\.$/, '');
  if (category === 0 && hole.every(rank => rank > boardRanks[0])) {
    made = '아직 하이카드예요. 내 두 장 모두 보드의 가장 높은 카드보다 높아요.';
  }
  if (category === 1 && hole[0] === hole[1]) {
    const above = boardRanks.filter(rank => rank > hole[0]);
    const pair = `${rankLabel(hole[0])} 포켓페어`;
    if (!above.length) made = `보드의 모든 카드보다 높은 ${pair}(오버페어)예요.`;
    else if (above.length === boardRanks.length) made = `보드의 모든 카드보다 낮은 ${pair}예요.`;
    else made = `내 ${pair}보다 높은 보드 카드는 ${above.map(rankLabel).join('·')}입니다.`;
  } else if (category === 1 && hole.includes(boardRanks.at(-1))) {
    made = '보드에서 가장 낮은 카드와 짝을 이룬 바텀 페어예요.';
  }
  const parts = [made];
  if (board.length < 5) {
    if (category < 4) {
      const straight = straightDrawText(board, cards);
      if (straight) parts.push(straight);
    }
    if (category < 5) {
      const suit = heroCards.map(c => c[1]).find(s => cards.filter(c => c[1] === s).length === 4);
      if (suit) parts.push(`다음 카드로 ${suitNames[suit]} 한 장이 나오면 플러시를 완성해요.`);
    }
  }
  return parts.join(' ');
}

function compareRank(left, right) {
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return 0;
}

export function chooseComparisonSet(hands, recentSessions, dailyHash) {
  if (!hands.every(h => h.format === 'answer-robustness-decision-v1')) return null;
  const groups = new Map();
  const byId = new Map();
  const flops = new Set();
  for (const hand of hands) {
    const s = hand.stages[0];
    if (!s.method?.sourceHash || !s.explanation?.handContext || !s.history || !s.board || !s.heroCards) continue;
    const spot = publicSpotKey(hand);
    const flop = s.board.slice(0, 3).sort().join('');
    const cards = [...s.heroCards].sort().join('');
    if (!groups.has(spot)) groups.set(spot, {flop, cards: new Map(), lastPaired: 0});
    const group = groups.get(spot);
    // Some source IDs describe exactly the same cards at the same node.
    // Share their recency and use a stable representative for new sets.
    if (!group.cards.has(cards)) group.cards.set(cards, {hand, context: handContext(s), lastSeen: 0});
    const entry = group.cards.get(cards);
    if (hand.id < entry.hand.id) entry.hand = hand;
    byId.set(hand.id, {group, entry});
    flops.add(flop);
  }
  if (flops.size < 2) return null;

  let lastPairedFlop;
  for (const [i, session] of recentSessions.entries()) {
    const seen = recentSessions.length - i;
    const entries = (session.handIds || []).map(id => byId.get(id));
    for (const row of entries) if (row) row.entry.lastSeen = Math.max(row.entry.lastSeen, seen);
    if (session.mode === 'daily' && entries[0] && entries[0].group === entries[1]?.group) {
      lastPairedFlop ??= entries[0].group.flop;
      entries[0].group.lastPaired = Math.max(entries[0].group.lastPaired, seen);
    }
  }

  let bestRank, pair, pairGroup;
  for (const group of groups.values()) {
    const candidates = [...group.cards.values()].sort((a, b) => a.hand.id.localeCompare(b.hand.id));
    for (let i = 0; i < candidates.length; i++) {
      const first = candidates[i];
      for (const second of candidates.slice(i + 1)) {
        const [a, b] = [first.hand.stages[0], second.hand.stages[0]];
        if (first.context === second.context || a.acceptedOptionIds.some(id => b.acceptedOptionIds.includes(id))) continue;
        const pairId = first.hand.id + '|' + second.hand.id;
        const rank = [
          Number(group.flop === lastPairedFlop),
          Math.max(first.lastSeen, second.lastSeen), group.lastPaired,
          Math.min(first.lastSeen, second.lastSeen), dailyHash(pairId), pairId,
        ];
        if (bestRank && compareRank(rank, bestRank) >= 0) continue;
        bestRank = rank;
        pair = [first.hand, second.hand];
        pairGroup = group;
      }
    }
  }
  if (!pair) return null;
  if (dailyHash('order:' + pair[0].id) % 2) pair.reverse();

  let third, thirdRank;
  for (const group of groups.values()) {
    if (group.flop === pairGroup.flop) continue;
    for (const {hand, lastSeen} of group.cards.values()) {
      const rank = [lastSeen, Number(hand.stages[0].street === pair[0].stages[0].street), dailyHash(hand.id), hand.id];
      if (thirdRank && compareRank(rank, thirdRank) >= 0) continue;
      third = hand;
      thirdRank = rank;
    }
  }
  return [...pair, third];
}

export function getPairComparison(session) {
  if (!session?.comparisonPair || session.mode !== 'daily') return null;
  const pair = session.hands.slice(0, 2);
  if (!pair.every(h => session.answers.some(a => a.handId === h.id && a.stageId === h.stages[0].id && (a.correct || a.revealed)))) return null;
  const first = pair[0].stages[0];
  const rows = pair.map(hand => {
    const stage = hand.stages[0];
    return {
      cards: [...stage.heroCards],
      acceptedLabels: stage.options.filter(o => stage.acceptedOptionIds.includes(o.id)).map(o => o.label),
      handContext: describeComparisonCards(stage),
    };
  });
  return {street: first.street, board: [...first.board], rows};
}

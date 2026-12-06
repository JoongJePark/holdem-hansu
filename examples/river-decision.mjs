import { parseCards, score } from '../src/engine/cards.js';
import { classifyRobustAnswer } from '../src/engine/answer-robustness.js';

// A river all-in closes the action. The pot offered is 15 BB, including the
// opponent's bet, and the learner must put in another 5 BB to call.
const board = 'Kc 9d 7h 4s 2c';
const pot = 15;
const callCost = 5;
const opponentHands = ['Kd Kh', 'Kd Qs', 'Qh Qc', 'Jh Th'];
const ranges = [
  { id: '10% jack-high bluffs', weights: [25, 40, 25, 10] },
  { id: '20% jack-high bluffs', weights: [20, 40, 20, 20] },
];

function callValue(heroScore, weights) {
  let weightedPayoff = 0;
  for (const [index, cards] of opponentHands.entries()) {
    const opponentScore = score(parseCards(board + ' ' + cards));
    let payoff = (pot - callCost) / 2;
    if (heroScore > opponentScore) payoff = pot;
    if (heroScore < opponentScore) payoff = -callCost;
    weightedPayoff += payoff * weights[index];
  }
  return weightedPayoff / weights.reduce((sum, weight) => sum + weight, 0);
}

console.log('Board: ' + board + ' | Pot: 15 BB | Cost to call: 5 BB');
for (const hero of ['Ah Ac', '6h 6d']) {
  const heroScore = score(parseCards(board + ' ' + hero));
  const solutions = ranges.map(range => ({
    id: range.id,
    evsBb: { fold: 0, call: callValue(heroScore, range.weights) },
  }));
  const result = classifyRobustAnswer({
    optionIds: ['fold', 'call'],
    actionIds: ['fold', 'call'],
    expectedSolutionIds: ranges.map(range => range.id),
    solutions,
    toleranceBb: 0.02,
    wrongMarginBb: 0.10,
  });
  console.log('\n' + hero + ' → ' + result.acceptedOptionIds.join(' or '));
  for (const { id, evsBb } of solutions) {
    console.log('  ' + id + ': call ' + evsBb.call.toFixed(2) + ' BB, fold 0.00 BB');
  }
}

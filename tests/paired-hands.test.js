import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseComparisonSet, getPairComparison } from '../src/paired-hands.js';

const river = ['Kc', '9d', '7h', '4s', '2c'];

function decision(id, board, cards, answer, description) {
  return {
    id,
    format: 'answer-robustness-decision-v1',
    bankVersion: 'example',
    hero: { position: 'BB' },
    villain: { position: 'BTN' },
    stages: [{
      id: 'river',
      street: 'river',
      board,
      heroCards: cards,
      pot: 15,
      toCall: 5,
      heroStack: 5,
      villainStack: 0,
      history: [{ street: 'river', actor: 'villain', action: 'bet', amount: 5, allIn: true }],
      options: [
        { id: 'fold', type: 'fold', label: 'Fold' },
        { id: 'call', type: 'call', amount: 5, allIn: true, label: 'Call' },
      ],
      acceptedOptionIds: [answer],
      explanation: { handContext: description },
      method: { sourceHash: 'public-example', node: 'facing-river-bet' },
    }],
  };
}

const aces = decision('aces', river, ['Ah', 'Ac'], 'call', 'Overpair');
const sixes = decision('sixes', river, ['6h', '6d'], 'fold', 'Pair of sixes');
const other = decision('other', ['Qs', '9d', '7h', '4s', '2c'], ['Ah', 'Ad'], 'call', 'Overpair');

test('daily comparison holds board and action fixed and reveals the two answers together', () => {
  const hands = chooseComparisonSet([other, sixes, aces], [], () => 0);
  assert.deepEqual(hands.map(hand => hand.id), ['aces', 'sixes', 'other']);
  const session = { mode: 'daily', comparisonPair: true, hands, answers: [] };
  session.answers.push({ handId: 'aces', stageId: 'river', correct: true });
  assert.equal(getPairComparison(session), null);
  session.answers.push({ handId: 'sixes', stageId: 'river', correct: false, revealed: true });
  const comparison = getPairComparison(session);
  assert.deepEqual(comparison.board, river);
  assert.deepEqual(comparison.rows.map(row => row.acceptedLabels), [['Call'], ['Fold']]);
});

test('a different price or an overlapping answer makes the pair ineligible', () => {
  const moreExpensive = structuredClone(sixes);
  moreExpensive.stages[0].toCall = 6;
  assert.equal(chooseComparisonSet([aces, moreExpensive, other], [], () => 0), null);
  const acceptsBoth = structuredClone(sixes);
  acceptsBoth.stages[0].acceptedOptionIds.push('call');
  assert.equal(chooseComparisonSet([aces, acceptsBoth, other], [], () => 0), null);
});

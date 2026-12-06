import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRobustAnswer as classify} from '../src/engine/answer-robustness.js';
const classifyRows = rows => classify({optionIds: ['a','b','c'], actionIds: ['a','b','c'], expectedSolutionIds: ['one','two'],
  solutions: rows.map((evsBb,i) => ({id:['one','two'][i],evsBb})), toleranceBb:.02, wrongMarginBb:.1});
test('absolute EV changes are diagnostic and do not veto an invariant answer', () => {
  const r=classifyRows([{a:1,b:.8,c:0},{a:100,b:99.8,c:99}]);
  assert.equal(r.status,'single-correct');assert.deepEqual(r.acceptedOptionIds,['a']);
  assert.equal(r.diagnostics.maximumAbsoluteEVSpreadBb,99);
});
test('rank reversals within tolerance yield multiple correct answers', () => {
  const r=classifyRows([{a:1,b:.99,c:0},{a:.99,b:1,c:0}]);
  assert.equal(r.status,'multiple-correct');assert.deepEqual(r.acceptedOptionIds,['a','b']);
});
test('a single ambiguous option excludes the entire question', () => {
  assert.equal(classifyRows([{a:1,b:.95,c:0},{a:1,b:.94,c:0}]).reason,'ambiguous-option');
});
test('a wrong option must lose by the margin in every solve', () => {
  assert.equal(classifyRows([{a:1,b:.8,c:0},{a:1,b:.95,c:0}]).status,'excluded');
});
test('large winner reversal excludes the question', () => {
  assert.equal(classifyRows([{a:1,b:0,c:-1},{a:0,b:1,c:-1}]).reason,'no-robust-answer');
});
test('missing solves and omitted options never count as agreement', () => {
  assert.equal(classifyRows([{a:1,b:0,c:-1}]).reason,'missing-or-duplicate-solution');
  assert.equal(classifyRows([{a:1,b:0},{a:1,b:0,c:-1}]).reason,'missing-or-invalid-option-value');
});
test('all-answer questions are excluded, thresholds cannot default silently', () => {
  assert.equal(classifyRows([{a:1,b:1,c:1},{a:1,b:1,c:1}]).reason,'all-options-acceptable');
  assert.throws(()=>classify({}),/Explicit thresholds/);
});
test('a stronger modeled action outside the displayed quiz options prevents a false pass', () => {
  const r = classify({optionIds:['a','b'], actionIds:['a','b','hidden'], expectedSolutionIds:['one','two'],
    solutions:['one','two'].map(id => ({id,evsBb:{a:1,b:0,hidden:2}})), toleranceBb:.02, wrongMarginBb:.1});
  assert.equal(r.reason,'no-robust-answer');
});

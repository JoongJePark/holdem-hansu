import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandStore, handSessionStorageKey} from '../src/hand-session.js';

const pool = ['flop', 'turn', 'river'].map((street, i) => ({
  id: 'robust-' + i, format: 'answer-robustness-decision-v1', bankVersion: 'v1',
  hero: {position: 'BTN', cards: ['As', 'Kd']}, villain: {position: 'BB'},
  result: {endReason: 'decision-complete'},
  stages: [{id: 'single', street, pot: 10, board: ['2c', '4d', '7h', '8h', '2d'].slice(0, 3+i),
    options: [{id: 'check'}, {id: 'bet'}, {id: 'allin'}], preferredOptionId: 'check', acceptedOptionIds: ['bet', 'check'],
    method: {sourceHash: 'verified-' + i}, explanation: {version: 'old'}}],
}));
function fixture() {
  const values = new Map(), clock = {date: '2026-11-30T14:59:00.000Z'};
  const storage = {getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
  const open = (overrides = {}, id = 'user') => createHandStore(storage, id, {
    now: () => new Date(clock.date), activePool: pool, revealMistakesImmediately: true, ...overrides,
  });
  return {storage, open, clock};
}
test('free wrong answer is immediately visible and can advance on reload with original first score and no reward', () => {
  const env = fixture();
  let store = env.open();
  const session = store.startDaily(pool), miss = store.answer(session.id, 'allin');
  assert.equal(miss.correct, false);
  assert.equal(miss.answer.revealed, true);
  assert.equal(miss.answer.correctOptionId, 'check');
  store = env.open();
  assert.equal(store.getSession(session.id).answers[0].assisted, true);
  assert.deepEqual(store.state.rewardUses, {});
  store.next(session.id);
  for (let i = 0; i < 2; i++) { store.answer(session.id, 'bet'); store.next(session.id); }
  assert.equal(store.summary(session.id).score, 67);
  assert.equal(store.summary(session.id).firstTryCorrect, 2);
  assert.equal(store.summary(session.id).assisted, 1);
  assert.equal(store.stats().currentStreak, 1);
  assert.equal(store.nextRetry(), null);
});

test('retry opens at KST midnight, counts once per day, retries an error and accepts a secondary answer', () => {
  const env = fixture();
  let store = env.open();
  const session = store.startDaily(pool);
  store.answer(session.id, 'allin');
  store.next(session.id);
  for (let i = 0; i < 2; i++) { store.answer(session.id, 'bet'); store.next(session.id); }
  const handId = session.handIds[0], summary = store.summary(session.id), totals = store.state.totals;
  assert.equal(store.retrySummary().due, 0);
  assert.throws(() => store.submitRetry(handId, 'bet'), /오늘/);
  env.clock.date = '2026-11-30T15:00:00Z';
  const shown = store.nextRetry();
  assert.equal(shown.missedDay, '2026-11-30'); assert.equal(shown.day, '2026-12-01');
  assert.equal(shown.hand.id, handId); assert.equal(shown.optionId, undefined);
  assert.equal(store.retryResult(handId), null);
  assert.throws(() => store.submitRetry(handId, 'unknown', shown.day), /행동/);
  assert.equal(store.submitRetry(handId, 'allin', shown.day).correct, false);
  store = env.open();
  assert.equal(store.retryResult(handId).optionId, 'allin');
  assert.equal(store.nextRetry(), null);
  assert.throws(() => store.submitRetry(handId, 'bet', shown.day), /오늘/);
  assert.deepEqual(store.retrySummary(), {due: 0, attempts: 1, correct: 0, todayAttempts: 1, todayCorrect: 0});
  env.clock.date = '2026-12-02T03:00:00Z';
  assert.equal(store.nextRetry().handId, handId);
  assert.throws(() => store.submitRetry(handId, 'bet', shown.day), /날짜가 바뀌었/);
  assert.equal(store.submitRetry(handId, 'bet', store.nextRetry().day).correct, true);
  assert.deepEqual(store.retrySummary(), {due: 0, attempts: 2, correct: 1, todayAttempts: 1, todayCorrect: 1});
  assert.deepEqual(store.summary(session.id), summary);
  assert.deepEqual(store.state.totals, totals);
  assert.deepEqual(Object.keys(store.state.days), ['2026-11-30']);
  env.clock.date = '2026-12-03T00:00:00Z';
  assert.equal(env.open().nextRetry(), null);
  assert.equal(env.open({}, 'someone-else').retrySummary().attempts, 0);
  store.clear();
  assert.equal(store.retryResult(handId), null);
  assert.throws(() => store.submitRetry(handId, 'bet'), /오늘/);
  assert.equal(env.open().retrySummary().attempts, 0);
});

test('retiring the source question drops the retry and its visible result but preserves completed retry totals', () => {
  const env = fixture(), original = env.open();
  const session = original.startDaily(pool), handId = session.handIds[0];
  original.answer(session.id, 'allin');
  env.clock.date = '2026-12-01T03:00:00Z';
  original.submitRetry(handId, 'allin', original.nextRetry().day);
  assert.equal(original.retryResult(handId).correct, false);
  const removed = env.open({activePool: pool.filter(hand => hand.id !== handId)});
  assert.equal(removed.retryResult(handId), null);
  assert.equal(removed.nextRetry(), null);
  assert.deepEqual(removed.retrySummary(), {due: 0, attempts: 1, correct: 0, todayAttempts: 1, todayCorrect: 0});
  assert.throws(() => removed.submitRetry(handId, 'bet'), /오늘/);
  assert.equal(removed.getSession(session.id), null);
});

test('backfills retained old mistakes once, unlocks interrupted free sessions, retains ad mode and respects active evidence', () => {
  const env = fixture(), key = handSessionStorageKey('user');
  const old = env.open({activePool: null, revealMistakesImmediately: false});
  const session = old.startDaily(pool), missedId = session.handIds[0];
  old.answer(session.id, 'allin');
  const saved = JSON.parse(env.storage.getItem(key)); delete saved.mistakeReview;
  env.storage.setItem(key, JSON.stringify(saved));
  let store = env.open({revealMistakesImmediately: false});
  assert.throws(() => store.next(session.id), /rewarded reveal/);
  env.clock.date = '2026-12-01T03:00:00Z';
  assert.equal(store.nextRetry(), null, 'an unrevealed rewarded-mode mistake cannot bypass its gate');
  const newCopy = structuredClone(pool);
  newCopy.find(h => h.id === missedId).stages[0].explanation = {version: 'latest'};
  store = env.open({activePool: newCopy});
  assert.equal(store.getSession(session.id).answers[0].revealed, true);
  store.next(session.id);
  assert.equal(store.nextRetry().hand.stages[0].explanation.version, 'latest');
  const changed = structuredClone(newCopy);
  changed.find(h => h.id === missedId).stages[0].pot += 1;
  store = env.open({activePool: changed});
  assert.equal(store.nextRetry(), null, 'same ID with a different pot must never serve a saved mistake');
  assert.equal(env.open({activePool: pool.filter(h => h.id !== missedId)}).nextRetry(), null);
});

test('a retry survives session snapshot eviction and a new regular mistake reopens a mastered item', () => {
  const env = fixture(), store = env.open();
  const original = store.startPractice(pool, {earned: true, id: 'original'}), missed = original.handIds[0];
  for (let i = 0; i < 3; i++) { store.answer(original.id, i === 0 ? 'allin' : 'check'); store.next(original.id); }
  for (let n = 0; n < 12; n++) {
    const s = store.startPractice(pool, {earned: true, id: 'extra-' + n});
    for (let i = 0; i < 3; i++) { store.answer(s.id, 'check'); store.next(s.id); }
  }
  assert.equal(store.getSession(original.id), null);
  env.clock.date = '2026-12-01T00:00:00Z';
  const reload = env.open();
  assert.equal(reload.nextRetry().handId, missed);
  reload.submitRetry(missed, 'bet', reload.nextRetry().day);
  env.clock.date = '2026-12-01T00:01:00Z';
  const newSet = reload.startDaily(pool);
  for (const h of newSet.hands) { reload.answer(newSet.id, h.id === missed ? 'allin' : 'check'); reload.next(newSet.id); }
  assert.equal(reload.nextRetry(), null);
  env.clock.date = '2026-12-02T00:00:00Z';
  assert.equal(env.open().nextRetry().handId, missed);
  assert.equal(env.open().retrySummary().attempts, 1);
});

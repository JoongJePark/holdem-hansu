// Keep only decision inputs and the last retry per question on this device.
// The visible hand and explanation always come from the active question bank.
const validCount = value => Number.isSafeInteger(value) && value >= 0;
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
export const emptyMistakeReview = () => ({
  items: [], attempts: 0, correct: 0, date: null, dayAttempts: 0, dayCorrect: 0,
});

export function readMistakeReview(saved) {
  const book = emptyMistakeReview();
  if (!saved || !Array.isArray(saved.items)) return book;
  if (validCount(saved.attempts) && validCount(saved.correct) && saved.correct <= saved.attempts) {
    book.attempts = saved.attempts;
    book.correct = saved.correct;
  }
  if (validDay(saved.date) && validCount(saved.dayAttempts) && validCount(saved.dayCorrect)
      && saved.dayCorrect <= saved.dayAttempts && saved.dayAttempts <= book.attempts) {
    book.date = saved.date;
    book.dayAttempts = saved.dayAttempts;
    book.dayCorrect = saved.dayCorrect;
  }
  const ids = new Set();
  for (const item of saved.items) {
    if (!item || typeof item.handId !== 'string' || ids.has(item.handId)
        || typeof item.revision !== 'string' || typeof item.pending !== 'boolean'
        || !Number.isFinite(Date.parse(item.missedAt)) || !validDay(item.missedDay)) continue;
    if (item.last && (!validDay(item.last.day) || !validDay(item.last.missedDay)
        || typeof item.last.correct !== 'boolean' || typeof item.last.optionId !== 'string')) continue;
    ids.add(item.handId);
    book.items.push(item);
  }
  return book;
}

function revisionOf(hand) {
  if (hand?.format !== 'answer-robustness-decision-v1' || hand.stages.length !== 1) return null;
  const stage = hand.stages[0];
  // Exact comparison allows teaching copy to change without carrying a miss
  // across a change of cards, stack sizes, history, allowed actions or solve.
  return JSON.stringify([
    hand.bankVersion, stage.method?.sourceHash, stage.method?.requiredSolves,
    stage.method?.toleranceBb, stage.method?.wrongMarginBb, stage.method?.node,
    stage.id, stage.street, hand.potType, hand.initialStack,
    hand.hero?.position, hand.villain?.position, hand.heroPostflopPosition,
    hand.hero?.cards, stage.heroCards, stage.board, stage.pot,
    stage.heroStack, stage.villainStack, stage.toCall, stage.heroStreetCommitted,
    stage.history?.map(a => [a.street, a.actor, a.action, a.amount, Boolean(a.allIn)]),
    stage.options.map(o => [o.id, o.type, o.amount, Boolean(o.allIn)]),
    [...stage.acceptedOptionIds].sort(),
  ]);
}

export function createMistakeReview({getBook, admitted, clone, dayOf, now, persist}) {
  const revisions = new Map();
  const admittedRevision = id => {
    if (!revisions.has(id)) revisions.set(id, revisionOf(admitted.get(id)));
    return revisions.get(id);
  };
  const currentDay = () => dayOf(now());
  const find = id => getBook().items.find(item => item.handId === id);
  const due = (item, day) => admitted.has(item.handId) && item.pending && item.missedDay < day && (!item.last || item.last.day < day);
  function record(hand, answer) {
    if (!admitted.has(hand.id) || answer.correct || !answer.revealed || !Number.isFinite(Date.parse(answer.at))) return false;
    const revision = admittedRevision(hand.id);
    if (!revision || revisionOf(hand) !== revision || hand.stages[0].acceptedOptionIds.includes(answer.optionId)) return false;
    const book = getBook(), item = find(hand.id);
    if (item && item.revision === revision) {
      if (Date.parse(item.missedAt) >= Date.parse(answer.at)) return false;
      item.missedAt = answer.at;
      item.missedDay = dayOf(answer.at);
      item.pending = true;
    } else {
      const fresh = {handId: hand.id, revision, missedAt: answer.at, missedDay: dayOf(answer.at), pending: true, last: null};
      if (item) book.items[book.items.indexOf(item)] = fresh;
      else book.items.push(fresh);
    }
    return true;
  }
  function reconcile(sessions) {
    const book = getBook();
    const kept = book.items.filter(item => item.revision === admittedRevision(item.handId));
    let changed = kept.length !== book.items.length;
    book.items = kept;
    for (const session of sessions) {
      for (const answer of session.answers) {
        if (answer.correct) continue;
        const hand = session.hands.find(h => h.id === answer.handId);
        if (hand && record(hand, answer)) changed = true;
      }
    }
    return changed;
  }
  function retrySummary() {
    const book = getBook(), day = currentDay();
    return {
      due: book.items.filter(item => due(item, day)).length, attempts: book.attempts, correct: book.correct,
      todayAttempts: book.date === day ? book.dayAttempts : 0, todayCorrect: book.date === day ? book.dayCorrect : 0,
    };
  }
  function nextRetry() {
    const day = currentDay();
    const waiting = getBook().items.filter(item => due(item, day));
    // Serve the longest-waiting item first, including items missed again on a retry.
    const nextDay = item => item.last && item.last.day > item.missedDay ? item.last.day : item.missedDay;
    waiting.sort((a, b) => nextDay(a).localeCompare(nextDay(b)) || a.handId.localeCompare(b.handId));
    const first = waiting[0];
    return first ? {handId: first.handId, hand: clone(admitted.get(first.handId)), missedDay: first.missedDay, day} : null;
  }
  function retryResult(handId) {
    const item = find(handId);
    if (!item?.last || item.last.day !== currentDay() || !admitted.has(handId)) return null;
    return {handId, hand: clone(admitted.get(handId)), ...item.last};
  }
  function submitRetry(handId, optionId, shownDay) {
    const day = currentDay();
    if (shownDay && shownDay !== day) throw new Error('날짜가 바뀌었어요. 홈에서 오늘의 복습 문제를 다시 열어 주세요.');
    const item = find(handId), hand = admitted.get(handId);
    if (!item || !hand || !due(item, day)) throw new Error('오늘 다시 풀 수 있는 문항이 아니에요. 홈에서 복습할 문제를 확인해 주세요.');
    const stage = hand.stages[0];
    if (!stage.options.some(o => o.id === optionId)) throw new Error('문제에 있는 행동을 선택해 주세요.');
    const correct = stage.acceptedOptionIds.includes(optionId), book = getBook();
    item.pending = !correct;
    item.last = {day, optionId, correct, missedDay: item.missedDay};
    if (book.date !== day) { book.date = day; book.dayAttempts = 0; book.dayCorrect = 0; }
    book.attempts++;
    book.dayAttempts++;
    if (correct) { book.correct++; book.dayCorrect++; }
    persist();
    return retryResult(handId);
  }
  return {record, reconcile, retrySummary, nextRetry, submitRetry, retryResult};
}

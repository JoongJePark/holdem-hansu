import {createMistakeReview, emptyMistakeReview, readMistakeReview} from './mistake-review.js';

// Device-local hand lessons, including hands that end before the river.
import {chooseComparisonSet} from './paired-hands.js';

export const DAILY_HANDS = 3;
export const STREETS = Object.freeze(['preflop', 'flop', 'turn', 'river']);
export const HAND_SESSION_VERSION = 1;
export const HAND_HISTORY_LIMIT = 40;
const DAY_MS = 86400000;
const KEY_PREFIX = 'holdem:hand-learning:v1:';

export const handSessionStorageKey = (identity = 'guest') => `${KEY_PREFIX}${encodeURIComponent(String(identity))}`;

export function kstHandDay(now = new Date()) {
  const time = new Date(now).getTime();
  if (!Number.isFinite(time)) throw new Error('Invalid date');
  return new Date(time + 9 * 3600000).toISOString().slice(0, 10);
}
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const dayOffset = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const validId = value => typeof value === 'string' && value.length > 0 && value.length < 300;
const clone = value => JSON.parse(JSON.stringify(value));
const stableHash = value => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return h >>> 0;
};
export const sessionDecisionCount = session => session.hands.reduce((count, hand) => count + hand.stages.length, 0);
export const isLastHandStage = session => session.stageIndex === session.hands[session.handIndex].stages.length - 1;
export const decisionKey = stage => stage.id || stage.street;
export const matchesDecision = (answer,stage) => (answer.stageId || answer.street) === decisionKey(stage);
const decisionCursor = session => session.hands.slice(0, session.handIndex).reduce((count, hand) => count + hand.stages.length, 0) + session.stageIndex;
const empty = identity => ({version: HAND_SESSION_VERSION, identity: String(identity), sessions: [], history: [], rewardUses: {}, rewardedIds: [], mistakeReview: emptyMistakeReview(), days: {}, totals: {sessions: 0, hands: 0, decisions: 0, firstTryCorrect: 0, assisted: 0}, currentStreak: 0, longestStreak: 0, lastCompletedDay: null});

function normalizeBank(pool) {
  if (!Array.isArray(pool)) throw new TypeError('Hand pool must be an array');
  const ids = new Set();
  return pool.map(hand => {
    if (!hand || !validId(String(hand.id ?? '')) || ids.has(String(hand.id))) throw new TypeError('Each hand needs a unique id');
    ids.add(String(hand.id));
    const singleDecision=hand.format==='answer-robustness-decision-v1';
    const computed=hand.format==='balanced-hand-v1'||singleDecision;
    if(singleDecision&&(hand.stages?.length!==1||hand.result?.endReason!=='decision-complete'))throw new TypeError('A robust decision contains exactly one public decision');
    if (!Array.isArray(hand.stages) || hand.stages.length < 1 || hand.stages.length > (computed?20:4)) throw new TypeError(`Hand ${hand.id} must have one to four stages`);
    const stages = hand.stages.map((stage, i) => {
      const street = computed ? stage?.street : STREETS[i];
      if(computed&&(!validId(stage?.id)||!['flop','turn','river'].includes(street)||!singleDecision&&i===0&&street!=='flop'||i>0&&(STREETS.indexOf(street)<STREETS.indexOf(hand.stages[i-1].street)||STREETS.indexOf(street)>STREETS.indexOf(hand.stages[i-1].street)+1)||hand.stages.slice(0,i).some(x=>x.id===stage.id)))throw new TypeError('Invalid computed decision sequence');
      if (!stage || stage.street !== street || !Array.isArray(stage.options) || !stage.options.length || !Array.isArray(stage.acceptedOptionIds) || !stage.acceptedOptionIds.length || !stage.acceptedOptionIds.every(validId)) throw new TypeError(`Invalid ${street} stage in hand ${hand.id}`);
      const optionIds = stage.options.map(o => String(o?.id ?? ''));
      if (optionIds.some(x => !validId(x)) || new Set(optionIds).size !== optionIds.length || stage.acceptedOptionIds.some(id => !optionIds.includes(id))) throw new TypeError(`Invalid options in ${street} stage in hand ${hand.id}`);
      if (stage.preferredOptionId != null && !optionIds.includes(String(stage.preferredOptionId))) throw new TypeError(`Invalid preferred option in ${street} stage in hand ${hand.id}`);
      return clone({...stage, options: stage.options.map(option => ({...option, id: String(option.id)})), acceptedOptionIds: stage.acceptedOptionIds.map(String), preferredOptionId: stage.preferredOptionId == null ? stage.acceptedOptionIds[0] : String(stage.preferredOptionId)});
    });
    return clone({...hand, id: String(hand.id), stages});
  });
}

function normalizeSession(s) {
  try {
    if (!s || !validId(s.id) || !['daily', 'practice'].includes(s.mode) || !validDay(s.date) || !Array.isArray(s.hands) || s.hands.length !== DAILY_HANDS || !Array.isArray(s.handIds) || s.handIds.length !== DAILY_HANDS || !Number.isInteger(s.handIndex) || s.handIndex < 0 || s.handIndex >= DAILY_HANDS || !Number.isInteger(s.stageIndex) || s.stageIndex < 0 || s.stageIndex >= 20 || !Array.isArray(s.answers) || typeof s.completed !== 'boolean') return null;
    const hands = normalizeBank(s.hands);
    if (new Set(s.handIds).size !== DAILY_HANDS || hands.some((h, i) => h.id !== s.handIds[i])) return null;
    if (s.stageIndex >= hands[s.handIndex].stages.length) return null;
    const cursor = decisionCursor({...s, hands});
    const flatStages = hands.flatMap(hand => hand.stages.map(stage => ({hand, stage})));
    if (s.completed ? s.answers.length !== flatStages.length : s.answers.length < cursor || s.answers.length > cursor + 1) return null;
    for (let i = 0; i < s.answers.length; i++) {
      const a = s.answers[i], {hand, stage} = flatStages[i];
      if (!a || a.handId !== hand.id || !matchesDecision(a,stage) || !stage.options.some(o => String(o.id) === a.optionId) || typeof a.correct !== 'boolean' || typeof a.assisted !== 'boolean' || typeof a.revealed !== 'boolean' || a.correct && a.assisted || a.revealed !== a.assisted || a.assisted && !stage.acceptedOptionIds.includes(a.correctOptionId) || i < cursor && !a.correct && !a.assisted || i === cursor && a.correct && a.assisted) return null;
    }
    if (s.completed && (s.handIndex !== DAILY_HANDS - 1 || !isLastHandStage({...s, hands}) || s.answers.some(a => !a.correct && !a.assisted))) return null;
    return {...s, hands};
  } catch { return null; }
}
function normalize(value, identity) {
  const state = empty(identity);
  if (!value || value.version !== HAND_SESSION_VERSION || value.identity !== String(identity)) return state;
  state.sessions = Array.isArray(value.sessions) ? value.sessions.map(normalizeSession).filter(Boolean) : [];
  state.mistakeReview = readMistakeReview(value.mistakeReview);
  state.history = Array.isArray(value.history) ? value.history.filter(h => h && validId(h.id) && validDay(h.date) && ['daily', 'practice'].includes(h.mode)).slice(0, HAND_HISTORY_LIMIT) : [];
  state.rewardUses = value.rewardUses && typeof value.rewardUses === 'object' && !Array.isArray(value.rewardUses) ? Object.fromEntries(Object.entries(value.rewardUses).filter(([id, use]) => validId(id) && use && typeof use.consumer === 'string').slice(-1000)) : {};
  state.rewardedIds = Array.isArray(value.rewardedIds) ? [...new Set(value.rewardedIds.filter(validId))].slice(-1000) : [];
  for (const [day, d] of Object.entries(value.days || {}).slice(-400)) if (validDay(day) && d && Number.isInteger(d.sessions) && d.sessions >= 0) state.days[day] = d;
  if (value.totals) for (const field of Object.keys(state.totals)) {
    if (Number.isSafeInteger(value.totals[field]) && value.totals[field] >= 0) state.totals[field] = value.totals[field];
  }
  state.currentStreak = Number.isInteger(value.currentStreak) && value.currentStreak >= 0 ? value.currentStreak : 0;
  state.longestStreak = Number.isInteger(value.longestStreak) && value.longestStreak >= 0 ? value.longestStreak : 0;
  state.lastCompletedDay = validDay(value.lastCompletedDay) ? value.lastCompletedDay : null;
  return state;
}

function revealWrongAnswer(answer, stage) {
  answer.assisted = true;
  answer.revealed = true;
  answer.correctOptionId = stage.preferredOptionId;
}

export function createHandStore(storage, identity = 'guest', {now = () => new Date(), activePool = null, revealMistakesImmediately = false} = {}) {
  const key = handSessionStorageKey(identity);
  let persisted = true;
  let data;
  try { data = normalize(JSON.parse(storage?.getItem(key) || 'null'), identity); } catch { data = empty(identity); }
  const persist = () => { try { storage.setItem(key, JSON.stringify(data)); persisted = true; } catch { persisted = false; } };
  const currentNow = () => new Date(now());
  const admitted = new Map(activePool ? normalizeBank(activePool).map(hand => [hand.id, hand]) : []);
  const review = createMistakeReview({getBook: () => data.mistakeReview, admitted, clone, dayOf: kstHandDay, now: currentNow, persist});
  let changed = false;
  if(activePool){
    const stillAdmitted=hand=>{const current=admitted.get(hand.id);return current&&hand.format===current.format&&hand.bankVersion===current.bankVersion&&hand.stages.length===current.stages.length&&hand.stages.every((s,i)=>s.id===current.stages[i].id&&s.method?.sourceHash===current.stages[i].method?.sourceHash&&JSON.stringify(s.acceptedOptionIds)===JSON.stringify(current.stages[i].acceptedOptionIds));};
    for(const s of data.sessions)if(!s.completed&&!s.retired&&s.hands.some(h=>!stillAdmitted(h))){s.retired=true;s.retiredReason='questions-removed-from-active-bank';s.retiredAt=currentNow().toISOString();changed=true;}
    // Refresh teaching copy for the exact same decision, including completed
    // reviews. Scores, answers, cards, chips and evidence remain the snapshot's.
    for(const session of data.sessions)for(const hand of session.hands){
      if(!stillAdmitted(hand))continue;
      const current=admitted.get(hand.id);
      for(const [i,stage]of hand.stages.entries()){
        const next=current.stages[i];
        if(JSON.stringify({...stage,explanation:null})!==JSON.stringify({...next,explanation:null}))continue;
        if(JSON.stringify(stage.explanation)!==JSON.stringify(next.explanation)){
          stage.explanation=clone(next.explanation);changed=true;
        }
      }
    }
  }
  if (revealMistakesImmediately) {
    for (const session of data.sessions) {
      if (session.completed || session.retired) continue;
      const answer = session.answers.at(-1), hand = session.hands[session.handIndex], stage = hand.stages[session.stageIndex];
      if (answer && !answer.correct && !answer.revealed && answer.handId === hand.id && matchesDecision(answer, stage)) {
        revealWrongAnswer(answer, stage);
        changed = true;
      }
    }
  }
  if (activePool && review.reconcile(data.sessions)) changed = true;
  if (changed) persist();
  const snapshot = () => clone({...data, persisted});
  const getSession = id => { const s = data.sessions.find(x => x.id === id&&!x.retired); return s ? clone(s) : null; };
  const find = id => data.sessions.find(x => x.id === id);
  const todayCompleted = day => Boolean(data.days[day]?.dailyCompleted);
  const begin = (pool, mode, rewardProof) => {
    const date = kstHandDay(currentNow());
    const existing = data.sessions.find(s => s.mode === mode && !s.completed && !s.retired && (mode === 'practice' || s.date === date));
    if (existing) return clone(existing);
    if (mode === 'daily') {
      if (todayCompleted(date)) throw new Error('Daily session already completed today');
    } else {
      if (!rewardProof?.earned || !validId(rewardProof.id)) throw new Error('An earned reward is required');
      const priorUse = data.rewardUses[rewardProof.id];
      if (priorUse) throw new Error('Reward already used');
    }
    const hands = normalizeBank(pool);
    if (hands.length < DAILY_HANDS) throw new Error('At least three unique hands are required');
    const recentHistory = data.history;
    const pending = data.sessions.filter(s => !s.completed && !s.retired);
    const paired = mode === 'daily' && chooseComparisonSet(hands, [...pending].reverse().concat(recentHistory), id => stableHash(`${date}:${id}`));
    const selected = paired || (() => {
      const recent = new Set([...recentHistory.flatMap(h => h.handIds || []), ...pending.flatMap(s => s.handIds || [])]);
      const recentThemes = new Set([
        ...recentHistory.flatMap(h => h.themes || []),
        ...pending.flatMap(s => s.hands.flatMap(h => [h.themeId ?? h.theme].filter(x => typeof x === 'string'))),
      ]);
      const selected = [];
      const limitShortHands = !hands.every(h=>h.format==='answer-robustness-decision-v1')&&hands.filter(h => h.stages.at(-1).street === 'river').length >= DAILY_HANDS - 1;
      while (selected.length < DAILY_HANDS) {
        const score = h => {
          const theme=h.themeId ?? h.theme;
          return (recent.has(h.id) ? 30 : 0)
            + (theme && recentThemes.has(theme) ? 3 : 0)
            + (theme && selected.some(x=>(x.themeId ?? x.theme)===theme) ? 12 : 0)
            + (h.heroPostflopPosition && selected.some(x=>x.heroPostflopPosition===h.heroPostflopPosition) ? 8 : 0)
            + (h.potType && selected.some(x=>x.potType===h.potType) ? 5 : 0);
        };
        const next=hands.filter(h=>!selected.some(x=>x.id===h.id) && (!limitShortHands || h.stages.at(-1).street === 'river' || !selected.some(x=>x.stages.at(-1).street !== 'river'))).sort((a,b)=>score(a)-score(b)
          || stableHash(`${date}:${a.id}`)-stableHash(`${date}:${b.id}`) || a.id.localeCompare(b.id))[0];
        selected.push(next);
      }
      return selected;
    })();
    if (new Set(selected.map(h => h.id)).size !== DAILY_HANDS) throw new Error('Three unique hands are required');
    const session = {id: `hand-${mode}-${date}-${Math.random().toString(36).slice(2, 11)}`, mode, date, handIds: selected.map(h => h.id), hands: clone(selected), snapshotVersion: 1, handIndex: 0, stageIndex: 0, answers: [], completed: false, completedAt: null, creditedDay: null, rewardId: mode === 'practice' ? rewardProof.id : null, createdAt: currentNow().toISOString()};
    if (paired) session.comparisonPair = true;
    if (mode === 'practice') { data.rewardUses[rewardProof.id] = {consumer: `practice:${session.id}`, at: currentNow().toISOString()}; data.rewardedIds.push(rewardProof.id); }
    if (mode === 'daily') {
      const previousDay = dayOffset(date, -1);
      data.sessions = data.sessions.filter(s => s.mode !== 'daily' || s.completed || s.date === date || s.date === previousDay);
    }
    data.sessions.push(session);
    const completedSessions = data.sessions.filter(s => s.completed).slice(-8);
    const todayDaily = data.sessions.find(s => s.mode === 'daily' && s.date === kstHandDay(currentNow()) && s.completed);
    if (todayDaily && !completedSessions.some(s => s.id === todayDaily.id)) completedSessions.push(todayDaily);
    data.sessions = [...data.sessions.filter(s => !s.completed), ...completedSessions];
    persist(); return clone(session);
  };
  const daily = pool => {
    const date = kstHandDay(currentNow());
    const existing = data.sessions.find(s => s.mode === 'daily' && s.date === date && !s.completed&&!s.retired);
    if (existing) return clone(existing);
    if (todayCompleted(date)) return null;
    return begin(pool, 'daily');
  };
  const startDaily = pool => {
    const result = daily(pool);
    if (!result) throw new Error('Daily session already completed today');
    return result;
  };
  const startPractice = (pool, rewardProof) => {
    const existing = data.sessions.find(s => s.mode === 'practice' && !s.completed&&!s.retired);
    return existing ? clone(existing) : begin(pool, 'practice', rewardProof);
  };
  const stageContext = s => s.hands[s.handIndex]?.stages[s.stageIndex];
  const answer = (sessionId, optionId) => {
    const s = find(sessionId); if (!s || s.completed || s.retired) throw new Error('Session unavailable');
    if (s.handIndex >= DAILY_HANDS) throw new Error('Session is complete');
    if (s.answers.some(a => a.handId === s.handIds[s.handIndex] && matchesDecision(a,stageContext(s)))) throw new Error('Current stage is locked; use next');
    const stage = stageContext(s), option = stage.options.find(o => o.id === String(optionId));
    if (!option) throw new Error('Invalid option for current stage');
    const correct = stage.acceptedOptionIds.includes(String(optionId));
    const selected = {handId: s.handIds[s.handIndex], street: stage.street, stageId: decisionKey(stage), optionId: String(optionId), correct, assisted: false, revealed: false, at: currentNow().toISOString()};
    s.answers.push(selected);
    if (!correct) {
      if (revealMistakesImmediately) revealWrongAnswer(selected, stage);
      review.record(s.hands[s.handIndex], selected);
    }
    persist(); return {correct, session: clone(s), answer: clone(selected)};
  };
  const unlockMistake = (sessionId, rewardProof) => {
    const s = find(sessionId); if (!s || s.completed || s.retired) throw new Error('Session unavailable');
    const a = s.answers.at(-1), stage = stageContext(s);
    if (!a || a.handId !== s.handIds[s.handIndex] || !matchesDecision(a,stageContext(s)) || a.correct) throw new Error('There is no wrong answer to unlock');
    if (a.assisted) return {accepted: true, session: clone(s), answer: clone(a), idempotent: true};
    if (!rewardProof?.earned || !validId(rewardProof.id)) throw new Error('An earned reward is required');
    const previous = data.rewardUses[rewardProof.id];
    const consumer = `unlock:${sessionId}:${s.handIndex}:${s.stageIndex}`;
    if (previous && previous.consumer !== consumer) throw new Error('Reward already used');
    data.rewardUses[rewardProof.id] ||= {consumer, at: currentNow().toISOString()};
    if (!data.rewardedIds.includes(rewardProof.id)) data.rewardedIds.push(rewardProof.id);
    revealWrongAnswer(a, stage);
    review.record(s.hands[s.handIndex], a);
    persist(); return {accepted: true, session: clone(s), answer: clone(a), idempotent: false};
  };
  const next = sessionId => {
    const s = find(sessionId); if (!s || s.completed || s.retired) throw new Error('Session unavailable');
    const a = s.answers.at(-1);
    if (!a || a.handId !== s.handIds[s.handIndex] || !matchesDecision(a,stageContext(s)) || (!a.correct && !a.assisted)) throw new Error('Answer or rewarded reveal required before continuing');
    if (!isLastHandStage(s)) s.stageIndex++;
    else if (s.handIndex < DAILY_HANDS - 1) { s.handIndex++; s.stageIndex = 0; }
    else { finalize(s); }
    persist(); return clone(s);
  };
  const finalize = s => {
    s.completed = true; s.completedAt = currentNow().toISOString();
    // Retention takes the final eight completed snapshots at the next start.
    data.sessions = [...data.sessions.filter(session => session.id !== s.id), s];
    const firstTry = s.answers.filter(a => a.correct && !a.assisted).length;
    const totalDecisions = sessionDecisionCount(s);
    const score = Math.round(100 * firstTry / totalDecisions);
    const day = kstHandDay(currentNow()), getsCredit = s.mode === 'daily' && s.date === day && !todayCompleted(day);
    s.creditedDay = getsCredit ? day : null;
    const assisted = s.answers.filter(a => a.assisted).length;
    const summary = {id: s.id, mode: s.mode, date: s.date, completedAt: s.completedAt, score, firstTryCorrect: firstTry, decisions: totalDecisions, totalDecisions, assisted, completedHands: DAILY_HANDS, creditedDay: s.creditedDay, handIds: [...s.handIds], themes: s.hands.map(h => h.themeId ?? h.theme).filter(x => typeof x === 'string')};
    data.history = [summary, ...data.history.filter(h => h.id !== s.id)].slice(0, HAND_HISTORY_LIMIT);
    data.totals.sessions++; data.totals.hands += DAILY_HANDS; data.totals.decisions += totalDecisions; data.totals.firstTryCorrect += firstTry; data.totals.assisted += assisted;
    if (getsCredit) {
      const d = data.days[day] || {sessions: 0, dailyCompleted: false}; d.sessions++; d.dailyCompleted = true; data.days[day] = d;
      data.currentStreak = data.lastCompletedDay && dayOffset(data.lastCompletedDay, 1) === day ? data.currentStreak + 1 : data.lastCompletedDay === day ? data.currentStreak : 1;
      data.lastCompletedDay = day; data.longestStreak = Math.max(data.longestStreak, data.currentStreak);
    }
  };
  const summary = sessionId => {
    const s = find(sessionId); if (!s) return null;
    const firstTryCorrect = s.answers.filter(a => a.correct && !a.assisted).length;
    const assisted = s.answers.filter(a => a.assisted).length;
    const totalDecisions = sessionDecisionCount(s);
    return {id: s.id, mode: s.mode, date: s.date, completed: s.completed, score: Math.round(firstTryCorrect / totalDecisions * 100), firstTryCorrect, decisions: s.answers.length, totalDecisions, assisted, completedHands: s.completed ? DAILY_HANDS : s.handIndex, creditedDay: s.creditedDay};
  };
  const stats = () => clone({today: kstHandDay(currentNow()), currentStreak: data.lastCompletedDay && [kstHandDay(currentNow()), dayOffset(kstHandDay(currentNow()), -1)].includes(data.lastCompletedDay) ? data.currentStreak : 0, longestStreak: data.longestStreak, lastCompletedDay: data.lastCompletedDay, todayCompleted: todayCompleted(kstHandDay(currentNow())), todaySessions: data.days[kstHandDay(currentNow())]?.sessions || 0, totalSessions: data.totals.sessions, totalHands: data.totals.hands, totalDecisions: data.totals.decisions, firstTryCorrect: data.totals.firstTryCorrect, assisted: data.totals.assisted, history: data.history});
  const clear = () => { data = empty(identity); try { storage.removeItem(key); persisted = true; return true; } catch { persisted = false; return false; } };
  return {get state() { return snapshot(); }, snapshot, daily, startDaily, startPractice, getSession, active: id => getSession(id), answer, unlockMistake, next, summary, stats, history: () => clone(data.history), clear,
    retrySummary: review.retrySummary, nextRetry: review.nextRetry, submitRetry: review.submitRetry, retryResult: review.retryResult};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandStore, DAILY_HANDS, STREETS, handSessionStorageKey, kstHandDay, sessionDecisionCount, isLastHandStage} from '../src/hand-session.js';

const memory = () => {
  const values = new Map();
  return {getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k), values};
};
const pool = Array.from({length: 5}, (_, h) => ({id:`h${h}`, hero:'As Kd', villain:'Qc Qh', board:['2s','7d','9c'], stages:STREETS.map((street, i) => ({street, options:[{id:'check',label:'Check',type:'check'},{id:'bet',label:'Bet',type:'bet',amount:10}], acceptedOptionIds:[i % 2 ? 'bet' : 'check'], preferredOptionId:i % 2 ? 'bet' : 'check', explanation:`${street} explanation`}))}));
const reward = id => ({id, earned:true});

test('creates deterministic daily three-hand / twelve-decision session and resumes it', () => {
  const storage = memory(); let now = new Date('2026-10-25T15:30:00Z');
  const a = createHandStore(storage, 'alice', {now: () => now}), first = a.startDaily(pool);
  assert.equal(first.hands.length, DAILY_HANDS); assert.equal(first.date, '2026-10-26');
  assert.equal(a.startDaily(pool).id, first.id);
  const same = createHandStore(storage, 'alice', {now: () => now});
  assert.equal(same.getSession(first.id).handIds.join(','), first.handIds.join(','));
  assert.equal(same.state.sessions[0].hands[0].stages.length, 4);
  assert.equal(handSessionStorageKey('alice'), 'holdem:hand-learning:v1:alice');
});

test('wrong choices lock; earned reward reveals and explicit Next advances without applying the wrong option', () => {
  const store = createHandStore(memory(), 'g', {now: () => new Date('2026-10-26T00:00:00Z')});
  const s = store.startDaily(pool);
  assert.equal(store.answer(s.id, 'bet').correct, false);
  assert.throws(() => store.answer(s.id, 'check'), /locked/);
  assert.throws(() => store.next(s.id), /rewarded reveal/);
  assert.throws(() => store.unlockMistake(s.id, {id:'none', earned:false}), /earned reward/);
  const unlocked = store.unlockMistake(s.id, reward('ad-1'));
  assert.equal(unlocked.answer.revealed, true); assert.equal(unlocked.answer.correctOptionId, 'check');
  assert.equal(store.unlockMistake(s.id, reward('ad-1')).idempotent, true);
  store.next(s.id);
  assert.equal(store.getSession(s.id).stageIndex, 1);
  assert.throws(() => store.unlockMistake(s.id, reward('ad-1')), /wrong answer/);
  assert.throws(() => store.startPractice(pool, reward('ad-1')), /already used/);
});

test('first-try answer plus Next walks all twelve stages and credits one same-day daily streak', () => {
  let now = new Date('2026-10-26T08:00:00Z');
  const store = createHandStore(memory(), 'g', {now: () => now}), s = store.startDaily(pool);
  for (let hand = 0; hand < 3; hand++) for (let stage = 0; stage < 4; stage++) {
    const current = store.getSession(s.id), item = current.hands[hand].stages[stage];
    store.answer(s.id, item.acceptedOptionIds[0]); store.next(s.id);
  }
  const result = store.summary(s.id);
  assert.equal(result.completed, true); assert.equal(result.score, 100); assert.equal(result.completedHands, 3); assert.equal(result.decisions, 12);
  assert.equal(store.stats().todayCompleted, true); assert.equal(store.stats().currentStreak, 1);
  assert.throws(() => store.startDaily(pool), /already completed/);
});

test('practice requires a fresh earned reward; rollover daily can finish without crediting next day', () => {
  let now = new Date('2026-10-26T14:59:00Z');
  const storage = memory(), store = createHandStore(storage, 'g', {now: () => now});
  assert.throws(() => store.startPractice(pool, {earned:false,id:'x'}), /earned reward/);
  const s = store.startDaily(pool);
  now = new Date('2026-10-26T15:01:00Z');
  for (let h = 0; h < 3; h++) for (let i = 0; i < 4; i++) {
    const stage = store.getSession(s.id).hands[h].stages[i]; store.answer(s.id, stage.acceptedOptionIds[0]); store.next(s.id);
  }
  assert.equal(kstHandDay(now), '2026-10-27');
  assert.equal(store.summary(s.id).creditedDay, null);
  assert.equal(store.stats().todayCompleted, false);
  const p = store.startPractice(pool, reward('practice-proof'));
  assert.equal(p.mode, 'practice');
  assert.equal(store.startPractice(pool, reward('another-proof')).id, p.id, 'unfinished practice resumes without requiring another reward');
  for (let h = 0; h < 3; h++) for (let i = 0; i < 4; i++) {
    const stage = store.getSession(p.id).hands[h].stages[i]; store.answer(p.id, stage.acceptedOptionIds[0]); store.next(p.id);
  }
  assert.throws(() => store.startPractice(pool, reward('practice-proof')), /already used/);
});

test('wrong river remains an incomplete hand until its reveal is explicitly advanced', () => {
  const store = createHandStore(memory(), 'river', {now: () => new Date('2026-10-26T08:00:00Z')});
  const s = store.startDaily(pool), hand = s.hands[0];
  for (let i = 0; i < 3; i++) { store.answer(s.id, hand.stages[i].acceptedOptionIds[0]); store.next(s.id); }
  const river = hand.stages[3], wrong = river.options.find(o => !river.acceptedOptionIds.includes(o.id));
  store.answer(s.id, wrong.id);
  assert.equal(store.summary(s.id).completedHands, 0);
  store.unlockMistake(s.id, reward('river-ad'));
  assert.equal(store.summary(s.id).completedHands, 0);
  store.next(s.id);
  assert.equal(store.summary(s.id).completedHands, 1);
});

test('all twelve errors can be rewarded and completed with zero first-try score and three completed hands', () => {
  const store = createHandStore(memory(), 'all-wrong', {now: () => new Date('2026-10-26T08:00:00Z')});
  const s = store.startDaily(pool);
  for (let h = 0; h < 3; h++) for (let i = 0; i < 4; i++) {
    const stage = s.hands[h].stages[i], wrong = stage.options.find(o => !stage.acceptedOptionIds.includes(o.id));
    store.answer(s.id, wrong.id); store.unlockMistake(s.id, reward(`error-ad-${h}-${i}`)); store.next(s.id);
  }
  assert.deepEqual(store.summary(s.id), {id:s.id, mode:'daily', date:'2026-10-26', completed:true, score:0, firstTryCorrect:0, decisions:12, totalDecisions:12, assisted:12, completedHands:3, creditedDay:'2026-10-26'});
  assert.equal(store.stats().todayCompleted, true);
});

test('unfinished practice resumes after KST rollover without consuming a second reward', () => {
  let now = new Date('2026-10-26T14:59:00Z');
  const store = createHandStore(memory(), 'practice-rollover', {now: () => now}), first = store.startPractice(pool, reward('practice-ad'));
  now = new Date('2026-10-26T15:01:00Z');
  const resumed = store.startPractice(pool, reward('second-ad'));
  assert.equal(resumed.id, first.id); assert.equal(resumed.date, '2026-10-26');
  assert.equal(store.state.rewardUses['second-ad'], undefined);
});

test('corrupt persisted sessions and partial totals normalize safely', () => {
  const storage = memory(), key = handSessionStorageKey('corrupt');
  storage.setItem(key, JSON.stringify({version:1, identity:'corrupt', sessions:[{id:'bad',mode:'daily',date:'2026-10-26',hands:[{stages:[]}],handIds:['h0','h1','h2'],handIndex:999,stageIndex:99,answers:[],completed:false}], totals:{sessions:4}}));
  const store = createHandStore(storage, 'corrupt', {now: () => new Date('2026-10-26T08:00:00Z')});
  assert.equal(store.state.sessions.length, 0);
  assert.deepEqual(store.stats(), {today:'2026-10-26',currentStreak:0,longestStreak:0,lastCompletedDay:null,todayCompleted:false,todaySessions:0,totalSessions:4,totalHands:0,totalDecisions:0,firstTryCorrect:0,assisted:0,history:[]});
});

test('daily selection ignores pool order and an active session keeps its original hand content', () => {
  const now = () => new Date('2026-10-26T08:00:00Z'), a = createHandStore(memory(), 'order-a', {now}), b = createHandStore(memory(), 'order-b', {now});
  const first = a.startDaily(pool), second = b.startDaily([...pool].reverse());
  assert.deepEqual(first.handIds, second.handIds);
  const altered = pool.map(h => ({...h, hero:'changed'}));
  assert.deepEqual(a.startDaily(altered).hands[0].hero, first.hands[0].hero);
});

test('today completed daily session remains available after more than eight completed practices', () => {
  const store = createHandStore(memory(), 'retain-daily', {now: () => new Date('2026-10-26T08:00:00Z')});
  const daily = store.startDaily(pool);
  const complete = id => {
    const current = store.getSession(id);
    for (let h = 0; h < 3; h++) for (let i = 0; i < 4; i++) {
      const stage = current.hands[h].stages[i]; store.answer(id, stage.acceptedOptionIds[0]); store.next(id);
    }
  };
  complete(daily.id);
  for (let i = 0; i < 10; i++) {
    const practice = store.startPractice(pool, reward(`retention-ad-${i}`));
    complete(practice.id);
  }
  assert.equal(store.getSession(daily.id).completed, true);
  assert.equal(store.state.sessions.filter(s => s.completed).length, 9, 'eight recent completed sessions plus today daily');
  assert.equal(store.state.sessions.find(s => s.mode === 'daily' && s.date === '2026-10-26').id, daily.id);
});

test('practice avoids hands and themes in unfinished daily and persists completed themes across reload', () => {
  const storage = memory(), now = () => new Date('2026-10-26T08:00:00Z');
  const themedPool = Array.from({length:9}, (_, i) => ({...pool[i % pool.length], id:`theme-hand-${i}`, themeId:`theme-${i}`}));
  const store = createHandStore(storage, 'theme-avoid', {now}), daily = store.startDaily(themedPool);
  const practice = store.startPractice(themedPool, reward('theme-ad'));
  assert.equal(daily.handIds.some(id => practice.handIds.includes(id)), false);
  const dailyThemes = new Set(daily.hands.map(h => h.themeId));
  assert.equal(practice.hands.some(h => dailyThemes.has(h.themeId)), false);
  for (let h = 0; h < 3; h++) for (let i = 0; i < 4; i++) {
    const stage = store.getSession(daily.id).hands[h].stages[i]; store.answer(daily.id, stage.acceptedOptionIds[0]); store.next(daily.id);
  }
  const reloaded = createHandStore(storage, 'theme-avoid', {now});
  const summary = reloaded.history().find(item => item.id === daily.id);
  assert.deepEqual(summary.themes, daily.hands.map(h => h.themeId));
  const nextPractice = reloaded.startPractice(themedPool, reward('theme-ad-2'));
  assert.equal(nextPractice.id, practice.id, 'pending practice resumes before choosing a new hand set');
});

test('starting a new daily retains only today and the immediately prior unfinished daily', () => {
  let now = new Date('2026-10-26T08:00:00Z');
  const store = createHandStore(memory(), 'daily-retention', {now: () => now});
  const day1 = store.startDaily(pool);
  now = new Date('2026-10-27T08:00:00Z');
  const day2 = store.startDaily(pool);
  assert.ok(store.getSession(day1.id), 'yesterday remains available to an already-open session');
  now = new Date('2026-10-28T08:00:00Z');
  const day3 = store.startDaily(pool);
  assert.equal(store.getSession(day1.id), null, 'older unfinished daily is pruned when a new daily starts');
  assert.ok(store.getSession(day2.id)); assert.ok(store.getSession(day3.id));
  assert.equal(store.summary(day2.id).creditedDay, null);
});

test('three-hand daily sets mix postflop positions, pot types and themes',()=>{
 const diverse=Array.from({length:24},(_,i)=>({...pool[i%pool.length],id:`variety-${i}`,theme:`theme-${i%6}`,heroPostflopPosition:i%2?'IP':'OOP',potType:Math.floor(i/2)%2?'three-bet':'single-raised'}));
 for(let day=1;day<=28;day++){
  const store=createHandStore(memory(),'guest',{now:()=>new Date(`2026-11-${String(day).padStart(2,'0')}T00:00:00Z`)});
  const s=store.startDaily(diverse);
  assert.equal(new Set(s.hands.map(h=>h.heroPostflopPosition)).size,2);
  assert.equal(new Set(s.hands.map(h=>h.potType)).size,2);
  assert.equal(new Set(s.hands.map(h=>h.theme)).size,3);
 }
});

test('mixed 1/2/4-stage hands stop on their terminal stage, resume, and score six of seven as 86', () => {
  const storage = memory(), now = () => new Date('2026-10-27T08:00:00Z');
  const mixed = [1, 2, 4].map((length, index) => ({...pool[index], id:`terminal-${length}`, stages:pool[index].stages.slice(0, length), result:{endReason:length === 1 ? 'hero-fold' : length === 2 ? 'all-in' : 'showdown'}}));
  let store = createHandStore(storage, 'mixed', {now});
  const session = store.startDaily(mixed);
  assert.equal(sessionDecisionCount(session), 7);
  let madeError = false, completedHands = 0;
  for (let i = 0; i < 7; i++) {
    const current = store.getSession(session.id), stage = current.hands[current.handIndex].stages[current.stageIndex];
    const terminal = isLastHandStage(current);
    if (terminal && !madeError) {
      store.answer(session.id, stage.options.find(o => !stage.acceptedOptionIds.includes(o.id)).id);
      assert.equal(store.summary(session.id).completedHands, completedHands);
      assert.throws(() => store.next(session.id), /rewarded reveal/);
      store = createHandStore(storage, 'mixed', {now});
      assert.equal(store.getSession(session.id).answers.at(-1).assisted, false);
      assert.throws(() => store.next(session.id), /rewarded reveal/);
      store.unlockMistake(session.id, reward('terminal-reveal'));
      assert.equal(store.summary(session.id).completedHands, completedHands);
      madeError = true;
    } else store.answer(session.id, stage.preferredOptionId);
    store.next(session.id);
    if (terminal) completedHands++;
    assert.equal(store.summary(session.id).completedHands, completedHands);
    store = createHandStore(storage, 'mixed', {now});
    assert.ok(store.getSession(session.id), 'variable-stage snapshots survive every cursor and completion');
  }
  const summary = store.summary(session.id);
  assert.equal(summary.score, 86);
  assert.equal(summary.firstTryCorrect, 6);
  assert.equal(summary.assisted, 1);
  assert.equal(summary.totalDecisions, 7);
  assert.equal(summary.decisions, 7);
  assert.equal(summary.completedHands, 3);
  assert.equal(summary.completed, true);
  assert.equal(store.stats().totalDecisions, 7);
  assert.equal(store.stats().todayCompleted, true);
  assert.equal(store.history()[0].totalDecisions, 7);
});

test('early-ending hands remain a minority when at least two full hands are available', () => {
  const mixed = [...pool.slice(0, 2), ...Array.from({length:12}, (_, i) => ({...pool[0], id:`short-${i}`, stages:pool[0].stages.slice(0, i % 2 + 1)}))];
  for (let day = 1; day <= 28; day++) {
    const store = createHandStore(memory(), 'short-mix', {now:() => new Date(`2026-11-${String(day).padStart(2, '0')}T00:00:00Z`)});
    const daily = store.startDaily(mixed);
    assert.ok(daily.hands.filter(h => h.stages.length < 4).length <= 1);
    const practice = store.startPractice(mixed, reward(`short-practice-${day}`));
    assert.ok(practice.hands.filter(h => h.stages.length < 4).length <= 1);
  }
});

test('rejects non-prefix streets and invalid saved cursors for early-ending hands', () => {
  const storage = memory(), now = () => new Date('2026-10-27T08:00:00Z');
  const mixed = pool.slice(0, 3).map(h => ({...h, stages:h.stages.slice(0, 1)}));
  let store = createHandStore(storage, 'cursor', {now});
  assert.throws(() => store.startDaily(mixed.map(h => ({...h, stages:[h.stages[0], {...h.stages[0], street:'river'}]}))), /Invalid flop/);
  const session = store.startDaily(mixed), raw = JSON.parse(storage.getItem(handSessionStorageKey('cursor')));
  raw.sessions[0].stageIndex = 1;
  storage.setItem(handSessionStorageKey('cursor'), JSON.stringify(raw));
  store = createHandStore(storage, 'cursor', {now});
  assert.equal(store.getSession(session.id), null);
});

test('larger bank avoids hands from older retained history, beyond the last three sessions',()=>{
 const now=()=>new Date('2026-10-28T00:00:00Z'),storage=memory(),baseline=createHandStore(memory(),'wide',{now}).startDaily(pool),oldId=baseline.handIds[0];
 const history=Array.from({length:4},(_,i)=>({id:`past-${i}`,mode:'practice',date:`2026-10-${27-i}`,handIds:i===3?[oldId]:[`absent-${i}`],themes:[]}));
 storage.setItem(handSessionStorageKey('wide'),JSON.stringify({version:1,identity:'wide',history}));
 const next=createHandStore(storage,'wide',{now}).startDaily(pool);assert(!next.handIds.includes(oldId));
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/core.mjs';
import {ballot,commitment,newTeam,seal,reveal,review,retire,lesson} from '../src/team.mjs';
const brief=digest('same synthetic brief');
const a=ballot(brief,'alpha','retry',digest('first'));
const b=ballot(brief,'bravo','reconcile',digest('second'));
const base=()=>newTeam(brief);
const sealed=(t,v)=>seal(t,v.author,commitment(brief,v.author,v.choice,v.evidence,v.nonce));
const ready=()=>reveal(reveal(sealed(sealed(base(),a),b),a),b);
const reviewed=()=>review(ready(),{reviewer:'charlie',choice:'reconcile',evidence:digest('new check')});
test('sealed contributions disclose neither answer nor evidence',()=>{const t=sealed(base(),a);assert.equal(t.ballots.length,0);assert.ok(!JSON.stringify(t).includes(a.evidence));assert.throws(()=>reveal(t,a))});
test('rejects changed answers and duplicate authors',()=>{const t=sealed(sealed(base(),a),b);assert.throws(()=>reveal(t,{...a,choice:'stop'}));assert.throws(()=>sealed(t,a));assert.throws(()=>reveal(reveal(t,a),a));assert.throws(()=>sealed(reveal(t,a),{...b,author:'delta'}))});
test('requires separate reviewer and complete reveal',()=>{assert.throws(()=>review(ready(),{reviewer:'alpha',choice:'retry',evidence:digest('x')}));assert.throws(()=>review(sealed(base(),a),{reviewer:'charlie',choice:'retry',evidence:digest('x')}));assert.throws(()=>lesson(ready()))});
test('preserves dissent and exports no privileges or raw inputs',()=>{const saved=JSON.parse(JSON.stringify(lesson(reviewed())));assert.deepEqual(saved.alternatives,['retry']);assert.deepEqual(saved.authority,[]);assert.equal(saved.choice,'reconcile');assert.equal(Object.hasOwn(saved,'seals'),false);assert.ok(!JSON.stringify(saved).includes(a.nonce))});
test('counterevidence retires rather than rewriting the original',()=>{const t=reviewed();const x=retire(t,digest('changed result'));assert.equal(x.finding.choice,'reconcile');assert.equal(x.ballots.length,2);assert.throws(()=>lesson(x));assert.throws(()=>retire(t,t.finding.evidence))});

test('a cold worker gets no retry authority from a negative lookup even when retry won the exercise',()=>{
  const saved = lesson(review(ready(),{reviewer:'charlie',choice:'retry',evidence:digest('bounded retry case')}));
  assert.match(saved.check,/negative or delayed lookup is not retry authority/i);
  assert.match(saved.check,/independently authorized retry must reuse the original effect key/i);
  assert.deepEqual(saved.authority,[]);
});

const cloneReviewed=()=>JSON.parse(JSON.stringify(reviewed()));
test('lesson rejects raw post-review changes rather than exporting them',()=>{
  const t=cloneReviewed();
  t.finding.evidence='SYNTHETIC-LEAK-MARKER';
  t.ballots[0].choice='SYNTHETIC-RAW-PROMPT';
  assert.throws(()=>lesson(t),error=>!error.message.includes('SYNTHETIC-'));
  for(const mutate of [
    t=>t.brief='SYNTHETIC-RAW-BRIEF',
    t=>t.finding.choice='SYNTHETIC-RAW-FINDING',
    t=>t.ballots[0].choice='SYNTHETIC-RAW-ALTERNATIVE',
  ]){
    const item=cloneReviewed();
    mutate(item);
    assert.throws(()=>lesson(item),error=>!error.message.includes('SYNTHETIC-'));
  }
});
test('lesson checks the complete seal/reveal and review binding even after a JSON round trip',()=>{
  const mutations=[
    ['brief digest',t=>t.brief=digest('different brief')],
    ['seal digest',t=>t.seals.alpha=digest('different seal')],
    ['extra seal',t=>t.seals.delta=digest('unrevealed seal')],
    ['missing seal',t=>delete t.seals.alpha],
    ['foreign seal',t=>t.seals.outside=digest('foreign')],
    ['missing ballot',t=>t.ballots.pop()],
    ['duplicated author',t=>t.ballots[1]=structuredClone(t.ballots[0])],
    ['ballot evidence',t=>t.ballots[0].evidence=digest('different evidence')],
    ['ballot choice',t=>t.ballots[0].choice='stop'],
    ['ballot nonce',t=>t.ballots[0].nonce=t.ballots[0].nonce==='0'.repeat(48)?'1'.repeat(48):'0'.repeat(48)],
    ['reviewer self-review',t=>t.finding.reviewer='alpha'],
    ['reviewer changed',t=>t.finding.reviewer='delta'],
    ['reviewed choice changed',t=>t.finding.choice='retry'],
    ['review evidence changed',t=>t.finding.evidence=digest('different review')],
    ['review integrity digest changed',t=>t.finding.reviewDigest=digest('changed review digest')],
    ['review integrity digest missing',t=>delete t.finding.reviewDigest],
    ['invalid retirement flag',t=>t.retired='false'],
    ['unexpected counterevidence',t=>t.counterevidence=digest('counter')],
    ['unexpected root field',t=>t.extra='raw'],
    ['unexpected finding field',t=>t.finding.extra='raw'],
    ['unexpected ballot field',t=>t.ballots[0].extra='raw'],
    ['array extension',t=>t.ballots.extra='raw'],
    ['array hole',t=>delete t.ballots[0]],
  ];
  for(const [label,mutate] of mutations){
    const t=cloneReviewed();
    mutate(t);
    assert.throws(()=>lesson(t),undefined,label);
  }
  const t=cloneReviewed();
  const saved=lesson(t);
  assert.deepEqual(Object.keys(saved).sort(),['alternatives','authority','brief','check','choice','evidence','kind']);
  assert.deepEqual(saved.alternatives,['retry']);
  assert.deepEqual(saved.authority,[]);
  assert.ok(!JSON.stringify(saved).includes('reviewDigest'));
  assert.ok(!JSON.stringify(saved).includes(a.nonce));
});
test('lesson rejects accessor and symbol fields without reading raw data',()=>{
  const t=cloneReviewed();
  let getterCalls=0;
  Object.defineProperty(t.finding,'evidence',{enumerable:true,get(){getterCalls++;return 'SYNTHETIC-RAW';}});
  assert.throws(()=>lesson(t));
  assert.equal(getterCalls,0);
  const other=cloneReviewed();
  other[Symbol('hidden')]='SYNTHETIC-RAW';
  assert.throws(()=>lesson(other));
});
test('returned team stages isolate prior snapshots and are immutable',()=>{
  const t=base();
  const first=sealed(t,a);
  const second=sealed(first,b);
  const submitted={...a};
  const firstReveal=reveal(second,submitted);
  submitted.choice='stop';
  assert.equal(firstReveal.ballots[0].choice,'retry');
  assert.equal(t.ballots.length,0);
  assert.equal(first.ballots.length,0);
  assert.ok(Object.isFrozen(firstReveal));
  assert.ok(Object.isFrozen(firstReveal.seals));
  assert.ok(Object.isFrozen(firstReveal.ballots));
  assert.ok(Object.isFrozen(firstReveal.ballots[0]));
  const r=reviewed();
  assert.ok(Object.isFrozen(r.finding));
  assert.throws(()=>{r.finding.choice='retry';},TypeError);
  assert.deepEqual(lesson(r),lesson(JSON.parse(JSON.stringify(r))));
});
test('every transition refuses a malformed prior snapshot and retired export remains closed',()=>{
  const malformedBase={...base(),brief:'raw'};
  assert.throws(()=>seal(malformedBase,a.author,commitment(brief,a.author,a.choice,a.evidence,a.nonce)));
  const malformedSeals=JSON.parse(JSON.stringify(sealed(sealed(base(),a),b)));
  malformedSeals.extra='raw';
  assert.throws(()=>reveal(malformedSeals,a));
  const malformedReveal=JSON.parse(JSON.stringify(ready()));
  malformedReveal.ballots[0].evidence=digest('changed');
  assert.throws(()=>review(malformedReveal,{reviewer:'charlie',choice:'reconcile',evidence:digest('new check')}));
  const malformedReviewed=cloneReviewed();
  malformedReviewed.finding.evidence=digest('changed');
  assert.throws(()=>retire(malformedReviewed,digest('counter')));
  const retired=JSON.parse(JSON.stringify(retire(reviewed(),digest('counter'))));
  assert.throws(()=>lesson(retired));
  delete retired.counterevidence;
  assert.throws(()=>lesson(retired));
});

test('a valid three-contributor transcript preserves both alternatives and a separate reviewer',()=>{
  const third=ballot(brief,'charlie','stop',digest('third synthetic evidence'));
  let t=base();
  for(const v of [a,b,third])t=sealed(t,v);
  t=reveal(t,a);
  assert.throws(()=>review(t,{reviewer:'delta',choice:'retry',evidence:digest('early')}));
  t=reveal(reveal(t,b),third);
  const r=review(t,{reviewer:'delta',choice:'stop',evidence:digest('third reviewed')});
  const saved=lesson(JSON.parse(JSON.stringify(r)));
  assert.equal(saved.choice,'stop');
  assert.deepEqual(saved.alternatives,['reconcile','retry']);
  assert.match(saved.check,/owner or evidence hold/);
  assert.deepEqual(saved.authority,[]);
});

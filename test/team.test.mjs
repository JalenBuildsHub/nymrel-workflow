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

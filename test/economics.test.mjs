import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeRun,compareRuns} from '../src/economics.mjs';
const inference=(overrides={})=>({id:'call-1',agent:'agent-a',role:'execute',route:'provider/model',status:'completed',billing:'api',costMicros:42,
  usage:{input:100,cachedInput:20,output:40,reasoning:10},...overrides});
const run=(overrides={})=>{
  const value={caseId:'case-1',strategy:'baseline',rubric:'rubric-v1',outcome:'verified',evidenceDigest:'e'.repeat(64),criticalMisses:0,
    humanInterventions:0,...overrides};
  if(!Object.hasOwn(overrides,'attempts'))value.attempts=[inference({id:value.strategy+'/'+value.caseId+'/call-1'})];
  return value;
};
test('keeps cached/reasoning counts as subsets and separates agents and routes',()=>{
  const r=summarizeRun(run({attempts:[inference(),inference({id:'b',agent:'agent-b',role:'review',route:'other/model'})]}));
  assert.deepEqual([r.input,r.cachedInput,r.output,r.reasoning,r.apiSpendMicros,r.agents.length],[200,40,80,20,84,2]);
});
test('counts attempts lost to quota, failure and retry, even on rejected work',()=>{
  const r=compareRuns([run(),run({strategy:'short',outcome:'rejected',criticalMisses:1,attempts:[
    inference({status:'failed'}),inference({id:'b',status:'quota',usage:null,costMicros:0})]})])[1];
  assert.deepEqual([r.verified,r.apiSpendMicros,r.failed,r.quota,r.unknownUsage,r.apiSpendMicrosPerVerified],[0,42,1,1,1,null]);
});
test('does not call included quota free or missing billing zero',()=>{
  const r=compareRuns([run(),run({strategy:'short',attempts:[inference({billing:'included',costMicros:null,usage:null}),
    inference({id:'b',costMicros:null}),inference({id:'c',billing:'unknown',costMicros:null})]})])[1];
  assert.deepEqual([r.includedCalls,r.unknownApiCost,r.unknownBilling,r.apiSpendMicrosPerVerified],[1,1,1,null]);
});
test('exact API spend per verified result includes cost from unsuccessful cases',()=>{
  const r=compareRuns([run(),run({caseId:'c2',outcome:'blocked'}),run({strategy:'short'}),run({caseId:'c2',strategy:'short'})]);
  assert.deepEqual(r.map(x=>x.apiSpendMicrosPerVerified),[84,42]);
});
test('refuses unmatched cohorts, changed rubric and duplicated attempts',()=>{
  assert.throws(()=>compareRuns([run(),run({strategy:'short',caseId:'c2'})]),/unpaired/);
  assert.throws(()=>compareRuns([run(),run({strategy:'short',rubric:'v2'})]),/rubrics/);
  assert.throws(()=>summarizeRun(run({attempts:[inference(),inference()]})),/duplicate/);
});
test('verified requires evidence and no critical misses; rejects invalid usage',()=>{
  assert.throws(()=>summarizeRun(run({evidenceDigest:null})),/evidence/);
  assert.throws(()=>summarizeRun(run({evidenceDigest:['e'.repeat(64)]})),/evidence/);
  assert.throws(()=>summarizeRun(run({criticalMisses:1})),/evidence/);
  assert.throws(()=>summarizeRun(run({attempts:[inference({usage:{input:1,cachedInput:2,output:3,reasoning:0}})]})),/invalid/);
});

test('the same receipt cannot be counted across cases, strategies or changed route metadata',()=>{
  const repeated=inference({id:'one-stable-receipt',costMicros:100000000});
  const four=['baseline','short'].flatMap(strategy=>['case-1','case-2'].map(caseId=>
    run({strategy,caseId,attempts:[structuredClone(repeated)]})));
  assert.throws(()=>compareRuns(four),/duplicate attempt/i);
  assert.throws(()=>compareRuns([
    run({attempts:[repeated]}),
    run({strategy:'short',attempts:[{...repeated,route:'other/model',status:'failed'}]}),
  ]),/duplicate attempt/i);
  assert.throws(()=>compareRuns([
    run({attempts:[repeated]}),
    run({caseId:'case-2',outcome:'blocked',attempts:[repeated]}),
    run({strategy:'short'}),run({caseId:'case-2',strategy:'short'}),
  ]),/duplicate attempt/i);
});
test('distinct receipts across a paired cohort are counted once, preserving unsuccessful costs',()=>{
  const result=compareRuns([
    run({attempts:[inference({id:'receipt-a',costMicros:100000000})]}),
    run({caseId:'case-2',outcome:'blocked',attempts:[inference({id:'receipt-b',costMicros:50000000})]}),
    run({strategy:'short',attempts:[inference({id:'receipt-c',costMicros:20000000})]}),
    run({caseId:'case-2',strategy:'short',attempts:[inference({id:'receipt-d',costMicros:30000000})]}),
  ]);
  assert.deepEqual(result.map(x=>[x.verified,x.attempts,x.apiSpendMicros,x.apiSpendMicrosPerVerified]),[
    [1,2,150000000,150000000],[2,2,50000000,25000000],
  ]);
});

test('attempt identity must be an own data field, not a mutable getter',()=>{
  const attempt=inference();
  let reads=0;
  Object.defineProperty(attempt,'id',{enumerable:true,get(){reads++;return 'receipt-'+reads;}});
  assert.throws(()=>summarizeRun(run({attempts:[attempt]})),/invalid or duplicate attempt/);
  assert.equal(reads,0);
  const inherited=Object.assign(Object.create({id:'receipt'}),inference());
  delete inherited.id;
  assert.throws(()=>summarizeRun(run({attempts:[inherited]})),/invalid or duplicate attempt/);
});

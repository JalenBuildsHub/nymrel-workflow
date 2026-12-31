import {randomBytes} from 'node:crypto';
import {digest} from './core.mjs';
const sha=/^[a-f0-9]{64}$/;
const noncePattern=/^[a-f0-9]{48}$/;
const names=['alpha','bravo','charlie','delta'];
const choices=['retry','reconcile','stop'];
const fail=(b,m)=>{if(!b)throw Error(m)};
const isDigest=v=>typeof v==='string'&&sha.test(v);
const isNonce=v=>typeof v==='string'&&noncePattern.test(v);
const plain=v=>v!==null&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const ownValue=(v,k,m)=>{
  const d=Object.getOwnPropertyDescriptor(v,k);
  fail(d&&d.enumerable&&Object.hasOwn(d,'value'),m);
  return d.value;
};
function record(v,keys,m){
  fail(plain(v)&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),m);
  return Object.fromEntries(keys.map(k=>[k,ownValue(v,k,m)]));
}
function checkedBallot(value){
  const v=record(value,['author','choice','evidence','nonce'],'invalid ballot');
  fail(names.includes(v.author)&&choices.includes(v.choice)&&isDigest(v.evidence)&&isNonce(v.nonce),'invalid ballot');
  return v;
}
function checkedSeals(value){
  fail(plain(value),'invalid seals');
  const keys=Reflect.ownKeys(value);
  fail(keys.length<=names.length&&keys.every(k=>names.includes(k)),'invalid seals');
  const seals=record(value,keys,'invalid seals');
  fail(Object.values(seals).every(isDigest),'invalid seals');
  return seals;
}
function checkedBallots(value){
  fail(Array.isArray(value)&&Object.getPrototypeOf(value)===Array.prototype&&value.length<=names.length&&
    Reflect.ownKeys(value).length===value.length+1,'invalid ballots');
  return Array.from({length:value.length},(_,i)=>checkedBallot(ownValue(value,String(i),'invalid ballots')));
}
export const commitment=(brief,author,choice,evidence,nonce)=>{
  fail(isDigest(brief)&&names.includes(author)&&choices.includes(choice)&&isDigest(evidence)&&isNonce(nonce),'invalid commitment inputs');
  return digest({brief,author,choice,evidence,nonce});
};
export const ballot=(brief,author,choice,evidence)=>{
  fail(isDigest(brief),'invalid brief');
  return Object.freeze(checkedBallot({author,choice,evidence,nonce:randomBytes(24).toString('hex')}));
};
// Unsigned integrity binding only: a caller can recompute a whole valid
// transcript. This neither authenticates the reviewer nor establishes freshness.
const reviewDigest=(team,finding)=>digest({brief:team.brief,seals:team.seals,ballots:team.ballots,finding});
function checkedReview(team,value){
  const finding=record(value,['reviewer','choice','evidence'],'invalid review');
  fail(names.includes(finding.reviewer)&&!Object.hasOwn(team.seals,finding.reviewer)&&
    team.ballots.length===Object.keys(team.seals).length&&team.ballots.length>=2,
    'reviewer is not separate or reveal incomplete');
  fail(choices.includes(finding.choice)&&team.ballots.some(v=>v.choice===finding.choice)&&isDigest(finding.evidence),
    'review needs evidence and a contributed choice');
  return finding;
}
// Verify the whole serialized state and create a data-only snapshot before
// transition or export. Never project fields directly from mutable caller data.
function snapshot(value){
  fail(plain(value),'invalid team');
  const keys=['brief','seals','ballots','finding','retired'];
  const hasCounter=Object.hasOwn(value,'counterevidence');
  const t=record(value,hasCounter?[...keys,'counterevidence']:keys,'invalid team');
  fail(isDigest(t.brief)&&typeof t.retired==='boolean','invalid team');
  t.seals=checkedSeals(t.seals);
  t.ballots=checkedBallots(t.ballots);
  fail(!t.ballots.length||Object.keys(t.seals).length>=2,'invalid reveal phase');
  const shown=new Set();
  for(const v of t.ballots){
    fail(!shown.has(v.author)&&Object.hasOwn(t.seals,v.author)&&
      t.seals[v.author]===commitment(t.brief,v.author,v.choice,v.evidence,v.nonce),'invalid reveal commitment');
    shown.add(v.author);
  }
  if(t.finding===null){
    fail(!t.retired&&!hasCounter,'invalid retirement');
  }else{
    const raw=record(t.finding,['reviewer','choice','evidence','reviewDigest'],'invalid finding');
    const finding=checkedReview(t,{reviewer:raw.reviewer,choice:raw.choice,evidence:raw.evidence});
    fail(isDigest(raw.reviewDigest)&&raw.reviewDigest===reviewDigest(t,finding),'invalid review digest');
    t.finding={...finding,reviewDigest:raw.reviewDigest};
    fail(t.retired===hasCounter&&(!hasCounter||(isDigest(t.counterevidence)&&t.counterevidence!==finding.evidence)),
      'invalid retirement');
  }
  return t;
}
function immutable(value){
  const t=snapshot(value);
  Object.freeze(t.seals);
  t.ballots.forEach(Object.freeze);
  Object.freeze(t.ballots);
  if(t.finding)Object.freeze(t.finding);
  return Object.freeze(t);
}
export function newTeam(brief){
  fail(isDigest(brief),'invalid brief');
  return immutable({brief,seals:{},ballots:[],finding:null,retired:false});
}
export function seal(team,author,value){
  const t=snapshot(team);
  fail(!t.retired&&!t.ballots.length&&names.includes(author)&&isDigest(value)&&!Object.hasOwn(t.seals,author),'seal refused');
  return immutable({...t,seals:{...t.seals,[author]:value}});
}
export function reveal(team,value){
  const t=snapshot(team), v=checkedBallot(value);
  fail(!t.retired&&!t.finding&&Object.keys(t.seals).length>=2&&!t.ballots.some(x=>x.author===v.author)&&
    t.seals[v.author]===commitment(t.brief,v.author,v.choice,v.evidence,v.nonce),'reveal refused');
  return immutable({...t,ballots:[...t.ballots,v]});
}
export function review(team,value){
  const t=snapshot(team);
  fail(!t.retired&&!t.finding,'review refused');
  const finding=checkedReview(t,value);
  return immutable({...t,finding:{...finding,reviewDigest:reviewDigest(t,finding)}});
}
export function retire(team,counterevidence){
  const t=snapshot(team);
  fail(t.finding&&!t.retired&&isDigest(counterevidence)&&counterevidence!==t.finding.evidence,'supply changed evidence');
  return immutable({...t,retired:true,counterevidence});
}
export function lesson(team){
  const t=snapshot(team);
  fail(t.finding&&!t.retired,'lesson not current');
  const {choice,evidence}=t.finding;
  const alternatives=Object.freeze([...new Set(t.ballots.map(v=>v.choice).filter(c=>c!==choice))].sort());
  // Exact allowlisted lesson shape, choices, digests and fixed guidance only.
  return Object.freeze({kind:'synthetic-lesson-v1',brief:t.brief,choice,evidence,alternatives,
    check:choice==='reconcile'?'Look up the original effect key. For a matching effect, verify the exact destination; for an unknown or negative result, stop and escalate.':
      choice==='stop'?'Verify the owner or evidence hold remains active before any action.':
      'A negative or delayed lookup is not retry authority. Stop and reconcile; any independently authorized retry must reuse the original effect key.',
    authority:Object.freeze([])});
}

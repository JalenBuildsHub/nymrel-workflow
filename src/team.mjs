import {randomBytes} from 'node:crypto';
import {digest} from './core.mjs';
const sha=/^[a-f0-9]{64}$/;
const names=['alpha','bravo','charlie','delta'];
const choices=['retry','reconcile','stop'];
const fail=(b,m)=>{if(!b)throw Error(m)};
export const commitment=(brief,author,choice,evidence,nonce)=>digest({brief,author,choice,evidence,nonce});
export const ballot=(brief,author,choice,evidence)=>({author,choice,evidence,nonce:randomBytes(24).toString('hex')});
export function newTeam(brief){
  fail(typeof brief==='string'&&sha.test(brief),'invalid brief');
  return {brief,seals:{},ballots:[],finding:null,retired:false};
}
export function seal(team,author,value){
  fail(!team.retired&&!team.ballots.length&&names.includes(author)&&typeof value==='string'&&sha.test(value)&&!Object.hasOwn(team.seals,author),'seal refused');
  return {...team,seals:{...team.seals,[author]:value}};
}
export function reveal(team,v){
  fail(v&&Object.keys(v).length===4&&names.includes(v.author)&&choices.includes(v.choice)&&typeof v.evidence==='string'&&sha.test(v.evidence)&&typeof v.nonce==='string'&&/^[a-f0-9]{48}$/.test(v.nonce),'invalid ballot');
  fail(!team.retired&&!team.finding&&Object.keys(team.seals).length>=2&&!team.ballots.some(x=>x.author===v.author)&&team.seals[v.author]===commitment(team.brief,v.author,v.choice,v.evidence,v.nonce),'reveal refused');
  return {...team,ballots:[...team.ballots,{...v}]};
}
export function review(team,{reviewer,choice,evidence}){
  fail(!team.retired&&!team.finding&&names.includes(reviewer)&&!Object.hasOwn(team.seals,reviewer)&&team.ballots.length===Object.keys(team.seals).length&&team.ballots.length>=2,'reviewer is not separate or reveal incomplete');
  fail(choices.includes(choice)&&team.ballots.some(x=>x.choice===choice)&&typeof evidence==='string'&&sha.test(evidence),'review needs evidence and a contributed choice');
  return {...team,finding:{reviewer,choice,evidence}};
}
export function retire(team,counterevidence){
  fail(team.finding&&!team.retired&&typeof counterevidence==='string'&&sha.test(counterevidence)&&counterevidence!==team.finding.evidence,'supply changed evidence');
  return {...team,retired:true,counterevidence};
}
export function lesson(team){
  fail(team.finding&&!team.retired,'lesson not current');
  return {kind:'synthetic-lesson-v1',brief:team.brief,choice:team.finding.choice,evidence:team.finding.evidence,
    alternatives:[...new Set(team.ballots.map(v=>v.choice).filter(c=>c!==team.finding.choice))].sort(),
    check:team.finding.choice==='reconcile'?'Look up the original effect key. For a matching effect, verify the exact destination; for an unknown or negative result, stop and escalate.':
      team.finding.choice==='stop'?'Verify the owner or evidence hold remains active before any action.':
      'A negative or delayed lookup is not retry authority. Stop and reconcile; any independently authorized retry must reuse the original effect key.',
    authority:[]};
}

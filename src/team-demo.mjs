import {digest} from './core.mjs';
import {ballot,commitment,newTeam,seal,reveal,review,retire,lesson} from './team.mjs';
const brief=digest('Release request timed out after provider accepted it');
const a=ballot(brief,'alpha','retry',digest('no acknowledgement in UI'));
const b=ballot(brief,'bravo','reconcile',digest('provider receipt keyed by original intent'));
let team=newTeam(brief);
for(const v of [a,b])team=seal(team,v.author,commitment(brief,v.author,v.choice,v.evidence,v.nonce));
console.log('Both independent simulated contributions sealed before reveal.');
for(const v of [a,b])team=reveal(team,v);
team=review(team,{reviewer:'charlie',choice:'reconcile',evidence:digest('synthetic replay produces one release')});
const packet=JSON.parse(JSON.stringify(lesson(team)));
console.log(JSON.stringify(packet,null,2));
try {lesson(retire(team,digest('changed provider behavior')))} catch(e){console.log('Reusing invalidated lesson refused: '+e.message)}

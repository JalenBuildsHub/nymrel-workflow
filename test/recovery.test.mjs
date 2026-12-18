import {generateKeyPairSync,sign} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/core.mjs';
import {inspectRecovery} from '../src/recovery.mjs';
const keys=generateKeyPairSync('ed25519');
const other=generateKeyPairSync('ed25519');
const pub=keys.publicKey.export({type:'spki',format:'pem'});
const intent={key:'test-release',revision:'b'.repeat(40),artifact:digest('exact synthetic artifact'),host:'https://example.com',hold:false};
const make=(overrides={},key=keys.privateKey)=>{
  const receipt={key:intent.key,revision:intent.revision,artifact:intent.artifact,host:intent.host,deployment:'preview-existing',status:'found',...overrides};
  return {receipt,signature:sign(null,Buffer.from(digest(receipt),'hex'),key).toString('base64url')};
};
test('after lost acknowledgment a cold worker reconciles without submitting twice',()=>{
 const result=inspectRecovery(JSON.parse(JSON.stringify(intent)),JSON.parse(JSON.stringify(make())),pub);
 assert.deepEqual(result,{next:'verify-destination',reason:'effect-already-recorded',deployment:'preview-existing',mayRetry:false});
});
test('held or unknown effect never retries',()=>{
 assert.equal(inspectRecovery({...intent,hold:true},make(),pub).reason,'owner-hold');
 assert.equal(inspectRecovery(intent,null,pub).reason,'outcome-unknown');
 assert.equal(inspectRecovery(intent,make({status:'not-found',deployment:null}),pub).mayRetry,false);
});
test('rejects independently signed but stale, wrong-host, or different-key receipts',()=>{
 for(const altered of [{revision:'a'.repeat(40)},{host:'https://example.org'},{key:'another-release'},{artifact:digest('wrong build')}])
 assert.equal(inspectRecovery(intent,make(altered),pub).reason,'receipt-does-not-match-intent');
});
test('untrusted signer and tampered receipt fail closed',()=>{
 assert.equal(inspectRecovery(intent,make({},other.privateKey),pub).reason,'untrusted-receipt');
 const x=make();x.receipt.deployment='counterfeit';
 assert.equal(inspectRecovery(intent,x,pub).reason,'untrusted-receipt');
});
test('packet cannot supply its own trust root or change scope',()=>{
 assert.equal(inspectRecovery(intent,{...make(),key:pub},pub).reason,'invalid-receipt');
 assert.equal(inspectRecovery({...intent,host:'https://host.internal'},make(),pub).reason,'invalid-intent');
});

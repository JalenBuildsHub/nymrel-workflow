import { createPublicKey, verify } from 'node:crypto';
import { digest } from './core.mjs';
const pattern={id:/^[a-z][a-z0-9_-]{0,39}$/,rev:/^[0-9a-f]{40}$/,hash:/^[0-9a-f]{64}$/};
const exact=(o,n)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===n.length&&n.every(k=>Object.hasOwn(o,k));
const permittedHosts=new Set(['https://example.com','https://example.org']);
const good=(p,v)=>typeof v==='string'&&p.test(v);
export const receiptFields=['key','revision','artifact','host','deployment','status'];
/** Advisory, synthetic-only. Trust root is supplied by the verifier, not the packet. */
export function inspectRecovery(intent, signed, trustedKey) {
  const stop=(reason)=>({next:'stop-and-review',reason,mayRetry:false});
  if(!exact(intent,['key','revision','artifact','host','hold'])
    ||!good(pattern.id,intent.key)||!good(pattern.rev,intent.revision)
    ||!good(pattern.hash,intent.artifact)||!permittedHosts.has(intent.host)
    ||typeof intent.hold!=='boolean')return stop('invalid-intent');
  if(intent.hold)return stop('owner-hold');
  if(signed==null)return stop('outcome-unknown');
  if(!exact(signed,['receipt','signature'])||!exact(signed.receipt,receiptFields)
     ||!good(/^[A-Za-z0-9_-]{86}$/,signed.signature))return stop('invalid-receipt');
  const r=signed.receipt;
  let authentic=false;
  try{
    const key=createPublicKey(trustedKey);
    authentic=key.asymmetricKeyType==='ed25519'&&verify(null,Buffer.from(digest(r),'hex'),key,Buffer.from(signed.signature,'base64url'));
  }catch{}
  if(!authentic)return stop('untrusted-receipt');
  if(r.key!==intent.key||r.revision!==intent.revision||r.artifact!==intent.artifact||r.host!==intent.host)
    return stop('receipt-does-not-match-intent');
  if(r.status==='found'&&good(pattern.id,r.deployment))return {next:'verify-destination',reason:'effect-already-recorded',deployment:r.deployment,mayRetry:false};
  if(r.status==='not-found'&&r.deployment===null)return stop('negative-lookup-is-not-retry-authority');
  return stop('invalid-receipt');
}

import { createHash } from 'node:crypto';

const exact = (x, keys) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const sha = /^[0-9a-f]{64}$/;
const rev = /^[0-9a-f]{40}$/;
const id = /^[a-z][a-z0-9_-]{0,39}$/;
const assert = (v,m) => {if(!v) throw Error(m)};
const origin = u => {try {const x=new URL(u);return x.protocol==='https:' && !x.username && !x.password && x.origin===u;}catch{return false}};
const canon = v => v === null || typeof v !== 'object' ? JSON.stringify(v) :
  Array.isArray(v) ? '['+v.map(canon).join(',')+']' :
  '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';
export const digest = x => createHash('sha256').update(canon(x)).digest('hex');

export function validate(run) {
  assert(exact(run,['version','policy','events'])&&run.version===1&&Array.isArray(run.events)&&run.events.length<=10000,'invalid run');
  const p=run.policy;
  assert(exact(p,['revision','host','providers','allowPublish'])&&rev.test(p.revision)&&origin(p.host)&&typeof p.allowPublish==='boolean','invalid policy');
  assert(Array.isArray(p.providers)&&p.providers.length>0&&p.providers.length<=32&&p.providers.every(x=>typeof x==='string'&&id.test(x))&&new Set(p.providers).size===p.providers.length,'invalid providers');
  let previous=digest({version:1,policy:p}), active=null, test=null, artifact=null, deployment=null, observed=false;
  const decisions=new Map(), blocked=new Set(), effectKeys=new Set();
  for(const [i,e] of run.events.entries()){
    assert(exact(e,['seq','prev','kind','data','hash'])&&e.seq===i+1&&e.prev===previous&&digest({seq:e.seq,prev:e.prev,kind:e.kind,data:e.data})===e.hash,'chain mismatch');
    const d=e.data;
    switch(e.kind){
      case 'route':
        assert(exact(d,['provider','model','disclosure','costMicros'])&&p.providers.includes(d.provider)&&!blocked.has(d.provider)&&typeof d.model==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._/:+-]{0,79}$/.test(d.model)&&d.disclosure==='synthetic-only'&&Number.isSafeInteger(d.costMicros)&&d.costMicros>=0,'route denied');
        active=d.provider; break;
      case 'quota':
        assert(exact(d,['provider','resetAt'])&&active===d.provider&&(d.resetAt===null||(typeof d.resetAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(d.resetAt)&&!isNaN(Date.parse(d.resetAt)))),'invalid quota evidence');
        blocked.add(d.provider); active=null;break;
      case 'tested':
        assert(exact(d,['revision','logDigest'])&&active&&d.revision===p.revision&&sha.test(d.logDigest)&&!artifact,'tests do not match pinned source');
        test=d.logDigest;break;
      case 'built':
        assert(exact(d,['revision','testDigest','artifactDigest'])&&test!==null&&d.revision===p.revision&&d.testDigest===test&&sha.test(d.artifactDigest)&&!artifact,'artifact does not match tested source');
        artifact=d.artifactDigest;break;
      case 'intent':
        assert(exact(d,['key','artifactDigest'])&&artifact!==null&&d.artifactDigest===artifact&&id.test(d.key)&&!effectKeys.has(d.key)&&effectKeys.size===0&&p.allowPublish,'publication not authorized or already reserved');
        decisions.set(d.key,'pending');effectKeys.add(d.key);break;
      case 'deployed':
        assert(exact(d,['key','artifactDigest','deployment'])&&decisions.get(d.key)==='pending'&&d.artifactDigest===artifact&&id.test(d.deployment),'unknown or duplicate publication');
        decisions.set(d.key,'confirmed');deployment=d.deployment;break;
      case 'observed':
        assert(exact(d,['host','artifactDigest','deployment','probeDigest'])&&deployment!==null&&d.host===p.host&&d.artifactDigest===artifact&&d.deployment===deployment&&sha.test(d.probeDigest)&&!observed,'destination observation does not match deployment');
        observed=true;break;
      default: throw Error('unknown event');
    }
    previous=e.hash;
  }
  return {activeProvider:active, stage:observed?'destination-attested':deployment?'deployed-unverified':[...decisions.values()].includes('pending')?'reconcile-before-retry':artifact?'verified-build':'working',head:previous};
}
export function create(policy){const run={version:1,policy:structuredClone(policy),events:[]};validate(run);return run}
export function append(run,kind,data){const {head}=validate(run);const row={seq:run.events.length+1,prev:head,kind,data:structuredClone(data)};const next={...run,events:[...run.events,{...row,hash:digest(row)}]};validate(next);return next}

// Offline accounting only. This module never dispatches a request.
const integer = n => Number.isSafeInteger(n) && n >= 0;
const field = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(s);
const sum = (a,b) => {
  const v = a + b;
  if (!integer(v)) throw Error('usage total overflow');
  return v;
};
const counters = () => ({
  attempts: 0, input: 0, cachedInput: 0, output: 0, reasoning: 0,
  failed: 0, quota: 0, unknownUsage: 0, apiSpendMicros: 0, unknownApiCost: 0,
  includedCalls: 0, unknownBilling: 0,
});
function add(c,a) {
  c.attempts++;
  if (a.status === 'failed') c.failed++;
  if (a.status === 'quota') c.quota++;
  if (a.usage === null) c.unknownUsage++;
  else for (const k of ['input','cachedInput','output','reasoning']) c[k] = sum(c[k], a.usage[k]);
  if (a.billing === 'included') c.includedCalls++;
  if (a.billing === 'unknown') c.unknownBilling++;
  if (a.billing === 'api') {
    if (a.costMicros === null) c.unknownApiCost++;
    else c.apiSpendMicros = sum(c.apiSpendMicros, a.costMicros);
  }
}
function summarize(run, seen) {
  if (!run || !field(run.caseId) || !field(run.strategy) || !field(run.rubric) ||
      !['verified','rejected','blocked'].includes(run.outcome) || !integer(run.criticalMisses) ||
      !integer(run.humanInterventions) || !Array.isArray(run.attempts) ||
      (run.outcome === 'verified' && (run.criticalMisses !== 0 || typeof run.evidenceDigest !== 'string' || !/^[0-9a-f]{64}$/.test(run.evidenceDigest)))) {
    throw Error('invalid outcome or verification evidence');
  }
  const totals=counters(), agents=new Map();
  for (const a of run.attempts) {
    const id = a && Object.getOwnPropertyDescriptor(a,'id');
    if (!id || !id.enumerable || !Object.hasOwn(id,'value') || !field(id.value) || seen.has(id.value) ||
        !field(a.agent) || !field(a.role) || !field(a.route) ||
        !['completed','failed','quota','truncated'].includes(a.status) ||
        !['api','included','unknown'].includes(a.billing) ||
        (a.billing === 'api' ? a.costMicros !== null && !integer(a.costMicros) : a.costMicros !== null) ||
        (a.usage !== null && (!a.usage || !['input','cachedInput','output','reasoning'].every(k=>integer(a.usage[k])) ||
          a.usage.cachedInput > a.usage.input || a.usage.reasoning > a.usage.output))) {
      throw Error('invalid or duplicate attempt');
    }
    seen.add(id.value);
    const key = JSON.stringify([a.agent,a.role,a.route]);
    if (!agents.has(key)) agents.set(key,{agent:a.agent,role:a.role,route:a.route,...counters()});
    add(agents.get(key),a);
    add(totals,a);
  }
  return {caseId:run.caseId,strategy:run.strategy,rubric:run.rubric,outcome:run.outcome,
    criticalMisses:run.criticalMisses,humanInterventions:run.humanInterventions,
    ...totals,agents:[...agents.values()]};
}

export function summarizeRun(run) { return summarize(run, new Set()); }

export function compareRuns(runs) {
  if (!Array.isArray(runs) || !runs.length) throw Error('runs required');
  const strategies = new Map();
  const cases = new Map();
  const attempts = new Set();
  for (const raw of runs) {
    const r=summarize(raw, attempts);
    if (cases.has(r.caseId) && cases.get(r.caseId) !== r.rubric) throw Error('different rubrics for the same case');
    cases.set(r.caseId,r.rubric);
    if (!strategies.has(r.strategy)) strategies.set(r.strategy,new Map());
    const cohort=strategies.get(r.strategy);
    if (cohort.has(r.caseId)) throw Error('duplicate case within strategy');
    cohort.set(r.caseId,r);
  }
  if (strategies.size < 2 || [...strategies.values()].some(s=>s.size !== cases.size)) throw Error('unpaired strategies');
  return [...strategies].map(([strategy,rs])=>{
    const all=[...rs.values()];
    const total=k=>all.reduce((n,r)=>sum(n,r[k]),0);
    const verified=all.filter(r=>r.outcome==='verified').length;
    const apiSpendMicros=total('apiSpendMicros');
    return {strategy,cases:all.length,verified,criticalMisses:total('criticalMisses'),
      humanInterventions:total('humanInterventions'), attempts:total('attempts'), input:total('input'),
      cachedInput:total('cachedInput'),output:total('output'),reasoning:total('reasoning'),unknownUsage:total('unknownUsage'),
      apiSpendMicros,includedCalls:total('includedCalls'),failed:total('failed'),quota:total('quota'),
      unknownApiCost:total('unknownApiCost'),unknownBilling:total('unknownBilling'),
      apiSpendMicrosPerVerified:verified && !total('unknownApiCost') && !total('unknownBilling') ? apiSpendMicros/verified : null};
  });
}

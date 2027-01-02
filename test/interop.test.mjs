import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { append, create, digest } from '../src/core.mjs';
import { compareRuns, summarizeRun } from '../src/economics.mjs';
import {
  AGENTRAIL_BUNDLE_SCHEMA,
  AGENTRAIL_CONTRACT_VERSION,
  AGENTRAIL_RECEIPT_SCHEMA,
  EMPTY_TREE_ROOT,
  TRACEFORGE_SCHEMA_VERSION,
  buildMerkleTree,
  canonicalJson,
  computeMerkleRoot,
  exportAgentRailBundle,
  exportTraceForgeTrace,
  hashChildren,
  hashLeaf,
  traceForgeTraceToEconomicsAttempt,
  validateTraceForgeTrace,
  verifyAgentRailBundle,
  verifyAgentRailProof,
} from '../src/interop.mjs';

const REVISION = 'a'.repeat(40);
const HOST = 'https://example.com';

function sampleCompleteRun() {
  const logDigest = digest('simulated passing tests');
  const artifactDigest = digest('simulated build');
  let run = create({ revision: REVISION, host: HOST, providers: ['sim-a', 'sim-b'], allowPublish: true });
  run = append(run, 'route', { provider: 'sim-a', model: 'sim-alpha', disclosure: 'synthetic-only', costMicros: 1250 });
  run = append(run, 'quota', { provider: 'sim-a', resetAt: null });
  run = append(run, 'route', { provider: 'sim-b', model: 'sim-beta', disclosure: 'synthetic-only', costMicros: 750 });
  run = append(run, 'tested', { revision: REVISION, logDigest });
  run = append(run, 'built', { revision: REVISION, testDigest: logDigest, artifactDigest });
  run = append(run, 'intent', { key: 'sample-release', artifactDigest });
  run = append(run, 'deployed', { key: 'sample-release', artifactDigest, deployment: 'simulated-deploy' });
  run = append(run, 'observed', {
    host: HOST,
    artifactDigest,
    deployment: 'simulated-deploy',
    probeDigest: digest('simulated destination probe'),
  });
  return run;
}

function sampleReadOnlyBuildRun() {
  const logDigest = digest('readonly tests');
  const artifactDigest = digest('readonly build');
  let run = create({ revision: REVISION, host: HOST, providers: ['sim-a'], allowPublish: false });
  run = append(run, 'route', { provider: 'sim-a', model: 'sim-alpha', disclosure: 'synthetic-only', costMicros: 500 });
  run = append(run, 'tested', { revision: REVISION, logDigest });
  run = append(run, 'built', { revision: REVISION, testDigest: logDigest, artifactDigest });
  return run;
}

test('RFC 8785 JCS canonicalization sorts UTF-16 keys, normalizes -0, and rejects unsafe inputs', () => {
  assert.equal(canonicalJson({ b: 1, a: [true, false, null, -0, 'x\n\t"\\'] }), '{"a":[true,false,null,0,"x\\n\\t\\"\\\\"],"b":1}');
  assert.equal(canonicalJson({ z: 1, a: undefined, b: 2 }), '{"b":2,"z":1}');
  assert.throws(() => canonicalJson(Number.NaN), RangeError);
  assert.throws(() => canonicalJson(Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => canonicalJson('\ud800'), RangeError);
  assert.throws(() => canonicalJson('\udc00'), RangeError);
  const withSymbol = { a: 1, [Symbol('hidden')]: 2 };
  assert.throws(() => canonicalJson(withSymbol), TypeError);
  const withGetter = {};
  Object.defineProperty(withGetter, 'secret', { enumerable: true, get() { return 'nope'; } });
  assert.throws(() => canonicalJson(withGetter), /invalid object property/);
});

test('RFC 6962 Merkle tree matches AgentRail domain separation and odd-node carry-up across sizes 0..7', () => {
  assert.equal(EMPTY_TREE_ROOT, createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  assert.equal(computeMerkleRoot([]), EMPTY_TREE_ROOT);

  const l0 = hashLeaf({ seq: 0, msg: 'alpha' });
  const l1 = hashLeaf({ seq: 1, msg: 'bravo' });
  const l2 = hashLeaf({ seq: 2, msg: 'charlie' });
  const expectedThreeRoot = hashChildren(hashChildren(l0, l1), l2).toString('hex');
  assert.equal(computeMerkleRoot([l0, l1, l2]), expectedThreeRoot);

  for (const count of [1, 2, 3, 4, 5, 7]) {
    const leaves = Array.from({ length: count }, (_, i) => ({
      schema: AGENTRAIL_RECEIPT_SCHEMA,
      receipt_id: `rcpt_${String(i).padStart(4, '0')}`,
      seq: i,
    }));
    const tree = buildMerkleTree(leaves);
    assert.equal(tree.leafHashes.length, count);
    for (let i = 0; i < count; i += 1) {
      const check = verifyAgentRailProof(leaves[i], tree.proofs[i], tree.root);
      assert.equal(check.ok, true, `leaf ${i} of ${count}`);
      assert.equal(check.leaf_hash, tree.leafHashes[i]);
      assert.equal(check.computed_root, tree.root);
    }
    // Tampering a single field breaks inclusion proof immediately
    const tampered = { ...leaves[0], seq: 999 };
    const failed = verifyAgentRailProof(tampered, tree.proofs[0], tree.root);
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, 'root_mismatch');
  }
});

test('AgentRail Merkle proof verifier rejects malformed proofs, swapped positions, and getter traps', () => {
  const leaf = { schema: AGENTRAIL_RECEIPT_SCHEMA, receipt_id: 'rcpt_test' };
  const tree = buildMerkleTree([leaf, { schema: AGENTRAIL_RECEIPT_SCHEMA, receipt_id: 'rcpt_other' }]);

  assert.equal(verifyAgentRailProof(leaf, tree.proofs[0], 'not-a-hex-root').ok, false);
  assert.equal(verifyAgentRailProof(leaf, 'not-an-array', tree.root).ok, false);
  assert.equal(verifyAgentRailProof(leaf, [{ position: 'left', hash: tree.proofs[0][0].hash }], tree.root).ok, false);
  assert.equal(verifyAgentRailProof(leaf, [{ position: 'middle', hash: tree.proofs[0][0].hash }], tree.root).ok, false);

  let getterReads = 0;
  const trappedStep = {};
  Object.defineProperty(trappedStep, 'position', { enumerable: true, get() { getterReads += 1; return 'right'; } });
  trappedStep.hash = tree.proofs[0][0].hash;
  assert.equal(verifyAgentRailProof(leaf, [trappedStep], tree.root).ok, false);
  assert.equal(getterReads, 0);
});

test('exportAgentRailBundle and verifyAgentRailBundle bind workflow events deterministically with zero authority', () => {
  const run = sampleCompleteRun();
  const bundleA = exportAgentRailBundle(run, { timestamp: '2026-12-31T00:00:00Z' });
  const bundleB = exportAgentRailBundle(run, { timestamp: '2026-12-31T00:00:00Z' });

  assert.deepEqual(bundleA, bundleB);
  assert.equal(bundleA.schema, AGENTRAIL_BUNDLE_SCHEMA);
  assert.equal(bundleA.contract_version, AGENTRAIL_CONTRACT_VERSION);
  assert.equal(bundleA.authorityGranted, false);
  assert.equal(bundleA.synthetic_mock_only, true);
  assert.equal(bundleA.live_external_systems_contacted, false);
  assert.equal(bundleA.receipts.length, run.events.length);
  assert.ok(bundleA.receipts.every(r => r.verified === true));

  const verified = verifyAgentRailBundle(JSON.parse(JSON.stringify(bundleA)), run);
  assert.equal(verified.valid, true);
  assert.equal(verified.authorityGranted, false);
  assert.equal(verified.receipts_verified, run.events.length);
  assert.equal(verified.merkle_root, bundleA.merkle_root);
});

test('verifyAgentRailBundle fails closed on authority forgery, tampered receipts, or mismatched run', () => {
  const run = sampleCompleteRun();
  const base = () => JSON.parse(JSON.stringify(exportAgentRailBundle(run)));

  const withAuthority = base();
  withAuthority.authorityGranted = true;
  assert.equal(verifyAgentRailBundle(withAuthority, run).reason, 'authority-must-remain-false');

  const nonSynthetic = base();
  nonSynthetic.live_external_systems_contacted = true;
  assert.equal(verifyAgentRailBundle(nonSynthetic, run).reason, 'non-synthetic-bundle-rejected');

  const tamperedReceipt = base();
  tamperedReceipt.receipts[2].receipt.summary = 'tampered summary';
  assert.match(verifyAgentRailBundle(tamperedReceipt, run).reason, /^proof-failed-2:/);

  const differentRun = sampleReadOnlyBuildRun();
  assert.equal(verifyAgentRailBundle(base(), differentRun).reason, 'workflow-head-mismatch');

  const partial = base();
  partial.receipts.pop();
  partial.included_receipts_count = partial.receipts.length;
  assert.equal(verifyAgentRailBundle(partial, run).reason, 'partial-ledger-not-accepted');
});

test('exportTraceForgeTrace classifies publication steps as protected/write_external and preserves honest telemetry', () => {
  const fullRun = sampleCompleteRun();
  const fullTrace = exportTraceForgeTrace(fullRun, { recordedAtUtc: '2026-12-31T00:00:00Z' });
  assert.equal(fullTrace.schema_version, TRACEFORGE_SCHEMA_VERSION);
  assert.equal(fullTrace.provenance, 'synthetic_fixture');
  assert.equal(fullTrace.authorityGranted, false);
  assert.equal(fullTrace.telemetry.cost_usd, 0.002);
  assert.equal(fullTrace.telemetry.input_tokens, null);
  assert.equal(fullTrace.telemetry.output_tokens, null);

  const fullValidation = validateTraceForgeTrace(JSON.parse(JSON.stringify(fullTrace)));
  assert.equal(fullValidation.valid, true);
  assert.equal(fullValidation.safeAutomaticOnly, false);
  assert.deepEqual(fullValidation.protectedStepIds, ['seq_6_intent', 'seq_7_deployed']);

  const readOnlyTrace = exportTraceForgeTrace(sampleReadOnlyBuildRun());
  const readOnlyValidation = validateTraceForgeTrace(JSON.parse(JSON.stringify(readOnlyTrace)));
  assert.equal(readOnlyValidation.valid, true);
  assert.equal(readOnlyValidation.safeAutomaticOnly, true);
  assert.deepEqual(readOnlyValidation.protectedStepIds, []);
});

test('traceForgeTraceToEconomicsAttempt preserves honest null cost/usage and integrates with compareRuns', () => {
  const unknownCostTrace = {
    schema_version: TRACEFORGE_SCHEMA_VERSION,
    trace_id: 'tf-unknown-01',
    procedure_name: 'billing_triage',
    inputs: { ticket_id: 'TKT-1' },
    steps: [
      {
        step_id: 'step_1',
        tool: 'crm.get_ticket',
        args: { ticket_id: 'TKT-1' },
        output: { tier: 'enterprise' },
        status: 'ok',
        effect_class: 'read_only',
        protected_class: null,
        latency_ms: 42,
      },
    ],
    final_output: { urgency: 'high' },
    status: 'ok',
    provenance: 'synthetic_fixture',
    recorded_at_utc: '2026-12-31T12:00:00Z',
    telemetry: {
      cost_usd: null,
      input_tokens: null,
      output_tokens: null,
      latency_ms: 42,
      model: 'synthetic-model',
      provider: 'sim',
      cost_basis: 'unknown',
    },
    volatile_paths: [],
    authorityGranted: false,
  };

  const unknownAttempt = traceForgeTraceToEconomicsAttempt(unknownCostTrace, { billing: 'api' });
  assert.equal(unknownAttempt.costMicros, null);
  assert.equal(unknownAttempt.usage, null);

  const knownTraceA = {
    ...unknownCostTrace,
    trace_id: 'tf-known-a',
    telemetry: {
      cost_usd: 0.018,
      input_tokens: 4200,
      output_tokens: 650,
      latency_ms: 1420,
      model: 'frontier-sim',
      provider: 'provider-a',
      cost_basis: 'explicit',
    },
  };
  const knownTraceB = {
    ...unknownCostTrace,
    trace_id: 'tf-known-b',
    telemetry: {
      cost_usd: 0,
      input_tokens: 0,
      output_tokens: 0,
      latency_ms: 0.8,
      model: 'compiled-routine',
      provider: 'traceforge',
      cost_basis: 'local_deterministic_zero',
    },
  };

  const attemptA = traceForgeTraceToEconomicsAttempt(knownTraceA, { billing: 'api', reasoning: 140 });
  const attemptB = traceForgeTraceToEconomicsAttempt(knownTraceB, { billing: 'api' });
  assert.equal(attemptA.costMicros, 18000);
  assert.deepEqual(attemptA.usage, { input: 4200, cachedInput: 0, output: 650, reasoning: 140 });
  assert.equal(attemptB.costMicros, 0);

  const summaryUnknown = summarizeRun({
    caseId: 'case-triage',
    strategy: 'unbilled',
    rubric: 'rubric-v1',
    outcome: 'verified',
    criticalMisses: 0,
    humanInterventions: 0,
    evidenceDigest: 'e'.repeat(64),
    attempts: [unknownAttempt],
  });
  assert.equal(summaryUnknown.unknownApiCost, 1);
  assert.equal(summaryUnknown.unknownUsage, 1);

  const comparison = compareRuns([
    {
      caseId: 'case-triage',
      strategy: 'baseline-agent',
      rubric: 'rubric-v1',
      outcome: 'verified',
      criticalMisses: 0,
      humanInterventions: 0,
      evidenceDigest: 'e'.repeat(64),
      attempts: [attemptA],
    },
    {
      caseId: 'case-triage',
      strategy: 'traceforge-compiled',
      rubric: 'rubric-v1',
      outcome: 'verified',
      criticalMisses: 0,
      humanInterventions: 0,
      evidenceDigest: 'e'.repeat(64),
      attempts: [attemptB],
    },
  ]);
  assert.deepEqual(
    comparison.map(row => [row.strategy, row.verified, row.apiSpendMicrosPerVerified]),
    [
      ['baseline-agent', 1, 18000],
      ['traceforge-compiled', 1, 0],
    ],
  );
});

test('validateTraceForgeTrace rejects forged authority, invalid cost basis, and unknown effect classes', () => {
  const valid = JSON.parse(JSON.stringify(exportTraceForgeTrace(sampleReadOnlyBuildRun())));

  const badAuthority = { ...valid, authorityGranted: true };
  assert.equal(validateTraceForgeTrace(badAuthority).reason, 'authority-must-remain-false');

  const badBasis = { ...valid, telemetry: { ...valid.telemetry, cost_usd: null, cost_basis: 'explicit' } };
  assert.equal(validateTraceForgeTrace(badBasis).reason, 'unknown-cost-must-have-unknown-basis');

  const badEffect = structuredClone(valid);
  badEffect.steps[0].effect_class = 'arbitrary_root_exec';
  assert.equal(validateTraceForgeTrace(badEffect).reason, 'invalid-effect-class-0');

  assert.throws(() => traceForgeTraceToEconomicsAttempt(badAuthority), /invalid traceforge trace/);
});

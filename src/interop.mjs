// Offline, zero-dependency receipt and trace interoperability hooks for
// Apache-2.0 sibling protocols: nymrel/agentrail and nymrel/traceforge.
// Produces and verifies structural consistency envelopes only; never grants
// live execution, publication, or provider authority.

import { createHash, timingSafeEqual } from 'node:crypto';
import { digest, validate } from './core.mjs';

export const AGENTRAIL_CONTRACT_VERSION = 'nymrel.agentrail.v1';
export const AGENTRAIL_RECEIPT_SCHEMA = 'nymrel.action-receipt.v1';
export const AGENTRAIL_BUNDLE_SCHEMA = 'nymrel.agentrail-bundle.v1';
export const TRACEFORGE_SCHEMA_VERSION = 'traceforge.v1';

export const LEAF_PREFIX = Buffer.from([0x00]);
export const NODE_PREFIX = Buffer.from([0x01]);
export const EMPTY_TREE_ROOT = createHash('sha256').update(Buffer.alloc(0)).digest('hex');

export const TRACEFORGE_EFFECT_CLASSES = Object.freeze([
  'read_only',
  'local_ephemeral',
  'write_reversible',
  'write_external',
  'protected',
  'unknown',
]);

export const TRACEFORGE_SAFE_AUTOMATIC_EFFECTS = Object.freeze([
  'read_only',
  'local_ephemeral',
]);

const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_64_CI = /^[0-9a-fA-F]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const FIELD_ID = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i;
const DEFAULT_TIMESTAMP = '1970-01-01T00:00:00Z';

const SIMPLE_ESCAPES = new Map([
  [0x08, '\\b'],
  [0x09, '\\t'],
  [0x0a, '\\n'],
  [0x0c, '\\f'],
  [0x0d, '\\r'],
  [0x22, '\\"'],
  [0x5c, '\\\\'],
]);

const EVENT_EFFECT_MAP = Object.freeze({
  route: Object.freeze({ effect_class: 'local_ephemeral', protected_class: null }),
  quota: Object.freeze({ effect_class: 'local_ephemeral', protected_class: null }),
  tested: Object.freeze({ effect_class: 'local_ephemeral', protected_class: null }),
  built: Object.freeze({ effect_class: 'local_ephemeral', protected_class: null }),
  intent: Object.freeze({ effect_class: 'protected', protected_class: 'publication-intent' }),
  deployed: Object.freeze({ effect_class: 'write_external', protected_class: 'publication-deploy' }),
  observed: Object.freeze({ effect_class: 'read_only', protected_class: null }),
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function ownDataValue(obj, key, message) {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !desc.enumerable || !Object.hasOwn(desc, 'value')) {
    throw new Error(message);
  }
  return desc.value;
}

function assertCleanDataGraph(value, message = 'invalid structured value', seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('non-finite number rejected');
    return;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) throw new Error(message);
    if (Reflect.ownKeys(value).length !== value.length + 1) throw new Error(message);
    if (seen.has(value)) throw new Error('circular reference rejected');
    seen.add(value);
    for (let i = 0; i < value.length; i += 1) {
      assertCleanDataGraph(ownDataValue(value, String(i), message), message, seen);
    }
    seen.delete(value);
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) throw new Error('circular reference rejected');
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') throw new Error(message);
      const val = ownDataValue(value, key, message);
      if (val === undefined) throw new Error(message);
      assertCleanDataGraph(val, message, seen);
    }
    seen.delete(value);
    return;
  }
  throw new TypeError(message);
}

function escapeJcsString(text) {
  let out = '"';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= text.length) {
        throw new RangeError('RFC 8785 JCS rejects lone high surrogate');
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new RangeError('RFC 8785 JCS rejects lone high surrogate');
      }
      out += text[i] + text[i + 1];
      i += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new RangeError('RFC 8785 JCS rejects lone low surrogate');
    }
    const escaped = SIMPLE_ESCAPES.get(code);
    if (escaped !== undefined) {
      out += escaped;
    } else if (code < 0x20) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += text[i];
    }
  }
  out += '"';
  return out;
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS), byte-compatible with
 * nymrel/agentrail `canonicalJson` and `agentrail_app.core.canonical`.
 */
export function canonicalJson(value) {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('RFC 8785 JCS rejects NaN and Infinity numbers');
    }
    if (Object.is(value, -0) || value === 0) return '0';
    return JSON.stringify(value);
  }
  if (kind === 'string') return escapeJcsString(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
      throw new TypeError('RFC 8785 JCS requires plain dense arrays');
    }
    const parts = [];
    for (let i = 0; i < value.length; i += 1) {
      parts.push(canonicalJson(ownDataValue(value, String(i), 'invalid array element')));
    }
    return `[${parts.join(',')}]`;
  }
  if (isPlainObject(value)) {
    const rawKeys = Reflect.ownKeys(value);
    if (rawKeys.some(k => typeof k !== 'string')) {
      throw new TypeError('RFC 8785 JCS rejects symbol keys');
    }
    const keys = rawKeys
      .filter(k => ownDataValue(value, k, 'invalid object property') !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts = [];
    for (const k of keys) {
      parts.push(`${escapeJcsString(k)}:${canonicalJson(value[k])}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new TypeError(`Unsupported type for RFC 8785 JCS canonicalization: ${kind}`);
}

export function canonicalJsonBytes(value) {
  return Buffer.from(canonicalJson(value), 'utf8');
}

/** RFC 6962 leaf digest: SHA256(0x00 || leaf_bytes). */
export function hashLeaf(leafInput) {
  let raw;
  if (Buffer.isBuffer(leafInput) || leafInput instanceof Uint8Array) {
    raw = Buffer.from(leafInput);
  } else if (typeof leafInput === 'string') {
    raw = Buffer.from(leafInput, 'utf8');
  } else if (isPlainObject(leafInput)) {
    raw = canonicalJsonBytes(leafInput);
  } else {
    throw new TypeError('Leaf input must be Buffer, Uint8Array, string, or plain object');
  }
  return createHash('sha256').update(LEAF_PREFIX).update(raw).digest();
}

/** RFC 6962 interior node digest: SHA256(0x01 || left || right). */
export function hashChildren(left, right) {
  return createHash('sha256').update(NODE_PREFIX).update(left).update(right).digest();
}

/**
 * Compute RFC 6962 Merkle root with odd-node carry-up matching
 * nymrel/agentrail `MerkleLog` and `computeMerkleRoot`.
 */
export function computeMerkleRoot(leafDigests) {
  if (!Array.isArray(leafDigests)) {
    throw new TypeError('leafDigests must be an array');
  }
  if (leafDigests.length === 0) return EMPTY_TREE_ROOT;
  let level = leafDigests.map(d => {
    if (typeof d === 'string') {
      if (!HEX_64_CI.test(d)) throw new RangeError('Leaf digest hex must be 64 hex characters');
      return Buffer.from(d, 'hex');
    }
    if (Buffer.isBuffer(d) || d instanceof Uint8Array) {
      if (d.length !== 32) throw new RangeError('Leaf digest buffer must be 32 bytes');
      return Buffer.from(d);
    }
    throw new TypeError('Leaf digest must be a 64-char hex string or 32-byte buffer');
  });
  while (level.length > 1) {
    const nextLevel = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        nextLevel.push(hashChildren(level[i], level[i + 1]));
      } else {
        nextLevel.push(level[i]);
      }
    }
    level = nextLevel;
  }
  return level[0].toString('hex');
}

/**
 * Build an RFC 6962 Merkle tree and inclusion proofs for every leaf, matching
 * nymrel/agentrail `MerkleLog.inclusion_proof`.
 */
export function buildMerkleTree(leaves) {
  if (!Array.isArray(leaves)) throw new TypeError('leaves must be an array');
  const leafBuffers = leaves.map(leaf => hashLeaf(leaf));
  const root = computeMerkleRoot(leafBuffers);
  const proofs = leafBuffers.map((_, index) => {
    const proof = [];
    let idx = index;
    let level = leafBuffers.slice();
    while (level.length > 1) {
      if (idx % 2 === 0) {
        if (idx + 1 < level.length) {
          proof.push({ position: 'right', hash: level[idx + 1].toString('hex') });
        }
      } else {
        proof.push({ position: 'left', hash: level[idx - 1].toString('hex') });
      }
      const nextLevel = [];
      for (let i = 0; i < level.length; i += 2) {
        if (i + 1 < level.length) {
          nextLevel.push(hashChildren(level[i], level[i + 1]));
        } else {
          nextLevel.push(level[i]);
        }
      }
      idx = Math.floor(idx / 2);
      level = nextLevel;
    }
    return proof;
  });
  return {
    root,
    leafHashes: leafBuffers.map(b => b.toString('hex')),
    proofs,
  };
}

/**
 * Offline constant-time RFC 6962 SHA-256 inclusion proof verifier,
 * compatible with nymrel/agentrail `verifyMerkleProofOffline`.
 */
export function verifyAgentRailProof(receipt, proof, expectedRoot) {
  const proofSteps = Array.isArray(proof)
    ? proof
    : isPlainObject(proof) && Array.isArray(proof.inclusion_proof)
      ? proof.inclusion_proof
      : isPlainObject(proof) && Array.isArray(proof.proof)
        ? proof.proof
        : null;

  const targetRoot =
    typeof expectedRoot === 'string' && expectedRoot.length > 0
      ? expectedRoot
      : isPlainObject(proof) && typeof (proof.merkle_root ?? proof.root) === 'string'
        ? (proof.merkle_root ?? proof.root)
        : null;

  if (typeof targetRoot !== 'string' || !HEX_64_CI.test(targetRoot)) {
    return { ok: false, reason: 'invalid_expected_root' };
  }
  if (!Array.isArray(proofSteps)) {
    return { ok: false, reason: 'invalid_proof_array' };
  }

  let current;
  try {
    current = hashLeaf(receipt);
  } catch (err) {
    return { ok: false, reason: `invalid_receipt: ${err.message}` };
  }
  const leafHashHex = current.toString('hex');

  for (let i = 0; i < proofSteps.length; i += 1) {
    const step = proofSteps[i];
    if (!isPlainObject(step)) {
      return { ok: false, reason: `invalid_proof_step_${i}` };
    }
    let position;
    let siblingHex;
    try {
      position = Object.hasOwn(step, 'position')
        ? ownDataValue(step, 'position', 'invalid step')
        : Object.hasOwn(step, 'side')
          ? ownDataValue(step, 'side', 'invalid step')
          : null;
      siblingHex = Object.hasOwn(step, 'hash')
        ? ownDataValue(step, 'hash', 'invalid step')
        : null;
    } catch {
      return { ok: false, reason: `malformed_proof_step_${i}` };
    }
    if ((position !== 'left' && position !== 'right') || typeof siblingHex !== 'string' || !HEX_64_CI.test(siblingHex)) {
      return { ok: false, reason: `malformed_proof_step_${i}` };
    }
    const sibling = Buffer.from(siblingHex, 'hex');
    current = position === 'left' ? hashChildren(sibling, current) : hashChildren(current, sibling);
  }

  const computedBuf = current;
  const expectedBuf = Buffer.from(targetRoot.toLowerCase(), 'hex');
  const ok = computedBuf.length === expectedBuf.length && timingSafeEqual(computedBuf, expectedBuf);

  return {
    ok,
    leaf_hash: leafHashHex,
    computed_root: computedBuf.toString('hex'),
    expected_root: targetRoot.toLowerCase(),
    steps_verified: proofSteps.length,
    ...(ok ? {} : { reason: 'root_mismatch' }),
  };
}

function validIsoUtc(ts) {
  return typeof ts === 'string' && ISO_UTC.test(ts) && !Number.isNaN(Date.parse(ts));
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const k of Object.keys(value)) {
      deepFreeze(value[k]);
    }
  }
  return value;
}

/**
 * Export a validated nymrel-workflow run into an Apache-2.0 nymrel/agentrail
 * compatible `nymrel.agentrail-bundle.v1` RFC 6962 Merkle receipt bundle.
 * Synthetic consistency envelope only — never grants execution authority.
 */
export function exportAgentRailBundle(run, options = {}) {
  assertCleanDataGraph(run, 'invalid run');
  const summary = validate(run);
  if (!isPlainObject(options)) throw new Error('invalid options');
  assertCleanDataGraph(options, 'invalid options');

  const branchId = options.branchId ?? `workflow-${run.policy.revision.slice(0, 12)}`;
  const timestamp = options.timestamp ?? DEFAULT_TIMESTAMP;
  if (typeof branchId !== 'string' || !FIELD_ID.test(branchId)) {
    throw new Error('invalid branchId');
  }
  if (!validIsoUtc(timestamp)) {
    throw new Error('invalid timestamp');
  }

  const policyDigest = digest({ version: run.version, policy: run.policy });
  const planDigest = summary.head;

  const receiptPayloads = run.events.map(event => {
    const receiptId = `rcpt_${event.hash.slice(0, 12)}`;
    const status = event.kind === 'quota' ? 'blocked' : 'recorded';
    return {
      schema: AGENTRAIL_RECEIPT_SCHEMA,
      receipt_id: receiptId,
      timestamp,
      action_type: `workflow.${event.kind}`,
      branch_id: branchId,
      status,
      summary: `Synthetic workflow event #${event.seq} (${event.kind})`,
      policy_digest: policyDigest,
      plan_digest: planDigest,
      details: {
        authority_granted: false,
        event_data: structuredClone(event.data),
        event_hash: event.hash,
        event_prev: event.prev,
        event_seq: event.seq,
        revision: run.policy.revision,
        workflow_head: summary.head,
        workflow_stage: summary.stage,
      },
      synthetic_mock_only: true,
      live_external_systems_contacted: false,
    };
  });

  const tree = buildMerkleTree(receiptPayloads);
  const provenReceipts = receiptPayloads.map((payload, idx) => ({
    receipt_id: payload.receipt_id,
    leaf_index: idx,
    leaf_hash: tree.leafHashes[idx],
    receipt: payload,
    inclusion_proof: tree.proofs[idx],
    verified: verifyAgentRailProof(payload, tree.proofs[idx], tree.root).ok,
  }));

  return deepFreeze({
    schema: AGENTRAIL_BUNDLE_SCHEMA,
    contract_version: AGENTRAIL_CONTRACT_VERSION,
    exported_at: timestamp,
    branch_id: branchId,
    merkle_root: tree.root,
    total_ledger_receipts: provenReceipts.length,
    included_receipts_count: provenReceipts.length,
    policy_digest: policyDigest,
    workflow_head: summary.head,
    workflow_stage: summary.stage,
    evidenceScope: 'public-synthetic-only',
    authorityGranted: false,
    synthetic_mock_only: true,
    live_external_systems_contacted: false,
    receipts: provenReceipts,
  });
}

/**
 * Independently verify an AgentRail RFC 6962 bundle offline, optionally
 * cross-checking exact binding against a nymrel-workflow run packet.
 */
export function verifyAgentRailBundle(bundle, expectedRun = null) {
  const reject = reason => ({ valid: false, authorityGranted: false, reason });
  try {
    assertCleanDataGraph(bundle, 'invalid bundle');
  } catch {
    return reject('invalid-bundle-graph');
  }
  if (!isPlainObject(bundle)) return reject('invalid-bundle');
  if (bundle.schema !== AGENTRAIL_BUNDLE_SCHEMA) return reject('unexpected-bundle-schema');
  if (bundle.authorityGranted !== false) return reject('authority-must-remain-false');
  if (bundle.synthetic_mock_only !== true || bundle.live_external_systems_contacted !== false) {
    return reject('non-synthetic-bundle-rejected');
  }
  if (typeof bundle.merkle_root !== 'string' || !HEX_64.test(bundle.merkle_root)) {
    return reject('invalid-merkle-root');
  }
  if (!Array.isArray(bundle.receipts)) return reject('invalid-receipts');
  if (bundle.included_receipts_count !== bundle.receipts.length) {
    return reject('receipt-count-mismatch');
  }
  if (bundle.total_ledger_receipts !== bundle.receipts.length) {
    return reject('partial-ledger-not-accepted');
  }

  const seenIds = new Set();
  const leafDigests = [];
  for (let i = 0; i < bundle.receipts.length; i += 1) {
    const entry = bundle.receipts[i];
    if (!isPlainObject(entry)) return reject(`invalid-entry-${i}`);
    if (entry.leaf_index !== i) return reject(`non-contiguous-leaf-${i}`);
    if (typeof entry.receipt_id !== 'string' || !FIELD_ID.test(entry.receipt_id) || seenIds.has(entry.receipt_id)) {
      return reject(`invalid-or-duplicate-receipt-id-${i}`);
    }
    seenIds.add(entry.receipt_id);
    if (!isPlainObject(entry.receipt) || entry.receipt.schema !== AGENTRAIL_RECEIPT_SCHEMA) {
      return reject(`invalid-receipt-schema-${i}`);
    }
    if (entry.receipt.receipt_id !== entry.receipt_id) {
      return reject(`receipt-id-mismatch-${i}`);
    }
    if (entry.receipt.synthetic_mock_only !== true || entry.receipt.live_external_systems_contacted !== false) {
      return reject(`non-synthetic-receipt-${i}`);
    }
    if (!isPlainObject(entry.receipt.details) || entry.receipt.details.authority_granted !== false) {
      return reject(`receipt-authority-not-closed-${i}`);
    }
    const proofCheck = verifyAgentRailProof(entry.receipt, entry.inclusion_proof, bundle.merkle_root);
    if (!proofCheck.ok) return reject(`proof-failed-${i}:${proofCheck.reason}`);
    if (entry.leaf_hash !== proofCheck.leaf_hash) return reject(`leaf-hash-mismatch-${i}`);
    leafDigests.push(proofCheck.leaf_hash);
  }

  const recomputedRoot = computeMerkleRoot(leafDigests);
  const rootMatch = timingSafeEqual(
    Buffer.from(recomputedRoot, 'hex'),
    Buffer.from(bundle.merkle_root, 'hex'),
  );
  if (!rootMatch) return reject('merkle-root-mismatch');

  if (expectedRun !== null) {
    let summary;
    try {
      assertCleanDataGraph(expectedRun, 'invalid expectedRun');
      summary = validate(expectedRun);
    } catch {
      return reject('invalid-expected-run');
    }
    const expectedPolicyDigest = digest({ version: expectedRun.version, policy: expectedRun.policy });
    if (bundle.workflow_head !== summary.head || bundle.workflow_stage !== summary.stage) {
      return reject('workflow-head-mismatch');
    }
    if (bundle.policy_digest !== expectedPolicyDigest) {
      return reject('policy-digest-mismatch');
    }
    if (bundle.receipts.length !== expectedRun.events.length) {
      return reject('event-count-mismatch');
    }
    for (let i = 0; i < expectedRun.events.length; i += 1) {
      const ev = expectedRun.events[i];
      const rcpt = bundle.receipts[i].receipt;
      if (
        rcpt.action_type !== `workflow.${ev.kind}` ||
        rcpt.policy_digest !== expectedPolicyDigest ||
        rcpt.plan_digest !== summary.head ||
        rcpt.details.event_seq !== ev.seq ||
        rcpt.details.event_hash !== ev.hash ||
        rcpt.details.event_prev !== ev.prev ||
        rcpt.details.workflow_head !== summary.head
      ) {
        return reject(`event-binding-mismatch-${i}`);
      }
    }
  }

  return {
    valid: true,
    authorityGranted: false,
    merkle_root: recomputedRoot,
    receipts_verified: bundle.receipts.length,
    workflow_head: bundle.workflow_head ?? null,
    workflow_stage: bundle.workflow_stage ?? null,
  };
}

/**
 * Export a validated nymrel-workflow run into an Apache-2.0 nymrel/traceforge
 * `traceforge.v1` ObservedTrace with explicit effect classes and honest cost
 * telemetry (unknown token counts stay `null`; publication events stay protected).
 */
export function exportTraceForgeTrace(run, options = {}) {
  assertCleanDataGraph(run, 'invalid run');
  const summary = validate(run);
  if (!isPlainObject(options)) throw new Error('invalid options');
  assertCleanDataGraph(options, 'invalid options');

  const procedureName = options.procedureName ?? 'nymrel_workflow_continuity_run';
  const traceId = options.traceId ?? `wf-${summary.head.slice(0, 16)}`;
  const recordedAt = options.recordedAtUtc ?? DEFAULT_TIMESTAMP;
  if (typeof procedureName !== 'string' || !FIELD_ID.test(procedureName)) {
    throw new Error('invalid procedureName');
  }
  if (typeof traceId !== 'string' || !FIELD_ID.test(traceId)) {
    throw new Error('invalid traceId');
  }
  if (!validIsoUtc(recordedAt)) {
    throw new Error('invalid recordedAtUtc');
  }

  let totalCostMicros = 0;
  let routeCount = 0;
  let lastProvider = null;
  let lastModel = null;

  const steps = run.events.map(event => {
    const effectMeta = EVENT_EFFECT_MAP[event.kind] ?? { effect_class: 'unknown', protected_class: null };
    if (event.kind === 'route') {
      totalCostMicros += event.data.costMicros;
      if (!Number.isSafeInteger(totalCostMicros)) throw new Error('cost overflow');
      routeCount += 1;
      lastProvider = event.data.provider;
      lastModel = event.data.model;
    }
    return {
      step_id: `seq_${event.seq}_${event.kind}`,
      tool: `nymrel.workflow.${event.kind}`,
      args: structuredClone(event.data),
      output: {
        seq: event.seq,
        hash: event.hash,
      },
      status: event.kind === 'quota' ? 'quota' : 'ok',
      effect_class: effectMeta.effect_class,
      protected_class: effectMeta.protected_class,
      latency_ms: null,
    };
  });

  const costUsd = routeCount > 0 ? totalCostMicros / 1_000_000 : null;
  const costBasis = routeCount > 0 ? 'synthetic_workflow_micros' : 'unknown';

  return deepFreeze({
    schema_version: TRACEFORGE_SCHEMA_VERSION,
    trace_id: traceId,
    procedure_name: procedureName,
    inputs: {
      revision: run.policy.revision,
      host: run.policy.host,
      providers: [...run.policy.providers],
      allowPublish: run.policy.allowPublish,
    },
    steps,
    final_output: {
      stage: summary.stage,
      activeProvider: summary.activeProvider,
      head: summary.head,
    },
    status: 'ok',
    provenance: 'synthetic_fixture',
    recorded_at_utc: recordedAt,
    telemetry: {
      cost_usd: costUsd,
      input_tokens: null,
      output_tokens: null,
      latency_ms: null,
      model: lastModel,
      provider: lastProvider,
      cost_basis: costBasis,
    },
    volatile_paths: [],
    authorityGranted: false,
  });
}

/**
 * Validate a TraceForge `ObservedTrace` envelope fail-closed, enforcing valid
 * effect classifications, honest cost telemetry, and automatic compilation safety.
 */
export function validateTraceForgeTrace(trace) {
  const reject = reason => ({ valid: false, safeAutomaticOnly: false, protectedStepIds: [], stepCount: 0, reason });
  try {
    assertCleanDataGraph(trace, 'invalid trace');
  } catch {
    return reject('invalid-trace-graph');
  }
  if (!isPlainObject(trace)) return reject('invalid-trace');
  if (Object.hasOwn(trace, 'schema_version') && trace.schema_version !== TRACEFORGE_SCHEMA_VERSION) {
    return reject('unexpected-schema-version');
  }
  if (Object.hasOwn(trace, 'authorityGranted') && trace.authorityGranted !== false) {
    return reject('authority-must-remain-false');
  }
  if (typeof trace.trace_id !== 'string' || !FIELD_ID.test(trace.trace_id)) return reject('invalid-trace-id');
  if (typeof trace.procedure_name !== 'string' || !FIELD_ID.test(trace.procedure_name)) return reject('invalid-procedure-name');
  if (!isPlainObject(trace.inputs)) return reject('invalid-inputs');
  if (!Array.isArray(trace.steps)) return reject('invalid-steps');
  if (typeof trace.status !== 'string' || trace.status.length === 0) return reject('invalid-status');
  if (!['synthetic_fixture', 'local_readonly_workspace_snapshot', 'recorded_agent_trace'].includes(trace.provenance)) {
    return reject('invalid-provenance');
  }
  if (!validIsoUtc(trace.recorded_at_utc)) return reject('invalid-recorded-at');
  if (!isPlainObject(trace.telemetry)) return reject('invalid-telemetry');

  const t = trace.telemetry;
  if (t.cost_usd !== null && (typeof t.cost_usd !== 'number' || !Number.isFinite(t.cost_usd) || t.cost_usd < 0)) {
    return reject('invalid-cost-usd');
  }
  if (t.input_tokens !== null && (!Number.isSafeInteger(t.input_tokens) || t.input_tokens < 0)) {
    return reject('invalid-input-tokens');
  }
  if (t.output_tokens !== null && (!Number.isSafeInteger(t.output_tokens) || t.output_tokens < 0)) {
    return reject('invalid-output-tokens');
  }
  if (t.latency_ms !== null && (typeof t.latency_ms !== 'number' || !Number.isFinite(t.latency_ms) || t.latency_ms < 0)) {
    return reject('invalid-latency-ms');
  }
  if (t.cost_usd === null && t.cost_basis !== 'unknown') {
    return reject('unknown-cost-must-have-unknown-basis');
  }

  const protectedStepIds = [];
  let safeAutomaticOnly = true;
  const seenSteps = new Set();

  for (let i = 0; i < trace.steps.length; i += 1) {
    const step = trace.steps[i];
    if (!isPlainObject(step)) return reject(`invalid-step-${i}`);
    if (typeof step.step_id !== 'string' || !FIELD_ID.test(step.step_id) || seenSteps.has(step.step_id)) {
      return reject(`invalid-step-id-${i}`);
    }
    seenSteps.add(step.step_id);
    if (typeof step.tool !== 'string' || !FIELD_ID.test(step.tool)) return reject(`invalid-tool-${i}`);
    if (!isPlainObject(step.args)) return reject(`invalid-args-${i}`);
    if (!TRACEFORGE_EFFECT_CLASSES.includes(step.effect_class)) return reject(`invalid-effect-class-${i}`);
    if (!TRACEFORGE_SAFE_AUTOMATIC_EFFECTS.includes(step.effect_class)) {
      safeAutomaticOnly = false;
    }
    if (step.effect_class === 'protected' || step.effect_class === 'write_external' || step.protected_class !== null) {
      protectedStepIds.push(step.step_id);
    }
  }

  return {
    valid: true,
    safeAutomaticOnly,
    protectedStepIds,
    stepCount: trace.steps.length,
  };
}

/**
 * Bridge a TraceForge ObservedTrace into a nymrel-workflow `src/economics.mjs`
 * attempt record while preserving both protocols' Honest Cost Invariant:
 * unknown cost or token usage stays `null` and is never coerced to zero.
 */
export function traceForgeTraceToEconomicsAttempt(trace, options = {}) {
  const check = validateTraceForgeTrace(trace);
  if (!check.valid) throw new Error(`invalid traceforge trace: ${check.reason}`);
  if (!isPlainObject(options)) throw new Error('invalid options');
  assertCleanDataGraph(options, 'invalid options');

  const id = options.id ?? trace.trace_id;
  const agent = options.agent ?? 'traceforge-worker';
  const role = options.role ?? 'execute';
  const billing = options.billing ?? (trace.telemetry.cost_usd !== null ? 'api' : 'unknown');
  const defaultRoute =
    trace.telemetry.provider && trace.telemetry.model
      ? `${trace.telemetry.provider}/${trace.telemetry.model}`
      : 'synthetic/unknown';
  const route = options.route ?? defaultRoute;

  if (!FIELD_ID.test(id) || !FIELD_ID.test(agent) || !FIELD_ID.test(role) || !FIELD_ID.test(route)) {
    throw new Error('invalid economics attempt metadata');
  }
  if (!['api', 'included', 'unknown'].includes(billing)) {
    throw new Error('invalid billing mode');
  }

  const statusMap = {
    ok: 'completed',
    completed: 'completed',
    quota: 'quota',
    truncated: 'truncated',
  };
  const status = statusMap[trace.status] ?? 'failed';

  let costMicros = null;
  if (billing === 'api' && trace.telemetry.cost_usd !== null) {
    const micros = Math.round(trace.telemetry.cost_usd * 1_000_000);
    if (!Number.isSafeInteger(micros) || micros < 0) {
      throw new Error('costMicros overflow');
    }
    costMicros = micros;
  }

  let usage = null;
  const inTok = trace.telemetry.input_tokens;
  const outTok = trace.telemetry.output_tokens;
  if (inTok !== null && outTok !== null) {
    const cachedInput = options.cachedInput ?? 0;
    const reasoning = options.reasoning ?? 0;
    if (
      !Number.isSafeInteger(cachedInput) || cachedInput < 0 || cachedInput > inTok ||
      !Number.isSafeInteger(reasoning) || reasoning < 0 || reasoning > outTok
    ) {
      throw new Error('invalid subset token counts');
    }
    usage = { input: inTok, cachedInput, output: outTok, reasoning };
  }

  return {
    id,
    agent,
    role,
    route,
    status,
    billing,
    costMicros,
    usage,
  };
}

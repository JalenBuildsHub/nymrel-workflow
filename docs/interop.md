# Ecosystem interoperability (`AgentRail` and `TraceForge`)

`nymrel-workflow` (MIT) ships zero-dependency, offline interoperability hooks in [`src/interop.mjs`](../src/interop.mjs) for two Apache-2.0 sibling protocols in the Nymrel open-source ecosystem:

- **[`nymrel/agentrail`](https://github.com/nymrel/agentrail)** (Apache-2.0) — Transactional action receipts, copy-on-write checkpoints, human approval gates, and RFC 6962 SHA-256 Merkle inclusion proofs.
- **[`nymrel/traceforge`](https://github.com/nymrel/traceforge)** (Apache-2.0) — Deterministic trace compilation, effect-class safety boundaries, and honest cost telemetry.

No runtime package dependency, network call, or provider credential is added. Interoperability operates purely on canonical JSON envelopes and cryptographic digests.

## Contract mapping

| Sibling project (License) | Schema / Standard | `src/interop.mjs` helpers | What crosses the boundary |
|---|---|---|---|
| `nymrel/agentrail` (Apache-2.0) | `nymrel.agentrail.v1`, `nymrel.action-receipt.v1`, `nymrel.agentrail-bundle.v1`, RFC 8785 JCS, RFC 6962 SHA-256 Merkle (`0x00` leaf / `0x01` node) | `canonicalJson`, `hashLeaf`, `hashChildren`, `computeMerkleRoot`, `buildMerkleTree`, `verifyAgentRailProof`, `exportAgentRailBundle`, `verifyAgentRailBundle` | Validated workflow events exported as synthetic action receipts with constant-time verifiable RFC 6962 inclusion proofs bound to `workflow_head`, `policy_digest`, and `authorityGranted: false`. |
| `nymrel/traceforge` (Apache-2.0) | `traceforge.v1` `ObservedTrace`, `EffectClass`, `CostTelemetry` | `exportTraceForgeTrace`, `validateTraceForgeTrace`, `traceForgeTraceToEconomicsAttempt` | Validated workflow runs exported as synthetic traces with explicit effect classes (`intent` -> `protected`, `deployed` -> `write_external`) and TraceForge traces bridged into `src/economics.mjs` without coercing unknown cost or token usage to zero. |

## Shared safety invariants

1. **Zero live authority (`authorityGranted: false`):** Exported AgentRail bundles and TraceForge traces explicitly assert `authorityGranted: false` and synthetic provenance (`synthetic_mock_only: true`, `live_external_systems_contacted: false`, `provenance: "synthetic_fixture"`). Verifiers fail closed if any envelope claims authority or non-synthetic execution.
2. **Publication events stay non-auto-compilable:** When converting a `nymrel-workflow` run into a `traceforge.v1` `ObservedTrace`, `intent` maps to `effect_class: "protected"` (`protected_class: "publication-intent"`) and `deployed` maps to `effect_class: "write_external"` (`protected_class: "publication-deploy"`). Only `read_only` and `local_ephemeral` steps qualify for automatic deterministic compilation.
3. **Honest cost accounting (`null !== 0`):** Both `nymrel-workflow` (`src/economics.mjs`) and `nymrel/traceforge` (`CostTelemetry`) refuse to turn unknown usage or unknown billing into zero. `traceForgeTraceToEconomicsAttempt` preserves `costMicros: null` and `usage: null` whenever upstream cost or token counts are absent.
4. **Byte-identical RFC 8785 JCS & RFC 6962 Merkle proofs:** `canonicalJson` sorts object keys by UTF-16 code unit, normalizes `-0` to `0`, and rejects `NaN`, `Infinity`, lone UTF-16 surrogates, accessor getters, and symbol keys. `hashLeaf` prefixes `0x00`, `hashChildren` prefixes `0x01`, odd nodes carry up cleanly, and `verifyAgentRailProof` compares roots using `crypto.timingSafeEqual`.

## What interoperability does not prove

An offline Merkle inclusion proof or `ObservedTrace` verifies structural integrity against a supplied root or workflow packet. It does not authenticate who generated an unsigned packet, prove that a remote provider executed or rolled back an action, or authorize any live side effect. Production deployments must anchor Merkle roots to an external trust root, authenticate receipts with independently held keys, and enforce scoped policy controls at execution time.

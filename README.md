# Nymrel Workflow

An open-source, provider-neutral workflow protocol prototype. It separates what an agent says happened from which source, test evidence, artifact, and destination were actually attested. This first release runs a **simulation**. It does not call model APIs, deploy anything, or measure superiority over another tool.

## Try it without an account

Use Node.js 20 or newer; no dependency install or key is required.

```sh
npm test
node src/cli.mjs demo .workflow/demo.json
node src/cli.mjs verify .workflow/demo.json
```

The demo runs two synthetic providers, forces the first to stop, transfers a packet to a fresh worker, preserves publication authority, reconciles a reserved effect instead of submitting it twice, and checks that the attested destination matches the intended artifact. The output path is created once; choose a new filename for a rerun.

## What the prototype enforces

- Pinned source revision, allowed providers, a synthetic-only disclosure boundary, and explicit publication hold.
- Hash-linked evidence and deterministic state transitions; unknown cost cannot be recorded as zero.
- One publication reservation, a distinct reconciliation state, and refusal of stale or wrong-destination attestations.
- A portable packet that can be inspected offline.

## What it does not prove

The hash chain detects changes relative to a trusted head; it does not authenticate who wrote the packet. A writer can remake a whole unsigned chain. The offline verifier checks the consistency of supplied evidence; it does not fetch Git, run a test, contact a host, establish actual model identity, or verify that a remote action happened. Production requires signed, independently collected evidence, a transactional store with compare-and-swap, authenticated provider adapters, scoped permissions, and side-effect idempotency at the real provider. Never use packets as bearer authorization or place secrets or private source in this prototype.

## Benchmark, not a victory claim

[T3 Code](https://t3.codes/docs/portable-handoffs) already has cross-provider handoffs and [durable workflows](https://t3.codes/docs/workflows). [OpenCode](https://opencode.ai/docs/) and [Cline](https://docs.cline.bot/core-workflows/task-management) offer mature provider/task workflows. Our proposed test: interrupt a real owned release mid-run and see if a fresh worker can resume on another provider without losing an owner hold, double-triggering a deploy, or calling an old deployment live. This repository only passes the synthetic version today.

The [Open Factory Spec export and pinned local replay](docs/ofs-benchmark.md) make one existing synthetic continuity benchmark portable without adding runtime authority, provider calls or a new dependency.

Next: two real provider adapters behind a sandbox and a pinned preview deployment receipt. Then a guided beginner flow and an advanced policy/evidence view built on the same state machine.

## Team learning prototype

Run <code>node src/team-demo.mjs</code> with no account. Two simulated contributors seal a choice and evidence digest before either is revealed. A separate simulated reviewer records a decision without erasing dissent. A fresh worker can receive the lesson with no tool or publication authority. Counterevidence retires the lesson without rewriting the record. Only predefined synthetic actions and hashes cross the export boundary.

Every transition and lesson export revalidates the complete serialized state,
including all revealed commitments, reviewer separation and the exact choice and
evidence. The review also has an unsigned integrity digest that binds it to the
sealed and revealed inputs. Returned states are immutable snapshots; export
contains only the validated action choices, digest-shaped values and fixed
guidance, never the internal seals, reviewer record or nonces. Old reviewed
prototype snapshots without the review digest fail closed; recreate the
synthetic exercise rather than adding an unverified digest to a stale packet.

These structural checks cannot establish that a 64-character hexadecimal value
is actually a digest of approved synthetic evidence. They do not prevent a
caller from constructing a different, self-consistent unsigned transcript or
replaying an older copy.

This is an in-memory protocol exercise. Labels do not prove real actors, provider independence, blindness, or durable shared storage. Retirement blocks future export from the current state; it cannot recall a copy already exported. No private instructions, prompts, tool grants, or credentials are accepted by the demo. Before live collaboration, bind seats to provider-pool receipts and add durable atomic writes, actual evidence validation, a current-staleness check on import, and a blind held-out benchmark. The benchmark compares fresh agents with and without lessons on critical errors, repeated work, completion and cost, not whether they agree.

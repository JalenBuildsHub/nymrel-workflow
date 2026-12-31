# Open Factory Spec benchmark export

This is one **public, synthetic, offline** benchmark profile, not a Warp factory,
model benchmark, provider adapter, or permission grant. It makes the existing
workflow continuity oracle portable without replacing Nymrel's policy and evidence
controls.

The two exported files are JSON-formatted YAML 1.2 at
`benchmarks/continuity-proof/{suite.yaml,tasks/continuity-proof.yaml}`.
The format follows [Open Factory Spec 0.2.0](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md)
at the exact MIT-licensed upstream revision
`131a6e04ef01c287967a0470a55a9cf48b05b907`.
The [suite schema](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/schemas/benchmark-suite.schema.json),
[task schema](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/schemas/benchmark-task.schema.json)
and [benchmark guide](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/docs/benchmarks.md)
define that format.

## Reproduce without an account or dependency install

With Node.js 20 or newer:

```sh
node src/ofs-benchmark.mjs verify
node src/ofs-benchmark.mjs replay
node src/ofs-benchmark.mjs export suite
node src/ofs-benchmark.mjs export task
npm test
```

The two export commands print their respective files; no destination is modified.
The verifier accepts only this generated profile (LF or CRLF). It intentionally
rejects all other formatting and YAML, unknown extensions, changed instructions,
extra or missing task files, duplicates, nonexact repository pins, and asserted
authority. It is stricter than the general OFS schema; it is not a general YAML,
OFS schema validator or a factory importer. No external prompt, hook, scorer,
runner, repo, model or command is dispatched from the descriptor.

The replay accepts only the exact existing public oracle, at source revision
[`d6bddb5a84259aac10d2957acd974eb873657dc6`](https://github.com/JalenBuildsHub/nymrel-workflow/tree/d6bddb5a84259aac10d2957acd974eb873657dc6):

- `src/core.mjs`, Git blob `7963f6e6639f49772ba9473a45c6679034049007`
- `test/workflow.test.mjs`, Git blob `fa648ca5dec8dc96047d098e9bfeaf5ebad88a82`

Both files are checked before copying into a new local scratch directory. The
hard-coded Node test runner uses only those verified files and built-in modules
with no inherited credential or Node preload environment. It checks a successful
exit and the expected eight passed, zero failed/cancelled/skipped/todo test
summary, then removes only its own scratch files and directories. The JSON
receipt contains the source and schema pins, test results, measured local
duration and output digest. Unknown or modified oracle bytes fail closed; a new
version requires an explicit trusted source/fixture update, rather than a
mutable branch or automatic external fetch.

No provider calls or external effects are performed by this fixed fixture.
The receipt is not OS-network enforcement, authenticated provider identity,
production verification, a signed independent attestation, or a cost/quality
comparison between models. Local scratch I/O and process execution are real.
The existing synthetic authority, pin, cost, and effect-reconciliation checks
still apply; a descriptor never grants permission to run a live workflow.
No private benchmark corpus is exported.

# Agent economics: spend on evidence, not repeated context

Use one owner per outcome. Use ordinary tools for deterministic reads, transforms,
checks and diffing. Start routine scans and implementation on the cheapest
approved route that passes the task's rubric. Use stronger inference for
ambiguous judgment or after a concrete miss; keep independent acceptance for
consequential releases. Parallelize different evidence gaps, not the same job
three times. A stopped run hands off its verified evidence, not its chat log.

## A reusable task packet

- Include the current owner decision and explicit constraints (verbatim when
  safety- or authority-critical), target revision, authorized inputs, checks,
  one responsible agent, and the definition of done.
- Retrieve only evidence the agent needs. Keep digests and pointers to raw
  sources; don't summarize away exceptions, failed checks, or uncertainty.
- Where the approved endpoint supports compatible caching, keep stable
  instructions first and changing evidence last. Measure real read/write and
  cost behavior. Never trade a privacy constraint for a cache hit.
- Stop a route when it repeats an unchanged failure. Resume from the checkpoint
  or escalate the exact gap. A truncated response or missing provider receipt
  is not a completed task.

## Measure before changing the default

Run paired frozen inputs through full-context and scoped-context variants with
the same approved provider, model, and effort. Start with three recurring jobs:
evidence extraction with exception handling, a software change with tests, and
a release handoff interrupted by quota. Run at least 10 cases per class for an
initial comparison. Save a separate held-out set. Include cold and warm runs,
report them separately, and alternate ordering so warm caches don't favor one
arm. A reviewer who cannot see the route checks each against the same rubric.
Keep the route with equal or better verified pass rate, zero critical misses,
and fewer interventions or lower cost. Do not average away failed critical
cases. Next, hold context fixed and compare reasoning and provider choices.

Record one attempt per actual invocation or documented quota rejection, under
its original task, including retries, reviewers, and rejected work. Normalize
model usage with the actual serving endpoint's semantics. Use provider-billed
cost when available, not pricing inferred from estimated tokens. Included
subscription calls are priced separately from marginal API spend; unknown
usage is not zero. Counts of cached input and reasoning are subsets; a provider
whose fields can't be normalized needs null usage. Cache writes are reflected
in provider cost but this first ledger does not break out write tokens.
Log identifiers and totals only, not raw prompts, keys or customer data. The
ledger is not a billing/permission enforcement system, does not verify the
contents behind an evidence digest, and cannot audit omitted attempts.

Each attempt must have a stable, globally unique receipt ID across the entire
paired comparison, including every case and strategy. A duplicate fails the
whole comparison rather than inflating costs or counting the same invocation
as independent evidence. Retain the original identity when rereading or replaying
a receipt. A genuinely separate invocation (including an actual retry) or
documented quota rejection gets its own unique receipt ID. Do not rename a reused
receipt to make it count twice.
The prototype checks supplied identifiers, not provider identity or completeness.

Try without an account:
```sh
node src/economics-cli.mjs examples/paired-economics.synthetic.json
```

The synthetic shorter arm uses less input and costs less per verified result
but fails a critical check. It must not become the default. These are fixture
numbers, not real savings.

Reference: [OpenRouter usage accounting](https://openrouter.ai/docs/api/reference/usage-accounting),
[provider prompt caching](https://openrouter.ai/docs/guides/best-practices/prompt-caching).

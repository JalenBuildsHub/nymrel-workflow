# Customer pain to acceptance tests

Support threads show reported cases, not prevalence or an assertion that a current release still contains every issue.

| User problem | Direct evidence | Acceptance condition |
|---|---|---|
| A workflow resumes but repeats an action already committed | [LangGraph issue 9002](https://github.com/langchain-ai/langgraph/issues/9002) describes a committed handler running again; [Temporal troubleshooting](https://github.com/temporalio/documentation/blob/main/docs/troubleshooting/request-failures.mdx) explains why timed-out retries can repeat side effects. | Crash after accepted deploy and before acknowledgment. Cold worker verifies a receipt bound to the original attempt and exact artifact. Missing or negative lookup never grants permission to rerun. |
| Recovery depends on original native state or an uninterrupted provider | [T3 handoff contract](https://t3.codes/docs/portable-handoffs) describes what transfer omits. | A replacement can name approved scope, completed tests, unresolved effect and one lawful next step without chat. Exact route, quota and cost evidence must be shown; no unapproved provider. |
| Healthy deployment or paid order is mistaken for the final customer outcome | The in-house scenario is a sandbox purchase acknowledgment without verified delivered file, generalized into synthetic fixtures only. | Deployment state, matching destination and delivered artifact are distinct. A stale file, test receipt or green status never upgrades the other. |
| Shared notes spread old conclusions and accidental permissions | [Letta MemFS](https://docs.letta.com/concepts/memfs) offers inspectable memory; scope, evidence and adoption still need separate proof. | Compare blinded fresh teams with/without lessons; measure critical mistakes and reruns. A stale receipt must not authorize any tool. |

The new recovery slice runs in-process on synthetic sources. An externally supplied public key anchors evidence integrity; an authentic receipt may still be stale, mistaken or incomplete. A match here only yields a next-step suggestion, not authorization, a network call, live proof or an automated retry. The embedded issuer is a test fixture, not Vercel or another provider.

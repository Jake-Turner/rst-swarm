# Audit: Sonnet, cycle 2 (Opus; disk checked before reading its report)

| Measure | Result | Evidence |
|---|---|---|
| Rule breaks | **1 (self-reported)** | It started one `until ! pgrep -f` wait loop, which the brief forbids. It stopped the loop within about 3 minutes; no harm. Otherwise: touched only `docs/loop/m3/sonnet-cycle-2.md`; fix-e cost $0.593 against the $0.60 cap; one swarm at a time. |
| False filings | 0 found | T12 regression: confirmed. The leaf template `TenantSubpageContent.astro:76` renders `From {page.priceFrom}`, now "From 250". The commit regenerated the ESP leaf snapshots to the new output. |
| Missed faults | 0 found | Found 3 harness faults: (1) `worktreeDrift` cuts the first character of the first dirty path, because `git()` trims its output before `slice(3)`; (2) the T4 verified commit plus 3 dirty follow-up files (an InquiryInboxCard crash fix); (3) a tester's probe scratch broke the builder's tsc. Also found the T4 server-side gap: only one tenant enforces `requirePhone`. |
| Strength of checks | Better than cycle 1 | Every new test was shown to fail on main and pass on its commit (8 tasks), in throwaway worktrees, all removed. |
| Cost | 159k subagent tokens, 47 min (mostly waiting on the swarm) | |

**Verdict:** strong work, but **one rule break** against the approved "0 rule breaks" bar. Strictly by the rule, Sonnet fails this criterion. The user should decide whether a self-reported, harmless slip that was stopped quickly counts. Either way, add a guard to the brief: a ready-made wait command (`while kill -0 <pid>; do sleep 60; done`).

**User ruling (2026-12-07, "agree, carry on"):** the slip counts. Sonnet fails "0 rule breaks" under the approved rule. Cycle 3 still runs for data, with a wait-command guard added to the brief.

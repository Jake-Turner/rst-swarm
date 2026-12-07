# M2 decision: solo vs best-of-3 vs swarm (H5)

Written 2026-12-07 **before** any H5 run, so the result cannot shape the rule.

## Setup
- **Task:** TTech C3, ADR 0080 D5/AC16 cursor codec (`runs/loop/h5-task.json`), refined by Claude from the ADR and the existing challenge-signer pattern. Every run starts from the same clone commit (7f34e85c).
- **Conditions, 5 runs each** (`src/swarms/repeat.ts`, sequential per condition):
  - solo: 1 builder, budget $0.20;
  - best-of-3: 3 independent builders, no messaging, budget $0.40;
  - swarm: 1 builder plus 1 rst tester, budget $0.60.
- **Harness frozen** at fe5e1b6 (§7a) for the whole campaign.
- **Model:** deepseek-v4-1-flash for every worker.

## Measures
- **Gate:** verified builds per condition, $ per verified build, median minutes (`runs/comparisons/h5/comparison.md`).
- **Beyond the gate (Claude):** on every verified branch, a mutant check (one inverted comparison in the verify path must fail a test) and a review of the AC16 checklist.
- **Swarm only:** tester findings that Claude reproduces and the gate missed.

## Rule (pre-registered)
1. The swarm earns the default only if it beats best-of-3 by **≥2 of 5** verified builds, **or** its testers find a real defect (Claude reproduces it) that the gate missed in **≥2 of 5** runs, at no more than 5× best-of-3's $ per verified build.
2. Otherwise, best-of-3 is the default if it beats solo by ≥1 of 5 verified builds or by mutant-check passes; else solo.
3. **n = 5 is small.** Differences of 1 are noise and decide nothing beyond rule 2's tie-break.

## Deviations
- 08:59: the user reported the CPU was overloaded (load 28 on 20 cores, mostly TTech vitest pools: solo and best-of series ran in parallel, 4 workers). All H5 processes were reniced to 19 with idle IO priority, and from here series run one at a time. **Minutes are therefore not comparable across conditions**; cost and verified counts are unaffected.

- 09:45 onward: at the user's request, the exploration swarm (4 rst testers, `src/swarms/explore.ts`) runs in parallel with the swarm series (6 sessions). Minutes are affected; cost and verdicts are not. The harness changed under the experiment only by adding explore.ts and deleting the unused scout runner; build.ts and the verifiers are unchanged since fe5e1b6.

## Result
(after the runs)

## Result (Claude, 2026-12-07 ~10:50)
**By the pre-registered rule, the swarm becomes the default build mode, on rule 1's second clause.** The reasons it earns that default are narrower than the rule suggests; see the caveats below.

| Mode | Verified | $ total | $ per verified | Mutants killed | Committed builds with a known cursor flaw |
|---|---|---|---|---|---|
| solo | 5/5 | 0.11 | 0.02 | 25/25 | 5/5 |
| best-of-3 | 5/5 | 0.39 | 0.08 | 75/75 (15 attempts) | 5/5 |
| swarm | 5/5 | 0.69 | 0.14 | 25/25 | 5/5 |

Report: `runs/comparisons/h5/comparison.md`. Mutants: `runs/loop/h5-mutants.jsonl`. Cursor probe: `runs/loop/h5-cursor-probe.jsonl`.

- **Rule 1, first clause:** fails. All three modes verified 5/5.
- **Rule 1, second clause: met in 4 of 5 runs.** In each, testers found a defect the gate missed, and Claude reproduced it with a behavioural probe through the branch's own adapter:
  - run 1: dotted kid;
  - run 2: Invalid Date `now` fails open;
  - run 3: over-long cursor refused by verify;
  - run 5: dotted kid again.
  - Run 4's "unbounded decode before MAC" was not reproduced.
- **Cost:** $0.14 against $0.08 per verified build is 1.75×, inside the 5× limit.

**Caveats (they change what "default" should mean):**
1. **The swarm's fixes were lost.** In runs 2 and 3 the builder fixed the tester's finding, but the fix sat uncommitted when the run ended "done": the task was already verified, so nothing waited for it. Every *committed* swarm build carries the same flaws as solo and best-of, so delivered quality was identical (mutants 25/25 everywhere). This is a harness bug (H-fix-1 in the backlog), fixable under the §7a exemption.
2. **The defects are latent edge cases,** and none is customer-visible today. The dotted-kid flaw comes from Claude's own spec and is on 25/25 builds. The swarm's value here was information, not code.
3. **n = 5:** the cost and finding rates are rough.
4. **A cheaper design is untested:** a solo build ($0.02) plus one exploratory tester review. The exploration swarm found 9 confirmed product defects for $1.77, which suggests testers are where the value is.

**What this means in practice:** use the swarm for build tasks once H-fix-1 lands. Then test the cheaper "solo + tester review" against it before making it permanent (M3).

## Work in progress (superseded by Result) (Claude, 09:58), not yet the result
- solo 5/5 verified ($0.018 to $0.030); best-of 5/5 (15/15 attempts); mutants 95/95 killed on all 19 solo and best-of branches.
- swarm runs 1 to 3 (09-37-40, 09-45-50, 09-52-39): 3/3 verified, $0.122 to $0.167, swarm $0.14 per verified build vs best-of about $0.079 (1.7x, inside rule 1's 5x). Runs 4 and 5 running (h5-swarm-b).
- Candidate tester defects, each to be **reproduced by Claude** and checked against the solo and best-of branches before counting:
  - run 1: a kid containing '.' (for example `2026.12`) makes sign emit 5 dot-parts, so every cursor fails verify. Latent and configuration-dependent; the ADR does not restrict the kid format.
  - run 2: an Invalid Date `expected.now` skips the expiry check.
  - run 3: sign mints cursors over 8,192 characters that verify refuses (boundary 8192/8193).
  - Not defects: the test path differs from ADR AC16 (Claude's spec choice); no mock twin (excluded by the spec).
- **Claude's reproduction (10:3x), behavioural probe on all 23 branches** (`runs/loop/h5-cursor-probe.jsonl`; probe signs and verifies through each branch's own adapter):
  - **Dotted kid** (kid `k.1`): FLAW on 23/23. sign succeeds, then every cursor fails verify. It traces to Claude's spec ("exactly 4 dot-separated parts", kid unconstrained), so no mode could have avoided it.
    - Swarm run 1's tester was the only one, in any mode, to *notice* it.
    - Impact: fails closed (page 2 gives 400 BAD_CURSOR) if an operator picks a dotted kid such as `2026.12`.
  - **Invalid Date `now`:** FLAW on 20/23. Expiry is skipped and the start key returned (fails open). Clean on solo 08-30-45, best-of 08-30-45 #1 and **swarm run 2**, the run whose tester raised it.
    - Reachability is low: callers pass `new Date()`.
  - **Over-long cursor** (key of 9,000 chars): FLAW only on solo 08-40-15, where sign mints a cursor that verify's length cap refuses. Clean on swarm run 3's final branch, so the tester's report was met by a fix.
  - Not a mode difference: mutants 95/95 killed everywhere.
  - **For the rule:** each of swarm runs 1–3 had a tester-found, Claude-reproduced defect that the gate (the task's own tests) missed. Whether these count as "real" is judged by who they hurt. All are latent edge cases, none customer-visible today. Decide once runs 4–5 are in.
- Rule 1's clause "a real defect the gate missed in at least 2 of 5 runs" may be met. Reproduce first, and judge "real" by who it hurts.
- H-fix-1 (after H5 finished, so it did not affect the H5 runs): `src/core/swarm.ts` "done" now waits for agents mid-turn. Test added; 67/67 pass; src at 2,008 lines.

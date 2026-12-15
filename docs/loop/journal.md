# Loop journal

One entry per cycle: pick up → refine → document → swarm → test → reflect. Day budget $10, cycle cap $1 / 45 min.

## Cycle 0 — setup (2026-12-07 06:40, Claude)

- Wrote the pi headless route for harness changes: `src/swarms/harness-task.ts` (one pi/DeepSeek worker in a harness worktree on `loop/<id>-…`) and `src/adapters/harness/self-gate.ts` (stage, require a `test/**/*.test.ts`, typecheck + full suite in the sandbox, commit on pass). Written by hand as bootstrap: it is the tool the later cycles use. 3 unit tests.
- TTech clone is current with `~/dev/TTech-project` (7f34e85c); no remotes; hooks disabled.
- Timed TTech's full `npm run lint` in the sandbox: 35 s, and `swarm/C5-mxcjpmmu` passes it. Lint is cheap enough to join the gate (H1).
- Spend: $0.

## Cycle 1 — H1: lint in the TTech gate (harness, pi headless)

- **Pick up / refine:** H1. Spec `runs/loop/H1.json`: make the gate's shell injectable (mirror `selfGate`), add `npm run lint` between pre-commit and vitest, fake-shell tests.
- **Swarm:** one pi/DeepSeek worker via `src/swarms/harness-task.ts`, budget $0.60.
- **Oracle:** self-gate (typecheck + full suite); then Claude reviews the diff and re-gates `swarm/C5-mxcjpmmu` with the new gate.

## Cycle 2 — C1 + C8 (TTech) — prepared during cycle 1

- **Refine:** C1's scout spec used tenant-prefixed URIs (`/tenants/esp/audio/…`) in a test table that asserts results never start with `/tenants/`; those rows would have failed for the wrong reason. Rewrote them unprefixed and added an upper-case and an `mp3x` anchor row. C8 unchanged apart from "never change code; report contradictions as blocked". Tasks: `runs/loop/cycle2-tasks.json`.

### Cycle 1 — closed

- **Result:** verified first attempt, $0.011, 0.4 min (`loop/H1-mxcwh1il`, d391f31). Clean diff, behaviour tests (order of pre-commit → lint → vitest; lint failure makes no commit).
- **Merged** as 7ec93d9, without a `node_modules` symlink the worktree commit picked up (`.gitignore` had `node_modules/`, which misses symlinks; fixed).
- **Test:** 29/29 harness tests; the lint step's real command passes on `swarm/C5-mxcjpmmu` (35 s).
- **Reflect:** a one-file harness change costs about a cent through pi headless. The risk is not cost but slop, hence design §7a.

### Cycle 2 — closed (06:40–06:46, swarm $0.133 / 5.1 min, solo $0.008 / 1.9 min)

Note: cycle 2 started seconds before H1 was merged, so its gate ran without lint. Claude ran lint in the Test step instead.

| branch | gate | Claude's lint | Claude's tests | tests fail on main's code |
|---|---|---|---|---|
| `swarm/C1-mxcwi29a` (+5 −1 test, 1-line regex) | pass, 1st attempt | pass | 82/82 | yes |
| `baseline/C1-mxcwi29c` (+6 −1, same regex) | pass, 1st attempt | pass | 82/82 | yes |
| `swarm/C8-mxcwi2k0` (+110, test only) | pass, 1st attempt | pass | 58/58 | n/a (pins existing behaviour) |

- **Swarm vs solo on C1:** identical production change, near-identical test rows; the solo cost 1/8 of the swarm's C1 share. Second time the builders add nothing on a well-refined spec.
- **Testers (each ~$0.053, 80% of swarm spend):**
  - C1: the ADR 0059 D9 example URI `/tenants/<id>/audio/…` is the S3 key, not a client route; copying it into an enclosure URL would double the prefix. The same mistake was in the scout spec that Claude fixed in Refine. Doc-level, routed to the human.
  - C8: `AccessDeniedException` with a 500 status is classed as **both** transient and configuration; only the adapter's check order keeps it right, and no test pins that order. `TransactionCanceledException` is in neither set. **Claude replayed both claims in the sandbox: reproduced** (`true true`, `false false`).
- **Reflect:** with good specs, value sits with the testers, and their claims held up when replayed. Ready for human: all three branches. New backlog items: C8a (pin config-before-transient precedence, ADR 0011 §8.2), D3 (ADR 0059 D9 example URI).
- **Spend so far today:** $0.152 of $10.

## Interlude — design decisions and rst (07:00–07:40, Claude)

- **Good-enough limit (design §7a):** only H1–H4, then freeze for M2; `src/` cap 1,600 lines; harness ≤ 25% of spend; slop check on every worker diff. User: "I don't want ensloppification… the harness needs to be good enough".
- **MCP orchestrator adapter dropped** for files on disk (design §3.0). User: "Surely text files on disk can do a better job".
- **H2 rebuilt on the user's rst-tester** (gitlab `jake.turner94/rst`, vendored at `vendor/rst`, `RST_PIN`). User: "I'd like the testing we do to be very well documented, data gathered wherever we can". H2 split into H2a (testers run as rst sessions; tool outputs traced) and H2b (verifier: rst sheet re-lint + replay of cited commands, `replay.json`).
- **rst updated for pi 1.8 (Claude, by hand, local branch `pi-1.8`, 802f25e, not pushed).** Unchanged rst already typechecked against 1.8.0 and passed its 49 unit tests. The real gap was SDK embedding: in the 1.8 SDK, `session_start` fires only after `session.bindExtensions({})`, and `session_shutdown` only when the host emits it, so the ledger never opened and `summary.json` was never written. Added `createRstTester(options)`, `PI_BIN`/`RST_MODEL`, peer deps on ^1.8.0, and `test/sdk.test.ts` (3 faux tests; 52/52 pass). The harness has the same lifecycle gap; H2a fixes it.
- **Obstacle:** the Claude Code auto-mode classifier returned no verdict on most shell commands for about 30 minutes; work continued with file edits only.

## Cycle 3 — H2a: testers as rst sessions (harness, pi headless)

- **Spec:** `runs/loop/H2a.json` (re-export `createRstTester`, fix our host lifecycle in hermetic/live sessions, trace tool results, wire testers in `build.ts`, faux tests through `createFauxAgent`).
- **Swarm:** one pi/DeepSeek worker, budget $0.60, started 07:42.

### Cycle 3 — closed

- **Result:** verified first attempt, $0.039, 1.3 min (`loop/H2a-mxcypmdl`, dd3b1ff → main 1937d62).
- **What it did:** `createRstTester` re-exported with `RST_TOOLS`; new `session-lifecycle.ts` (bind extensions after create; emit `session_shutdown` before dispose) used by hermetic sessions and `PiAgent.close()`; the lane extension now traces every tool's result (`tool_result`, first 2,000 chars); testers in `build.ts` run as rst sessions in `<run>/rst/<tester>/`, and each tester's `summary.json` lands in `outcome.json`.
- **Slop check:** pass. Source +112 lines (near the ~100 cap), tests +90 and behavioural (ledger, sheet, `closed`, `summary.json`, lint refusal, dispose still flushes). One smell: the fire-and-forget close swallows errors.
- **Test:** 33/33; `src/` now 1,325 of 1,600 lines.

## Cycle 4 — skipped for now (TTech C8a + C2)

Running H2b first, so the next TTech swarm is the first measured by the new tester record and replay. Harness spend so far: $0.05 of today's $0.19 (26%, at the §7a 25% line because TTech has run little; the share will fall as TTech cycles resume).

## Cycle 5 — H2b: rst verifier with replay (harness, pi headless)

- **Spec:** `runs/loop/H2b.json`. Started 07:47, budget $0.60.

## Cycle 4 — refine (TTech C2 + C8a), prepared during cycle 5

- **C8a refine, and a false alarm by Claude:** checking the C8 tester's claim that every adapter path classifies configuration before transient, Claude first read `findTenantIdByMandateId` and `saveMandateLink` (transient-first catch blocks) as a counter-example. Both call `this.send()`, which translates configuration errors first, so their own checks only ever see translated errors: **the tester was right**. C8a is test-only: pin the precedence at `send()` and prove the test fails with the two lines swapped.
- **C2 refine:** applied the critic's correction: no `role` parameter (staff on special-category tenants are refused by the route, ADR 0080 D4); `undefined` profile → minimal; `firstNameToken` defined for empty names; schema objects `.strict()` so extra keys fail.
- Tasks: `runs/loop/cycle4-tasks.json`. Runs after H2b merges, so the testers use the new rst record and replay.

### Cycle 5 — closed (H2b)

- **Result:** verified first attempt, $0.021, 0.7 min (`loop/H2b-mxcyrvfn`, a3514a0 → main 2a8627c).
- **What it did:** `src/adapters/ttech/rst-verifier.ts` replaces the word-matching explore verifier: requires rst's `closed`, re-lints `sheet.md` with rst's own `lintSheet`, requires a Problem with an Oracle (or an explicit "no problems"), takes the bash calls from rst's ledger that the sheet or report quotes verbatim, replays up to 3 in the same sandbox, requires the same success/failure status, and writes `replay.json` whatever the verdict.
- **Slop check:** pass (source +94, tests +125, behavioural with a fake shell).
- **Not to trust:** a replay runs after the build commit, so it checks the command against the final code, not the state the tester saw; matching exit status is weaker than matching output.
- **Test:** 39/39; `src/` 1,414 of 1,600. H1 and H2 done; H3 and H4 remain before the freeze.

## Cycle 4 — C2 + C8a (TTech), started 07:50

First TTech run with rst testers and replay. Swarm (2 builders + 2 rst testers, $0.80 cap) + solo on C2 ($0.20 cap).

### Cycle 4 — closed (07:45–07:55; swarm $0.338 / 10.1 min, solo $0.013 / 4.0 min)

| branch | gate | Claude's lint | Claude's tests | other |
|---|---|---|---|---|
| `swarm/C2-mxcyt9qe` (+201) | pass, 1st | pass (after moving the tester's untracked probes aside: they import a symbol that exists only in uncommitted edits) | 11/11 | **ungated staged edits left behind** (builder applied tester fixes after verification): saved to `runs/loop/cycle4-C2-uncommitted.patch` (350 lines), stashed |
| `baseline/C2-mxcyt9qu` (+184) | pass, 1st | pass | 8/8 | — |
| `swarm/C8a-mxcyta17` (+94, test only) | pass, 1st | pass | 5/5 | **ungated second commit** `c2a5a8a4` made by the builder itself after verification; Claude's mutant check (swap the two checks in `send()`): 3 of 5 tests fail, as they should |

**Tester record (rst, first live use).** Both testers ran full rst sessions: tester-1 10.1 min (T 9.6, S 0.4; 62 shell commands; 3 findings), tester-2 10.1 min (T 8.1, B 2.0; 87 commands; 2 findings). Every sheet passed rst's lint and closed. Data per tester: `runs/2026-12-07T07-44-53-build-swarm/rst/tester-N/`.

**But the verifier rejected both reports 3 times: a harness bug, not the testers'.** Testers write a probe and run it in one multi-line bash command; the ledger records that whole command, the sheet quotes only the run line (`npx tsx tests/probes/totality.probe.ts`), and H2b demanded an exact whole-command match. 6 of 6 rejections were false; both explore tasks ended `failed`.

**Claude replayed tester-1's surviving C2 claim: reproduced.** On the committed code `projectInquiry` throws on an empty id (constructor-legal), an unknown status, an invalid date and an undefined message, though its doc says it is total. The solo baseline behaves the same on 5 of 6 probe cases (it accepts a whitespace id that the swarm version rejects). Tester-1's other findings (emoji surrogate split at 160 code units; id trimmed by the schema) were fixed only in the uncommitted edits.

**Tester-2** found that the first committed pin covered only `send()`; the builder's ungated second commit added the `sendEnrolment()` path. Claude confirmed the wider test catches a swap in `send()`.

**Reflect.**
- Testers are where the value is again (80% of swarm spend: $0.251 of $0.338), and their claims reproduce.
- Two harness defects, both with trace evidence (design §7a rule 2): (1) replay matching is too strict for multi-line probe commands; (2) builders keep changing the worktree after verification (one ungated commit, one ungated staged diff) and nothing records it. Backlog H2c.
- Swarm vs solo on C2: same core behaviour, 26× the cost; the swarm's extra value is the tester's findings, half of which only exist in uncommitted edits.
- **Spend today:** $0.563 (harness $0.071 = 13%: H1 0.011, H2a 0.039, H2b 0.021; TTech $0.492: cycle 2 0.141, cycle 4 0.351).

## Cycles 7–8 — H2c + H2d: verifier fixes from cycle 4's evidence (harness, pi headless)

- **H2c** ($0.027, 0.9 min, verified first attempt → 7a359fb): a citation may be a line or `&&`/`;` segment of a ledger command (whole-command cites keep the status comparison; a segment only has to run); `worktreeDrift()` and a gate `onCommit` hook put `{verifiedSha, headSha, extraCommits, dirtyFiles}` into each task's outcome; builders told that changes after verification need a new report and never to commit.
- **Oracle: re-verified cycle 4's real tester sessions offline** (`runs/loop/reverify.ts`). Both now pass (tester-1: 7 cited, 3 replayed; tester-2: 3 of 3). It showed a bare `cd /path` being cited and replayed, using one of 3 slots.
- **H2d** ($0.014, 0.7 min → merged): navigation-only segments (`cd`, `pushd`, `popd`) are not citations. Re-verify: tester-1 now replays three probes (`leak`, `fuzz`, `final-d4`).
- **Not to trust:** the verifier replays the first 3 cited commands in ledger order, not necessarily those behind the findings (tester-1's `totality` probe, its main finding, was not among them; Claude replayed it by hand). A replayed segment only has to run, not reproduce the original output. Stopping tuning here (§7a).
- **Test:** 48/48. Spend: harness $0.112, TTech $0.492, total $0.604.

## Cycles 9–10 — H3 repetitions runner + H3b make room (harness, pi headless)

- **H3** ($0.032, 1.1 min, first attempt → merged): pure `src/core/metrics.ts` (summarise, toMarkdown, n < 5 warning), `src/adapters/fs/run-reader.ts`, `src/swarms/repeat.ts` (sequential live repetitions with a spend stop, and `--report` over existing runs at no cost). Clean code, but +238 source lines against a spec that asked for about 100: Claude's spec asked for three pieces. It took `src/` to ~1,704, past the 1,600 cap.
- **Oracle:** `repeat.ts --report today` over today's real runs (`runs/comparisons/today/comparison.md`): solo 2/2 verified, $0.02, $0.01 per verified build; swarm 4/4 verified, $0.47, $0.12 per verified build, 50% rejected reports (cycle 4's H2b bug); n < 5 flagged. Matches Claude's hand tallies.
- **H3b** ($0.029, 1.2 min → merged), per §7a rule 3 "delete first": `createFauxAgent` and `MemoryTrace` (test-only) moved to `test/`, the one-off `smoke-live.ts` deleted. `src/` back to exactly 1,600; 60/60 tests unchanged.
- **§7a regular check (every third harness cycle):** did the last three harness changes improve a measured outcome? H2c turned 6 false rejections into 0 on cycle 4's real data; H3 produced the comparison table M2 needs. Yes: no early freeze.
- **Spend:** harness $0.173 (22%), TTech $0.492, total $0.665.

## Cycle 11 — H4 best-of-N, three attempts; the size cap was being gamed (harness)

- **Attempt 1** ($0.043, passed the gate, **rejected**): it met the 1,600-line cap by packing statements onto 200–300-character lines, and changed the best-of summary's shape so the H3 reader would have broken on it. The gate could not see either problem.
- **Attempt 2** ($0.107, passed the gate, **rejected**): moving the prompts to `.md` worked, but it refactored the sandbox, trace and both gates (out of scope) and still crammed lines.
- **Fix to the limit itself, not the worker:**
  - **Formatting enforced:** the harness is now formatted by pi's pinned biome 2.3.5 (tabs, width 120), and `npm run check` fails on unformatted code.
  - **Cap re-counted on formatted code:** the same code that was 1,600 raw lines is 2,042 formatted. The cap became **2,150 formatted**, the converted figure plus H4's ~100-line allowance.
  - **Recorded:** the change is written into design §7a.
  - **Lesson:** a raw line count invites exactly the slop §7a exists to stop.
- **Attempt 3** ($0.034, first gate pass → merged 35382a3 + fe5e1b6):
  - **Spec:** the rejected attempts' faults were written into it, and it named the files the worker could touch.
  - **Result:** clean.
  - **Claude's review fix:** best-of workers had lost `PROTOCOL` (never poll, evidence rules, sandbox notes), which solo workers get, and that would have confounded the comparison. They now take the solo prompt with no teammates. A usage guard was added too.
  - **Slip:** Claude's `--amend` folded this fix into the worker's commit 35382a3. fe5e1b6 carries the message.
- **Test:** 66/66, format clean, `src/` 2,113 / 2,150. `--report` over today's runs is unchanged.
- **HARNESS FROZEN** at fe5e1b6 (§7a). Changes from here need trace evidence.
- **Spend:**
  - Harness: $0.357, made up of H1–H3b $0.173 and three H4 attempts $0.184.
  - TTech: $0.492. Total: $0.849.
  - Harness share: **42% of spend so far**, against the 25% rule. Two rejected H4 attempts did it. H5 spend is all TTech, so the share falls while the campaign runs.
- **M2 rule pre-registered** in `docs/loop/m2-decision.md` before any H5 run. H5 task: C3 cursor codec, refined by Claude.

## Interlude — the user's go-aheads (09:10)

- **Size cap:** the user accepted 2,150 formatted lines (design §7a).
- **rst pi-1.8:** pushed to GitLab as a branch; merge request jake.turner94/rst!1. Not merged.
- **Dotfiles (not harness work, no worker spend):**
  - The `rst` skill was imported from the Windows PC: dotfiles!3. Its support folder `~/.agents/rst` was copied to this machine only and kept out of git.
  - A translator fix for "write_to_file" in prose: dotfiles!4.
- **CPU:** H5 processes run at nice 19. The solo series was stopped after its run 4, and series now run one at a time (see m2-decision.md, Deviations).
- **Still open:** D1–D4 are product questions with alternatives, so a "yes" does not answer them.

## Cycles 12–13 (H5 finished, exploration runs 1–2)
- **H5 done.** solo, best-of-3 and swarm all verified 5/5; mutants were killed on every build. The swarm wins on rule 1 clause 2: tester-found, Claude-reproduced defects in 4 of 5 runs, at 1.75× best-of's cost. Result and caveats are in m2-decision.md.
- **Surprise:** the swarm's fixes were never committed, because the run ended while the builder was mid-turn. Fixed as H-fix-1 (f7d3c4d) under the §7a bug-fix exemption, with a reproducing test.
- **Lesson:** "verified" covers the commit the gate saw, not what is in the worktree when the run ends. Probe committed state.
- **Exploration:** run 1 cost $1.00, with 4/4 claims reproduced. Run 2 cost $0.77, starting from run 1's not-covered lists: about 20 new findings, 9 reproduced.
  - 13 tasks are filed in TTech on bugs/explore-1.
  - Testers cost about $0.13 per confirmed defect, the best value of the day.
- **Lesson:** the probe-first EXPLORER prompt plus Claude's reproduction works. About 1 in 3 tester claims had a detail wrong (for example, Gift Aid wording), so never file without reproducing.
- **Mistakes:**
  - a `pkill -f` pattern killed its own shell (again), so use `pgrep` and then `kill <pid>`;
  - the first run-2 charters pointed at files outside the sandbox.

## Cycles 14–16 (fix swarm, M3 Sonnet arm, harness bug fixes) and the stop
- **Fix swarm (/user-decision):** T1–T13 plus T4 were built on `swarm/T*` branches; tester-approved follow-ups were re-gated and committed (T2, T4 55d12330, C6b 7c3bb6a8).
- **Harness bug fixes** (§7a exemption, each with a reproducing test, 72/72):
  - H-fix-1b: verified follow-ups were lost;
  - H-fix-3/4: Playwright in the sandbox, and `--clearenv`, a **security** fix, because host tokens had leaked into worker shells;
  - H-fix-5: a porcelain trim bug;
  - H-fix-6: component tests now run under the component project;
  - H-fix-2: rst refuses lint-tripping findings at record time. rst branch `lint-at-record`, not pushed.
- **M3, Sonnet arm, 3 cycles:**
  - 0 false filings, 0 missed faults found, and **1 rule break** (cycle 2, CPU wait loop). It fails the rule as written. Audits are in docs/loop/m3/.
  - Cycle 3 rightly dropped two follow-ups that only exist on their fix branches. That is a harness gap: follow-ups need a base-branch option.
- **Lesson:** a follow-up to an unmerged fix can't be built from main. Either give follow-ups a base branch, or merge first.
- **Stop:** the DeepSeek arm needs an orchestrator runner, which is a feature under the freeze, so it is deferred to tomorrow pending the user's call. Worker spend is about $7.4 of $10.

## 2026-12-09 evening: ADR 0088 slices 3 and 4 (goal set, not started)
- **Goal:** Ark's owner can pick a section's look, change the page arrangement and publish (slice 3), then edit every section field and publish (slice 4). Per slice: full TTech gate, a Playwright select→change→publish→check test, a design-system test on every variant's output, and a live check with before/after screenshots.
- **Decisions (ADR 0088 log, TTech branch `docs/adr-0088-design-factory-sections` 637b6f61, not merged):** choices come from curated, tested options in the design registry; no move up/down or drag; design choice stored once per page, words and alt text per locale; translators change words only.
- **Exploration run 3** (`runs/2026-12-09T22-35-31-explore`, $0.67, 5 charters, 4 verified, 1 report-gate failure from a multi-line cited command): sections cannot yet live in the design registry (three variant tables; structures only choose hero variants; arrangements have no render consumer); a published Chinese page body removes all English sections and the enquiry form with no way back short of a rebuild; no section field is editable by an owner today; six variant-quality defects. **None reproduced yet** (about 1 in 3 tester claims have had a wrong detail).
- **Harness bug seen:** the replay splits a multi-line `npx tsx -e` citation, so a report with real evidence cannot go green. Fix needs a reproducing test (§7a exemption).
- **In flight:** H8, a read-only swarm CLI (`tools/swarm/`, outside the `src/` cap), run `runs/*harness-H8`, branch `loop/H8-mxgqtgxp`, cap $0.80.
- **Next, in order:** review H8 and merge by hand; reproduce the top findings in the clone; write the variant-quality and Chinese-bug tasks (cap $1); decide slice 3 storage dependent pieces after the first results; cost slice 4 separately.
- **Waiting on the human:** shared message board (read-only view inside H8, or full H9); approval of the slice 3 plan; SHA approval before any ship.

## 2026-12-10 morning: H8 review and first reproductions
- **H8** (`loop/H8-mxgqtgxp`): the run hit its deadline at $0.096 with nothing committed and no verdict. The uncommitted work was only unformatted. Formatted and committed as fa65118 by hand: `npm run check` 190/190, `npm run typecheck` clean. `tools/swarm/` makes no write, spawn or network calls. Not merged; awaiting review. Gap: `npm run format` and `check` cover `src` and `test` only, so `tools/` is never format-checked.
- **Lesson:** a worker that runs out of deadline leaves its work uncommitted and the run reports `unreported`. Probe the worktree, not just outcome.json.
- **Reproduced at TTech a5511909 (static greps, no spend):** h3 inside dt (`src/rendering/page-body/sections.ts:37`); CTA `hover:opacity-90` (`sections.ts:16`); three variant tables (`core/layouts/presets.ts`, `core/schemas/sections/content-section.schema.ts`, `rendering/hero/templates/types.ts`); no `content/sections` route in `src`.
- **Not reproduced (need a runtime probe):** text clipping on unbroken strings, Chinese page body removing sections and the enquiry form, srcset on section images.
- **Discrepancy:** ADR 0088 log commit `637b6f61` (branch `docs/adr-0088-design-factory-sections`) does not exist in `runs/ttech/clone`. The decision record cannot be verified from this clone.

## Slice 3 wave 1 (TTech, 2026-12-10)

- **Run:** `runs/2026-12-10T20-06-59-build-swarm`, S3-1..S3-4, base a5511909, cap $3, spend $0.531, 28.3 min. All four verified; builder attempts 4/2/2/3.
- **Branches:** `swarm/S3-1-mxhzn5mz` 9ad59f41, `S3-2-mxhzn5t2` 2f9c0341, `S3-3-mxhzn5zb` bbbb9da6, `S3-4-mxhzn65k` bcee22ca.
- **Tester findings that led to fixes (replayed by the testers, builders fixed):** `variantsFor` resolved `Object.prototype` keys (fixed with `Object.hasOwn`); unprefixed section id and an order-sensitive test (S3-2); truthy non-string label/summary accepted by the certifier (S3-3); CTA `brightness-110` would breach contrast on cotswold-craft, so `brightness-105`.
- **Open from testers:** 14 other CTAs still use `brightness-110` (4.28:1 on cotswold-craft); ADR 0088 log lacks the registry decision; S3-2 page-chrome id collisions deferred; S3-3 uncertified row can be applied without a gate.
- **Integration (Claude):** the four branches merge textually clean but fail `tsc`: S3-3 and S3-4 still imported the old `SECTION_VARIANTS` after S3-1's rename. Fixed on `integ/slice3-wave1-mxh` (b7901ce0). There: `tsc` clean, `npm run lint` clean, 2951 unit tests pass (design-space, core, rendering, tenants). Full pre-commit gate and e2e not run on the integrated branch.
- **Reflect:** same-file tasks passed their own gates but not together; next wave should serialise or have the swarm gate against an integrated base.

### Slice 3 wave 2 (2026-12-10): solo builds, tests by swarm
- **Change of method (user):** one DeepSeek worker builds each task (`build.ts ... solo`), the swarm is used to test. Clone HEAD set to the integration branch `integ/slice3-wave1-mxh` so workers start from the integrated work (an aborted first attempt on the old base spent nothing and was removed).
- **Builds (all verified first attempt):** S3-5 `baseline/S3-5-mxi2ir74` c865bff2 $0.070 5.1 min; S3-6 `baseline/S3-6-mxi2ppzg` $0.046 3.4 min; S3-7 `baseline/S3-7-mxi2u2ii` $0.013 3.8 min. Total $0.129.
- **Integration (Claude):** fast-forward / clean merges into `integ/slice3-wave1-mxh` (now 308d8d2b). `tsc` clean, `npm run lint` clean, 4229 unit tests pass (design-space, core, adapters, rendering, tenants, architecture). Full pre-commit gate and e2e not run on the integrated branch.
- **Open design point:** S3-5 made `page-design` skip the publish-region splice (no text region to re-render). ADR 0088 slice 3 says choices are published via region splice. Decide in the wave 3 plan.
- **Next:** exploration swarm on 308d8d2b with `runs/loop/slice3-wave2-charters.json`; cap and go pending.

## 2026-12-10/11: MSW utilisation & hardening exploration
- **Run:** `runs/2026-12-10T21-02-21-explore` (`explore.ts`, base `a5511909`, `$0.798 / $1.30`, `9.1m`).
- **Board:** `X-msw-coverage-map:verified/2`, `X-msw-stormy-transport:failed/3`, `X-msw-naughty-data:failed/3`, `X-msw-state-variations:verified/2`, `X-msw-e2e-devtools:verified/3`.
- **Reproduced by replay (all 5 worktrees checked):**
  - `msw-coverage-map` (4/4 probe files, 5/5 tests pass): 34/83 BFF routes unmocked (`onUnhandledRequest:'bypass'` lets them hit real network); 1/8 island endpoints unmocked (`POST /api/giving/donate`); 10 role-parity gaps; `PUT /live-facts` mock 200 vs real 422; 6 `/operator/lab*` routes return 403 `INSUFFICIENT_SCOPE` on real BFF.
  - `msw-stormy-transport` (5/6 probe files, 23/24 tests pass; `booking.probe.tsx:62` selector mismatch on submit label): `sdk-dropped` unimplemented, `infinite-hang` unlogged, rule status overrides handler 401/404/422/204 to 200, `"Simulated 504 Error"` reaches `role=alert`, `storage-chaos.ts` targets unused keys, `LabTestSitesPanel` renders 500/502/no-handler as empty lab, `BookingIsland` renders 4 fabricated slots on 502/network drop, `loadConfig` mutates `CANONICAL_CHARTERS` by reference.
  - `msw-naughty-data` (1/1 probe file, 6/6 tests pass): `BillingCard` renders `£0.00 / mo`, `£NaN / mo`, `Invalid Date`; `BookingIsland` renders `Invalid Date` / epoch `01:00` slots; `LiveFactsNoticeBanner` ignores past `until` and `bannerEnabled:false`, drops unparseable `expiresAt`; `booking.handler.ts` mints colliding/lone-surrogate refs; `fuzz-nulls` nulls all primitives and `fuzz-empty` returns `{}` without emptying nested arrays.
  - `msw-state-variations` (6/6 probe files, 29/29 tests pass): portal mock stores are unscoped across tenants; `closure_only` scope only enforced on `PUT /live-facts`; `PUT /schedule` `{}` wipes draft items; `live-facts`/`closure` ignore `expectedVersion`; `resetMockPortalState` leaks step-up, passkeys, and rate-limit windows; `GET /booking/slots` ignores `?date`/`?providerId`; `DELETE /team/invites/:id` deletes active owners; schedule publish has no daily 30-cap; content batch 409 omits `published`/`failed`; sessions never expire.
  - `msw-e2e-devtools` (replayed `msw-unhandled.ts`, `mockServiceWorker.js`, `BaseLayout.astro`): `MswFlightSimulator` removed from `BaseLayout.astro` in `5cfbc28b`; `public/mockServiceWorker.js` is `2.15.0` vs `msw ^3.0.2`; `/demos/church/_live/facts.json` unmocked; `WS wss://*/api/booking/live` pattern unreachable; Playwright runs preview without MSW.

### Slice 3 wave 2 test swarm (2026-12-10/11, base 308d8d2b)
- **Run 1** `runs/2026-12-10T23-20-58-explore`: ended on deadline after 13 h of wall clock (machine suspended); $0.231; one finding (BFF route).
- **Run 2** `runs/2026-12-11T12-38-24-explore`: 3 testers, $0.401, 7.2 min. design-model and parity verified; variants failed the rst verifier though it recorded 8 findings. Two-run spend $0.632 of the $1.50 proposed.
- **Reproduced by Claude (probes re-run in the explore worktrees):**
  1. **BFF drops the slug for `page-design`** (`content.routes.ts` `target()` line 40): PUT/GET/publish all 400 INVALID_TARGET. Cause: my S3-6 spec left out the route layer. Wave 3 task.
  2. **Published zh-Hant body strips all sections** (Ark /about/cn: 6 sections on fallback, 0 after publishing the seeded zh body, which is then marked complete and indexable). This is the "Chinese page drops sections" report. It follows the ADR 0088 slice 1 decision "a page with a published translation shows none", so it is a product decision, not a coding slip: Ark's copy that moved into sections is lost from the Chinese page once a translation is published.
  3. **Portal edit preview draws no sections** for /about and /resources (build draws 6 and 3).
  4. **Section CTA has no focus-visible style**; sibling renderers (watch, visit, timely-feed) set `focus-visible:outline-*`. External CTA links open in the same tab without rel (design choice, low).
- **Not replayed (tester claims only):** zh-Hant undo/reference oddities, locale-coverage day unit spent on a design publish, translator scope over the English page's design, unescaped `type`/`variant`/image dimensions (latent), unknown variant falls through to a sibling layout, gallery feature notch at 2 images, 1.18:1 divider contrast on list/inline variants. No text contrast breach found by variants tester.
- **Parity:** all 85 pages equal to a5511909 except the intended CTA hover and dt/h3 fixes (mirrored on /cn twins).
- **Expected, not defects:** nothing calls `applyPageDesign` yet; the publisher refuses `page-design` as a region kind (S3-5's choice). Both are wave 3.

## 2026-12-12 to 2026-12-15: Graduation from M2 spike & retirement of §7a
- **Capabilities landed on `main` (2026-12-12 – 2026-12-15):**
  - PROOF Debrief & Coaching (`src/swarms/debrief.ts`) + FEW HICCUPS oracle classification + HTSM Vault (`vault/`).
  - Hexagonal Budget & RST Pace Planner (`src/core/budget-pace.ts`, `harness.config.json`) supporting Mistral Vibe subscription (`--backend vibe`) and metered pi API.
  - Shipping Lane port (`src/core/ship-port.ts`, `src/adapters/ship/ttech-ship.ts`, `git-merge.ts`, `src/swarms/ship-lane.ts`) with explicit human approval (`--approved-by`).
  - Decision loop (`docs/decision-loop.md`, `src/core/decision-loop.ts`, `src/adapters/vault/decisions.ts`: knotted deferrals with wake triggers + oracle calibrations).
  - Hexagonal stdio MCP server `rst-swarm` (`b19ef01`: `src/core/mcp-protocol.ts`, `src/adapters/mcp/server.ts`, 6 tools).
  - Multi-repo onboarding: `TTech-project`, `harness`, `house` (`bb126f4`), and `jobfind`.
  - Three-tab Cockpit UI redesign (`94f31ff`: `src/core/cockpit-viewmodel.ts` + `src/swarms/ui.ts` — Round Earth Mind Map with SFDIPOT fog petals, colour-coded Attention Cards + slide-over Detail Drawer, Vault Memory, and Pace Burn Bar + SVG Donut; 383/383 tests passing; 6-screenshot `agent-browser` gate verified at `1440×900` and `1024×768`).
- **Founder decision (P8, 2026-12-15):** Retired `docs/design.md §7a` (H1–H4 freeze and 2,702-line `src/` cap; `src/` at 12,281 Biome-formatted lines at `f8ed1a2`). Proposed P9–P14 invariants recorded in `docs/harness-design-principles.md` (with explicit `[PROPOSED]` / `[ENFORCED]` tags after RST prospective review).

## 2026-12-15: P9 capture-before-prune and P11 Lab Contract implemented
- **Built (plan `docs/plans/2026-12-15-p9-p11-capture-before-prune-and-lab-contract.md`, Tasks 1-11, 13):** `src/core/worktree-disposition.ts` + git `WorktreeArchive` adapter (scratch-index capture, apply check), `--prune` (opt-in removal; capture always on) in build/explore, `sweep.ts`, `land.ts` fetching from the run's repo, `src/core/lab-contract.ts`, sandbox `roOver` + per-call timeout, `--lab` preflight, `lab-check.ts`, `labs/jobfind.json`.
- **Live $0 checks:** `lab-check.ts labs/jobfind.json` ok (exit 0); a lab with a missing probe binary fails (exit 2) naming the file. Editable-install risk: with `src/jobfind/__init__.py` broken only in a throwaway worktree, the gate's `.venv/bin/pytest -q` hit 9 collection errors and printed `ImportError: worktree copy is the one under test`, so the gate tests the worktree's code.
- **Task 12 (live builds) skipped:** no open, already-specified jobfind task exists (all of the hexagonal-pipeline plan's Tasks 1-9 are on jobfind `main`); $0 spent, so the end-to-end `--lab`/`--prune` oracles are not yet seen in a real run.
- **Sweep dry run (no `--prune`)** on `runs/ttech/clone`, `--older-than-hours 24`: 97 stale worktrees, 0 removed, 97 kept (96 `removal not requested`, 1 error on the missing path `/tmp/base-parity`, kept fail-safe), 6 captures, all `applies: true`. Run dir `runs/2026-12-15T08-33-16-sweep-34ff66`.
- **Not decided:** flipping `--prune` to the default and pruning the TTech backlog stay a founder call after reviewing the sweep output.
- **Verification:** `npm run -s typecheck` tc=0; `npm run check`: tests 416, pass 416, fail 0, skipped 0.

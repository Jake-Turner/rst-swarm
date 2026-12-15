# Loop backlog

Statuses: `ready`, `in-progress`, `blocked-on-human`, `done`. Odd cycles take the top harness item, even cycles take the top TTech item.
Specs for TTech items: `runs/2026-12-07T00-35-43-scout/shortlist.md` (refined by Claude before any build). Oracles are what Claude re-runs in the Test step.

## Harness

> **Note (2026-12-15, Founder P8 decision):** Design §7a (H1–H4 freeze and 2,702-line `src/` cap) is **retired**. The table below is kept as historical record of the M2 spike; active multi-repo harness work is tracked in `docs/plans/`, `docs/harness-design-principles.md`, and `harness.config.json`.

| id | item | status | oracle |
|---|---|---|---|
| H0 | Pi headless route for harness changes: `src/swarms/harness-task.ts` + `selfGate` adapter | done (cycle 0, written by Claude as bootstrap) | `test/adapters/harness/self-gate.test.ts` |
| H1 | Lint in the TTech gate: `gateVerifier` runs `npm run lint` (35 s, sandboxed) after pre-commit; checker injectable for tests | ready | fake-checker unit tests; re-gate `swarm/C5-mxcjpmmu` |
| H2 | Re-runnable tester claims: probes saved as `tests/probes/<task>/*.sh` with expected output; explore verifier replays one | ready | fake-model test; one live run |
| H2c | Evidence-backed fixes from cycle 4 (§7a rule 2): (1) a cited command may be a line or `&&`/`;` segment of a ledger bash command; replay it, keep status comparison only for whole-command cites; (2) post-gate drift: record each worktree's verified SHA and, at run end, report extra commits and uncommitted changes in `outcome.json`; tell builders changes after verification need a new report | ready | fake-shell tests; re-verify cycle 4's sheets offline |
| H3 | Repetitions runner `src/swarms/repeat.ts` + pure `src/core/metrics.ts` (success rate, cost per verified task, time, duplicates, unsupported reports) | ready | unit tests on synthetic outcomes |
| H4 | Best-of-N condition in `build.ts` | ready | fake-model test |
| H5 | M2 decision: 5 reps each of solo, best-of-N, swarm on one TTech task; write `docs/loop/m2-decision.md` | ready (after H1–H4) | the comparison table |
| H7 | Worker port + `vibe-acp` backend (DeepSeek V4.1 Flash on the Vibe subscription), user-approved 2026-12-09 outside H1–H4 | built on `feat/vibe-acp-adapter`, awaiting review; `src/` 2,702 lines, cap raised to 2,702 (user, 2026-12-09; design §7a); live smoke not run (`vibe-acp` not installed) | `test/adapters/vibe/*.test.ts`, `test/adapters/tools/worker-tools.test.ts`; one live 1-charter explore with `--backend vibe` |
| H6 | File-backed orchestrator inbox (`inbox/` → harness, `state.json` ← harness); MCP adapter dropped | frozen: only when a trace shows a run that needed mid-run steering (design §7a) | contract test vs the orchestrator port |

## TTech (isolated clone `runs/ttech/clone`, never pushed)

| id | item | status | oracle |
|---|---|---|---|
| C5 | IPv6 /48 masking | done (overnight); `swarm/C5-mxcjpmmu` passes gate + full lint | report §2 |
| C6 | Presign expiry 300 s | done (overnight) | report §2 |
| C6b | D2: drop the adapter `?? 900` fallback (caller must pass expiry); document uploads (ADR 0051) to 300 s | building (swarm, 11:5x; spec runs/loop/c6b-task.json) | unit tests + lint |
| C10 | D3: ADR 0059 D9 example: label `/tenants/<id>/audio/…` as the S3 key, add the client URL | done (Claude): branch `docs/c10-adr0059-audio-path` 595af5b2, awaiting review | — |
| C1 | ADR 0059 AC7: audio passes the edge rewrite | done (cycle 2): `swarm/C1-mxcwi29a`, `baseline/C1-mxcwi29c` ready for human | edge-rewrite-parity test + lint |
| C8 | Pin DynamoDB error classification (ADR 0011) | done (cycle 2): `swarm/C8-mxcwi2k0` ready for human | new unit test + lint |
| C2b | `projectInquiry` totality: decide fail-closed behaviour for malformed rows (empty id, unknown status, bad date) and the UTF-16 preview split; candidate fixes in `runs/loop/cycle4-C2-uncommitted.patch` | blocked: builds on unmerged C2 branch; build.ts worktrees start from main (needs a base-branch option, a harness feature) | probe `totality.probe.ts` |
| C8a | Pin configuration-before-transient precedence (ADR 0011 §8.2) | done (cycle 4): `swarm/C8a-mxcyta17` incl. ungated 2nd commit; mutant-checked | new unit test fails on main + lint |
| C2 | ADR 0080 `projectInquiry` projection | done (cycle 4): `swarm/C2-mxcyt9qe`, `baseline/C2-mxcyt9qu`; totality finding open (C2b) | new unit test + arch check + lint |
| C3 | ADR 0080 HMAC cursor codec | needs refine (critic: R5 mock parity, test path) | arch check + lint |
| C9 | ADR 0059 Sermon/Series entities | needs refine (critic: artwork + mime invariants) | new unit tests + lint |
| C4 | ADR 0080 inbox repository port | needs refine (critic: reuse existing mock) | — |
| C7 | ADR 0039 invite email binding | needs split (critic: too wide) | — |

## Waiting on the human

| id | decision | raised by |
|---|---|---|
| D1 | C5: should already-suffixed input (`198.51.100.7/32`) be re-masked? Only `swarm/C5-mxcjpmmu` does. **Decided 2026-12-07: re-mask.** Take `swarm/C5-mxcjpmmu`'s behaviour. | round-1 tester |
| D4 | C2: should `projectInquiry` fail closed (minimal row or skip) on malformed stored rows, or throw? ADR 0080 §7 lists only 400/401/403/429/503 **Decided 2026-12-07: minimal row** (log and alert; never hide an enquiry). Unblocks C2b. | cycle-4 tester-1 |
| D3 | ADR 0059 D9's example `/tenants/<id>/audio/…` is the S3 key, not the client URI; fix the ADR text? **Decided 2026-12-07: fix the ADR text** (label the S3 key, add the client URL). Task C10. | cycle-2 tester |
| D2 | C6: drop the adapter `?? 900` default? Should document uploads (ADR 0051) also be 300 s? **Decided 2026-12-07: drop `?? 900`; document uploads also 300 s.** Task C6b. | round-2 tester |

## Harness bug fixes (§7a exemption)
- **H-fix-1 (FIXED in this commit): post-verify fixes are lost when a swarm run ends.** The fix: "done" now also waits for no agent being mid-turn; budget and deadline still bound the run. Not yet done: re-verifying a post-verify commit. runSwarm ends "done" once every task is verified. Changes a builder makes afterwards, in answer to a tester report, stay uncommitted and unverified in its worktree (seen in H5 swarm runs 2 and 3).
  - **Fix:** a tester report against a verified task reopens it (or blocks "done") until the builder commits and the gate re-verifies.
  - **Test:** a faux-agent test where a defect report after verification is followed by a commit, and "done" waits for it.
- **H-fix-1b (FIXED, see the commit "H-fix-1b"):** H-fix-1 is not enough. The builder finished its turn, but a verified task cannot be reported again ("not claimed by you"), and builders must not commit. So a tester-confirmed follow-up diff stays uncommitted (`swarm/C6b-mxd7c3pq`: an expiry guard plus a new test).
  - **Fix:** `Board.report` accepts a follow-up report from the owner of a verified task. The gate re-runs on the new diff and commits if it passes; the task stays verified either way and the verdict is recorded. PROTOCOL tells builders about it.
  - **Test:** a faux-agent amend after verify produces a second gate run and commit.
- **H-fix-2 (FIXED in vendor/rst 207e7ee on local branch lint-at-record; RST_PIN updated; NOT pushed):** the rst `rst_end` lint rejects certainty words that sit in append-only findings, which the tester cannot edit, so the explore/test report dead-ends (fix-a X2/X3 blocked).
  - **Fix:** lint only the narrative passed to `rst_end`, or let a finding be amended.
  - **Test:** a finding containing "works", followed by a clean narrative, closes.
- **H-fix-3 (FIXED, see the commit "H-fix-3"):** the gate cannot pass any UI-file change. The repo pre-commit runs the WCAG Playwright suite, and inside the bwrap sandbox:
  - the browsers in `~/.cache/ms-playwright` (chromium-1243 is present) are not visible;
  - `astro preview` backgrounds itself under `AI_AGENT`, so Playwright's webServer exits.

  Fix: bind the browser cache read-only (or set `PLAYWRIGHT_BROWSERS_PATH`), and clear `AI_AGENT` for the gate's shell. Test: a gate run on a `.tsx` change reaches the WCAG step and runs it. Then re-run T2 (fix-b B1, `swarm/T2-*`; the fix is implemented but uncommitted).
- **H-fix-4 (FIXED 4e7ef01, security):** the bwrap sandbox inherited the host environment. Every worker shell could read this Claude Code session's `CLAUDE_CODE_MESSAGING_TOKEN`, socket paths and agent markers (`CLAUDECODE` and others, which also made `astro preview` background itself). The sandbox now starts with `--clearenv` and sets HOME, PATH, CI, GIT_TERMINAL_PROMPT and LANG. Test: `sandbox: starts from an empty environment`. No evidence that any worker read the token; the risk existed for every swarm run before 4e7ef01.
- **T2:** re-gated by Claude after H-fix-3 and H-fix-4. The full pre-commit, including WCAG, passed; committed `swarm/T2-mxd8l3ci` 6dd1177c.
- **H-fix-5 (FIXED, see the commit "H-fix-5"):** `worktreeDrift.dirtyFiles` cuts the first character of the first path (`git()` trims the porcelain output before `slice(3)`).
- **TTech follow-ups from the fixes:**
  - **T12 regression:** leaf pages now show "From 250" with no £; the snapshots were regenerated to hide it.
  - **T4:** `requirePhone` is not enforced server-side for main or the demos; the committed InquiryInboxCard crashes on a row with no phone (the fix is uncommitted in `swarm/T4-mxdbammf`).
  - **T1:** a profile read error gives 500, and the 503 wording is off.
  - **Unaddressed tester findings for T5, T6 and T11:** listed in `docs/loop/m3/sonnet-cycle-1.md`.
- **H-fix-6 (FIXED, see the commit "H-fix-6"):** the gate ran changed tests under the vitest `unit` project only, so a change whose test is a component test (`tests/component/*.tsx`) failed with "No test files found" (the T4 follow-up).

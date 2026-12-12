# Evidence package: swarm-harness (generated 2026-12-11)

Factual compilation only. It does not judge whether the swarm is better than any baseline. Strength tags: **COMPUTED** (derived from trace/outcome files by a script here), **DOCUMENTED** (a human or Claude wrote it in a doc on disk), **AGENT-REPORTED** (a tester or the AGY agent claimed it, not replayed here).

Note: `findings.csv`, `messages.csv` and `scripts/finalize_findings.py` are gitignored because they quote private target repositories; regenerate them locally with `REPO=. python3 docs/evidence/scripts/build_csvs.py` then `finalize_findings.py`. The second codebase is named only as "second codebase" in published files.

Files: `runs.csv` (83 rows), `findings.csv` (559 rows: 535 `F###` rows parsed from rst `findings.md`, plus 24 `P###` rows from the journal's MSW and slice-3 wave-2 claim lists), `messages.csv` (338 rows), `harness-bugs.csv` (22 rows), `experiments.md`, `headline_tables.md` (raw script output), `scripts/`.

## (a) Scope and method
- **Read (read-only):** every `runs/*/trace.jsonl` and `outcome.json` (not `runs/ttech/wt` or other worktrees), `runs/*/rst/*/findings.md` and `issues.md`, `runs/comparisons/*/comparison.md|json`, `runs/loop/` names, `docs/design.md` (grep only), `docs/overnight-report.md`, `docs/loop/{backlog,journal,explore-1,m2-decision,day-2026-12-07,swarm-testing-report,m3-orchestrator,m3-brief}.md`, `docs/loop/m3/audit-sonnet-*.md` and cycle 1 (partly), `runs/<second-codebase>/…`, AGY `second_codebase_rst_report.md` (Parts II-IV) and headings of `second_codebase_rst_bug_reports.md`, `git log` messages, the MSW thread `~/.agents/threads/harness/msw-exploration.md`.
- **Not read / not run:** no swarm, model call, probe or replay command was run. No credential files. The Claude Code session transcripts for this repo (`~/.claude/projects/-home-esp-projects-harness/*.jsonl`, 12 files, the actual "conversations with the orchestrators") were NOT mined: access was denied by the permission classifier and they were not in the source list. The only orchestrator-conversation evidence used is what is written in docs/loop and in `message` events inside traces.
- **Counts:** `scripts/build_csvs.py` (runs.csv, messages.csv, raw findings), `scripts/finalize_findings.py` (findings.csv incl. reproduction mapping), `scripts/headline.py` (tables below; output saved in `headline_tables.md`). Re-run order: `build_csvs.py`, `finalize_findings.py`, `headline.py`. Definitions: a run is any `runs/*/` with `trace.jsonl` or `outcome.json` (83; `runs/2026-12-07T11-43-08-build-swarm.crashed` has neither). Tester/builder = agent names starting `tester`/`builder`. tasks_verified/failed/claimed use the build status if the task has a build, else the explore status. `n_tool_calls` = `tool` events (vibe runs also have `acp_tool_call` events, kept in a separate column). Tester findings = bullet entries starting `Problem:` in `rst/<tester>/findings.md`. Verifier outcome per finding = status of the tester's task in `outcome.json` (task matched by claim id or title). Duration, cost, reason come from `outcome.json`, else the `swarm_end` event.
- Findings reproduction: only 22 rules mapping specific documents to findings (in `finalize_findings.py`); keyword matches on finding text are marked "verify by eye"; everything else is `unknown`.

## (b) Headline tables (all COMPUTED unless marked)
## by kind
| kind | runs | total cost $ | median cost $ | median min (non-suspended) | suspended |
|---|---|---|---|---|---|
| bestof | 5 | 0.39 | 0.077 | 8.76 | 0 |
| explore | 19 | 21.51 | 0.652 | 6.02 | 2 |
| harness | 24 | 0.82 | 0.026 | 1.06 | 1 |
| scout | 1 | 0.35 | 0.351 | 6.02 | 0 |
| smoke | 1 | 0.01 | 0.012 | 0.15 | 0 |
| solo | 13 | 0.29 | 0.019 | 4.255000000000001 | 0 |
| swarm | 20 | 6.07 | 0.167 | 11.094999999999999 | 0 |
total cost 29.45 runs 83

## explore runs
| run | target | backend | reason | cost | min | testers | findings.md Problems | $/finding | expl tasks V/F/C | msgs | t2t |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-07T09-48-48-explore | unknown | unknown | budget | 1.0031 | 10.36 | 4 | 32 | 0.031 | 0/3/1 | 10 | 10 |
| 2026-12-07T10-07-11-explore | unknown | unknown | unknown | unknown | unknown | 4 | 0 | n/a | 0/0/0 | 0 | 0 |
| 2026-12-07T10-07-33-explore | unknown | unknown | done | 0.7675 | 7.36 | 4 | 24 | 0.032 | 2/2/0 | 11 | 11 |
| 2026-12-08T22-00-16-explore | second-codebase | unknown | deadline | 0.3164 | 498.85 | 4 | 0 | n/a | 0/0/4 | 0 | 0 |
| 2026-12-09T06-20-46-explore | second-codebase | unknown | done | 0.7369 | 6.89 | 4 | 33 | 0.022 | 1/3/0 | 16 | 16 |
| 2026-12-09T09-46-10-explore | ttech | vibe-acp | budget | 0.3936 | 2.08 | 1 | 3 | 0.131 | 0/0/1 | 0 | 0 |
| 2026-12-09T10-07-01-explore | second-codebase | vibe-acp | budget | 7.7212 | 4.68 | 4 | 11 | 0.702 | 0/1/3 | 6 | 6 |
| 2026-12-09T10-22-36-explore | second-codebase | vibe-acp | deadline | 4.7221 | 6.01 | 2 | 24 | 0.197 | 0/2/0 | 7 | 7 |
| 2026-12-09T10-29-31-explore | second-codebase | vibe-acp | quiescent | 0.5451 | 5.27 | 2 | 22 | 0.025 | 0/0/2 | 0 | 0 |
| 2026-12-09T10-44-37-explore | second-codebase | vibe-acp | deadline | 0.2943 | 6.02 | 2 | 12 | 0.025 | 0/1/1 | 5 | 5 |
| 2026-12-09T10-51-15-explore | second-codebase | vibe-acp | deadline | 0.5319 | 6.01 | 2 | 23 | 0.023 | 0/0/2 | 4 | 4 |
| 2026-12-09T10-57-39-explore | second-codebase | vibe-acp | quiescent | 0.6523 | 5.38 | 2 | 15 | 0.043 | 0/0/2 | 4 | 4 |
| 2026-12-09T11-03-52-explore | second-codebase | vibe-acp | done | 0.5578 | 4.85 | 2 | 19 | 0.029 | 2/0/0 | 4 | 4 |
| 2026-12-09T11-12-16-explore | unknown | vibe-acp  | unknown | unknown | unknown | 4 | 57 | n/a | 0/0/0 | 9 | 9 |
| 2026-12-09T11-47-30-explore | harness-self | vibe-acp | done | 1.173 | 13.22 | 4 | 43 | 0.027 | 3/1/0 | 19 | 19 |
| 2026-12-09T22-35-31-explore | ttech | pi | done | 0.6687 | 8.86 | 5 | 45 | 0.015 | 4/1/0 | 21 | 21 |
| 2026-12-10T21-02-21-explore | ttech | pi | done | 0.7981 | 9.06 | 5 | 46 | 0.017 | 3/2/0 | 23 | 23 |
| 2026-12-10T23-20-58-explore | ttech | pi | deadline | 0.2308 | 796.6 | 3 | 1 | 0.231 | 0/0/3 | 0 | 0 |
| 2026-12-11T12-38-24-explore | ttech | pi | done | 0.4009 | 7.23 | 3 | 19 | 0.021 | 2/1/0 | 9 | 9 |

## explore verifier (task-level, explore runs with outcome.json)
all explore tasks verified/failed/claimed-or-open 17 17 19 total 53
by backend {'unkn': [3, 8, 5], 'vibe': [5, 5, 11], 'pi': [9, 4, 3]}
runs from 2026-12-09T22 on: [('12-09T22-35', '4', '1', '0'), ('12-10T21-02', '3', '2', '0'), ('12-10T23-20', '0', '0', '3'), ('12-11T12-38', '2', '1', '0')]

## messaging
explore runs 19 with >=2 testers 18 with any tester-tester mail 14 total msgs 148 median msgs per multi-tester run 6.5
swarm runs 18 total msgs 186 with builder-tester mail 18 with tester-tester 4
messages total 338 with re tag 11
reads in explore runs 171 wakes 132

## findings
findings.md Problem rows 535 {'failed': 202, 'verified': 187, 'claimed': 78, 'unknown': 68}
repro Counter({'unknown': 440, 'partly': 81, 'yes': 37, 'no': 1})
metered-api explore runs 4 cost 2.099 findings 111 $/finding 0.019
vibe-subscription explore runs 9 shadow cost 16.591 findings 172

## build-swarm testers findings (build-swarm runs with outcome)
runs 18 findings 106 cost 6.07

## backends Counter({'unknown': 64, 'vibe-acp': 9, 'pi': 9, 'vibe-acp (inferred from acp_tool_call in trace)': 1})
reasons Counter({'done': 65, 'deadline': 8, 'unknown': 5, 'budget': 3, 'quiescent': 2})
no outcome ['2026-12-07T10-07-11-explore', '2026-12-07T20-26-55-build-swarm', '2026-12-07T20-27-13-build-swarm', '2026-12-09T11-12-16-explore', '2026-12-10T21-27-08-build-solo']
suspended [('2026-12-08T22-00-16-explore', '498.85'), ('2026-12-09T23-12-11-harness-H8', '605.71'), ('2026-12-10T23-20-58-explore', '796.6')]


Notes on the tables: cost in `explore`/`harness` rows mixes `metered-api` (pi) dollars with `vibe-subscription` shadow prices (billing column in `runs.csv`); the two highest (7.72, 4.72 USD) are vibe runs. `$/finding` therefore only means something for metered runs: **4 metered-api explore runs, $2.099 total, 111 findings.md entries, $0.019 per entry (COMPUTED)**; the 9 vibe-subscription explore runs show $16.591 shadow cost for 172 entries and are not comparable. A findings.md entry is a tester's own record, not a confirmed defect. "swarm" kind groups 18 runs with mode swarm plus 2 older runs with the kind taken from the dir name; "solo" similarly includes 1.

**Findings per run, verifier, reproduction (COMPUTED from findings.csv):** 535 tester `Problem` entries; by verifier outcome of the tester's task: verified 187, failed 202, claimed 78, unknown 68 (build-swarm tester tasks where no mapping was possible). Reproduction column: yes 37 (24 are P-rows taken from journal claim lists, 13 are keyword-matched F-rows), partly 81, no 1, unknown 440. "Failed" tasks still carry findings: the verifier gate can fail on citation/replay problems while findings exist (see harness-bugs.csv HB-1..HB-3, H2c).

**Verifier pass/fail for explore tasks (COMPUTED):** 53 explore tasks across 17 explore runs with outcome.json: verified 17, failed 17, claimed/open 19. By backend recorded: pi 9/4/3 (verified/failed/open), vibe-acp 5/5/11, backend field absent (earlier runs) 3/8/5. Runs from 2026-12-09T22 on: 12-09T22-35 4/1/0, 12-10T21-02 3/2/0, 12-11T12-38 2/1/0 (12-10T23-20 3 open, suspended). Explore task statuses changed meaning over time (see gaps).

**Messaging (COMPUTED):** 338 `message` events in 34 runs. In 19 explore runs: 148 messages, 14 of the 18 runs with >=2 testers had any tester-to-tester message (all explore messages are tester-to-tester), median 6.5 per multi-tester run. In 18 swarm-mode runs: 186 messages, builder-tester mail in 18 of 18, tester-tester mail in 4. Pairs overall: tester-tester 158, tester-builder 97, builder-tester 68, builder-builder 11, scout-scout 2, other 2. Only 11 messages carry a `re` task tag. Mail content is in `messages.csv`; the MSW and 12-09/12-10 explore runs have 5 testers exchanging 21-23 messages. No run has mail disabled, so no mail effect on findings can be computed.

**Build comparison (DOCUMENTED + COMPUTED):** see `experiments.md` section 1. H5: solo, best-of-3, swarm each 5/5 verified; $/verified 0.02 / 0.08 / 0.14; mutants killed 25/25, 75/75, 25/25; every committed build carried the known dotted-kid flaw. runs.csv contains the H5 run dirs, but the `solo` kind (13 runs, $0.29) includes non-H5 solo runs, so the H5 totals ($0.11 / $0.39 / $0.69) must be taken from comparison.md; the 5 `bestof` rows sum to $0.39 (COMPUTED, matches).

**MSW exploration (2026-12-10T21-02-21-explore, COMPUTED from outcome.json):** $0.798, 9.06 min, reason done, 5 testers, tasks verified 3 / failed 2; 46 findings.md entries; 23 messages. Pack claims (34 of 83 BFF routes unmocked, etc.) are DOCUMENTED in journal.md and listed as P001..P019 in findings.csv with the replay commands on record. Journal says "Reproduced by replay (all 5 worktrees checked)"; the thread log says the probe suites were replayed in their worktrees by the orchestrator session. Pass counts (5/5, 23/24, 6/6, 29/29) are DOCUMENTED, not COMPUTED. The two tasks that failed (stormy-transport failed/3, naughty-data failed/3) failed at the rst verifier report gate; no doc says why for these two specifically.

## (c) second codebase (AGENT-REPORTED: from the AGY-authored report, not recomputed except where stated)
Sources: `the AGY-authored report (local, withheld)`, `second_codebase_rst_bug_reports.md`, `runs/<second-codebase>/…` (copy pointer only, 404 bytes).
- Target: a second, private codebase (a lab information system) v0.4.0 @ 14877b1; 4 DeepSeek V4.1 Flash RST testers (workflow, specs, storage, trust) in bwrap (report).
- Run 1 `2026-12-08T22-00-16-explore`: $0.316, deadline abort after laptop suspend (outcome.json durationMs 29931048 = 498.85 min, COMPUTED). Run 2 `2026-12-09T06-20-46-explore`: $0.737, 6.89 min, reason done (COMPUTED); explore tasks 1 verified / 3 failed (COMPUTED). Total $1.053 matches the sum 0.3164 + 0.7369 (COMPUTED).
- Report claims (AGENT-REPORTED): 19 consolidated findings, every one "held up under independent sandbox replay and direct TypeScript source inspection"; 50 probe files, 49 of 50 executed deterministically on replay; 34 recorded `rst_finding` entries in run 2 (my count of `Problem` entries in findings.md for that run: 33, COMPUTED); ~$0.055 per distinct finding family; supervisor verification effort ~20 minutes. Formal tickets BR-01..BR-06 in `second_codebase_rst_bug_reports.md` (BR-01 confirmed-OOS can be approved as Pass; BR-02 deactivated accounts keep privileges; BR-03; BR-04; BR-05; BR-06 enhancement request).
- The report also says peer mail in run 2 negotiated ownership and corrected an overclaim (qualitative, AGENT-REPORTED; run 2 has 16 messages, COMPUTED).
- Harness bugs found there (HB-1..HB-4) are in `harness-bugs.csv`; the report's own judgement "1/4 verified, 3/4 failed" matches outcome.json (COMPUTED). A comparison "lower hallucination rate than TTech" rests on the doc's "about 1 in 3" TTech figure (see claims table).
- Later `runs/2026-12-09T10-*..11-03` second codebase vibe-acp runs (7 runs) are not covered by the AGY report.

## (d) Claims vs evidence
| Claim | Evidence path | Strength |
|---|---|---|
| Testers found defects the build gate missed in 4 of 5 swarm runs (M2) | `docs/loop/m2-decision.md` Result; `runs/loop/h5-cursor-probe.jsonl` | DOCUMENTED (Claude probes); not re-run here |
| Solo, best-of-3 and swarm each verified 5/5 | `runs/comparisons/h5/comparison.md`; runs.csv | COMPUTED/DOCUMENTED (tables agree) |
| Swarm cost 1.75x best-of per verified build | `m2-decision.md`; comparison.json ($0.138 vs $0.0786) | COMPUTED |
| Swarm fixes lost when run ended; fixed H-fix-1/1b | `docs/loop/backlog.md`; journal.md | DOCUMENTED |
| 9 vs 13 confirmed TTech defects from explore runs 1-2 ($1.77) | `docs/loop/explore-1.md` ("9 confirmed defects"), `docs/loop/day-2026-12-07.md` ("13 TTech defects ... each reproduced by Claude"), `swarm-testing-report.md` (quotes both) | DOCUMENTED, documents disagree |
| About 1 in 3 tester claims had a wrong detail | `day-2026-12-07.md`, `swarm-testing-report.md`; per-finding labels exist only for the Gift Aid wording and the "unbounded decode" claim | DOCUMENTED; not computable from disk |
| Explore run 1: 4 of 4 claims confirmed by Claude | `docs/loop/explore-1.md` Reproduction | DOCUMENTED |
| Testers are about 80% of swarm spend | journal.md cycle 4 ($0.251 of $0.338) | DOCUMENTED; per-agent costs in outcome.json allow recompute for any run (not done for all) |
| second codebase: 19 findings all held under replay | AGY report Part III | AGENT-REPORTED (AGY), not replayed |
| Testers mailed each other and negotiated ownership | `messages.csv` (158 tester-tester messages) for existence; AGY report for the qualitative claim | COMPUTED (existence), AGENT-REPORTED (effect) |
| Mail improved findings | none | not on disk |
| Slice 3 wave 1 tester findings fixed in-run | `swarm-testing-report.md` ("I did not replay them") | DOCUMENTED, explicitly not replayed |
| MSW pack claims reproduced | journal.md MSW section; thread log | DOCUMENTED (pass counts not computed) |
| M3: Sonnet arm 0 false filings, 1 rule break; Opus stays | `docs/loop/m3/audit-sonnet-3.md` | DOCUMENTED (n=3, auditor not independent) |
| Verifier mis-graded second codebase run 2 (HB-1..HB-3) | AGY report; `runs/2026-12-09T06-20-46-explore/rst/*/replay.json`, trace | AGENT-REPORTED, traces on disk to check; outcome statuses COMPUTED |
| Security: worker shells could read host env (H-fix-4) | `backlog.md` H-fix-4; commit 4e7ef01 | DOCUMENTED; "no evidence any worker read the token" |
| Total spend about $7.4 on 2026-12-07 | `day-2026-12-07.md` | DOCUMENTED; runs.csv sums to $8.07 for 2026-12-07 (COMPUTED), unreconciled |
| Whole-corpus spend | runs.csv sum 29.45 USD (mixed metered and vibe shadow) | COMPUTED, mixed units |

## (e) Known gaps and data-quality problems
1. **Suspended runs (wall-clock deadline):** `2026-12-08T22-00-16-explore` 498.85 min (second codebase, AGY: "~10 active minutes"), `2026-12-09T23-12-11-harness-H8` 605.71 min (journal: hit its deadline at $0.096, nothing committed), `2026-12-10T23-20-58-explore` 796.6 min (journal: "13 h of wall clock (machine suspended)"; 1 finding). Durations are recorded as-is; flagged `suspended_flag=yes`. Run-level medians exclude them. The wall-clock-deadline defect is HB-4 (status unknown/open).
2. **Runs lacking outcome.json (5):** `2026-12-07T10-07-11-explore`, `2026-12-07T20-26-55-build-swarm`, `2026-12-07T20-27-13-build-swarm`, `2026-12-09T11-12-16-explore` (57 findings entries in rst/, no cost/reason), `2026-12-10T21-27-08-build-solo`. Cost, duration, reason are `unknown` for them (no `swarm_end`). `runs/2026-12-07T11-43-08-build-swarm.crashed` has no trace or outcome and is not in runs.csv. `smoke-1796603683326` has trace only (swarm_end used, kind unknown).
3. **Fields changed over time:** `backend`/`billing` exist only on outcome.json files from 2026-12-09 onward (18 runs; pi 9, vibe-acp 9); earlier runs are `unknown` (one vibe run inferred from `acp_tool_call` events and labelled so). `mode` absent in 25 older outcomes (kind taken from dir name); harness-* runs use a different outcome shape (task/status/verdicts, no summary) so `tasks_*` there is 1 task. `drift` appears from cycle 7; `unattempted`/`unreported` later. Explore status values `claimed`/`open` mean the tester reported done but the verifier did not close it; they are not failures. `acp_tool_call` events exist only for vibe-acp runs; `tool` counts for those runs are lower and not comparable to pi runs.
4. **Cost units:** vibe-subscription runs carry shadow DeepSeek prices; early vibe runs (7.72 and 4.72 USD) predate commit c70b356 "price cache hits"; no document says whether those figures were corrected. Budget caps could not bind mid-turn on vibe before 28eac0a.
5. **Disagreeing counts:** (i) confirmed TTech defects: `docs/loop/explore-1.md` "2 runs, $1.77, 9 confirmed defects" vs `docs/loop/day-2026-12-07.md` "13 TTech defects, each reproduced by Claude before filing" (`swarm-testing-report.md` says to treat 9 to 13 as a range). (ii) second codebase run 2 findings: AGY "34 recorded rst_finding entries" vs 33 `Problem` entries found by `build_csvs.py` in `runs/2026-12-09T06-20-46-explore/rst/*/findings.md`. (iii) day spend 2026-12-07: `day-2026-12-07.md` "about $7.4" vs runs.csv sum of 2026-12-07 runs with known cost $8.07 (COMPUTED; includes crashed/no-outcome runs as unknown, and the doc figure may exclude some runs; not reconciled). (iv) explore-1.md run 2 verifier statement (tenancy and visitor verified; money failed/3; golive failed/2) matches outcome.json (2 verified, 2 failed).
6. **Reproduction coverage is thin:** only 37 findings rows are `yes` and 81 `partly`; 440 of 559 have no document on disk saying anything. Keyword-matched `yes` rows (marked in the note) may point at a sibling finding of the same tester. The per-finding mapping for second codebase, explore-1's other findings, run 2's other leads (about 10 leads "remain unreproduced" per explore-1.md; M3 Sonnet cycle 1 spot-checked), and all of slice 3 wave 1 is not recoverable.
7. **Verifier-outcome field is the tester task's status, not per finding.** Several `failed` tasks failed because of harness bugs (H2b/H2c, HB-1..3), so `failed` does not mean the findings were wrong.
8. **Not mined:** Claude Code session transcripts (the orchestrator conversations), `runs/loop/*.log`, `docs/loop/report/index.html`, the TTech worktree probes under `runs/ttech/wt/explore/*/tests/probes/` (not counted), `second_codebase_rst_bug_reports.md` body (headings only), `docs/design.md` beyond grep. Message `text` is truncated to 200 chars in messages.csv; `re` is empty for 327 of 338 messages.
9. **Untracked/unfinished sources:** `docs/loop/swarm-testing-report.md` and `docs/plans/2026-12-10-slice3-design-region.md` are uncommitted per git status; `runs/` and `vendor/` are not committed, so none of the run evidence is in git. Run `2026-12-11T12-38-24-explore` is from the day of writing.
10. **Harness runs counted as runs:** 24 `harness-*` runs (one worker changing the harness) are in runs.csv with 0 testers; they are not swarm runs.

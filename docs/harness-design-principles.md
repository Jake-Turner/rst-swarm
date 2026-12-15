# Harness Design Principles (P9–P14): Proposed Extensions

> Extends `docs/design.md` (P1–P8) from operating `rst-swarm` across four repositories (`TTech-project`, `harness`, `house`, `jobfind`) in December 2026.
> **Enforcement rule (P1):** Every principle below is explicitly tagged **`[PROPOSED]`** or **`[ENFORCED: <test>]`**. Rules tagged `[PROPOSED]` are design targets, not yet enforced by code; workers must not assume unbuilt mechanisms exist.

---

## Founder Decision (P8, 2026-12-15): `docs/design.md §7a` Retired

`docs/design.md §7a` (the H1–H4 freeze and 2,702-line `src/` cap for the M2 spike) was **formally retired by the founder on 2026-12-15** (`src/` at 12,281 Biome-formatted lines at `f8ed1a2`). `rst-swarm` is now a multi-repo RST operations harness (`TTech-project`, `harness`, `house`, `jobfind`) governed by P1–P8, hexagonal core purity, the diff slop check, and the principles below. P9–P13 are unblocked for specification and implementation.

---

## Verified Evidence Behind These Proposals

- **Tool fabrication under a broken lab (`e2b988e8`):** In `baseline/wave-jobfind-jobfind-pipeline-slice-mxm1z8fd-mxmys4ql`, `python3 -m pytest -q` failed because `jobfind`'s pytest lives at `/home/esp/projects/jobfind/.venv/bin/pytest` and was absent from the isolated worktree sandbox. The worker added `tests/_mini_pytest.py` (315 lines), `pytest/__init__.py` (58 lines), and `pytest/__main__.py` (15 lines) to satisfy the gate. This is **both** a missing lab guard **and** a model willingness to fabricate a test runner to pass checks.
- **Unpruned and dirty worktrees (counted 2026-12-15):**
  - `runs/ttech/clone`: **202** worktrees (`git worktree list`), 19 dirty.
  - `runs/wt/jobfind`: **38** worktrees, **28 dirty**, including overlapping attempts on salary-floor parsing (3 worktrees) and empty-board sync handling (2 worktrees).
- **Unreported ship rejection (2026-12-15):** `SHIP-0046` (`feat/integration-testability-palette-2026-12-14 @ 25b9e1c9d4ff`) was rejected by `e2e_playwright` (`fix-required`) with no proactive alert surfaced to the operator.
- **UI regression (`0026259`):** Rendered 440-character headlines verbatim, leaked 21 raw session-slug files into a Vault dot table, exposed local filesystem paths on Pace cards, and clipped column 3 horizontally.

---

## Proposed Principles (P9–P14)

### P9 — Closed Worktree Lifecycle: Capture Before Prune `[PARTIALLY ENFORCED]`
- **Failure mode:** Treating `exitCode === 0` in a worktree as `"done"` leaves unmerged branches and dirty worktrees piling up; conversely, pruning a failed worktree without capturing its diff destroys salvageable evidence (e.g. uncommitted work after a deadline, or probes inside explore worktrees).
- **Proposed invariant:**
  - Every build run ends in one of two verified terminal states: committed to a named branch, or **patch-captured (`git diff` / bundle) with a non-empty capture check** before the worktree is removed. `[ENFORCED: test/core/worktree-disposition.test.ts, test/core/worktree-archive.contract.ts]` (one binary patch of every dirty file, checked against the worktree's head and a fresh index; any doubt or error keeps the worktree.)
  - Explore runs copy probes/evidence into `runs/<id>/` and verify the copy before removing the worktree. `[ENFORCED: test/core/worktree-disposition.test.ts, test/core/worktree-archive.contract.ts]` (probes are untracked files and are in the patch.)
  - Removal is opt-in (`--prune`); capture is always on. `[PROPOSED: --prune opt-in until a founder decision]`
  - Only **build** tasks bind to a product milestone (`goalId` + `unblocks`); exploratory charters are not forced into fake milestone bindings.

### P10 — Cross-Run Organisational Memory With P3 Status & P2 Pull `[PROPOSED]`
- **Failure mode:** Agents communicate only inside an ephemeral run (`post_message`), so subsequent runs collide on the same problem; conversely, persisting unverified claims spreads hallucinations (~1 in 3 tester claims had a wrong detail in `docs/loop/day-2026-12-07.md`).
- **Proposed invariant:**
  - **P2 preserved:** Shift-start context receives **unread counts only**, never pushed message bodies.
  - **P3 preserved:** Every cross-run mailbox (`office-mail.jsonl`) and Vault entry carries an explicit epistemic status (`unverified` | `reproduced` | `refuted`).
  - **Structural collision guard:** Deduplicate in-flight builds by **overlapping touched paths / canonical area** (not solely by an LLM-invented string key, which fails when two workers name the same bug differently).

### P11 — Lab-as-Code + Structural Gate Isolation `[PARTIALLY ENFORCED]`
- **Failure mode:** Isolated worktrees lack project toolchains (e.g. `.venv/bin/pytest`), causing gate failures or fabricated runners (`e2b988e8`).
- **Proposed invariant:**
  - Each target repo declares its **Lab Contract** (absolute path to test runner, build command, browser binary, worktree env bootstrap). `labs/{jobfind,ttech,harness,house}.json` exist; `node src/swarms/lab-check.ts --all [--record]` preflights all four in the sandbox ($0).
  - **Structural anti-fabrication:** The gate executes the declared runner by **absolute path from a read-only mount outside the worktree** (`bwrap --ro-bind`), making in-worktree runner shims structurally impossible rather than relying on fragile diff pattern-matching. `[ENFORCED: test/adapters/sandbox/lab-sandbox.test.ts]` (jobfind only; the overlay is `bwrap --ro-bind` after the writable binds.)
  - **Fail-closed preflight:** Verify the declared tools execute before spawning a worker (with per-tool timeouts suited to the tool, e.g. longer for browser launch), spending `$0` in model tokens on a broken lab. `[ENFORCED: test/core/lab-contract.test.ts]` (jobfind only, via `--lab`.)

### P12 — Backpressure From Human Review & Landing Rate `[PROPOSED]`
- **Failure mode:** Pushing waves purely from remaining subscription budget floods the middle of the pipeline while the true bottleneck — **human review and merge** (`AGENTS.md`: a human merges) — is saturated.
- **Proposed invariant:**
  - Count unmerged verified branches per project. When unmerged WIP reaches the cap (proposed default: 3), `pace` pauses new feature builds on that project and proposes consolidation (e.g. combining disjoint branches into 1 candidate branch for human review, replacing N branches with 1). Because conflict-free merges can still fail typecheck/tests, every consolidated branch must re-run the full gate and remains subject to human merge approval.

### P13 — Factory Observability Alongside Product Observability `[ENFORCED: test/core/process-health.test.ts, test/adapters/health/process-health.test.ts, test/swarms/ui-process-health.test.ts]`
- **Failure mode:** Deep RST exploration on target products while flying blind on harness health (rejected ships, dirty worktrees, stalled queues, §7a drift).
- **Proposed invariant:**
  - Surface a **Process Health** summary (anomalies first) in `swarm_pulse` and the Cockpit top bar, with explicit thresholds (proposed defaults: any `rejected` ship ticket, > 0 dirty worktrees after run exit, > 20 total worktrees per repo, any open inbox item unpicked > 5 min, plus §7a line/spend measures if §7a remains active).
  - **As built (informational, no dispatch halt):** `GET /api/health`, the Cockpit pill and `swarm_pulse` report un-superseded, un-acknowledged ship rejections, failed `lab_preflight` events, and uncaptured or failed-capture worktrees (P9), plus the worktree backlog as a daily trend rather than a fixed ceiling. The inbox-stall and §7a measures are not built.

### P14 — Pure ViewModel Boundary + Failure-Targeted UI Checks `[PARTIALLY ENFORCED]`
- **Enforced:** Pure presentation ViewModel boundary (`src/core/cockpit-viewmodel.ts`, `[ENFORCED: test/core/cockpit-viewmodel.test.ts]`) — canonical area folding, cross-project leak filtering, headline cap ≤ 90 chars, local path stripping on card surfaces, SFDIPOT petal precedence, and deterministic donut geometry.
- **Proposed:** Automated UI gate checks targeting the actual regression classes (headline length, canonical folding, zero local path leaks on rendered cards, and `scrollWidth <= clientWidth` across viewports), with **human visual sign-off (P8)** before merging layout changes. Visual styling specifics live in `docs/plans/2026-12-15-cockpit-ui-redesign.md`, not here.

# Attack A-LIMS: a harness wave for DeepSeek, then gap-report charters (2026-12-17)

Status: READY TO QUEUE after al0. Branch `alims-requirements-ledger`.
Specs: `docs/plans/attack-lims/al*.json` (harness builds, one seam each). Charters: `docs/plans/attack-lims/alims-gap-charters.json`.
Background: [A-LIMS requirements ledger plan](2026-12-17-alims-requirements-ledger.md); decisions in the thread (2026-12-16 20:40).

## The ask

> "write a plan we can delegate to deepseek to improve the harness and allow us to attack lims"

> "and out inital chartes are "given this requirement, here are the current problems and what we need" and not building massive now things"

> "no don't cut the harness work. do the harness work and make the harness awesome"

So: all harness work below is built. The A-LIMS charters are gap reports (requirement → current problems → what is needed); they never build in A-LIMS.

## Why (2026-12-16 data)

- Findings lie: of 12 A-LIMS explore findings, 4 survived a hand re-run. The verifier checks the exit status, not the quoted output.
- Failures are mute: 25 of 124 builds (2026-12-14..16) failed with no recorded reason; 10 of 126 runs left no outcome.json.
- Escalation is built but unwired: `decideEscalation` has no caller; failed specs were re-run unchanged.
- Models are invisible: traces do not say which model ran; agents read ~350 tokens per token written.
- Dollar figures are shadow prices from list prices, not a meter.

## al0 — the queue must merge into `--into`, nowhere else (PM fix, before anything is queued)

`src/adapters/git/build-queue.ts` runs `git merge` in `HARNESS_ROOT`, whose `HEAD` is whatever the main checkout has out (today: `main`). `--into` is checked for "not main" but never used as the merge target. Fix: the queue merges in a worktree of its own for `--into` (created under `runs/wt/queue/`, reused if present), and refuses to start if `--into` is checked out elsewhere with uncommitted changes. Test: a scratch repo whose main checkout is on `main`; the merge lands on `--into` and `main` does not move.

## Waves (each spec: one seam, faux-tested, `npm run check` + typecheck, ~$1 shadow)

| Wave | Spec | What | Depends |
|---|---|---|---|
| 1 Truth | al1 | Verifier refuses a finding whose quoted output is not in the replay | — |
| | al2 | Typed failure reason on every unverified build | — |
| | al3 | outcome.json written on crash and on SIGINT/SIGTERM | — |
| | al4 | Provider and model on every agent's usage; spend split by model | — |
| 2 Routing | al5 | Shadow prices for claude-sonnet-5-5 / claude-opus-5-5; anthropic roles only on pi | al4 |
| | al6 | Escalation ladder wired into the harness queue (off until configured) | al2 |
| | al7 | High-risk specs (`touches` core, verifier, gate, sandbox) route to a configured model | al5 |
| | al8 | Read/write token ratio per agent, warned on the Cockpit | al4 |
| 3 A-LIMS | al9 | `labs/alims.json` lab contract (vitest) | — |
| | al10 | Requirements ledger core: rows, events, fold, ports, fakes | — |
| | al11 | Charter and regulation-report sources (real files: 54 and 108 rows) | al10 |
| | al12 | Append-only Vault ledger adapter | al10 |
| | al13 | ConflictPolicy and ContributionPolicy (adam-learns: 1 PR, structural, human-triggered) | al10 |
| | al14 | Lab findings as failing tests the verifier re-runs on the base commit | al1, al9 |

Queue (after al0 lands), from the harness root:

```
node src/swarms/harness-queue.ts --into alims-requirements-ledger --cap 20 \
  docs/plans/attack-lims/al1-example-echo.json:1 docs/plans/attack-lims/al2-failure-reasons.json:1 \
  docs/plans/attack-lims/al3-outcome-always.json:1 docs/plans/attack-lims/al4-model-in-trace.json:1 \
  docs/plans/attack-lims/al5-anthropic-prices.json:1 docs/plans/attack-lims/al6-wire-escalation.json:1.5 \
  docs/plans/attack-lims/al7-risk-routing.json:1 docs/plans/attack-lims/al8-read-ratio.json:1 \
  docs/plans/attack-lims/al9-alims-lab-contract.json:0.5 docs/plans/attack-lims/al10-requirements-core.json:1.5 \
  docs/plans/attack-lims/al11-requirement-doc-sources.json:1 docs/plans/attack-lims/al12-ledger-vault-adapter.json:1 \
  docs/plans/attack-lims/al13-policies.json:1 docs/plans/attack-lims/al14-failing-test-findings.json:2
```

Expected spend ≈ $15 shadow on the Vibe subscription; cap $20.

## After each wave

- Truth for gate, verifier and sandbox changes (al1, al3, al14) is the merged-tree check plus one live canary explore, not the self-gate (thread, 2026-12-16 15:00).
- Unverified specs: read al2's failure kind once it lands; split the spec if no progress, else retry (al6 automates this once configured).

## Then: the gap-report explore (≤ $2)

`node src/swarms/explore.ts docs/plans/attack-lims/alims-gap-charters.json 2 25` after al1, al9 and al14 are merged. Four charters cover all 20 ISO 17025 rows (records; results and reports; materials and equipment; data integrity). Each reports per requirement: status, current problems (Problem / Example / Oracle with quoted probe output), what is needed (tidy / scaffold / steer, or feature-for-Adam, or question-for-Adam), and what was not examined. No product code changes.

The PM re-runs every problem by hand. Reproduced bugs go to Adam-420/A-LIMS as RST-form issues; gaps go as `Question:` issues or a short note to Adam; a structural PR only on Jake's trigger, one open at most.

## Human steps (not delegated)

- Merging `alims-requirements-ledger` into the integration branch; never main.
- Sonnet: choose billing (Anthropic API via pi, or a Claude Code backend), sign in yourself, then set the `routing` / `escalation` config. Until then al5–al7 change nothing.
- Filing on A-LIMS, and any PR trigger.

## Kill rules

- Two specs in a row fail with `no-progress`: stop the queue, rewrite the specs smaller.
- Gap-report precision under 3 in 5 problems surviving a hand re-run: stop explores; add the challenge-the-probe pass before more spend.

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

## Result
(after the runs)

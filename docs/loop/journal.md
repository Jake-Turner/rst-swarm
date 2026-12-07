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

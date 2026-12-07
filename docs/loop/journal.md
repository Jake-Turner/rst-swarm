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

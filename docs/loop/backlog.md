# Loop backlog

Statuses: `ready`, `in-progress`, `blocked-on-human`, `done`. Odd cycles take the top harness item, even cycles take the top TTech item.
Specs for TTech items: `runs/2026-12-07T00-35-43-scout/shortlist.md` (refined by Claude before any build). Oracles are what Claude re-runs in the Test step.

## Harness

Limit: design §7a. Only H1–H4 may be built, then the harness freezes for H5 (M2). `src/` cap 1,600 lines; harness cycles ≤ 25% of the day's spend.

| id | item | status | oracle |
|---|---|---|---|
| H0 | Pi headless route for harness changes: `src/swarms/harness-task.ts` + `selfGate` adapter | done (cycle 0, written by Claude as bootstrap) | `test/adapters/harness/self-gate.test.ts` |
| H1 | Lint in the TTech gate: `gateVerifier` runs `npm run lint` (35 s, sandboxed) after pre-commit; checker injectable for tests | ready | fake-checker unit tests; re-gate `swarm/C5-mxcjpmmu` |
| H2 | Re-runnable tester claims: probes saved as `tests/probes/<task>/*.sh` with expected output; explore verifier replays one | ready | fake-model test; one live run |
| H3 | Repetitions runner `src/swarms/repeat.ts` + pure `src/core/metrics.ts` (success rate, cost per verified task, time, duplicates, unsupported reports) | ready | unit tests on synthetic outcomes |
| H4 | Best-of-N condition in `build.ts` | ready | fake-model test |
| H5 | M2 decision: 5 reps each of solo, best-of-N, swarm on one TTech task; write `docs/loop/m2-decision.md` | ready (after H1–H4) | the comparison table |
| H6 | File-backed orchestrator inbox (`inbox/` → harness, `state.json` ← harness); MCP adapter dropped | frozen: only when a trace shows a run that needed mid-run steering (design §7a) | contract test vs the orchestrator port |

## TTech (isolated clone `runs/ttech/clone`, never pushed)

| id | item | status | oracle |
|---|---|---|---|
| C5 | IPv6 /48 masking | done (overnight); `swarm/C5-mxcjpmmu` passes gate + full lint | report §2 |
| C6 | Presign expiry 300 s | done (overnight) | report §2 |
| C1 | ADR 0059 AC7: audio passes the edge rewrite | done (cycle 2): `swarm/C1-mxcwi29a`, `baseline/C1-mxcwi29c` ready for human | edge-rewrite-parity test + lint |
| C8 | Pin DynamoDB error classification (ADR 0011) | done (cycle 2): `swarm/C8-mxcwi2k0` ready for human | new unit test + lint |
| C8a | Make `isTransientDynamoError` false for configuration errors (or pin the adapter's precedence), ADR 0011 §8.2; tester-found, replayed by Claude | ready | new unit test fails on main + lint |
| C2 | ADR 0080 `projectInquiry` projection | ready (needs refine: drop `role` param per critic) | new unit test + arch check + lint |
| C3 | ADR 0080 HMAC cursor codec | needs refine (critic: R5 mock parity, test path) | arch check + lint |
| C9 | ADR 0059 Sermon/Series entities | needs refine (critic: artwork + mime invariants) | new unit tests + lint |
| C4 | ADR 0080 inbox repository port | needs refine (critic: reuse existing mock) | — |
| C7 | ADR 0039 invite email binding | needs split (critic: too wide) | — |

## Waiting on the human

| id | decision | raised by |
|---|---|---|
| D1 | C5: should already-suffixed input (`198.51.100.7/32`) be re-masked? Only `swarm/C5-mxcjpmmu` does. | round-1 tester |
| D3 | ADR 0059 D9's example `/tenants/<id>/audio/…` is the S3 key, not the client URI; fix the ADR text? | cycle-2 tester |
| D2 | C6: drop the adapter `?? 900` default? Should document uploads (ADR 0051) also be 300 s? | round-2 tester |

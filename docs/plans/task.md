| Task | Title | Status | Commit | Verification |
|---|---|---|---|---|
| 1 | Pure hexagonal `WorkerFactory` port in `src/core/` | done | 67db41f | `test/core/worker-port.test.ts` 1/1; typecheck clean |
| 2 | Backend-neutral lane (`bwrap`), trace and hosted-RST `WorkerTool`s; `live-agent.ts` shares the lane check | done | 5f84aea | `test/adapters/tools/worker-tools.test.ts` 5/5 |
| 3 | Loopback MCP bridge (Streamable HTTP, bearer token, live tool list) | done | 2a89185 | `test/adapters/vibe/mcp-bridge.test.ts` 2/2 against pi's `McpClient` |
| 4 | `AcpClient` + `VibeAcpAgent` passing `agentPortContract` | done | 27d9629 | `test/adapters/vibe/vibe-agent.contract.test.ts` 8/8 (4 contract + env, home, permission refusal, e2e fake ACP → MCP → bwrap + rst) |
| 5 | `piWorkerFactory`, `--backend pi\|vibe` in explore/build, design §3.0a/§7a, backlog H7 | done | a03d0d3 | `npm run check` 95/95, typecheck clean |
| 6 | Live `vibe-acp` smoke check | done, with one defect (budget) | f07cbcd (config fix found by the run's handshake) | `runs/2026-12-09T09-46-10-explore`: 65 harness tool calls via `mcp_swarm.*` (bash in bwrap, 1 out-of-lane write blocked); one hallucinated native `bash` denied by vibe (`tool_denied`, enabled_tools allowlist); rst sheet closed + summary.json; outcome `vibe-acp`/`vibe-subscription`. **Defect:** ended on budget at $0.394 shadow vs $0.05 cap: one ACP turn ran ~65 tool calls and usage only updates at turn end, so the cap cannot bind mid-turn. Fix candidate: count `usage_update` notifications as they arrive. |

Deviations from the plan:
- Swarm tools stay pi `ToolDefinition`s and are wrapped (`asWorkerTools`) rather than rewritten, to save lines.
- `writeVibeHome` uses `enabled_tools = ["*swarm*"]` (allowlist), and every `session/request_permission` is refused; the plan allowed harness MCP tools through permission, which would mean trusting a model-controlled tool title.
- vibe-acp's env is an allowlist (PATH, HOME, USER, LANG, D-Bus, XDG_RUNTIME_DIR, VIBE_HOME), not the host env minus `MISTRAL_API_KEY`.
- The system prompt goes in `VIBE_HOME/prompts/harness.md` (`system_prompt_id`): `session/new` has no system-prompt field.
- The e2e test checks `closed` + `summary.json` like `rst-extension.test.ts`, not `rstVerifier` (that replays commands in a TTech worktree).
- `src/` is 2,702 formatted lines vs the approved 2,400; the user accepted 2,702 as the new cap on 2026-12-09 (design §7a).

## P9 + P11 (2026-12-15)

| Task | Title | Status | Commit | Verification |
|---|---|---|---|---|
| 1 | Pure core `worktree-disposition.ts` | done | a942e45 | `test/core/worktree-disposition.test.ts` 9/9 |
| 2 | `WorktreeArchive` contract and in-memory fake | done | b6e6c28 | `fake-worktree-archive.contract.test.ts` 4/4 |
| 3 | Git adapter `gitWorktreeArchive` | done, deviated | 190f198 | contract 4/4 on real git; `branch --contains` lists the detached HEAD as a holder, so reachability uses `for-each-ref --contains ... refs/heads` |
| 4 | `land.ts` fetches from the repo, not the worktree | done | 5f1c556 | `test/swarms/land.test.ts` 2/2 |
| 5 | `--prune` flag | done | a823df8 | `build-multi-repo-gate.test.ts` red (2 fail) then 7/7 |
| 6 | Close worktrees at the end of build and explore | done | 934516e | typecheck clean; `npm run check` 416/416, fail 0 |
| 7 | `sweep.ts`, `staleWorktrees`, `listWorktrees` | done | fe7a068 | disposition 10/10 + list test 1/1; `src/swarms/sweep.ts` doc comment avoided `*/` in a glob |
| 8 | Pure core `lab-contract.ts` | done | b7643cd | `test/core/lab-contract.test.ts` 5/5 |
| 9 | Sandbox read-only overlay, timeouts, probe runner | done | 01c6b6c | `lab-sandbox.test.ts` 4/4 on real bwrap (0 skipped), `gate.test.ts` still passes |
| 10 | `--lab`: preflight before spawning, lab runner as gate | done | 578f6e8 | gate-args 8/8, common 2/2 new; `npm run check` 416/416, fail 0 |
| 11 | jobfind Lab Contract and live $0 checks | done | b050b59 | lab-check ok exit 0; broken lab ok:false exit 2; Step 4 gate failed with the worktree's ImportError (gate tests the worktree, not the editable install) |
| 12 | Live acceptance on jobfind | partly skipped | n/a | Steps 1-3 skipped: no open jobfind spec (the hexagonal-pipeline plan's Tasks 1-9 are all on jobfind main), no spend. Step 4 sweep dry run done: 97 stale, 0 removed, 6 captures (all `applies: true`), 1 kept on error (`/tmp/base-parity`, missing path) |
| 13 | Docs: tag what is now enforced | done | "docs(p9,p11): tag enforced parts…" | P9/P11 tags, README rows, journal; typecheck tc=0, `npm run check` 416/416 fail 0 |

Deviations from the plan:
- Task 3: branch reachability via `for-each-ref --contains <head> refs/heads` (the plan's `git branch --contains` returned `(HEAD detached at ...)`, so a detached orphan commit was treated as on a branch; found by the contract test).
- Task 7: sweep's header comment reworded (`*/` inside a glob closed the comment).
- Task 12 Steps 1-3 skipped (no open spec); no money spent.
- Worktree needed symlinks `node_modules` and `vendor` to the main checkout (both untracked, ignored); `runDir()` writes to the main checkout's `runs/` (hardcoded path), including the sweep dry-run output.

## P11 + P13 (2026-12-15)

| Task | Title | Status | Commit | Verification |
|---|---|---|---|---|
| 1 | `labs/{ttech,harness,house}.json`, `lab-check --all [--record]` | done | b71b49c | `lab-contracts-all.test.ts` 3/3; `lab-check --all` exit 0, 4 labs ok |
| 2 | Pure `core/process-health.ts` | done | 1dfdf20 | `process-health.test.ts` 6/6; purity 1/1 |
| 3 | `adapters/health/process-health.ts` + real-state acceptance | done | 652aa13 | `adapters/health/process-health.test.ts` 4/4; real runs/ + live ship queue: healthy |
| 4 | `GET /api/health`, `POST /api/health/ack`, Cockpit pill and popover | done | 5fb390d | `ui-process-health.test.ts` 1/1, `ui-layout.test.ts` pass |
| 5 | `swarm_pulse` leads with process health | done | 1ce97de | `mcp/server.test.ts` 12/12 |
| 6 | Gate, agent-browser visual gate, P11/P13 tags | done | see git log | popover at 1440x900 and 1024x768: scrollWidth = clientWidth, data-layout ok |

Deviations from the plan:
- Worktree needed symlinks `node_modules` and `vendor` to the main checkout (untracked, ignored).
- Task 1: purity test is `test/core/purity.test.ts` (plan said `core-purity`); lab-check run without `--record` because `runDir()` writes to the main checkout's `runs/`.
- Task 2: supersession compares SHIP numbers; `ship.mjs list` carries no `updatedAt`, so the plan's timestamp comparison never fired on real data. Timestamp stays the fallback for non-numbered ids.
- Task 3: `project` defaults to `ttech` (type error); kept worktrees whose path no longer exists are ignored (the real `/tmp/base-parity` entry was a permanent warn); `ship.mjs list` shows open tickets only, so a rejected ticket vanishes from the list once superseded.
- Task 4: health polls every 60s, not the 5s board loop (each read spawns `ship.mjs list`); the ack test also asserts the append and a 400 on a missing id.
- Task 5: anomaly line format is `[CRITICAL] ttech/ship: ...` as the plan's own code renders it (its prose said `ttech: ...`); a throwing health reader leaves the pulse unchanged.
- Task 6: agent-browser needs `--args "--no-sandbox"` here (same flags as `page-probe.ts`); P13 tag set to ENFORCED with an "as built" line saying inbox-stall and Section 7a measures are not built.


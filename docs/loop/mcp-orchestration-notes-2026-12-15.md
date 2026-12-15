# Field notes: orchestrating the harness via the rst-swarm MCP (2026-12-15)

Claude (Opus 5.5) driving the harness through `npm run mcp` while the founder watches the Cockpit.
Times are wall-clock UTC. Notes are first-hand; nothing here is a verified result (P8).

## Timeline

| ~Time | Step | Took | Notes |
|---|---|---|---|
| 19:2x | Find how to launch UI and MCP | 2 tool calls | README table names `npm run ui` / `npm run mcp` clearly. Good. |
| 19:2x | Is the MCP installed? | 1 call | **No.** No `.mcp.json` in repo, not in `claude mcp list`. README never says how to register it with a client. |
| 19:3x | New worktree off main | 3 calls | `vendor/`, `node_modules`, `runs/` are gitignored, so a fresh worktree cannot run anything. Fixed with two symlinks; `RUNS_DIR` must be set by hand. Undocumented. |
| 19:3x | Launch UI | instant | A UI from the main checkout was already on 4710 (up ~7h, older code). Started a second on 4711 against the same `runs/`. Nothing warns that two cockpits share one `runs/`. |
| 19:4x | Read-only MCP calls over stdio | <20s for 5 of 6 | notice board, territory map, ship_lane list, render_view pace all fine. |
| 19:4x | `swarm_pulse` | **61.1s** (measured request→reply) | Returns 822 bytes. Other tools: 0.1s. `collectProcessHealth` alone = 35.6s; rest unprofiled. The UI caches health for 60s, the MCP path does not. Looked like a hang in my first probe (20s timeout). |
| 19:46 | Install MCP | 1 call | `claude mcp add -s user -e RUNS_DIR=... rst-swarm node .../server.ts` → Connected. Tools only appear in a *new* session. |
| 20:0x | agent-browser on the Cockpit (4711) | ~6 calls | `npx -y agent-browser` needs `--args --no-sandbox` here (AppArmor blocks Chromium's userns sandbox). All 3 tabs `data-layout="ok"`, no overflow at 1440x900. |
| 20:0x | Cross-check "is anything running?" | 4 calls | **A vibe solo build is live** (pid 1983598, 3h51m, `tt-fix-dental-consent-and-submit-failure-r2`, $3 cap), and jobfind builds ran at 19:54/19:55. MCP pulse said "live scouts: none"; Cockpit says "Idle". Found only via `ps` + `runs/`. |

## Ease of use

- Good: tool names and schemas are self-explanatory; read-only vs mutating is stated in each description; `ship_lane submit` refuses without a named approver (P8 in code).
- Friction: no registration snippet; `RUNS_DIR` defaults to cwd-relative `runs`, so any client started outside the main checkout silently sees an empty world.
- Friction: protocolVersion is `2024-11-05` (old but accepted).
- Friction: `view_territory_map` returns 67 KB unpaged; too big to read in one turn. Wants a `summary` mode.
- Friction: one notice-board headline is empty (`ttech / Portal & Editor: act -  (2026-12-14...)`).

## Clarity of mission

- The pace view gives a concrete, priced wave (8 items, ~€14/day target), each with plan, scope and oracles. That is the clearest "what next" signal.
- But nothing in the MCP says which of those is *already in flight*: ~60 `loop/*`, `swarm/*`, `explore/*` worktrees exist and the pulse reports "live scouts: none" after 61s, which says nothing about the worktrees.
- Health says **blocked** (uncaptured diffs in 20 worktrees), with action "run sweep", but no MCP tool runs a sweep and no tool starts a swarm. The MCP is a *viewer + steer + ship* surface, not a launcher: orchestration still means shelling out to `src/swarms/*.ts`.

- Health's action hint "run sweep" maps to `node src/swarms/sweep.ts --repo <dir>` (capture-only unless `--prune`), found via README, not via the MCP.

## What the Cockpit shows (20:05)

- Header: `Idle` + red `3 blocked`. **Idle is wrong**: a build is mid-run. Pulse/Idle seem to count explore scouts only, not builds.
- Territory: TTech map almost all red petals; Notice Board **661 items, 501 Ship-Blockers**, every card "Fix before ship". At that volume "ship-blocker" stops meaning anything; triage is the founder's job and the board does not help rank.
- Small render glitch: the dashed Core→Portal edge runs through the "Bedrock" label.
- Vault: Agent & PM Decision Log has 10 PM ACTs today, 5 of them "approved queueing fix build tt-fix-...". Those builds *did* run (13:08–13:57, r2 at 16:14) but **nothing links a decision to its run or result**; I had to grep `runs/` for the spec id.
- Pace & Wave: has `Queue` per item and `Approve & Queue Wave (€14.00)`. The wave leads with *new exploration* (dental, €2.00) while the approved dental *fix* is still being built. The wave does not know about the in-flight fix.
- Who dispatches? Spec files come from `~/dev/TTech-project/engine/queue-specs/`; some engine outside this repo is launching builds. Not visible from MCP or Cockpit.

## Fixed on `worktree-orchestrate-mcp` (60ee99a, 0aff9ee)

| Before | After | Evidence |
|---|---|---|
| Pill "Idle", pulse "live scouts: none" while a build ran 4 h | Pill and pulse read the engine queue + runs/ traces: "1 running", "1 abandoned", dispatcher heartbeat/spend/cap, active min net of suspends | `test/core/live-work.test.ts`, `test/adapters/live-work/*`, agent-browser 1440x900 + 1024x768 `data-layout=ok` |
| `swarm_pulse` 61 s; UI froze during each scan (sync git on main thread) | Scan on a worker thread behind stale-while-revalidate; cold pulse 2.25 s ("still scanning"), warm 0.05-0.07 s; `/api/state` 0.1 s mid-scan | `time-pulse2.mjs` runs, `test/core/stale-while-revalidate.test.ts`, `test/adapters/health/health-worker.test.ts` |
| Sweeps never marked done | `sweep.ts` writes `sweep_end`; older sweeps count as done once quiet | adapter test |
| `RUNS_DIR` cwd-relative, no registration docs | Defaults to checkout's `runs/`; README has `claude mcp add` | README |
| Health pill green "Health" before the first scan | Neutral "Health: checking" | UI tests |

`npm run check`: 494/494 pass; `npm run typecheck`: exit 0.

## Operating model this points to

- **One launcher.** The TTech engine `queue-runner` (inbox.jsonl -> builds, slots, daily cap) is the only thing that should start work. The orchestrating agent should not shell out `build.ts` itself; it should put approved items on the inbox and let the dispatcher apply caps.
- **Agent loop = management by exception.** Every cycle: `swarm_pulse` (now cheap). Act only on: health anomalies, `abandoned`/`quiet` runs, `stale`/`paused` dispatcher, spend near cap. Otherwise stay out and log nothing.
- **Founder dashboard = two pills + one log.** "What's running?" (live pill), "Is the factory OK?" (health pill), and the Vault decision log for ratify/undo. Everything else is drill-down.

## Open questions for the founder

1. Add an MCP `queue_work` tool (append an approved item to the engine inbox, act-then-ratify, bounded by the engine's daily cap)? It is the missing piece for orchestrating purely via MCP, and it spends money.
2. Link each Vault decision to its run and verdict (today: grep `runs/` by spec id).
3. Notice Board triage: 501 of 661 cards are "Ship-Blocker"; at that volume the label carries no signal.
4. The Pace wave ignores in-flight and approved work (it proposed re-exploring dental while the dental fix was building).
5. The 4710 Cockpit runs ~7 h old code from the main checkout; restart it after this branch is merged.

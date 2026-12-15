# Live work and a fast pulse (2026-12-15)

**Why.** Orchestrating through the `rst-swarm` MCP while the founder watches the Cockpit failed three ways on 2026-12-15 (field notes: `docs/loop/mcp-orchestration-notes-2026-12-15.md`):

1. Both the Cockpit header ("Idle") and `swarm_pulse` ("live scouts: none") read `runs/queue-state.json`, which nothing writes. The real dispatcher is the TTech engine's `queue-runner.ts`, whose state is `~/dev/TTech-project/engine/queue-state.json` (dispatcher pid, heartbeat, paused, spend, cap, items with `running` status). A build that ran for 4 h was invisible.
2. `swarm_pulse` took 61 s, all of it `collectProcessHealth` (worktree scan). The MCP process has no cache; the UI's 60 s cache lives in `ui.ts`. `agent-factory-watch.yaml` names ">10 s pulse" as a failure mode.
3. Wall-clock age misleads: the 4 h build had ~30 min of active time (a 3.3 h suspend, recorded as `clock_jump`).

**Oracles.** `swarm_pulse` answers in < 2 s once warmed; a run in flight appears in pulse and Cockpit within one refresh, with active (suspend-free) minutes, budget and deadline; the dispatcher's state (running / paused / stale / absent), today's spend and cap are visible; nothing new is written (read-only); `npm run check` and `npm run typecheck` pass.

## Tasks

1. **Core `src/core/live-work.ts` (pure).** `summariseLiveWork({ dispatcher, engineItems, runs, nowMs })` → `{ dispatcher, inFlight[] }`.
   - Dispatcher: `absent` (no state), `stale` (heartbeat older than 60 s or pid dead), `paused`, `running`; spend, cap, slots.
   - A run is in flight when it has no `outcome.json` and started in the last 24 h. State by last trace event: `active` (< 10 min), `quiet` (< 60 min), `abandoned` (older).
   - Active minutes = sum of trace gaps, each capped at the clock-jump rule (gaps > 60 s count 1 s), so a suspend does not read as work.
   - An engine `running` item is matched to the run that started within 15 s of it; unmatched items are still shown.
   - One headline for the pill ("2 running", "1 running, 1 quiet", "Idle").
2. **Adapter `src/adapters/live-work/read-live-work.ts`.** Reads the engine queue state (`ENGINE_QUEUE_STATE_FILE`, default beside `ENGINE_INBOX_FILE`), the last 24 h of `runs/*` (outcome present?, `task_created` title, `swarm_start` budget/deadline, trace event times), and pid liveness via `/proc`. Tested against a temp dir.
3. **Wire it.** `swarm_pulse` leads with health then a "dispatcher:" line and one line per in-flight run; `GET /api/live` in `ui.ts`; the header pill shows the headline (and turns amber on quiet/abandoned/stale).
4. **Shared health cache `src/adapters/health/cached-health.ts`.** Stale-while-revalidate (serve the last report, refresh in the background after 60 s), pre-warmed on start; used by both `ui.ts` and the MCP server. Pulse notes the report's age.
5. **Setup.** `RUNS_DIR` defaults to the repo's own `runs/` (from `import.meta.dirname`), not the cwd; README gains the `claude mcp add` line.

Out of scope (ask first): an MCP tool that queues or launches work; linking Vault decisions to their runs; a stall detector beyond the `quiet`/`abandoned` states.

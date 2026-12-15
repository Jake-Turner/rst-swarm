# Implementation Plan: P11 (Lab-as-Code + Structural Gate Isolation) & P13 (Process Health)

**Date:** 2026-12-15
**Status:** Proposed (awaiting founder go-ahead)
**Repo:** `/home/esp/projects/harness`
**Governing principles:** `docs/design.md` (P1–P8), `docs/harness-design-principles.md` (P11, P13; §7a retired 2026-12-15)

---

## 1. Goal

Close the two highest-leverage factory blind spots discovered in December 2026:
1. **P11 (Lab-as-Code + Structural Gate Isolation):** Never spawn a worker into a broken toolchain (e.g. `jobfind` missing `.venv/bin/pytest` in worktrees, which caused 9 failed runs and the 315-line fake pytest in `e2b988e8`). Declare each repo's executable tools in `harness.config.json`, run a fail-closed preflight before spending `$0.01`, and invoke declared runners by **absolute path from read-only mounts outside the worktree** so in-worktree runner shims are structurally impossible.
2. **P13 (Process Health):** Surface objective factory health — **anomalies first** — in `GET /api/health`, the Cockpit top bar (`http://127.0.0.1:4710/`), and `swarm_pulse` MCP so rejected ships (`SHIP-0046`), dirty/bloated worktrees, broken labs, and stalled inbox items are never missed again.

---

## 2. Hexagonal Architecture & File Map

### Slice 1 — P11: Lab-as-Code & Structural Gate Isolation

1. **`harness.config.json` (`labs` section):**
   - Declare each repo's `LabContract`:
     - `ttech`: `repoPath: "/home/esp/dev/TTech-project"`, tools: `node` (`/usr/bin/node` or resolved absolute path), `npm`, `vitest` (`node_modules/.bin/vitest`), `playwright` (`node_modules/.bin/playwright`).
     - `harness`: `repoPath: "/home/esp/projects/harness"`, tools: `node`, `tsc`, `biome` (`vendor/pi/node_modules/.bin/biome`).
     - `house`: `repoPath: "/home/esp/dev/house"`, tools: `node`, `npm`.
     - `jobfind`: `repoPath: "/home/esp/projects/jobfind"`, tools: `pytest` (`/home/esp/projects/jobfind/.venv/bin/pytest`, `roBindDir: "/home/esp/projects/jobfind/.venv"`), `python` (`/home/esp/projects/jobfind/.venv/bin/python`).

2. **Pure Core — `src/core/lab-contract.ts` (zero `node:fs` / `child_process` imports):**
   ```ts
   export interface LabToolSpec {
     id: string;
     bin: string;          // must be an absolute path
     probeArgs: string[];  // e.g. ["--version"]
     timeoutMs: number;    // per-tool timeout (e.g. 5000 for pytest, 15000 for browser)
     roBindDir?: string;   // optional host dir mounted read-only outside the worktree
   }

   export interface LabContract {
     project: string;
     repoPath: string;
     tools: LabToolSpec[];
   }

   export interface ToolProbeOutcome {
     id: string;
     bin: string;
     ok: boolean;
     version?: string;
     error?: string;
     durationMs: number;
   }

   export interface LabPreflightResult {
     project: string;
     ok: boolean;
     checkedAt: string;
     tools: ToolProbeOutcome[];
   }
   ```
   - `validateLabContract(contract)` — refuses relative `bin` paths, empty `tools`, or non-positive `timeoutMs`.
   - `buildIsolatedRunnerArgs(tool, args)` — returns `{ roBindDirs, bin, args }` so the sandbox adapter binds `roBindDir` read-only and invokes `tool.bin` directly by absolute path (bypassing any `pytest/` or shim dropped inside the worktree).
   - `summarizeLabPreflight(result)` — one-line human-readable status.

3. **Outbound Adapter — `src/adapters/lab/preflight.ts`:**
   - Implements `LabPreflightPort` (`check(contract): Promise<LabPreflightResult>`), executing each `tool.bin` with `tool.probeArgs` and `tool.timeoutMs` (no shell interpolation, `execFile`).
   - Accompanied by an in-memory `FakeLabPreflightAdapter` and contract test `test/adapters/lab/preflight.contract.test.ts` (per `AGENTS.md` hexagonal rule).

4. **CLI & Build Integration:**
   - `src/swarms/preflight.ts` + `"preflight": "node src/swarms/preflight.ts"` in `package.json`: checks one or all configured repos and exits non-zero if any tool fails.
   - `src/swarms/build.ts`: when a `LabContract` exists for the target repo, runs `preflight.check(contract)` **before** spawning any worker. On failure, records `LAB_PREFLIGHT_FAILED` in `outcome.json`, spends `$0` in model tokens, and exits non-zero. Passes `roBindDir` mounts into the sandboxed gate when running the declared test runner.

---

### Slice 2 — P13: Process Health (Cockpit Top Bar + `swarm_pulse` MCP)

1. **Pure Core — `src/core/process-health.ts` (zero I/O imports):**
   ```ts
   export type HealthSeverity = "critical" | "warn";
   export type HealthCategory = "ship" | "lab" | "worktree" | "queue";

   export interface HealthAnomaly {
     severity: HealthSeverity;
     category: HealthCategory;
     project: string;
     headline: string;   // <= 90 chars
     detail: string;
     actionHint: string; // e.g. "Inspect e2e_playwright on SHIP-0046"
   }

   export interface ProcessHealthThresholds {
     maxWorktreesPerRepo: number; // default 20
     maxDirtyWorktrees: number;   // default 0
     maxInboxStallMinutes: number;// default 5
   }

   export interface ProcessHealthReport {
     overall: "healthy" | "degraded" | "blocked";
     checkedAt: string;
     anomalies: HealthAnomaly[];  // sorted: critical first, then ship -> lab -> worktree -> queue
     summaryLine: string;
   }
   ```
   - `evaluateProcessHealth(input, thresholds)` — pure deterministic classifier:
     - Any `rejected` / `fix-required` `ShipPort` ticket → `critical` (`ship`).
     - Any failed `LabPreflightResult` tool → `critical` (`lab`).
     - Any `dirty > maxDirtyWorktrees` → `warn` (or `critical` if `>= 5` dirty) (`worktree`).
     - Any `total > maxWorktreesPerRepo` → `warn` (`worktree`).
     - Any open `inbox.jsonl` item unpicked longer than `maxInboxStallMinutes` → `warn` (`queue`).
     - Overall: `blocked` if any `critical`, `degraded` if any `warn`, else `healthy`.

2. **Outbound Adapter — `src/adapters/health/process-health.ts`:**
   - Gathers live `ShipPort` tickets (`ttech`, `house`, `jobfind`), `git worktree list` + dirty status per repo, `LabPreflightPort` results (cached in-memory for 60s to keep UI snappy, refreshable on demand), and open `inbox.jsonl` item ages.
   - Injectable dependencies so `test/adapters/health/process-health.test.ts` runs deterministically without touching host git or external repos.

3. **Surfaces:**
   - **`GET /api/health` in `src/swarms/ui.ts`:** returns `ProcessHealthReport` (supports `?refresh=1` to bypass the 60s lab cache).
   - **Cockpit Top Bar (`src/swarms/ui.ts`):** adds a compact **Process Health pill** next to the live swarm status (`Healthy` emerald, `N warnings` amber, or `N blockers` crimson). Clicking opens a clean popover listing anomalies (critical first) with project, headline, and action hint — zero extra clutter when healthy.
   - **`swarm_pulse` in `src/adapters/mcp/server.ts`:** prepends the **Process Health** summary & any `critical`/`warn` anomalies at the top of `swarm_pulse` output so any agent calling `swarm_pulse` sees factory problems first.

4. **Doc Status Update:**
   - Once all tests pass, update `docs/harness-design-principles.md` to tag **P11** and **P13** as `[ENFORCED: <test paths>]`.

---

## 3. Verification Gate

1. **Pure core unit tests:**
   - `test/core/lab-contract.test.ts` (rejects relative paths, builds read-only mount + absolute runner args, summarizes pass/fail).
   - `test/core/process-health.test.ts` (severity precedence, sorting critical-first, rejected ship → `blocked`, dirty/bloated worktrees, stalled inbox, clean → `healthy`).
2. **Adapter contract & integration tests:**
   - `test/adapters/lab/preflight.contract.test.ts` (fake + real adapter parity; verifies missing binary fails cleanly with `$0` spend).
   - `test/adapters/health/process-health.test.ts`.
   - Updated `test/adapters/mcp/server.test.ts` (`swarm_pulse` surfaces anomalies first) and `test/swarms/ui-notice-board.test.ts` (`/api/health` + top-bar pill + compiled `<script>`).
3. **Harness full suite:**
   - `GIT_CONFIG_GLOBAL=/dev/null npm run format && npm run typecheck && GIT_CONFIG_GLOBAL=/dev/null npm run check` (0 diffs, 0 TS errors, 100% passing).
4. **Live smoke & visual gate:**
   - `npm run preflight` against all 4 real repos (`ttech`, `harness`, `house`, `jobfind` with `.venv/bin/pytest`).
   - `agent-browser` check of the Cockpit top bar + Process Health popover at `1440×900` and `1024×768` (`scrollWidth <= clientWidth`).

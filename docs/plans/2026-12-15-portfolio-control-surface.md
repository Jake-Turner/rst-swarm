# Portfolio control surface: let the orchestrator weigh value, risk and cost (2026-12-15)

**Goal:** Give the orchestrating agent, and the founder's Cockpit, one truthful ranked view of "what should the factory do next and why". It is weighted by the founder's portfolio (TTech > harness > everything else), by value, by how deeply each area has been explored, and by what testability work would unlock. The agent can queue an approved move through MCP within the caps.

**Why (founder, 2026-12-15):** "ttech is the business, most important. harness is the value deliverer, second most, other projects are novelties for all intents and poropises. [...] if there are testavility improvements that unlock more or deeper risk exploration on an area thats very important, that should happen. If there's a build that adds a new feature vs a build that fixes a bug, the risks are weighed and both are done, perhaps. [...] the mission is to get value shipped. What does this control surface need for you to reason about his more effectively?"

**What exists (checked 2026-12-15, so nobody rebuilds it):**
- **Engine queue** (`~/dev/TTech-project/engine/`, a different repo).
  - `inbox.jsonl` is append-only. Every row says `status:"open"`, so the real status lives in `queue-state.json` `items[id].status`: running, done, failed or dismissed. Today that is 124 done, 28 dismissed and 5 failed, across 157 of 159 items.
  - `decisions.jsonl` holds Cockpit verdicts as `{runId, spec, verdict}`, where `spec` is the queue-runner's `safeId(item.id)`.
  - `done` only means the process exited 0. It does not mean accepted.
  - The queue-runner already ranks ttech > harness > house > rest, but **any `priority: 0` item jumps that ranking**, so a house P0 beats a TTech P1. That code is in the TTech repo and is out of scope here (see Follow-ups).
- **`harness.config.json` `policy.projectWeights`** = `{ttech:3, harness:1, house:0.8, jobfind:0.5}`. Only `planPace` uses it.
- **Territory Map** (`src/core/territory-map.ts`).
  - Already has fog of war: `KnowledgeDepth` is untouched, skimmed, deep or blocked, taken from vault notes.
  - `canonicalSubsystemId(project, name)` maps any spec or title to an area.
  - There is no last-explored time, no explore count, and no link from testability work to the area it unlocks.
- **Live work** (`src/core/live-work.ts`, this branch) matches engine items to runs by start time (15 s).

**Architecture.**
- Five pure core modules: `work-ledger`, `portfolio`, `coverage`, `next-moves` and `queue-work`.
- One new port, `EngineInbox`, with a contract test.
- Fs adapters under `src/adapters/engine/`.
- Output goes through the existing MCP server (`next_moves` and `queue_work` tools) and the Cockpit (`GET /api/next-moves` plus a panel).
- Read paths write nothing. The only writer is `queue_work`. It appends one approved row to the engine inbox, and only when the portfolio caps allow it.

**Tech stack:** Node 24 `.ts` run directly (no enums, no parameter properties, imports end in `.ts`), `node:test`, and Biome (`npm run format`).

**Every task's acceptance:** a new `test/**/*.test.ts` that fails without the change; `npm run typecheck` and `npm run check` pass; no fs, process or network imports in `src/core/`.

---

### Task 1: Work ledger — one true state per work item

**Files**
- Create `src/core/work-ledger.ts`.
- Create `src/adapters/engine/read-work-ledger.ts`.
- Tests: `test/core/work-ledger.test.ts` and `test/adapters/engine/read-work-ledger.test.ts`.

**Core API**
```ts
export type LedgerState = "held" | "queued" | "running" | "exited" | "failed" | "dismissed" | "accepted" | "rejected";
export interface InboxRow { id: string; project?: string; kind?: string; frame?: string; title?: string; estCostEur?: number; priority?: number; source?: string; value?: ItemValue; unlocks?: string[] } // ItemValue: Task 3
export interface QueueItemState { status: "running" | "done" | "failed" | "dismissed"; startedAt?: string; finishedAt?: string }
export interface DecisionRow { ts: string; runId?: string; spec?: string; verdict: "accepted" | "rejected" }
export interface RunRow { runId: string; startedMs: number; costUsd?: number }
export interface LedgerItem { id: string; project: string; kind: string; frame?: string; title: string; estCostEur?: number; state: LedgerState; runId?: string; costUsd?: number; verdictAt?: string; value?: ItemValue; unlocks?: string[] }
export function engineSafeId(id: string): string; // id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), same as engine queue-runner
export function foldWorkLedger(input: { inbox: InboxRow[]; queue: Record<string, QueueItemState>; decisions: DecisionRow[]; runs: RunRow[] }): LedgerItem[];
export function ledgerTotals(items: LedgerItem[]): { byProjectState: Record<string, Record<LedgerState, number>>; acceptRate: Record<string, { accepted: number; rejected: number }> }; // acceptRate key `${project}/${kind}/${frame ?? "-"}`
```

**Rules**
- Project: `row.project`, otherwise inferred the same way as the engine (id contains house, jobfind or harness, otherwise ttech).
- Duplicate inbox ids: the last row wins.
- State:
  - No queue entry → `queued` if the row would auto-dispatch (`source` is pace-wave or explore-findings, or `priority === 0`), otherwise `held`.
  - Queue running, failed or dismissed → the same state.
  - Queue done → `exited`, unless a verdict matches. Then it is `accepted` or `rejected`, with the latest verdict by `ts` winning.
- A verdict matches when `decision.spec === engineSafeId(id)` or `decision.runId === item.runId`.
- `runId`: the run whose `startedMs` is within 15 s of the queue entry's `startedAt` (use the `LIVE_WORK_THRESHOLDS.matchWithinMs` constant from `live-work.ts`). The nearest one wins, and each run is used once.

**Tests (core)**
1. Each state from a minimal fixture.
2. Verdict by spec, and verdict by runId.
3. The latest verdict wins.
4. Duplicate inbox ids.
5. Project inference.
6. Run matching picks the nearest run and ignores one 20 s away.
7. `ledgerTotals` counts and accept rate.

**Adapter**
- `readWorkLedger({ engineDir?, runsDir })` reads `inbox.jsonl`, `queue-state.json` and `decisions.jsonl` from `ENGINE_DIR` (default `~/dev/TTech-project/engine`).
- Per-file overrides: `ENGINE_INBOX_FILE`, `ENGINE_QUEUE_STATE_FILE` and `ENGINE_DECISIONS_FILE`.
- Runs: each `runs/*/` directory gives a `RunRow`. The run start comes from the directory-name timestamp (UTC, as in `read-live-work.ts`); cost comes from `outcome.json` `costUsd`.
- Skip torn JSON lines. A missing file means empty.
- Test it against a temp dir.

### Task 2: Portfolio — the founder's weights, encoded once

**Files**
- Create `src/core/portfolio.ts`.
- Modify `src/adapters/fs/billing-config.ts` (add `loadPortfolio`) and `harness.config.json` (add a `portfolio` block).
- Test: `test/core/portfolio.test.ts`.

**Core API**
```ts
export interface Portfolio {
  weights: Record<string, number>;        // project -> multiplier
  defaultWeight: number;                  // any project not listed (a novelty)
  spendShare: Record<string, number>;     // project -> max share of today's cap; key "other" covers unlisted projects
  mission: { title: string; steps: { id: string; title: string }[] };
}
export function parsePortfolio(raw: unknown, fallbackWeights?: Record<string, number>): Portfolio; // never throws; clamps weights >= 0, shares to [0,1]
export function projectWeight(p: Portfolio, project: string): number;
export function shareKey(p: Portfolio, project: string): string;  // project if listed in spendShare, else "other"
export function spendHeadroomEur(p: Portfolio, project: string, spentTodayByKey: Record<string, number>, dailyCapEur: number): number; // cap*share - spent, floor 0
```

**Config.** Add this to `harness.config.json`:
```json
"portfolio": {
  "weights": { "ttech": 3, "harness": 1.5 },
  "defaultWeight": 0.3,
  "spendShare": { "ttech": 0.7, "harness": 0.25, "other": 0.05 },
  "mission": { "title": "Batch 1: first paying dental practice", "steps": [
    { "id": "presentation", "title": "Hosted audit report and live dental demo" },
    { "id": "outreach", "title": "Outreach pack in the founder's voice" },
    { "id": "compliance", "title": "Verified defects, PECR-safe recipients" },
    { "id": "factory", "title": "Harness reliability that lets the above ship" } ] }
}
```
- `loadPortfolio(path?)` reads this block.
- When the block is absent, it falls back to `policy.projectWeights`, and `defaultWeight` is the minimum of those weights.

**Tests**
1. Parsing a good config.
2. Garbage input gives defaults without throwing.
3. Clamping.
4. An unlisted project gets the default weight and the `"other"` share.
5. Headroom never goes negative.
6. The fallback from `policy.projectWeights`.

### Task 3: Value and unlocks on work items

**Files**
- Modify `src/core/work-ledger.ts` (the `ItemValue` type and parsing) and `src/core/budget-pace.ts` (`PaceActivity` gains the same optional fields).
- Modify `deriveFeedbackGoals`: a testability activity derived from a vault risk sets `unlocks: [canonicalSubsystemId(project, subsystemId)]`.
- Test: `test/core/item-value.test.ts`.

**Types**
```ts
export interface ItemValue { missionStep?: string; beneficiary?: string; costOfDelay?: "low" | "med" | "high" }
export function parseItemValue(raw: unknown): ItemValue | undefined; // drops unknown keys and bad enums
export function parseUnlocks(raw: unknown): string[] | undefined;     // strings only, trimmed, deduped, max 8
```

**Ledger.** `foldWorkLedger` copies `value` and `unlocks` from the inbox row through the parsers.

**Tests**
1. The parsers accept good input and reject bad input.
2. The ledger carries both fields.
3. `deriveFeedbackGoals` sets `unlocks` on a testability activity and leaves other activities alone.

### Task 4: Coverage per area — how well we know each area

**Files**
- Create `src/core/coverage.ts`.
- Test: `test/core/coverage.test.ts`.

**Core API**
```ts
export interface AreaCoverage { project: string; areaId: string; title: string; depth: KnowledgeDepth; explores: number; lastExploredAt?: string; openRisks: number; obstacles: string[]; unlockedBy: string[] /* ledger ids not yet finished whose unlocks include areaId */; pendingWork: number }
export function areaCoverage(input: { graph: TerritoryGraph; notes: NodeInput[]; ledger: LedgerItem[] }): AreaCoverage[];
export function coverageGaps(cov: AreaCoverage[], weightOf: (project: string) => number): AreaCoverage[]; // sort: weight * gapFactor desc; gapFactor untouched 3, blocked 2.5, skimmed 1.5, deep 0.5
```

**Rules**
- An explore ledger item belongs to `canonicalSubsystemId(project, title ?? id)`.
- `explores` counts explore items in the `exited`, `accepted` or `rejected` state.
- `lastExploredAt` is the latest of their `verdictAt`, or of the queue `finishedAt` (add `finishedAt` to `LedgerItem` in this task).
- `openRisks` and `obstacles` come from the area's vault notes, following the same fold `buildTerritoryGraph` uses.

**Tests**
1. An untouched area with no work.
2. Explores are counted and the latest one is picked.
3. `unlockedBy` lists only items that are not finished.
4. `coverageGaps` ranks a skimmed TTech area above an untouched JobFind area when the weights are 3 and 0.3.

### Task 5: `next_moves` — ranked, explained candidates (MCP and Cockpit)

**Files**
- Create `src/core/next-moves.ts`.
- Modify `src/core/mcp-protocol.ts` (tool schema plus `parseNextMovesArgs`), `src/adapters/mcp/server.ts` (`renderNextMoves` plus wiring in `liveDeps`) and `src/swarms/ui.ts` (`GET /api/next-moves` plus a "Next moves" panel).
- Tests: `test/core/next-moves.test.ts`, plus additions to `test/adapters/mcp/server.test.ts` and `test/swarms/ui.test.ts`.

**Core API**
```ts
export interface MoveScore { weight: number; value: number; risk: number; unlock: number; cost: number; total: number }
export interface NextMove { id: string; source: "ledger" | "gap"; project: string; kind: string; title: string; estCostEur: number; score: MoveScore; why: string; blockedBy?: "share" | "cap" | "vetoed" }
export function rankNextMoves(input: { ledger: LedgerItem[]; coverage: AreaCoverage[]; portfolio: Portfolio; spentTodayByKey: Record<string, number>; dailyCapEur: number; vetoed: Set<string>; limit?: number }): NextMove[];
```

**Scoring** (deterministic; constants exported as `NEXT_MOVE_WEIGHTS`)
- Candidates are ledger items in the `held` or `queued` state, plus one synthetic `gap:<project>:<areaId>` explore for each of the top 3 coverage gaps that have no queued explore. Synthetic gaps cost 1.5 €.
- `weight` = `projectWeight(project)`.
- `value` = 1, plus 0.5 if `value.missionStep` is one of the portfolio steps, plus costOfDelay (high +1, med +0.5). It is 1 when unset.
- `risk`: the item's area depth factor (untouched 1.5, blocked 1.3, skimmed 1.2, deep 0.8). Builds whose title starts with "Fix" get +0.3, because a defect is a known risk.
- `unlock`: 1, plus for each area in `unlocks`, `projectWeight × (area depth blocked or skimmed ? 1 : 0.3)`.
- `cost` = `max(estCostEur ?? 1.5, 0.5)`.
- `total` = `weight × value × risk × unlock / cost`, rounded to 2 decimals.
- `blockedBy`:
  - `vetoed` if the id is in `vetoed`;
  - `share` if `estCostEur` is more than `spendHeadroomEur`;
  - `cap` if total spend plus the cost is more than the cap.
- Blocked moves sort after unblocked ones.
- `why` is one line naming the two largest factors, e.g. `ttech ×3 · unlocks Portal (skimmed) · €1.5`.

**MCP**
- Tool: `next_moves { project?: string, limit?: number = 8 }`.
- Text: one header line with the spend per share key against the cap, then one line per move: `#n [kind] project title | score total (w·v·r·u / cost) | why | BLOCKED: x`.

**Cockpit**
- `GET /api/next-moves` returns the JSON array.
- Panel: one row per move with Approve and Veto buttons.
  - Veto calls `POST /api/next-moves/veto {id, by, reason}`, which appends one row to `runs/next-moves-vetoes.jsonl`. The reader builds the `vetoed` set from that file.
  - Approve calls Task 6's route.
- `data-layout` checks stay ok at 1024×768.

**Tests**
1. TTech beats JobFind at equal cost.
2. A testability item that unlocks a skimmed TTech area beats a TTech explore of a deep area.
3. A cheap fix beats an expensive feature of equal value.
4. A vetoed move sorts last.
5. A share-blocked move.
6. Gap synthesis is skipped when an explore is already queued for that area.
7. `renderNextMoves` output.
8. The UI route and the veto append.

### Task 6: `queue_work` — act within the caps (MCP and Cockpit Approve)

**Files**
- Create `src/core/queue-work.ts` and `src/core/engine-inbox-port.ts`.
- Create `src/adapters/engine/fs-engine-inbox.ts`.
- Modify `src/core/mcp-protocol.ts`, `src/adapters/mcp/server.ts` and `src/swarms/ui.ts` (`POST /api/next-moves/approve`).
- Tests: `test/core/queue-work.test.ts`, the contract `test/adapters/engine/engine-inbox.contract.ts` (run by `test/adapters/engine/engine-inbox.test.ts` against the fake and the fs adapter), and an MCP test.

**Port**
```ts
export interface EngineInbox { read(): InboxRow[]; append(row: QueuedRow): void }
export interface QueuedRow extends InboxRow { status: "open"; source: "pace-wave"; approvedBy: string; approvedAt: string; planRef: "next_moves" }
```

**Core**
```ts
export function planQueueWork(input: { move: NextMove; approvedBy: string; ledger: LedgerItem[]; nowIso: string }):
  | { ok: true; row: QueuedRow }
  | { ok: false; reason: "no-approver" | "blocked" | "already-open" | "unknown-move" };
```

**Rules**
- A trimmed `approvedBy` is required.
- A move with `blockedBy` is refused as `blocked`. There is no override flag.
- A ledger item that is already `queued`, `running` or `held`:
  - is refused as `already-open` when its source is pace-wave;
  - is re-appended as `source: "pace-wave"` when it was held, since approval is what releases held work.
- A `gap:` move becomes a new explore row with id `nm-<project>-<areaId>-<base36 time>`, plus `estCostEur`, `title` and `unlocks: []`.
- The fs adapter writes one `JSON.stringify(row) + "\n"` with `appendFileSync` and the `"a"` flag. Never rewrite the file.

**MCP**
- Tool: `queue_work { id: string, approvedBy: string }`.
- It re-ranks moves at call time, so the caps are checked against live spend. It then answers `queued <id> (€x, project share left €y)` or `refused: <reason>`.

**Cockpit.** The Approve button posts `{id, by:"cockpit reviewer"}` to `/api/next-moves/approve` and goes through the same core path.

**Tests**
1. Each refusal reason.
2. A held item is released.
3. A gap is turned into a row.
4. The contract: append, then read round-trips, and a torn trailing line is tolerated.
5. The MCP refusal text.

---

## Testing the build (exploratory charters)

After Tasks 1–6 merge into this branch, a DeepSeek RST tester swarm (`src/swarms/explore.ts --backend vibe`) explores the branch worktree. Charter specs are in `docs/plans/control-surface/charters.json`.

## Follow-ups (not in this plan)

- **Engine queue-runner P0 ordering** (TTech repo). Should `priority: 0` stay above project rank? Under the founder's ranking, a house P0 should not beat TTech.
- **The dispatcher reading `next_moves` directly** instead of inbox order. Do this only after a few days in which the ranking matches the founder's calls.
- **Accept rate by kind/frame feeding back into `value`.** Learning from outcomes.

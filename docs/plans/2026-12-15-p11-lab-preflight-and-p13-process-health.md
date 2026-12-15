# P11 Lab Contracts Expansion & P13 Process Health Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` to execute this plan in single-flow mode.

**Goal:** Extend the merged P11 Lab Contract (`ae1ea66`, MR `!1`) to `ttech`, `harness`, and `house` inside `sandboxProbeRunner`, and build P13 Process Health (pure core + adapter + `GET /api/health` + Cockpit top-bar pill/popover + `swarm_pulse` MCP) with zero day-1 alarm fatigue and a real-state false-green acceptance test.

**Architecture:**
- **Slice 1 (P11 extension):** Keep `src/core/lab-contract.ts`, `labs/jobfind.json`, and `src/adapters/sandbox/lab-probe.ts` intact. Add `labs/ttech.json` (rooted at `TTECH_ROOT = /home/esp/projects/harness/runs/ttech`), `labs/harness.json`, and `labs/house.json` using the exact `process.execPath` node binary, plus `--all` support and optional trace writing in `src/swarms/lab-check.ts`.
- **Slice 2 (P13 Process Health):** Pure `src/core/process-health.ts` (injecting `Clock` from `src/core/clock.ts`, zero I/O) classifies **informational** factory anomalies from (a) un-superseded, un-acknowledged `ShipPort` rejections, (b) latest `lab_preflight` trace events per repo, and (c) P9 `worktree_disposition` uncaptured/failed-capture worktrees + backlog trend vs yesterday. Outbound `src/adapters/health/process-health.ts` reads `runs/*/trace.jsonl`, `runs/health-acks.jsonl`, and `ShipPort` (never spawning lab probes inside `GET /api/health`). Wired into `GET /api/health` + `POST /api/health/ack` + Cockpit `<header>` pill & `position: fixed` popover in `src/swarms/ui.ts`, and prepended to `swarm_pulse` in `src/adapters/mcp/server.ts`.

**Tech Stack:** Node 26 native TypeScript (`--experimental-strip-types`), `node:test`, Biome, `tsc --noEmit`, `bwrap` sandbox (`src/adapters/sandbox/bwrap.ts`), `agent-browser` visual gate.

**Founder Decisions Recorded (2026-12-15, addressing MR `!2` review by Opus):**
1. **P11 shape:** Extend `labs/*.json` + `sandboxProbeRunner`; do not overwrite `src/core/lab-contract.ts` or move to `harness.config.json`.
2. **P13 oracles (anti-alarm-fatigue):**
   - *Worktree anomalies:* alert only on **dirty & uncaptured** or **capture check failed** (from P9 `worktree_disposition`); report total worktree backlog as a **trend vs yesterday** (`delta >= 10` → `warn`), never a fixed `> 20` limit.
   - *Ship rejections:* `critical` only when **not superseded** by a newer ticket on the same `(project, branch)` and **not acknowledged** in `runs/health-acks.jsonl` (P8). Note: `TTechShipAdapter` reads the persistent TTech ship queue; `GitMergeShipAdapter` (`harness`, `house`, `jobfind`) is currently in-memory only and returns `[]` on a fresh process, which the adapter handles gracefully.
   - *Queue stall:* omitted (no `createdAt` in `engine/inbox.jsonl`, and 5m is tighter than a pace cycle).
3. **`overall: "blocked"` consumer:** **Informational** in this slice (Cockpit top bar + `swarm_pulse` MCP). Does not auto-halt dispatch yet; P12 backpressure will opt in explicitly later.

---

## Task 1: Add `labs/ttech.json`, `labs/harness.json`, `labs/house.json` & `--all` in `lab-check.ts`

**Files:**
- Create: `labs/ttech.json`
- Create: `labs/harness.json`
- Create: `labs/house.json`
- Modify: `src/swarms/lab-check.ts:1-16`
- Modify: `package.json` (add `"lab:check": "node src/swarms/lab-check.ts --all"`)
- Test: `test/adapters/sandbox/lab-contracts-all.test.ts`

**Step 1: Write the failing test**

Create `test/adapters/sandbox/lab-contracts-all.test.ts`:
```ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseLabContract, runnerOutside } from "../../../src/core/lab-contract.ts";
import { TTECH_ROOT } from "../../../src/adapters/ttech/gate.ts";

const LAB_FILES = ["labs/jobfind.json", "labs/ttech.json", "labs/harness.json", "labs/house.json"];

describe("all repo Lab Contracts", () => {
	it("every labs/*.json parses cleanly and keeps runner outside worktrees", () => {
		for (const file of LAB_FILES) {
			const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
			assert.equal(
				runnerOutside(lab, `${lab.root}/wt/sample-task`),
				true,
				`${file}: runner/readOnly must stay outside worktrees`,
			);
		}
	});

	it("labs/ttech.json root matches TTECH_ROOT", () => {
		const lab = parseLabContract(JSON.parse(readFileSync("labs/ttech.json", "utf8")));
		assert.equal(lab.root, TTECH_ROOT);
	});
});
```

**Step 2: Run test to verify it fails**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/sandbox/lab-contracts-all.test.ts`
Expected: FAIL with `ENOENT: no such file or directory, open 'labs/ttech.json'`.

**Step 3: Create the three Lab Contract files and extend `src/swarms/lab-check.ts`**

Create `labs/ttech.json`:
```json
{
	"project": "ttech",
	"root": "/home/esp/projects/harness/runs/ttech",
	"runner": [
		"/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node",
		"/home/esp/projects/harness/runs/ttech/clone/node_modules/.bin/vitest",
		"run",
		"tests/unit"
	],
	"readOnly": [
		"/home/esp/.local/share/fnm/node-versions/v26.13.1/installation",
		"/home/esp/projects/harness/runs/ttech/clone/node_modules"
	],
	"probes": [
		{
			"name": "node",
			"argv": ["/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node", "--version"],
			"timeoutMs": 10000
		},
		{
			"name": "vitest",
			"argv": [
				"/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node",
				"/home/esp/projects/harness/runs/ttech/clone/node_modules/.bin/vitest",
				"--version"
			],
			"timeoutMs": 30000
		}
	]
}
```

Create `labs/harness.json`:
```json
{
	"project": "harness",
	"root": "/home/esp/projects/harness",
	"runner": [
		"/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node",
		"--test",
		"test/**/*.test.ts"
	],
	"readOnly": ["/home/esp/.local/share/fnm/node-versions/v26.13.1/installation"],
	"probes": [
		{
			"name": "node",
			"argv": ["/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node", "--version"],
			"timeoutMs": 10000
		}
	]
}
```

Create `labs/house.json`:
```json
{
	"project": "house",
	"root": "/home/esp/dev/house",
	"runner": [
		"/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node",
		"--import",
		"./test/setup.ts",
		"--test",
		"--test-concurrency=8",
		"test/**/*.test.ts"
	],
	"readOnly": ["/home/esp/.local/share/fnm/node-versions/v26.13.1/installation"],
	"probes": [
		{
			"name": "node",
			"argv": ["/home/esp/.local/share/fnm/node-versions/v26.13.1/installation/bin/node", "--version"],
			"timeoutMs": 10000
		}
	]
}
```

Update `src/swarms/lab-check.ts` so it accepts either `<labs/project.json>` or `--all` (and optionally `--record` to write a `lab_preflight` trace event into `runs/<stamp>-lab-check/trace.jsonl` so P13 reads it without running probes from HTTP):
```ts
/**
 * P11: run one or all Lab Contracts' preflight probes inside the gate sandbox, spawn nothing.
 * Usage:
 *   node src/swarms/lab-check.ts <labs/project.json> [--record]
 *   node src/swarms/lab-check.ts --all [--record]
 * Exit 0 = all ok, 2 = one or more labs broken.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { sandboxProbeRunner } from "../adapters/sandbox/lab-probe.ts";
import { parseLabContract, preflight } from "../core/lab-contract.ts";
import { runDir } from "./common.ts";

if (import.meta.main) {
	const argv = process.argv.slice(2);
	const record = argv.includes("--record");
	const all = argv.includes("--all");
	const positional = argv.filter((a) => !a.startsWith("--"));
	const files = all
		? readdirSync("labs")
				.filter((f) => f.endsWith(".json"))
				.sort()
				.map((f) => join("labs", f))
		: positional.slice(0, 1);
	if (!files.length) throw new Error("usage: lab-check.ts <lab.json> | --all [--record]");

	const trace = record ? new JsonlTrace(join(runDir("lab-check"), "trace.jsonl")) : undefined;
	const results: Array<{ project: string; ok: boolean; failures: Array<{ name: string; detail: string }> }> = [];
	for (const file of files) {
		const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
		const r = await preflight(lab, sandboxProbeRunner(lab.root, lab.readOnly));
		trace?.write({ kind: "lab_preflight", project: lab.project, ok: r.ok, failures: r.failures });
		results.push({ project: lab.project, ...r });
	}
	console.log(JSON.stringify(all ? results : results[0], null, 2));
	process.exit(results.every((r) => r.ok) ? 0 : 2);
}
```

Add `"lab:check": "node src/swarms/lab-check.ts --all --record"` to `package.json` scripts.

**Step 4: Run tests & live sandbox preflight**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/sandbox/lab-contracts-all.test.ts`
Expected: PASS (2/2).

Run: `node src/swarms/lab-check.ts --all`
Expected: Exit 0, JSON array with `ok: true` for `harness`, `house`, `jobfind`, `ttech`.

**Step 5: Commit**

```bash
git add labs/ttech.json labs/harness.json labs/house.json src/swarms/lab-check.ts package.json test/adapters/sandbox/lab-contracts-all.test.ts
git -c commit.gpgsign=false commit --no-gpg-sign -m "feat(p11): add ttech, harness, house lab contracts and lab-check --all"
```

---

## Task 2: Pure Core `src/core/process-health.ts` (Injecting `Clock`)

**Files:**
- Create: `src/core/process-health.ts`
- Test: `test/core/process-health.test.ts`

**Oracle table (explicitly documented in the module header):**
| Signal | Condition | Severity | Oracle |
| :--- | :--- | :--- | :--- |
| Ship rejection | `ticket.state === "rejected"` AND not superseded by a newer ticket on same `(project, branch)` AND not in `acknowledgedTicketIds` | `critical` | Unresolved ship failure blocks landing (`ShipPort` + P8 ack) |
| Lab broken | Latest `lab_preflight` trace event for `project` has `ok === false` | `critical` | P11: broken sandbox toolchain wastes tokens or forces shims |
| Worktree uncaptured / failed capture | P9 `worktree_disposition` with `action === "kept"` and `captureFailed === true` OR `dirtyUncaptured === true` | `warn` (`critical` if `>= 3`) | P9: uncommitted work at risk of silent loss |
| Worktree backlog growth | `todayCount - yesterdayCount >= thresholds.maxDailyWorktreeGrowth` (default `10`) | `warn` | Trend catches runaway worktree leaks without permanent red on existing backlog |

**Step 1: Write the failing unit tests**

Create `test/core/process-health.test.ts`:
```ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Clock } from "../../src/core/clock.ts";
import {
	DEFAULT_HEALTH_THRESHOLDS,
	evaluateProcessHealth,
	type ProcessHealthInput,
} from "../../src/core/process-health.ts";

const fixedClock = (ms: number): Clock => ({ now: () => ms, every: () => () => {} });
const EMPTY: ProcessHealthInput = { ships: [], labs: [], worktrees: [], acknowledgedShipIds: [] };

describe("evaluateProcessHealth", () => {
	it("returns healthy with empty anomalies when all signals are clean", () => {
		const report = evaluateProcessHealth(EMPTY, fixedClock(1_797_325_000_000));
		assert.equal(report.overall, "healthy");
		assert.equal(report.anomalies.length, 0);
		assert.equal(report.checkedAt, new Date(1_797_325_000_000).toISOString());
		assert.match(report.summaryLine, /healthy/i);
	});

	it("marks an un-superseded rejected ship ticket as critical/blocked", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
						detail: "e2e_playwright failed",
					},
				],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "blocked");
		assert.equal(report.anomalies.length, 1);
		assert.equal(report.anomalies[0]!.severity, "critical");
		assert.equal(report.anomalies[0]!.category, "ship");
		assert.match(report.anomalies[0]!.headline, /SHIP-0046/);
	});

	it("clears a rejected ship ticket when superseded by a newer ticket on the same branch", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
					},
					{
						id: "SHIP-0047",
						project: "ttech",
						branch: "feat/palette",
						state: "queued",
						updatedAt: "2026-12-15T08:45:00.000Z",
					},
				],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "healthy");
		assert.equal(report.anomalies.length, 0);
	});

	it("clears a rejected ship ticket when acknowledged by founder (P8)", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
					},
				],
				acknowledgedShipIds: ["SHIP-0046"],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "healthy");
	});

	it("ignores captured dirty worktrees, alerts on failed capture or sharp daily growth, and sorts critical first", () => {
		const report = evaluateProcessHealth(
			{
				ships: [],
				labs: [
					{
						project: "jobfind",
						ok: false,
						checkedAt: "2026-12-15T09:00:00.000Z",
						failures: [{ name: "pytest", detail: "not found" }],
					},
				],
				worktrees: [
					{
						project: "ttech",
						total: 202,
						yesterdayTotal: 200,
						capturedKept: 97,
						captureFailed: 1,
						dirtyUncaptured: 0,
					},
				],
				acknowledgedShipIds: [],
			},
			fixedClock(1_797_325_000_000),
			DEFAULT_HEALTH_THRESHOLDS,
		);
		assert.equal(report.overall, "blocked");
		assert.equal(report.anomalies.length, 2);
		assert.equal(report.anomalies[0]!.severity, "critical");
		assert.equal(report.anomalies[0]!.category, "lab");
		assert.equal(report.anomalies[1]!.severity, "warn");
		assert.equal(report.anomalies[1]!.category, "worktree");
	});
});
```

**Step 2: Run test to verify it fails**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/core/process-health.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND: Cannot find module '.../src/core/process-health.ts'`.

**Step 3: Write `src/core/process-health.ts` (zero I/O imports)**

Create `src/core/process-health.ts`:
```ts
/**
 * P13: Objective Process Health classifier (pure core, zero I/O).
 *
 * Informational in this slice (surfaces in Cockpit top bar and swarm_pulse MCP; does not auto-halt
 * dispatch until P12 backpressure explicitly consumes `overall`).
 *
 * Oracles:
 * - ship: rejected ticket not superseded by a newer ticket on the same (project, branch) and not
 *   founder-acknowledged (P8) -> critical.
 * - lab: latest `lab_preflight` trace event for a repo failed (P11) -> critical.
 * - worktree: dirty & uncaptured or failed capture check (P9 `worktree_disposition`) -> warn
 *   (critical if >= 3); captured-and-verified worktrees are NOT anomalies. Total backlog is tracked
 *   as a daily trend (growth >= maxDailyWorktreeGrowth -> warn), never a fixed ceiling.
 */
import type { Clock } from "./clock.ts";

export type HealthSeverity = "critical" | "warn";
export type HealthCategory = "ship" | "lab" | "worktree";
export type HealthOverall = "healthy" | "degraded" | "blocked";

export interface ShipHealthInput {
	id: string;
	project: string;
	branch: string;
	state: string;
	updatedAt: string;
	detail?: string;
}

export interface LabHealthInput {
	project: string;
	ok: boolean;
	checkedAt: string;
	failures: Array<{ name: string; detail: string }>;
}

export interface WorktreeHealthInput {
	project: string;
	total: number;
	yesterdayTotal: number | null;
	/** Worktrees kept because --prune was off, whose capture passed its check (not an anomaly). */
	capturedKept: number;
	/** Worktrees whose P9 capture check failed. */
	captureFailed: number;
	/** Dirty worktrees with no verified P9 capture yet. */
	dirtyUncaptured: number;
}

export interface ProcessHealthInput {
	ships: ShipHealthInput[];
	labs: LabHealthInput[];
	worktrees: WorktreeHealthInput[];
	acknowledgedShipIds: string[];
}

export interface ProcessHealthThresholds {
	/** Daily net growth in worktree count that triggers a warn trend anomaly. */
	maxDailyWorktreeGrowth: number;
	/** Uncaptured/failed-capture worktrees at or above this count escalate from warn to critical. */
	criticalWorktreeLossRisk: number;
}

export const DEFAULT_HEALTH_THRESHOLDS: ProcessHealthThresholds = {
	maxDailyWorktreeGrowth: 10,
	criticalWorktreeLossRisk: 3,
};

export interface HealthAnomaly {
	id: string;
	severity: HealthSeverity;
	category: HealthCategory;
	project: string;
	headline: string;
	detail: string;
	actionHint: string;
	/** Present for ship anomalies so the UI can offer a P8 Acknowledge button. */
	ackId?: string;
}

export interface ProcessHealthReport {
	overall: HealthOverall;
	advisory: true;
	checkedAt: string;
	anomalies: HealthAnomaly[];
	summaryLine: string;
	backlog: Array<{ project: string; total: number; delta24h: number | null; capturedKept: number }>;
}

const SEV_ORDER: Record<HealthSeverity, number> = { critical: 0, warn: 1 };
const CAT_ORDER: Record<HealthCategory, number> = { ship: 0, lab: 1, worktree: 2 };

function isSuperseded(ticket: ShipHealthInput, all: ShipHealthInput[]): boolean {
	return all.some(
		(other) =>
			other.id !== ticket.id &&
			other.project === ticket.project &&
			other.branch === ticket.branch &&
			other.updatedAt > ticket.updatedAt,
	);
}

export function evaluateProcessHealth(
	input: ProcessHealthInput,
	clock: Clock,
	thresholds: ProcessHealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
): ProcessHealthReport {
	const checkedAt = new Date(clock.now()).toISOString();
	const acks = new Set(input.acknowledgedShipIds);
	const anomalies: HealthAnomaly[] = [];

	for (const s of input.ships) {
		if (s.state !== "rejected") continue;
		if (acks.has(s.id) || isSuperseded(s, input.ships)) continue;
		anomalies.push({
			id: `ship:${s.project}:${s.id}`,
			severity: "critical",
			category: "ship",
			project: s.project,
			headline: `${s.id} rejected on ${s.branch}`.slice(0, 90),
			detail: s.detail ?? `Ticket ${s.id} (${s.project}) is rejected and not yet superseded.`,
			actionHint: `Inspect ${s.id} failure, push fix, or acknowledge in Cockpit`,
			ackId: s.id,
		});
	}

	for (const l of input.labs) {
		if (l.ok) continue;
		const names = l.failures.map((f) => f.name).join(", ") || "preflight";
		anomalies.push({
			id: `lab:${l.project}`,
			severity: "critical",
			category: "lab",
			project: l.project,
			headline: `${l.project} lab preflight failed (${names})`.slice(0, 90),
			detail: l.failures.map((f) => `${f.name}: ${f.detail}`).join("; ") || "Lab preflight failed.",
			actionHint: `Run: node src/swarms/lab-check.ts labs/${l.project}.json --record`,
		});
	}

	const backlog: ProcessHealthReport["backlog"] = [];
	for (const w of input.worktrees) {
		const delta24h = w.yesterdayTotal === null ? null : w.total - w.yesterdayTotal;
		backlog.push({ project: w.project, total: w.total, delta24h, capturedKept: w.capturedKept });

		const atRisk = w.captureFailed + w.dirtyUncaptured;
		if (atRisk > 0) {
			const severity: HealthSeverity = atRisk >= thresholds.criticalWorktreeLossRisk ? "critical" : "warn";
			anomalies.push({
				id: `worktree:risk:${w.project}`,
				severity,
				category: "worktree",
				project: w.project,
				headline: `${w.project}: ${atRisk} worktree(s) with uncaptured or failed-capture diff`.slice(0, 90),
				detail: `${w.captureFailed} failed capture check, ${w.dirtyUncaptured} dirty uncaptured (${w.capturedKept} safely captured).`,
				actionHint: `Run sweep on ${w.project} to capture uncommitted diffs before pruning`,
			});
		}

		if (delta24h !== null && delta24h >= thresholds.maxDailyWorktreeGrowth) {
			anomalies.push({
				id: `worktree:trend:${w.project}`,
				severity: "warn",
				category: "worktree",
				project: w.project,
				headline: `${w.project}: worktrees grew +${delta24h} in 24h (total ${w.total})`.slice(0, 90),
				detail: `Worktree count rose from ${w.yesterdayTotal} to ${w.total}.`,
				actionHint: `Run sweep --prune on ${w.project} once captures are verified`,
			});
		}
	}

	anomalies.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || CAT_ORDER[a.category] - CAT_ORDER[b.category]);

	const criticals = anomalies.filter((a) => a.severity === "critical").length;
	const warns = anomalies.filter((a) => a.severity === "warn").length;
	const overall: HealthOverall = criticals > 0 ? "blocked" : warns > 0 ? "degraded" : "healthy";
	const summaryLine =
		overall === "healthy"
			? "Process health: healthy (0 anomalies)"
			: `Process health: ${overall} (${criticals} critical, ${warns} warn) — ${anomalies[0]!.headline}`;

	return { overall, advisory: true, checkedAt, anomalies, summaryLine, backlog };
}
```

**Step 4: Run tests (including core-purity)**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/core/process-health.test.ts test/core-purity.test.ts`
Expected: PASS (all tests green, `src/core/process-health.ts` passes core purity).

**Step 5: Commit**

```bash
git add src/core/process-health.ts test/core/process-health.test.ts
git -c commit.gpgsign=false commit --no-gpg-sign -m "feat(p13): pure process-health classifier with injected Clock"
```

---

## Task 3: Outbound Adapter `src/adapters/health/process-health.ts` + Real-State False-Green Acceptance Fixture

**Files:**
- Create: `src/adapters/health/process-health.ts`
- Test: `test/adapters/health/process-health.test.ts`

**Design details:**
- Reads latest `lab_preflight` trace event per project from `runs/*/trace.jsonl` (zero subprocesses spawned!).
- Reads latest `worktree_disposition` events per project from `runs/*/trace.jsonl` to count `capturedKept` and `captureFailed` (a `worktree_disposition` with `action === "kept"` and `reason` mentioning `capture` or `patch` or `failed` counts as `captureFailed`; `reason === "removal not requested (--prune)"` counts as `capturedKept`).
- Reads `runs/health-acks.jsonl` (`{ id, by, ts }`) for P8 founder acknowledgements, and exports `appendHealthAck(runsDir, id, by, clock)`.
- Accepts injectable `readShips`, `readWorktreeCounts`, and `clock` so unit/acceptance tests never touch host git or live TTech queues.

**Step 1: Write the failing adapter + real-state false-green acceptance test**

Create `test/adapters/health/process-health.test.ts`:
```ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	appendHealthAck,
	collectProcessHealth,
	readLatestLabPreflights,
	readWorktreeDispositions,
} from "../../../src/adapters/health/process-health.ts";
import type { Clock } from "../../../src/core/clock.ts";

const fixedClock = (iso: string): Clock => ({ now: () => Date.parse(iso), every: () => () => {} });

describe("process-health adapter", () => {
	it("reads latest lab_preflight per project from runs/*/trace.jsonl without spawning commands", () => {
		const dir = mkdtempSync(join(tmpdir(), "ph-lab-"));
		try {
			mkdirSync(join(dir, "2026-12-15T08-00-00-build-solo-aaa"));
			writeFileSync(
				join(dir, "2026-12-15T08-00-00-build-solo-aaa", "trace.jsonl"),
				`${JSON.stringify({ t: 1000, kind: "lab_preflight", project: "jobfind", ok: false, failures: [{ name: "pytest", detail: "ENOENT" }] })}\n`,
			);
			mkdirSync(join(dir, "2026-12-15T09-00-00-lab-check-bbb"));
			writeFileSync(
				join(dir, "2026-12-15T09-00-00-lab-check-bbb", "trace.jsonl"),
				`${JSON.stringify({ t: 2000, kind: "lab_preflight", project: "jobfind", ok: true, failures: [] })}\n`,
			);
			const labs = readLatestLabPreflights(dir);
			assert.equal(labs.length, 1);
			assert.equal(labs[0]!.project, "jobfind");
			assert.equal(labs[0]!.ok, true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("false-green acceptance fixture (2026-12-15 real state): flags SHIP-0046, ignores 97 captured kept worktrees, clears after SHIP-0047 or ack", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ph-real-"));
		try {
			// Fixture modeled on runs/2026-12-15T08-33-16-sweep-34ff66 (97 kept worktrees) + jobfind lab green
			const sweepDir = join(dir, "2026-12-15T08-33-16-sweep-34ff66");
			mkdirSync(sweepDir);
			const lines: string[] = [];
			for (let i = 0; i < 97; i++) {
				lines.push(
					JSON.stringify({
						t: 1797323596776 + i,
						kind: "worktree_disposition",
						path: `/home/esp/projects/harness/runs/ttech/wt/task-${i}`,
						branch: `swarm/task-${i}`,
						action: "kept",
						reason: "removal not requested (--prune)",
						patchFiles: 0,
					}),
				);
			}
			writeFileSync(join(sweepDir, "trace.jsonl"), `${lines.join("\n")}\n`);
			const labDir = join(dir, "2026-12-15T09-00-00-lab-check-ccc");
			mkdirSync(labDir);
			writeFileSync(
				join(labDir, "trace.jsonl"),
				`${JSON.stringify({ t: 1797324000000, kind: "lab_preflight", project: "jobfind", ok: true, failures: [] })}\n`,
			);

			const clock = fixedClock("2026-12-15T09:45:00.000Z");
			const before = await collectProcessHealth({
				runsDir: dir,
				clock,
				readShips: async () => [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/integration-testability-palette-2026-12-14",
						state: "rejected",
						updatedAt: "2026-12-15T08:15:00.000Z",
						detail: "e2e_playwright failed: scrollable-region-focusable",
					},
				],
				readWorktreeCounts: () => [{ project: "ttech", total: 202, yesterdayTotal: 200, dirtyUncaptured: 0 }],
			});
			assert.equal(before.overall, "blocked");
			assert.equal(before.anomalies.length, 1);
			assert.match(before.anomalies[0]!.headline, /SHIP-0046/);
			assert.equal(before.backlog[0]!.capturedKept, 97);

			// P8 acknowledge clears SHIP-0046
			appendHealthAck(dir, "SHIP-0046", "jake", clock);
			const afterAck = await collectProcessHealth({
				runsDir: dir,
				clock,
				readShips: async () => [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/integration-testability-palette-2026-12-14",
						state: "rejected",
						updatedAt: "2026-12-15T08:15:00.000Z",
					},
				],
				readWorktreeCounts: () => [{ project: "ttech", total: 202, yesterdayTotal: 200, dirtyUncaptured: 0 }],
			});
			assert.equal(afterAck.overall, "healthy");
			assert.equal(readWorktreeDispositions(dir).get("ttech")?.capturedKept, 97);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
```

**Step 2: Run test to verify it fails**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/health/process-health.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

**Step 3: Implement `src/adapters/health/process-health.ts`**

Create `src/adapters/health/process-health.ts`:
```ts
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Clock, systemClock } from "../../core/clock.ts";
import {
	evaluateProcessHealth,
	type LabHealthInput,
	type ProcessHealthReport,
	type ShipHealthInput,
	type WorktreeHealthInput,
} from "../../core/process-health.ts";
import { TTechShipAdapter } from "../ship/ttech-ship.ts";

export interface WorktreeCountInput {
	project: string;
	total: number;
	yesterdayTotal: number | null;
	dirtyUncaptured: number;
}

export interface ProcessHealthCollectorDeps {
	runsDir: string;
	clock?: Clock;
	readShips?: () => Promise<ShipHealthInput[]>;
	readWorktreeCounts?: () => WorktreeCountInput[];
}

function iterTraceEvents(runsDir: string): Array<Record<string, unknown>> {
	if (!existsSync(runsDir)) return [];
	const out: Array<Record<string, unknown>> = [];
	const entries = readdirSync(runsDir, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort();
	for (const name of entries) {
		const tracePath = join(runsDir, name, "trace.jsonl");
		if (!existsSync(tracePath)) continue;
		const lines = readFileSync(tracePath, "utf8").split("\n");
		for (const line of lines) {
			if (!line.trim()) continue;
			try {
				out.push(JSON.parse(line) as Record<string, unknown>);
			} catch {
				// ignore malformed tail line
			}
		}
	}
	return out;
}

export function readLatestLabPreflights(runsDir: string): LabHealthInput[] {
	const latest = new Map<string, { t: number; entry: LabHealthInput }>();
	for (const ev of iterTraceEvents(runsDir)) {
		if (ev.kind !== "lab_preflight" || typeof ev.project !== "string") continue;
		const t = typeof ev.t === "number" ? ev.t : 0;
		const prev = latest.get(ev.project);
		if (prev && prev.t > t) continue;
		const failures = Array.isArray(ev.failures)
			? ev.failures.map((f: Record<string, unknown>) => ({
					name: String(f.name ?? "?"),
					detail: String(f.detail ?? ""),
				}))
			: [];
		latest.set(ev.project, {
			t,
			entry: {
				project: ev.project,
				ok: Boolean(ev.ok),
				checkedAt: t > 0 ? new Date(t).toISOString() : "",
				failures,
			},
		});
	}
	return [...latest.values()].map((v) => v.entry);
}

function projectFromWorktreePath(p: string): string {
	const lower = p.toLowerCase();
	if (lower.includes("/ttech/")) return "ttech";
	if (lower.includes("/jobfind/")) return "jobfind";
	if (lower.includes("/house/")) return "house";
	return "harness";
}

export function readWorktreeDispositions(
	runsDir: string,
): Map<string, { capturedKept: number; captureFailed: number }> {
	const byPath = new Map<string, { project: string; action: string; reason: string }>();
	for (const ev of iterTraceEvents(runsDir)) {
		if (ev.kind !== "worktree_disposition" || typeof ev.path !== "string") continue;
		byPath.set(ev.path, {
			project: projectFromWorktreePath(ev.path),
			action: String(ev.action ?? ""),
			reason: String(ev.reason ?? ""),
		});
	}
	const summary = new Map<string, { capturedKept: number; captureFailed: number }>();
	for (const d of byPath.values()) {
		if (d.action !== "kept") continue;
		const cur = summary.get(d.project) ?? { capturedKept: 0, captureFailed: 0 };
		if (/not requested|--prune/i.test(d.reason)) cur.capturedKept += 1;
		else cur.captureFailed += 1;
		summary.set(d.project, cur);
	}
	return summary;
}

export function readHealthAcks(runsDir: string): string[] {
	const p = join(runsDir, "health-acks.jsonl");
	if (!existsSync(p)) return [];
	const ids: string[] = [];
	for (const line of readFileSync(p, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as { id?: unknown };
			if (typeof row.id === "string" && row.id) ids.push(row.id);
		} catch {
			// ignore malformed line
		}
	}
	return ids;
}

export function appendHealthAck(runsDir: string, id: string, by: string, clock: Clock = systemClock): void {
	if (!id.trim()) throw new Error("ack id is required");
	mkdirSync(runsDir, { recursive: true });
	const row = { id: id.trim(), by: by.trim() || "founder", ts: new Date(clock.now()).toISOString() };
	appendFileSync(join(runsDir, "health-acks.jsonl"), `${JSON.stringify(row)}\n`, "utf8");
}

async function defaultReadShips(): Promise<ShipHealthInput[]> {
	const repoRoot = process.env.TTECH_REPO_ROOT ?? join(homedir(), "dev", "TTech-project");
	if (!existsSync(repoRoot)) return [];
	try {
		const adapter = new TTechShipAdapter({ repoRoot });
		const tickets = await adapter.list();
		return tickets.map((t) => ({
			id: t.id,
			project: t.project,
			branch: t.branch,
			state: t.state,
			updatedAt: t.updatedAt ?? "",
			detail: t.detail,
		}));
	} catch {
		return [];
	}
}

export async function collectProcessHealth(deps: ProcessHealthCollectorDeps): Promise<ProcessHealthReport> {
	const clock = deps.clock ?? systemClock;
	const [ships, labs, dispositions, acks] = await Promise.all([
		(deps.readShips ?? defaultReadShips)(),
		Promise.resolve(readLatestLabPreflights(deps.runsDir)),
		Promise.resolve(readWorktreeDispositions(deps.runsDir)),
		Promise.resolve(readHealthAcks(deps.runsDir)),
	]);

	const rawCounts = deps.readWorktreeCounts ? deps.readWorktreeCounts() : [];
	const seenProjects = new Set(rawCounts.map((c) => c.project));
	const worktrees: WorktreeHealthInput[] = rawCounts.map((c) => {
		const d = dispositions.get(c.project) ?? { capturedKept: 0, captureFailed: 0 };
		return { ...c, ...d };
	});
	for (const [project, d] of dispositions.entries()) {
		if (seenProjects.has(project)) continue;
		worktrees.push({ project, total: d.capturedKept + d.captureFailed, yesterdayTotal: null, dirtyUncaptured: 0, ...d });
	}

	return evaluateProcessHealth({ ships, labs, worktrees, acknowledgedShipIds: acks }, clock);
}
```

**Step 4: Run tests**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/health/process-health.test.ts`
Expected: PASS (2/2).

**Step 5: Commit**

```bash
git add src/adapters/health/process-health.ts test/adapters/health/process-health.test.ts
git -c commit.gpgsign=false commit --no-gpg-sign -m "feat(p13): process-health adapter reading trace events and real-state acceptance test"
```

---

## Task 4: Wire `GET /api/health`, `POST /api/health/ack`, and Cockpit Top-Bar Pill + Fixed Popover in `src/swarms/ui.ts`

**Files:**
- Modify: `src/swarms/ui.ts:50-65` (import `collectProcessHealth`, `appendHealthAck`, `ProcessHealthReport`)
- Modify: `src/swarms/ui.ts:810-860` (extend `UiOptions` with `readHealth?: () => Promise<ProcessHealthReport>`, add `GET /api/health` and `POST /api/health/ack`)
- Modify: `src/swarms/ui.ts:890-906` (CSS for `#health-pill` and `position: fixed` `#health-pop` so `layoutViolations()` stays 0)
- Modify: `src/swarms/ui.ts:1004-1009` (add `<button id="health-pill" data-act="health">Health</button>` in `<header>`, and `<div id="health-pop" hidden role="dialog" aria-label="Process health"></div>` outside `<header>`)
- Modify: `src/swarms/ui.ts:1052-1065` & `1320-1325` (`fetchHealth()`, `renderHealth()`, popover toggle & P8 Ack button)
- Test: `test/swarms/ui-process-health.test.ts`

**Step 1: Write the failing test**

Create `test/swarms/ui-process-health.test.ts`:
```ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { startUi } from "../../src/swarms/ui.ts";

describe("UI /api/health & top bar", () => {
	it("serves GET /api/health, accepts POST /api/health/ack, and renders health pill in HTML", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ui-health-"));
		const { url, server } = await startUi(dir, 0, {
			readHealth: async () => ({
				overall: "blocked",
				advisory: true,
				checkedAt: "2026-12-15T09:50:00.000Z",
				anomalies: [
					{
						id: "ship:ttech:SHIP-0046",
						severity: "critical",
						category: "ship",
						project: "ttech",
						headline: "SHIP-0046 rejected on feat/palette",
						detail: "e2e failed",
						actionHint: "Ack or supersede",
						ackId: "SHIP-0046",
					},
				],
				summaryLine: "Process health: blocked (1 critical, 0 warn) — SHIP-0046 rejected on feat/palette",
				backlog: [],
			}),
		});
		try {
			const res = await fetch(`${url}api/health`);
			assert.equal(res.status, 200);
			const body = (await res.json()) as { overall: string; anomalies: unknown[] };
			assert.equal(body.overall, "blocked");
			assert.equal(body.anomalies.length, 1);

			const ack = await fetch(`${url}api/health/ack`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: "SHIP-0046", by: "jake" }),
			});
			assert.equal(ack.status, 200);

			const html = await (await fetch(url)).text();
			assert.match(html, /id="health-pill"/);
			assert.match(html, /id="health-pop"/);
		} finally {
			server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
```

**Step 2: Run test to verify it fails**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/swarms/ui-process-health.test.ts`
Expected: FAIL (`GET /api/health` returns 404).

**Step 3: Apply the minimal edits to `src/swarms/ui.ts`**

- In `UiOptions` (`src/swarms/ui.ts:810-813`), add `readHealth?: () => Promise<ProcessHealthReport>;`.
- In `handle()` (`src/swarms/ui.ts:830-857`), add:
  - `if (req.method === "GET" && url.pathname === "/api/health") return sendJson(res, 200, await (options.readHealth ? options.readHealth() : collectProcessHealth({ runsDir })));`
  - Add `"/api/health/ack"` to the `POST` list; in `handlePost()`, call `appendHealthAck(runsDir, String(body.id ?? ""), String(body.by ?? "founder"))` and return `{ ok: true }`.
- In `<style>` (`src/swarms/ui.ts:891-896`), style `#health-pill` (`border-radius:999px;padding:3px 10px;white-space:nowrap`) with `.healthy` (`var(--ok)`), `.degraded` (`var(--wall)`), `.blocked` (`var(--risk)`), and `#health-pop` (`position:fixed;top:56px;right:16px;width:min(420px,92vw);max-height:70vh;overflow-y:auto;background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;box-shadow:0 10px 28px rgba(15,23,42,.18);z-index:15`) — `position: fixed` keeps it outside `layoutViolations()` in-flow checks.
- In `<header>` (`src/swarms/ui.ts:1006`), place `<button id="health-pill" class="healthy" data-act="health">Healthy</button>` right beside `#pulse`, and `<div id="health-pop" hidden role="dialog" aria-label="Process health"></div>` right after `#backdrop`.
- In `<script>`, add `fetchHealth()` (called on boot & in the 5s refresh loop), `renderHealth()` (updates pill text/class + renders anomalies sorted critical-first with project, headline, actionHint, and an `Ack` button for `ackId`), and handle `data-act="health"` (toggle `#health-pop`) and `data-act="health-ack"` (`POST /api/health/ack` then `fetchHealth()`).

**Step 4: Run tests**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/swarms/ui-process-health.test.ts test/swarms/ui-notice-board.test.ts`
Expected: PASS (all UI tests including `<script>` syntax validation pass).

**Step 5: Commit**

```bash
git add src/swarms/ui.ts test/swarms/ui-process-health.test.ts
git -c commit.gpgsign=false commit --no-gpg-sign -m "feat(p13): add /api/health, /api/health/ack, and Cockpit top-bar health pill"
```

---

## Task 5: Prepend Process Health to `swarm_pulse` in `src/adapters/mcp/server.ts`

**Files:**
- Modify: `src/adapters/mcp/server.ts:54-69` (add optional `readHealth?: () => Promise<ProcessHealthReport>` to `McpDeps`)
- Modify: `src/adapters/mcp/server.ts:313-325` (`renderPulse` becomes async or accepts `health?: ProcessHealthReport`, prepending `summaryLine` + any `critical`/`warn` anomaly lines before `live scouts:`)
- Modify: `src/adapters/mcp/server.ts:349` (pass `deps.readHealth ? await deps.readHealth() : undefined` to `renderPulse`)
- Modify: `src/adapters/mcp/server.ts` default stdio `createDeps` (wire `readHealth: () => collectProcessHealth({ runsDir })`)
- Test: `test/adapters/mcp/server.test.ts`

**Step 1: Write the failing test in `test/adapters/mcp/server.test.ts`**

Add a test asserting that when `deps.readHealth` returns a `blocked` report with `SHIP-0046`, `swarm_pulse` starts with `Process health: blocked` and lists `[CRITICAL] ttech: SHIP-0046 rejected` before `live scouts:`.

**Step 2: Run test to verify it fails**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/mcp/server.test.ts`
Expected: FAIL (`swarm_pulse` output starts with `live scouts:` instead of `Process health:`).

**Step 3: Implement the minimal edit in `src/adapters/mcp/server.ts`**

```ts
export function renderPulse(deps: McpDeps, graph: TerritoryGraph, health?: ProcessHealthReport): string {
	const scouts = liveScouts(deps.readQueue());
	const mail = deps.readInbox().length;
	const names =
		scouts.length === 0 ? "none" : scouts.map((s) => s.worker + (s.activity ? " " + s.activity : "")).join(", ");
	const head: string[] = [];
	if (health) {
		head.push(health.summaryLine);
		for (const a of health.anomalies) {
			head.push(`- [${a.severity.toUpperCase()}] ${a.project}/${a.category}: ${a.headline} -> ${a.actionHint}`);
		}
	}
	return [
		...head,
		"live scouts: " + names,
		"on the map: " + graph.scouts.length + " live scout(s)",
		"inbox rows: " + mail,
		"pace: " + renderPace(deps.readPace()).split("\n")[0],
	].join("\n");
}
```

**Step 4: Run test**

Run: `GIT_CONFIG_GLOBAL=/dev/null node --test test/adapters/mcp/server.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/adapters/mcp/server.ts test/adapters/mcp/server.test.ts
git -c commit.gpgsign=false commit --no-gpg-sign -m "feat(p13): prepend process health anomalies to swarm_pulse MCP output"
```

---

## Task 6: Full Verification Gate, `agent-browser` Visual Gate & Principle Status Update

**Files:**
- Modify: `docs/harness-design-principles.md` (tag P13 as `[ENFORCED: test/core/process-health.test.ts, test/adapters/health/process-health.test.ts, test/swarms/ui-process-health.test.ts]` and note `labs/{ttech,harness,house}.json` under P11)

**Step 1: Run full harness check**

Run: `GIT_CONFIG_GLOBAL=/dev/null npm run format && npm run typecheck && GIT_CONFIG_GLOBAL=/dev/null npm run check`
Expected: 0 Biome diffs, 0 TypeScript errors, 100% `node:test` passing.

**Step 2: Run live sandboxed preflight across all 4 repos**

Run: `node src/swarms/lab-check.ts --all --record`
Expected: Exit 0, all 4 repos (`harness`, `house`, `jobfind`, `ttech`) report `ok: true`.

**Step 3: Visual Gate (`agent-browser` at `1440×900` and `1024×768`)**

Start UI on ephemeral port `4712`, inspect all 3 tabs + open the `#health-pill` popover at `1440×900` and `1024×768` via `npx -y agent-browser`:
- Assert `document.documentElement.scrollWidth <= document.documentElement.clientWidth` at both viewports.
- Assert `document.documentElement.getAttribute("data-layout") === "ok"` (0 `layoutViolations()`).
- Visually inspect the captured PNGs before merging.

**Step 4: Update `docs/harness-design-principles.md` and commit**

```bash
git add docs/harness-design-principles.md
git -c commit.gpgsign=false commit --no-gpg-sign -m "docs(p11,p13): mark P13 enforced and list all 4 lab contracts"
```

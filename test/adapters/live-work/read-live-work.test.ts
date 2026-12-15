import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readLiveWork, readRunInputs } from "../../../src/adapters/live-work/read-live-work.ts";

const NOW = Date.parse("2026-12-15T20:00:00.000Z");
const MIN = 60_000;

function writeRun(runsDir: string, runId: string, events: object[], outcome?: object): void {
	mkdirSync(join(runsDir, runId), { recursive: true });
	writeFileSync(join(runsDir, runId, "trace.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
	if (outcome) writeFileSync(join(runsDir, runId, "outcome.json"), JSON.stringify(outcome));
}

function withDir(fn: (dir: string) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "live-work-"));
	try {
		fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("live-work adapter", () => {
	it("reads a run's start, last event, title, budget, deadline and suspend time from its trace", () => {
		withDir((dir) => {
			const t0 = NOW - 240 * MIN;
			writeRun(dir, "2026-12-15T16-00-00-build-solo-abc", [
				{ t: t0, kind: "task_created", id: "B1", title: "Fix consent" },
				{ t: t0 + 1000, kind: "swarm_start", budgetUsd: 3, deadlineMs: 45 * MIN },
				{ t: t0 + 200 * MIN, kind: "clock_jump", jumpedMs: 180 * MIN, creditedMs: 1000 },
				{ t: NOW - MIN, kind: "tool" },
			]);
			const [r] = readRunInputs(dir, NOW);
			assert.equal(r?.runId, "2026-12-15T16-00-00-build-solo-abc");
			assert.equal(r?.startedMs, t0);
			assert.equal(r?.lastEventMs, NOW - MIN);
			assert.equal(r?.finished, false);
			assert.equal(r?.title, "Fix consent");
			assert.equal(r?.budgetUsd, 3);
			assert.equal(r?.deadlineMs, 45 * MIN);
			assert.equal(r?.lostToSuspendMs, 180 * MIN - 1000);
		});
	});

	it("skips run directories named for more than a day ago without reading them, and torn trace lines", () => {
		withDir((dir) => {
			writeRun(dir, "2026-12-13T10-00-00-explore", [{ t: NOW - MIN, kind: "tool" }]);
			mkdirSync(join(dir, "wt"));
			mkdirSync(join(dir, "2026-12-15T19-00-00-build-solo-d"));
			writeFileSync(
				join(dir, "2026-12-15T19-00-00-build-solo-d", "trace.jsonl"),
				JSON.stringify({ t: NOW - 60 * MIN, kind: "task_created", title: "T" }) + '\n{"t":',
			);
			const runs = readRunInputs(dir, NOW);
			assert.deepEqual(
				runs.map((r) => r.runId),
				["2026-12-15T19-00-00-build-solo-d"],
			);
			assert.equal(runs[0]?.lastEventMs, NOW - 60 * MIN);
		});
	});

	it("counts a run as finished on swarm_end or sweep_end, and an old sweep with neither once it is quiet", () => {
		withDir((dir) => {
			writeRun(dir, "2026-12-15T19-00-00-build-solo-e", [
				{ t: NOW - 50 * MIN, kind: "task_created" },
				{ t: NOW - 40 * MIN, kind: "swarm_end" },
			]);
			writeRun(dir, "2026-12-15T19-01-00-sweep-s", [
				{ t: NOW - 50 * MIN, kind: "worktree_disposition" },
				{ t: NOW - 50 * MIN, kind: "sweep_end" },
			]);
			writeRun(dir, "2026-12-15T13-00-00-sweep-legacy", [{ t: NOW - 400 * MIN, kind: "worktree_disposition" }]);
			writeRun(dir, "2026-12-15T19-59-00-sweep-now", [{ t: NOW - 0.5 * MIN, kind: "worktree_disposition" }]);
			writeRun(dir, "2026-12-15T13-00-00-build-swarm-dead", [{ t: NOW - 400 * MIN, kind: "tool" }]);
			assert.deepEqual(
				readRunInputs(dir, NOW).map((r) => [r.runId, r.finished]),
				[
					["2026-12-15T13-00-00-build-swarm-dead", false],
					["2026-12-15T13-00-00-sweep-legacy", true],
					["2026-12-15T19-00-00-build-solo-e", true],
					["2026-12-15T19-01-00-sweep-s", true],
					["2026-12-15T19-59-00-sweep-now", false],
				],
			);
		});
	});

	it("joins the engine's queue state with runs/ into one live picture", () => {
		withDir((dir) => {
			const runsDir = join(dir, "runs");
			mkdirSync(runsDir);
			const started = NOW - 30 * MIN;
			writeRun(runsDir, "2026-12-15T19-30-01-build-solo-r", [
				{ t: started + 900, kind: "task_created", title: "Fix CTA" },
				{ t: NOW - 2 * MIN, kind: "tool" },
			]);
			writeRun(runsDir, "2026-12-15T19-00-00-build-solo-done", [{ t: NOW - 60 * MIN, kind: "x" }], {
				reason: "done",
			});
			const stateFile = join(dir, "queue-state.json");
			writeFileSync(
				stateFile,
				JSON.stringify({
					paused: false,
					maxConcurrent: 3,
					dailyCapEur: 50,
					pid: 100,
					heartbeatAt: new Date(NOW - 5_000).toISOString(),
					todaySpendUsd: 9.66,
					items: {
						"tt-fix-cta": { status: "running", startedAt: new Date(started).toISOString(), pid: 200 },
						"tt-old": { status: "done", startedAt: new Date(started).toISOString(), pid: 201 },
					},
				}),
			);
			const live = readLiveWork({
				runsDir,
				engineStateFile: stateFile,
				nowMs: NOW,
				pidAlive: (pid) => pid === 100 || pid === 200,
			});
			assert.equal(live.dispatcher.state, "running");
			assert.equal(live.dispatcher.todaySpendUsd, 9.66);
			assert.equal(live.headline, "1 running");
			assert.equal(live.inFlight[0]?.id, "tt-fix-cta");
			assert.equal(live.inFlight[0]?.title, "Fix CTA");
			assert.equal(live.inFlight[0]?.pid, 200);
		});
	});

	it("reports an absent dispatcher when the engine state file is missing or unreadable", () => {
		withDir((dir) => {
			const live = readLiveWork({ runsDir: dir, engineStateFile: join(dir, "nope.json"), nowMs: NOW });
			assert.equal(live.dispatcher.state, "absent");
			assert.equal(live.headline, "Idle");
		});
	});
});

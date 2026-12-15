import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	appendHealthAck,
	collectProcessHealth,
	defaultReadWorktreeCounts,
	readLatestLabPreflights,
	readWorktreeDispositions,
} from "../../../src/adapters/health/process-health.ts";
import type { Clock } from "../../../src/core/clock.ts";
import type { WorktreeFacts } from "../../../src/core/worktree-disposition.ts";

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
				pathExists: () => true,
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
				pathExists: () => true,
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
			assert.equal(readWorktreeDispositions(dir, () => true).get("ttech")?.capturedKept, 97);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("counts a failed capture check as at-risk and forgets a worktree later removed", () => {
		const dir = mkdtempSync(join(tmpdir(), "ph-disp-"));
		try {
			mkdirSync(join(dir, "2026-12-15T08-00-00-build-solo-aaa"));
			const ev = (path: string, action: string, reason: string) =>
				JSON.stringify({ t: 1, kind: "worktree_disposition", path, branch: null, action, reason, patchFiles: 0 });
			writeFileSync(
				join(dir, "2026-12-15T08-00-00-build-solo-aaa", "trace.jsonl"),
				`${[
					ev("/x/runs/ttech/wt/a", "kept", "capture failed its check: patch does not apply"),
					ev("/x/runs/ttech/wt/b", "kept", "removal not requested (--prune)"),
					ev("/x/runs/ttech/wt/c", "kept", "removal not requested (--prune)"),
					ev("/x/runs/ttech/wt/c", "removed", "clean; the branch holds all work"),
				].join("\n")}\n`,
			);
			assert.deepEqual(readWorktreeDispositions(dir, () => true).get("ttech"), {
				capturedKept: 1,
				captureFailed: 1,
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	describe("live worktree counts", () => {
		const facts = (path: string, dirtyFiles: string[]): WorktreeFacts => ({
			path,
			branch: "swarm/x",
			head: "abc",
			headOnBranch: true,
			dirtyFiles,
		});

		it("persists one snapshot per project per day and reports yesterday's total from >= 20h ago", () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-snap-"));
			try {
				const day1 = new Date(Date.parse("2026-12-14T09:00:00.000Z"));
				const old = new Date(Date.parse("2026-12-13T09:00:00.000Z"));
				writeFileSync(
					join(dir, "worktree-snapshots.jsonl"),
					`${JSON.stringify({ project: "harness", day: "2026-12-13", total: 5, ts: old.toISOString() })}\n`,
				);
				const deps = {
					worktreeRoots: [{ project: "harness", repoRoot: "/repo" }],
					pathExists: () => true,
					listWorktrees: () => [
						{ path: "/repo", main: true, touchedMs: 0 },
						...["a", "b", "c"].map((n) => ({ path: `/wt/${n}`, main: false, touchedMs: 0 })),
					],
					worktreeArchive: { inspect: (p: string) => facts(p, []) },
				};
				const first = defaultReadWorktreeCounts(dir, fixedClock(day1.toISOString()), deps);
				assert.deepEqual(first, [{ project: "harness", total: 3, yesterdayTotal: 5, dirtyUncaptured: 0 }]);
				// A second read the same day changes nothing on disk.
				defaultReadWorktreeCounts(dir, fixedClock("2026-12-14T17:00:00.000Z"), deps);
				const rows = readFileSync(join(dir, "worktree-snapshots.jsonl"), "utf8")
					.trim()
					.split("\n")
					.map((l) => JSON.parse(l));
				assert.equal(rows.length, 2);
				assert.deepEqual(rows[1], {
					project: "harness",
					day: "2026-12-14",
					total: 3,
					ts: "2026-12-14T09:00:00.000Z",
				});
				// 24h later the count read yesterday, not the 2026-12-13 snapshot.
				const next = defaultReadWorktreeCounts(dir, fixedClock("2026-12-15T10:00:00.000Z"), deps);
				assert.equal(next[0]!.yesterdayTotal, 3);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});

		it("counts only dirty worktrees without a verified P9 capture as dirtyUncaptured", async () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-dirty-"));
			try {
				mkdirSync(join(dir, "2026-12-15T08-00-00-sweep-aaa"));
				const ev = (path: string, action: string, reason: string) =>
					JSON.stringify({
						t: 1,
						kind: "worktree_disposition",
						path,
						branch: null,
						action,
						reason,
						patchFiles: 0,
					});
				writeFileSync(
					join(dir, "2026-12-15T08-00-00-sweep-aaa", "trace.jsonl"),
					`${[
						ev("/wt/captured", "kept", "removal not requested (--prune)"),
						ev("/wt/failed", "kept", "capture failed its check: patch does not apply"),
					].join("\n")}\n`,
				);
				const dirty: Record<string, string[]> = {
					"/wt/captured": ["src/a.ts"],
					"/wt/failed": ["src/b.ts"],
					"/wt/fresh": ["probe.mjs"],
					"/wt/clean": [],
				};
				const report = await collectProcessHealth({
					runsDir: dir,
					clock: fixedClock("2026-12-15T09:45:00.000Z"),
					readShips: async () => [],
					worktreeRoots: [{ project: "harness", repoRoot: "/repo" }],
					pathExists: () => true,
					listWorktrees: () => [
						{ path: "/repo", main: true, touchedMs: 0 },
						...Object.keys(dirty).map((path) => ({ path, main: false, touchedMs: 0 })),
					],
					worktreeArchive: { inspect: (p: string) => facts(p, dirty[p] ?? []) },
				});
				// captured: verified; failed: dirty and uncaptured; fresh: dirty, never seen by a sweep; clean: nothing at risk.
				assert.equal(report.backlog[0]!.total, 4);
				assert.equal(report.anomalies.length, 1);
				assert.match(report.anomalies[0]!.detail, /1 failed capture check, 2 dirty uncaptured/);
				assert.match(report.anomalies[0]!.headline, /3 worktree/);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});

		it("still reads yesterday's total just after midnight, when the last snapshot is minutes old", () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-midnight-"));
			try {
				writeFileSync(
					join(dir, "worktree-snapshots.jsonl"),
					`${JSON.stringify({ project: "harness", day: "2026-12-14", total: 100, ts: "2026-12-14T23:59:00.000Z" })}\n`,
				);
				const at = defaultReadWorktreeCounts(dir, fixedClock("2026-12-15T00:01:00.000Z"), {
					worktreeRoots: [{ project: "harness", repoRoot: "/repo" }],
					pathExists: () => true,
					listWorktrees: () => [{ path: "/repo", main: true, touchedMs: 0 }],
					worktreeArchive: { inspect: (p: string) => facts(p, []) },
				});
				assert.equal(at[0]!.yesterdayTotal, 100);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});

		it("picks the nearest earlier day, never a week-old row, as yesterday's total", () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-week-"));
			try {
				// 2026-12-14 (newest earlier day), 2026-12-13 (day before) and a stale 2026-12-08 row.
				writeFileSync(
					join(dir, "worktree-snapshots.jsonl"),
					`${[
						{ project: "harness", day: "2026-12-08", total: 7, ts: "2026-12-08T09:00:00.000Z" },
						{ project: "harness", day: "2026-12-13", total: 100, ts: "2026-12-13T23:59:00.000Z" },
						{ project: "harness", day: "2026-12-14", total: 15, ts: "2026-12-14T09:00:00.000Z" },
					]
						.map((r) => JSON.stringify(r))
						.join("\n")}\n`,
				);
				const deps = {
					worktreeRoots: [{ project: "harness", repoRoot: "/repo" }],
					pathExists: () => true,
					listWorktrees: () => [{ path: "/repo", main: true, touchedMs: 0 }],
					worktreeArchive: { inspect: (p: string) => facts(p, []) },
				};
				// 2026-12-15 00:01: the newest earlier day wins, not the older row that happens to be > 20h old.
				const at = defaultReadWorktreeCounts(dir, fixedClock("2026-12-15T00:01:00.000Z"), deps);
				assert.equal(at[0]!.yesterdayTotal, 15);
				// 2026-12-20: every earlier row is stale, so there is no 24h figure at all.
				const stale = defaultReadWorktreeCounts(dir, fixedClock("2026-12-20T09:00:00.000Z"), deps);
				assert.equal(stale[0]!.yesterdayTotal, null);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});

		it("takes an injected count as given instead of maxing in trace-uncaptured paths", async () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-inj-"));
			try {
				mkdirSync(join(dir, "2026-12-15T08-00-00-sweep-aaa"));
				writeFileSync(
					join(dir, "2026-12-15T08-00-00-sweep-aaa", "trace.jsonl"),
					`${JSON.stringify({ t: 1, kind: "worktree_disposition", path: "/x/house/wt/a", action: "kept", reason: "capture failed its check: patch does not apply" })}\n`,
				);
				const report = await collectProcessHealth({
					runsDir: dir,
					clock: fixedClock("2026-12-15T09:45:00.000Z"),
					readShips: async () => [],
					pathExists: () => true,
					readWorktreeCounts: () => [{ project: "house", total: 9, yesterdayTotal: 4, dirtyUncaptured: 1 }],
				});
				assert.equal(report.backlog[0]!.total, 9);
				assert.equal(report.backlog[0]!.delta24h, 5);
				assert.match(report.anomalies[0]!.detail, /1 failed capture check, 1 dirty uncaptured/);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});

		it("skips a repo root that is not on disk instead of inventing a count", () => {
			const dir = mkdtempSync(join(tmpdir(), "ph-roots-"));
			try {
				const gone = defaultReadWorktreeCounts(dir, fixedClock("2026-12-15T09:45:00.000Z"), {
					worktreeRoots: [{ project: "ttech", repoRoot: join(dir, "nope") }],
					pathExists: () => false,
					listWorktrees: () => {
						throw new Error("must not list a missing repo");
					},
				});
				assert.deepEqual(gone, []);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		});
	});

	it("ignores a kept worktree whose path no longer exists", () => {
		const dir = mkdtempSync(join(tmpdir(), "ph-gone-"));
		try {
			mkdirSync(join(dir, "2026-12-15T08-00-00-sweep-aaa"));
			writeFileSync(
				join(dir, "2026-12-15T08-00-00-sweep-aaa", "trace.jsonl"),
				`${JSON.stringify({ t: 1, kind: "worktree_disposition", path: "/nonexistent/wt/a", action: "kept", reason: "error, kept: spawnSync git ENOENT" })}\n`,
			);
			assert.equal(readWorktreeDispositions(dir).size, 0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

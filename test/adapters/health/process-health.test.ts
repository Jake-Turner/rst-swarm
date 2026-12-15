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

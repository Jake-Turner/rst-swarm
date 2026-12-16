// test/core/integration.contract.ts
/**
 * Contract every IntegrationPort meets, run against the git adapter and a fake:
 * - a worktree is created beside the repo and the repo's own checkout is untouched, twice over
 *   (a second call for the same branch reuses it instead of failing);
 * - a short sha held only on the source repo's branches is fetched and lands;
 * - a conflicting pick is aborted, reported as conflict, and the next item still lands.
 * The 'not run' rule for checks is tested through the real adapter and the pure verdict function.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IntegrationPort } from "../../src/core/integration-port.ts";
import { runIntegration } from "../../src/core/integration-run.ts";
import type { CheckRunner } from "../../src/core/integration-plan.ts";

export interface IntegrationRig {
	port: IntegrationPort;
	/** The repo the items land on, with at least branch `main`. */
	repo: string;
	/** A repo holding commits the target repo does not have, on a branch of its own. */
	source: string;
	/** Commit `files` on a new branch of the source repo; returns its full and short sha. */
	commitInSource(branch: string, files: Record<string, string>, parents?: string[]): { full: string; short: string };
	/** The target repo's HEAD and checked-out branch right now. */
	targetCheckout(): { head: string; branch: string };
	/** A file in the integration worktree, after landing. */
	readFile(worktree: string, file: string): string | undefined;
	/** The worktree's HEAD commit id. */
	head(worktree: string): string;
}

/** What a check runner is with: a log and an exit code per task name. */
export const runnerOf = (results: Record<string, { exitCode: number; log: string }>): CheckRunner => ({
	list: () => Object.keys(results),
	run: (_worktree: string, name: string) => results[name] ?? { exitCode: 1, log: `no such task: ${name}` },
});

const item = (runId: string, sha: string, lane = "a", ranAt = "2026-12-01T00:00:00Z") => ({
	runId,
	spec: `spec ${runId}`,
	sha,
	lane,
	ranAt,
});

export function integrationContract(label: string, make: (runner: CheckRunner) => IntegrationRig): void {
	test(`${label}: createWorktree leaves the repo's own HEAD and branch unchanged, twice`, () => {
		const r = make(runnerOf({}));
		const before = r.targetCheckout();
		const wt = r.port.createWorktree(r.repo, "land/many-1", "main");
		assert.notEqual(wt, r.repo);
		assert.deepEqual(r.targetCheckout(), before, "the repo's own checkout moved");
		const again = r.port.createWorktree(r.repo, "land/many-1", "main");
		assert.equal(again, wt, "a second call for the same branch reuses the worktree");
		assert.deepEqual(r.targetCheckout(), before);
	});

	test(`${label}: a conflicting pick is aborted, reported as conflict, and the next item still lands`, () => {
		const r = make(runnerOf({}));
		// The target repo's main and the source's branch change the same line differently.
		const base = r.commitInSource("swarm/a", { "shared.txt": "their base\n" });
		const clash = r.commitInSource("swarm/a", { "shared.txt": "theirs\n" }, [base.full]);
		const other = r.commitInSource("swarm/a", { "later.txt": "later\n" }, [clash.full]);
		const worktree = r.port.createWorktree(r.repo, "land/many-2", "main");
		const conflicted = r.port.pick(worktree, r.port.fetchCommit(r.repo, r.source, clash.short));
		assert.equal(conflicted.outcome, "conflicted");
		// Aborted, not half-done: the next pick starts from the worktree's own commit and lands.
		const start = r.head(worktree);
		const resumed = r.port.pick(worktree, r.port.fetchCommit(r.repo, r.source, other.short));
		assert.equal(resumed.outcome, "landed");
		assert.notEqual(start, r.head(worktree));
		assert.equal(r.readFile(worktree, "later.txt"), "later\n");
	});

	test(`${label}: a short sha present only in the source repo's branches is resolved and landed`, () => {
		const r = make(runnerOf({}));
		const c = r.commitInSource("swarm/b", { "only-here.txt": "x\n" });
		assert.equal(r.port.fetchCommit(r.repo, r.source, c.short), c.full);
		const run = runIntegration(r.port, {
			repo: r.repo,
			branch: "land/many-3",
			base: "main",
			items: [{ ...item("R1", c.short), sourceRepo: r.source }],
		});
		assert.deepEqual(run.summary, { landed: 1, conflicted: 0, missing: 0 });
		assert.equal(r.readFile(run.worktree, "only-here.txt"), "x\n");
	});
}

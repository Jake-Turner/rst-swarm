/**
 * Port: landing verified commits from other checkouts onto one integration branch, and running a
 * repo's own check list there exactly once.
 *
 * The contract (test/core/integration.contract.ts) is what lets land.ts and core tests share one
 * code path with the git adapter:
 * - createWorktree never touches the target repo's own checkout: its HEAD and branch stay put.
 * - a conflicted pick is aborted, so the worktree is never left mid-cherry-pick.
 * - a short SHA reachable only from the source repo's branches is still resolved.
 * - a failed check whose log names a missing tool or a network error is `not run`, not FAIL.
 *
 * Pure TypeScript: zero Node or adapter imports.
 */
import type { AcceptedItem, CheckResult, CheckStatus, PickOutcome } from "./integration-plan.ts";

export interface PickResult {
	/** The commit the item landed as, when it landed. */
	sha?: string;
	outcome: PickOutcome;
	/** What happened, in one line. */
	detail: string;
}

export interface IntegrationPort {
	/** Create a NEW worktree at `<repo>/../<repoName>-wt/<branchSlug>`, on a new branch from `base`. */
	createWorktree(repo: string, branch: string, base: string): string;
	/** Resolve a short or full SHA, fetching the source repo's branches when it holds the commit. */
	fetchCommit(repo: string, sourceRepo: string, shortOrFullSha: string): string;
	/** Cherry-pick with `-x`; a conflict is aborted and reported, never left half-done. */
	pick(worktree: string, sha: string): PickResult;
	/** Run the repo's full check list once in `worktree`, a log per check under `logDir`. */
	runChecks(worktree: string, logDir: string): CheckResult[];
}

/** Where a repo's integration worktree goes: beside it, in `<repoName>-wt`, by branch slug. */
export function worktreePathFor(repo: string, branchSlug: string): string {
	const trimmed = repo.replace(/\/+$/, "");
	const name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
	const parent = trimmed.slice(0, Math.max(0, trimmed.lastIndexOf("/"))) || "/";
	return `${parent}/${name}-wt/${branchSlug}`;
}

/** One check as the lander reported it. */
export interface LandCheck {
	name: string;
	status: CheckStatus;
	/** Why it is not a plain pass: the failure's tail, or why it did not run. */
	reason?: string;
}

/** What one accepted item did on the branch. `missing` means its commit could not be resolved. */
export type LandItemOutcome = "landed" | "conflicted" | "missing";

/** The facts one integration leaves behind: what the lander's report.json holds, plus the project. */
export interface LandReport {
	project: string;
	repo: string;
	branch: string;
	/** The base the branch started from; never a main branch this merges into. */
	base?: string;
	worktree?: string;
	items?: AcceptedItem[];
	outcomes: { item: AcceptedItem; outcome: LandItemOutcome; detail: string }[];
	/** Absent when checks were not run (a lander started without --checks). */
	checks?: LandCheck[];
	/** Set only when the lander died before writing a report: the last line it printed. */
	failure?: string;
}

export interface IntegrateResult {
	/** Where the lander's report was written, and what it says. */
	reportPath: string;
	report: LandReport;
}

/**
 * Integrating the accepted builds of one lane onto a branch in the project's repo, by running the
 * repo's own lander with the repo's own check list and reporting what happened.
 *
 * No tool reimplements landing: core/integration-run.ts, the worktree, the cherry-pick and the checks
 * all stay behind IntegrationPort, driven by src/swarms/land.ts --many. This port only hands that CLI
 * the accepted items it has not landed yet, and reads back the report it writes (report.json) as
 * facts a Commander can act on. Contract: test/adapters/git/land-accepted.test.ts back to the real
 * lander over a scratch repo, test/adapters/mcp/server.test.ts against the fake. Never pushes, never
 * merges to main, never ships; a conflict names its item; a check the repo never ran is 'not run'.
 */
export interface AcceptedIntegrationPort {
	/**
	 * Write `items` as the land --many file, then run the lander on `branch` in `repo` with --checks,
	 * starting from `base`. `items` are already the accepted, not yet landed ones: the port never
	 * decides what is accepted.
	 */
	integrate(input: {
		project: string;
		repo: string;
		branch: string;
		base: string;
		items: readonly AcceptedItem[];
	}): IntegrateResult;
}

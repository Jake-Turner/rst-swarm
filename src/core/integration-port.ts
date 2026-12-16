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
import type { CheckResult, PickOutcome } from "./integration-plan.ts";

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

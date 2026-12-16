/**
 * The stack adapter: cherry-picking an explore's verified tool commits onto its worktree
 * (core/toolsmith-stack.ts; plan: power-up testing, step 4).
 *
 * The two git steps a stack needs come from the existing IntegrationPort rather than a second copy of
 * cherry-pick: `fetchCommit` resolves a sha the checkout does not hold yet (a tool built in a worktree
 * is on no branch until it lands), and `pick` cherry-picks with `-x` and aborts a conflicted pick.
 * Nothing here creates worktrees or runs checks: the explore worktree already exists.
 */
import type { IntegrationPort } from "../../core/integration-port.ts";
import type { PickOne } from "../../core/toolsmith-stack.ts";

/** Where a pick gets its commits from and which repo holds them: the target and the tool's own. */
export interface StackPickOptions {
	/** The explore worktree the commits land on. */
	worktree: string;
	/** The repo a short sha is resolved in. */
	repo: string;
	/** The checkout the tools were built in, when it is another one. */
	sourceRepo?: string;
}

/** A `PickOne` backed by the git IntegrationPort. Never throws: a sha git cannot resolve is `missing`. */
export function stackPicker(port: IntegrationPort, opts: StackPickOptions): PickOne {
	return (shortOrFullSha: string) => {
		let sha: string;
		try {
			sha = port.fetchCommit(opts.repo, opts.sourceRepo ?? opts.repo, shortOrFullSha);
		} catch (err) {
			return { outcome: "missing", detail: err instanceof Error ? err.message : String(err) };
		}
		const result = port.pick(opts.worktree, sha);
		return result.outcome === "landed"
			? { outcome: "landed", sha: result.sha, detail: result.detail }
			: { outcome: result.outcome, detail: result.detail };
	};
}

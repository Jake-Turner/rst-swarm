/**
 * Port: the git steps the harness build queue takes (plan: control surface, cs23).
 *
 * Contract (test/core/build-queue-port.contract.ts): read against the real adapter and a fake —
 * - revParse resolves the current tip of a branch in the repo;
 * - merge --no-ff is all-or-nothing and reports a failure instead of throwing;
 * - merge failure text names the signer when the commit signer is unavailable;
 * - revert undoes that one merge and nothing before it;
 * - push is only ever called with the branch the queue was told to push.
 *
 * Pure TypeScript: zero Node or adapter imports.
 */

/**
 * A merge failure caused by the commit signer (no secret key, agent refused, no pinentry). It is
 * transient: the key may come back, so the queue waits and retries. Any other failure is final.
 */
export function isSignerError(detail: string): boolean {
	return SIGNER_ERRORS.some((re) => re.test(detail));
}

const SIGNER_ERRORS = [
	/if there is no secret key available/i,
	/no secret key available/i,
	/i need a passphrase/i,
	/agent refused operation/i,
	/communication with the agent failed/i,
	/gpg failed to sign the data/i,
	/failed to write commit object/i,
];

export interface MergeOutcome {
	ok: boolean;
	/** The merge's own output, head and tail: a failure says why. */
	detail: string;
}

export interface PushOutcome {
	ok: boolean;
	detail: string;
}

export interface BuildQueueGitPort {
	/** The commit a branch points at. */
	revParse(branch: string): string;
	/** `git merge --no-ff` on top of the branch's current tip, from here. Never pushes. */
	merge(sha: string, into: string, message: string): MergeOutcome;
	/** `git revert -m 1` of the merge commit `sha`, so the branch is what it was before it. */
	revert(sha: string, into: string): MergeOutcome;
	/** Push one branch. The queue only calls this for a branch the caller named explicitly. */
	push(branch: string): PushOutcome;
}

/**
 * A branch other than a main line. The queue refuses to merge into or push one: a main branch is a
 * human's to move (design: never push, merge to a main branch, or ship from a swarm).
 */
export function protectedBranch(branch: string): boolean {
	return /^(main|master|release)$/i.test(branch.trim());
}

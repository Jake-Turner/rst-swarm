/**
 * The stack an explore row may name (plan: power-up testing, "The Toolsmith", step 4; cs25b).
 *
 * A verified tool lands on an integration branch, never on main, so an explore starting from main
 * cannot use it until a human merges. An explore row may therefore name the tool commits it stands
 * on: the explore worktree is cherry-picked from main plus those commits, and the outcome records
 * them. Nothing here picks or lands: the commits come out of the ledger already verified, and the
 * adapter (adapters/git/stack.ts) is what runs git. A pick that conflicts ends the run before a
 * tester spends anything: `not run: stack conflict`, and no model is asked anything (P3, P6).
 */

/** The longest a stack line may be: a tool commit, or a handful, is what an explore stands on. */
export const MAX_STACK = 5;

/** A commit id as a ledger states it: 7 to 40 hex digits. */
const COMMIT = /^[0-9a-f]{7,40}$/i;

/**
 * The parsed stack of one explore row. `commits` is empty when the row names none, which is every
 * row written before stacks existed: an explore with no stack runs on main, as it always did.
 */
export type ParseStack = { ok: true; commits: string[] } | { ok: false; error: string };

/** Parses a row's `stack` field: absent means main; anything else must be commit shas. */
export function parseStack(raw: unknown): ParseStack {
	if (raw === undefined || raw === null) return { ok: true, commits: [] };
	if (!Array.isArray(raw)) return { ok: false, error: "stack must be a list of commit shas" };
	const commits: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== "string" || !COMMIT.test(entry.trim())) {
			return { ok: false, error: `not a commit sha: ${String(entry)}` };
		}
		const sha = entry.trim().toLowerCase();
		if (!commits.includes(sha)) commits.push(sha);
	}
	if (commits.length > MAX_STACK) return { ok: false, error: `a stack holds at most ${MAX_STACK} commits` };
	return { ok: true, commits };
}

/** The outcome of picking one explore's stack, before any tester is spawned. */
export interface StackPick {
	/** The commits the run stands on; absent when the exploration runs on main alone. */
	stack?: { commits: string[]; picked: string[] };
	/** `not run: stack conflict`, or why the stack could not be read. Absent when it is usable. */
	notRun?: string;
	/** What happened, in one line: the worktree's position, or the commit that conflicted. */
	detail: string;
}

/** What the adapter reports for one pick. */
export type PickOne = (sha: string) => { outcome: "landed" | "conflicted" | "missing"; detail: string; sha?: string };

/**
 * Cherry-picks `commits` onto the already-made worktree, in the order the row named them, and stops
 * at the first one that does not land. A conflict or a missing commit is the run's `not run: stack
 * conflict`: the row asked for a base it cannot have, so nothing about the charter's risk was tested.
 */
export function pickStack(commits: readonly string[], pick: PickOne): StackPick {
	if (commits.length === 0) return { detail: "no stack: the worktree is main" };
	const picked: string[] = [];
	for (const sha of commits) {
		const result = pick(sha);
		if (result.outcome !== "landed") {
			return {
				stack: { commits: [...commits], picked },
				notRun: "not run: stack conflict",
				detail: `${result.outcome === "conflicted" ? "conflict" : "missing"} picking ${sha.slice(0, 12)}: ${result.detail}`,
			};
		}
		picked.push(sha);
	}
	return {
		stack: { commits: [...commits], picked },
		detail: `stacked ${picked.length} tool commit${picked.length === 1 ? "" : "s"} onto the explore worktree`,
	};
}

/** The ref an explore worktree starts from: main, or the last commit the stack picked. */
export function stackBase(mainRef: string, pick: StackPick): string {
	const picked = pick.stack?.picked ?? [];
	return picked.length > 0 ? picked[picked.length - 1]! : mainRef;
}

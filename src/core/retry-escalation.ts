/**
 * Retries escalate on progress, not by default (cs26a; docs/plans/2026-12-16-power-up-testing.md §b).
 * 8 of 201 runs ended on their budget and none verified: they were thrashing, not starved. So a retry
 * gets a stronger model or twice the budget only when the failed attempt moved something; an attempt
 * that made no progress has its spec split instead, and no retry is spent on it.
 */

/** What a failed attempt left behind, as its verifier measured it. */
export interface AttemptProgress {
	/** Commits the attempt landed on its own branch. */
	commits: number;
	/** Tests passing at its end, and at its start. */
	testsPassing: number;
	testsPassingAtStart: number;
}

export interface EscalationLadder {
	/** Model ids in ascending capability; the first is the one the attempt ran on. */
	models: string[];
	/** What the attempt could spend, in dollars. */
	budgetUsd: number;
	/** The most any single retry may be given, in dollars. */
	maxBudgetUsd: number;
	/** No further retries after this many (a first retry is 1). */
	maxRetries: number;
}

export type Escalation =
	| { verdict: "escalate"; why: string; model: string; budgetUsd: number; capped: boolean }
	| { verdict: "split-the-spec"; why: string };

/** A commit landed, or more tests pass than at its start. */
export function madeProgress(p: AttemptProgress): boolean {
	return p.commits > 0 || p.testsPassing > p.testsPassingAtStart;
}

/**
 * The next attempt after a failed one on `ladder.models[0]`. Progress: the next model up (never past the
 * end of the ladder) or twice the budget, both capped and both clamped to no more than twice the last
 * budget. No progress: "split the spec", which costs nothing.
 */
export function decideEscalation(p: AttemptProgress, ladder: EscalationLadder, retriesSoFar = 0): Escalation {
	if (!madeProgress(p)) {
		return {
			verdict: "split-the-spec",
			why: `no progress (${p.commits} commits, ${p.testsPassing} tests passing, ${p.testsPassingAtStart} at the start): split the spec rather than retry`,
		};
	}
	const model = ladder.models[1] ?? ladder.models[0];
	if (model === undefined) throw new Error("escalation ladder names no model");
	const wanted = Math.round(ladder.budgetUsd * 2 * 100) / 100;
	const cap = Math.min(ladder.maxBudgetUsd, ladder.budgetUsd * 2);
	const budgetUsd = Math.min(wanted, cap);
	const capped = retriesSoFar >= ladder.maxRetries;
	return {
		verdict: "escalate",
		why: capped
			? `progress, but ${retriesSoFar} retries already spent (cap ${ladder.maxRetries}): last retry`
			: "progress: the next model up and twice the budget",
		model,
		budgetUsd,
		capped,
	};
}

/**
 * The reviewer's two acts on a queue (design P8: a human judges, the harness only records).
 *
 * review_queue hands a Commander the lanes a pending item sits in (core/review-lanes.ts); review_decide
 * turns one decision into the single verdict row the UI and the engine already read. The decision is
 * made here, not in the adapter, for the same reasons core/queue-work.ts makes the queueing decision:
 * an unknown item is not a typo to accept, an item already judged is not judged again, and a verdict
 * without a name is not a verdict. Pure: no fs, http or process code.
 */
import type { ReviewItem } from "./review-queue.ts";

/** A reviewer's verdict on one queue item. */
export type ReviewVerdict = "accept" | "reject";

/** The verdict the Vault row records; core/review-queue.ts's Decision.verdict reads it. */
export const verdictOf = (verdict: ReviewVerdict) => (verdict === "accept" ? "accepted" : "rejected");

/** Why a decision cannot be made: no reviewer, a name too long to be one, no verdict, nothing named, an id the queue does not hold, an item already judged. */
export type ReviewDecideRefusal =
	| "no-reviewer"
	| "bad-reviewer"
	| "bad-verdict"
	| "no-items"
	| "unknown-item"
	| "already-judged";

/** The longest reviewer name a row may carry; anything longer is a paste, not a person. */
export const MAX_REVIEWER_LENGTH = 80;

/** The ids a Commander judged, in the order given, each once, blanks dropped. */
export function reviewIdsOf(ids: unknown): string[] {
	const list = typeof ids === "string" ? ids.split(",") : Array.isArray(ids) ? ids : [];
	const out: string[] = [];
	for (const raw of list) {
		const id = typeof raw === "string" ? raw.trim() : "";
		if (id !== "" && !out.includes(id)) out.push(id);
	}
	return out;
}

/** One row per judged item, in the order asked, each carrying who judged it and when. */
export function planReviewDecision(input: {
	items: readonly ReviewItem[];
	ids: readonly string[];
	verdict: string;
	note?: string;
	by: string;
	nowIso: string;
}): { ok: true; decisions: ReviewDecisionRow[] } | { ok: false; reason: ReviewDecideRefusal } {
	const by = input.by.trim();
	if (by === "") return { ok: false, reason: "no-reviewer" };
	if (by.length > MAX_REVIEWER_LENGTH) return { ok: false, reason: "bad-reviewer" };
	if (input.verdict !== "accept" && input.verdict !== "reject") return { ok: false, reason: "bad-verdict" };
	if (input.ids.length === 0) return { ok: false, reason: "no-items" };
	const note = input.note?.trim();
	const verdict = verdictOf(input.verdict);
	const decisions: ReviewDecisionRow[] = [];
	for (const id of input.ids) {
		const item = input.items.find((candidate) => candidate.id === id);
		if (!item) return { ok: false, reason: "unknown-item" };
		if (item.state !== "pending") return { ok: false, reason: "already-judged" };
		decisions.push({
			ts: input.nowIso,
			runId: item.runId,
			spec: item.spec,
			verdict,
			by,
			...(note ? { note } : {}),
		});
	}
	return { ok: true, decisions };
}

/** The row a decision appends to the decision ledger: core/review-queue.ts's Decision, plus who judged it. */
export interface ReviewDecisionRow {
	ts: string;
	runId: string;
	spec: string;
	verdict: "accepted" | "rejected";
	by: string;
	note?: string;
}

export function reviewRefusalLine(reason: ReviewDecideRefusal): string {
	return "refused: " + reason;
}

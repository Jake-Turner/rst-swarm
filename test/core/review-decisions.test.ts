import assert from "node:assert/strict";
import { test } from "node:test";
import { planReviewDecision, reviewIdsOf, reviewRefusalLine, verdictOf } from "../../src/core/review-decisions.ts";
import type { ReviewItem } from "../../src/core/review-queue.ts";

const item = (over: Partial<ReviewItem> = {}): ReviewItem => ({
	id: "r1:s1",
	runId: "r1",
	spec: "s1",
	title: "A change",
	createdAt: "2026-12-13T00:00:00.000Z",
	images: [],
	state: "pending",
	imageNotes: {},
	...over,
});

const decide = (over: Partial<Parameters<typeof planReviewDecision>[0]> = {}) =>
	planReviewDecision({
		items: [item()],
		ids: ["r1:s1"],
		verdict: "accept",
		by: "founder",
		nowIso: "2026-12-13T12:00:00.000Z",
		...over,
	});

test("review decisions: an accepted item becomes one ledger row naming who judged it", () => {
	const plan = decide({ note: " the hero photo is fixed " });
	assert.equal(plan.ok, true);
	assert.deepEqual(plan.ok && plan.decisions, [
		{
			ts: "2026-12-13T12:00:00.000Z",
			runId: "r1",
			spec: "s1",
			verdict: "accepted",
			by: "founder",
			note: "the hero photo is fixed",
		},
	]);
});

test("review decisions: several ids give one row each, in the order asked", () => {
	const plan = decide({
		items: [item(), item({ id: "r1:s2", spec: "s2" }), item({ id: "r2:s3", runId: "r2", spec: "s3" })],
		ids: ["r2:s3", "r1:s1"],
		verdict: "reject",
	});
	assert.equal(plan.ok, true);
	assert.deepEqual(plan.ok && plan.decisions.map((d) => d.verdict + " " + d.runId + ":" + d.spec), [
		"rejected r2:s3",
		"rejected r1:s1",
	]);
});

test("review decisions: a verdict without a name is refused, never recorded anonymously", () => {
	for (const by of ["", "   "]) {
		const plan = decide({ by });
		assert.deepEqual(plan, { ok: false, reason: "no-reviewer" });
	}
	assert.equal(reviewRefusalLine("no-reviewer"), "refused: no-reviewer");
	assert.deepEqual(decide({ by: "x".repeat(81) }), { ok: false, reason: "bad-reviewer" });
});

test("review decisions: an unknown id, an already judged item and an empty list are each refused whole", () => {
	const items = [item(), item({ id: "r1:s2", spec: "s2", state: "rejected" })];
	assert.deepEqual(decide({ items, ids: ["r1:s1", "r9:nope"] }), { ok: false, reason: "unknown-item" });
	// A list with one refused id records nothing, not even the ids that were fine.
	assert.deepEqual(decide({ items, ids: ["r1:s1", "r1:s2"] }), { ok: false, reason: "already-judged" });
	assert.deepEqual(decide({ items, ids: [] }), { ok: false, reason: "no-items" });
	assert.deepEqual(decide({ verdict: "maybe" }), { ok: false, reason: "bad-verdict" });
});

test("review decisions: ids parse from a list or one comma-separated string, each kept once", () => {
	assert.deepEqual(reviewIdsOf([" r1:s1 ", "", "r1:s1", "r1:s2"]), ["r1:s1", "r1:s2"]);
	assert.deepEqual(reviewIdsOf("r1:s1, r1:s2"), ["r1:s1", "r1:s2"]);
	assert.deepEqual(reviewIdsOf(undefined), []);
	assert.equal(verdictOf("accept"), "accepted");
	assert.equal(verdictOf("reject"), "rejected");
});

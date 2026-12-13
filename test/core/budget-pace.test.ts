import assert from "node:assert/strict";
import test from "node:test";
import {
	type BillingBucket,
	daysUntilReset,
	formatPaceBrief,
	type PaceGoal,
	planPace,
	selectActiveBucket,
} from "../../src/core/budget-pace.ts";

const NOW = Date.parse("2026-12-13T12:00:00Z");

const VIBE_SUB: BillingBucket = {
	id: "vibe-sub",
	label: "Mistral Vibe Subscription",
	backend: "vibe",
	billing: "subscription",
	allowanceEur: 255,
	spentEur: 2.31,
	resetsOn: "2027-01-01",
	dailyCapEur: 14,
};

const MISTRAL_API: BillingBucket = {
	id: "mistral-api",
	label: "Mistral Included API",
	backend: "pi",
	billing: "metered",
	allowanceEur: 25.5,
	spentEur: 16.36,
	resetsOn: "2027-01-01",
};

const GOALS: PaceGoal[] = [
	{
		id: "dental",
		title: "10 dental practices",
		weight: 10,
		activities: [
			{ id: "big-a", size: "big", title: "Best-of-3 pitch", estCostEur: 3.0, kind: "bestof" },
			{ id: "large-a", size: "large", title: "5-persona dental swarm", estCostEur: 1.8, kind: "explore" },
			{ id: "small-a", size: "small", title: "Lead screenshot", estCostEur: 0.5, kind: "explore", repeatable: true },
		],
	},
	{
		id: "harness",
		title: "rst-swarm flagship",
		weight: 6,
		activities: [
			{ id: "large-b", size: "large", title: "Resource slice", estCostEur: 1.2, kind: "harness" },
			{ id: "small-b", size: "small", title: "Small polish", estCostEur: 0.4, kind: "harness", repeatable: true },
		],
	},
];

test("selectActiveBucket: prefers subscription credits over metered API", () => {
	const active = selectActiveBucket([MISTRAL_API, VIBE_SUB], NOW);
	assert.equal(active?.bucket.id, "vibe-sub");
	assert.equal(active?.bucket.backend, "vibe");
	assert.equal(active?.remainingEur, 252.69);
});

test("selectActiveBucket: falls back to metered API when subscription is depleted or disabled", () => {
	const emptySub = { ...VIBE_SUB, spentEur: 255 };
	const active = selectActiveBucket([emptySub, MISTRAL_API], NOW);
	assert.equal(active?.bucket.id, "mistral-api");
	assert.equal(active?.remainingEur, 9.14);
});

test("daysUntilReset: returns at least 1 even on or after reset date", () => {
	assert.equal(daysUntilReset("2027-01-01", NOW), 19);
	assert.equal(daysUntilReset("2026-12-01", NOW), 1);
});

test("planPace: packs one Big, Large per goal, and Smalls within dailyBudgetEur", () => {
	const plan = planPace({ buckets: [MISTRAL_API, VIBE_SUB], goals: GOALS, nowMs: NOW });
	assert.equal(plan.activeBucket?.bucket.id, "vibe-sub");
	assert.ok(plan.dailyBudgetEur > 0 && plan.dailyBudgetEur <= 14);
	assert.ok(plan.plannedEur <= plan.dailyBudgetEur);
	assert.ok(plan.picked.some((p) => p.activity.size === "big"));
	assert.ok(plan.picked.some((p) => p.activity.size === "large" && p.goalId === "dental"));
	assert.ok(plan.picked.some((p) => p.activity.size === "large" && p.goalId === "harness"));
	assert.ok(plan.picked.some((p) => p.activity.size === "small" && p.count > 1));
	const brief = formatPaceBrief(plan);
	assert.match(brief, /Mistral Vibe Subscription/);
	assert.match(brief, /\[BIG · bestof\]/);
});

test("planPace: handles no remaining allowance cleanly", () => {
	const plan = planPace({
		buckets: [{ ...MISTRAL_API, spentEur: 30 }],
		goals: GOALS,
		nowMs: NOW,
	});
	assert.equal(plan.activeBucket, null);
	assert.equal(plan.dailyBudgetEur, 0);
	assert.equal(plan.picked.length, 0);
	assert.match(formatPaceBrief(plan), /No enabled billing bucket/);
});

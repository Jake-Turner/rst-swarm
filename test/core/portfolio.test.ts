import assert from "node:assert/strict";
import { test } from "node:test";
import { type Portfolio, parsePortfolio, projectWeight, shareKey, spendHeadroomEur } from "../../src/core/portfolio.ts";

const GOOD = {
	weights: { ttech: 3, harness: 1.5 },
	defaultWeight: 0.3,
	spendShare: { ttech: 0.7, harness: 0.25, other: 0.05 },
	mission: {
		title: "Batch 1: first paying dental practice",
		steps: [
			{ id: "presentation", title: "Hosted audit report and live dental demo" },
			{ id: "factory", title: "Harness reliability that lets the above ship" },
		],
	},
};

test("portfolio: a good config is parsed as written", () => {
	const p = parsePortfolio(GOOD);
	assert.deepEqual(p.weights, { ttech: 3, harness: 1.5 });
	assert.equal(p.defaultWeight, 0.3);
	assert.deepEqual(p.spendShare, { ttech: 0.7, harness: 0.25, other: 0.05 });
	assert.equal(p.mission.title, "Batch 1: first paying dental practice");
	assert.deepEqual(p.mission.steps, [
		{ id: "presentation", title: "Hosted audit report and live dental demo" },
		{ id: "factory", title: "Harness reliability that lets the above ship" },
	]);
	assert.equal(projectWeight(p, "ttech"), 3);
	assert.equal(shareKey(p, "ttech"), "ttech");
});

test("portfolio: garbage input gives defaults without throwing", () => {
	const garbage: unknown[] = [
		undefined,
		null,
		42,
		"portfolio",
		[],
		{},
		{ weights: "ttech", spendShare: 7, defaultWeight: "high", mission: 3 },
		{ weights: { ttech: "3", "": 2, harness: Number.NaN }, spendShare: { ttech: "share" } },
		{ mission: { title: 1, steps: [null, { id: "" }, { id: 7 }, { id: "keep" }] } },
	];
	for (const raw of garbage) {
		const p = parsePortfolio(raw);
		assert.equal(typeof p.defaultWeight, "number");
		assert.ok(Number.isFinite(p.defaultWeight));
		assert.ok(Array.isArray(p.mission.steps));
		for (const value of Object.values(p.weights)) assert.ok(Number.isFinite(value));
		for (const value of Object.values(p.spendShare)) assert.ok(value >= 0 && value <= 1);
	}
	const typed = parsePortfolio({ weights: { ttech: "3", harness: Number.NaN }, spendShare: { ttech: "share" } });
	assert.deepEqual(typed.weights, {}, "non-numeric weights are dropped, not coerced");
	assert.deepEqual(typed.spendShare, {});
	const steps = parsePortfolio({
		weights: { a: 1 },
		mission: { steps: [null, { id: "" }, { id: 7 }, { id: "keep" }] },
	});
	assert.deepEqual(steps.mission.steps, [{ id: "keep", title: "" }]);
});

test("portfolio: weights clamp at zero and shares clamp to [0, 1]", () => {
	const p = parsePortfolio({
		weights: { negative: -4, zero: 0, huge: 1e9 },
		defaultWeight: -2,
		spendShare: { ttech: 1.8, harness: -0.5, other: 2 },
	});
	assert.equal(p.weights.negative, 0);
	assert.equal(p.weights.zero, 0);
	assert.equal(p.weights.huge, 1e9);
	assert.equal(p.defaultWeight, 0, "a negative default weight is clamped, not used as a penalty");
	assert.deepEqual(p.spendShare, { ttech: 1, harness: 0, other: 1 });
});

test("portfolio: an unlisted project gets the default weight and the other share", () => {
	const p = parsePortfolio(GOOD);
	assert.equal(projectWeight(p, "jobfind"), 0.3);
	assert.equal(shareKey(p, "jobfind"), "other");
	assert.equal(spendHeadroomEur(p, "jobfind", {}, 20), 1, "0.05 × 20");
	assert.equal(projectWeight(parsePortfolio(undefined), "anything"), 1, "without a config nothing is weighted down");
});

test("portfolio: headroom never goes negative and floors an overspent share at zero", () => {
	const p = parsePortfolio(GOOD);
	assert.equal(spendHeadroomEur(p, "ttech", {}, 10), 7);
	assert.equal(spendHeadroomEur(p, "ttech", { ttech: 4 }, 10), 3);
	assert.equal(spendHeadroomEur(p, "ttech", { ttech: 40 }, 10), 0);
	assert.equal(spendHeadroomEur(p, "ttech", { ttech: 2, harness: 9 }, 10), 5, "another key's spend does not count");
	assert.equal(spendHeadroomEur(p, "harness", {}, 10), 2.5);
	assert.equal(spendHeadroomEur(p, "harness", { other: 100 }, 10), 2.5, "the other bucket does not count either");
	assert.equal(spendHeadroomEur(p, "jobfind", {}, 100), 5, "0.05 × 100");
	assert.equal(spendHeadroomEur(p, "jobfind", { other: 0.5 }, 100), 4.5);
	assert.equal(spendHeadroomEur(p, "jobfind", { other: 5 }, 100), 0);
	assert.equal(spendHeadroomEur(p, "jobfind", { other: 9 }, 100), 0, "an overspent other bucket stays at zero");
});

test("portfolio: an absent portfolio block falls back to policy.projectWeights", () => {
	const policyWeights = { ttech: 3, harness: 1, house: 0.8, jobfind: 0.5 };
	for (const raw of [undefined, {}, { weights: {} }]) {
		const p = parsePortfolio(raw, policyWeights);
		assert.deepEqual(p.weights, policyWeights);
		assert.equal(p.defaultWeight, 0.5, "the smallest policy weight, so a novelty ranks last");
		assert.equal(projectWeight(p, "ttech"), 3);
		assert.equal(projectWeight(p, "telepathy"), 0.5);
	}
});

test("portfolio: a present block wins over the policy fallback", () => {
	const p = parsePortfolio({ weights: { ttech: 5 } }, { ttech: 3, harness: 1, house: 0.8, jobfind: 0.5 });
	assert.deepEqual(p.weights, { ttech: 5 });
	assert.equal(p.defaultWeight, 1, "an explicit block without defaultWeight uses 1, not the policy minimum");
});

test("portfolio: a block without weights still keeps the policy ranking and takes the shares", () => {
	const p = parsePortfolio(
		{ spendShare: { ttech: 0.7, other: 0.3 }, mission: { steps: [{ id: "factory" }] } },
		{ ttech: 3, harness: 1 },
	);
	assert.deepEqual(p.weights, { ttech: 3, harness: 1 });
	assert.equal(p.defaultWeight, 1);
	assert.deepEqual(p.spendShare, { ttech: 0.7, other: 0.3 });
	assert.deepEqual(p.mission.steps, [{ id: "factory", title: "" }]);
});

test("portfolio: the shape the ranking uses stays stable for a parsed config", () => {
	const p: Portfolio = parsePortfolio(GOOD);
	assert.equal(Object.isFrozen(p), false, "the portfolio is a plain value the ranking may clone");
});

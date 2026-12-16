import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePortfolio, spendTodayByShareKey, UNATTRIBUTED, utcDayStart } from "../../src/core/portfolio.ts";

const portfolio = parsePortfolio({
	weights: { ttech: 3, harness: 1.5 },
	defaultWeight: 0.3,
	spendShare: { ttech: 0.7, harness: 0.25, other: 0.05 },
	mission: { title: "m", steps: [] },
});
const day = Date.parse("2026-12-15T00:00:00Z");
const at = (h: number) => new Date(day + h * 3_600_000).toISOString();

test("spendTodayByShareKey: sums today's run costs per share key, novelties under other", () => {
	const spent = spendTodayByShareKey(
		portfolio,
		[
			{ project: "ttech", state: "accepted", costUsd: 0.25, finishedAt: at(10) },
			{ project: "ttech", state: "failed", costUsd: 0.5, finishedAt: at(11) },
			{ project: "jobfind", state: "exited", costUsd: 0.2, finishedAt: at(12) },
			{ project: "house", state: "exited", costUsd: 0.1, finishedAt: at(12) },
			{ project: "harness", state: "running", costUsd: 0.4 },
		],
		day,
	);
	assert.deepEqual(spent, { ttech: 0.75, other: 0.3, harness: 0.4 });
});

test("spendTodayByShareKey: yesterday's runs, queued items and zero costs do not count", () => {
	const spent = spendTodayByShareKey(
		portfolio,
		[
			{ project: "ttech", state: "accepted", costUsd: 3, finishedAt: at(-2) },
			{ project: "ttech", state: "queued", costUsd: 3 },
			{ project: "ttech", state: "exited", costUsd: 0, finishedAt: at(1) },
			// Ran with no finish stamp at all: dropping it is how a run's cost goes missing.
			{ project: "ttech", state: "exited", costUsd: 1 },
		],
		day,
	);
	assert.deepEqual(spent, { ttech: 1 });
});

test("spendTodayByShareKey: engine spend the ledger cannot attribute still counts towards the cap", () => {
	const spent = spendTodayByShareKey(
		portfolio,
		[{ project: "ttech", state: "exited", costUsd: 2, finishedAt: at(3) }],
		day,
		11.5,
	);
	assert.deepEqual(spent, { ttech: 2, [UNATTRIBUTED]: 9.5 });
	const lower = spendTodayByShareKey(
		portfolio,
		[{ project: "ttech", state: "exited", costUsd: 2, finishedAt: at(3) }],
		day,
		1,
	);
	assert.deepEqual(lower, { ttech: 2 });
});

test("spendTodayByShareKey: a run with no finish falls back to the queue's start, then the run's", () => {
	const spent = spendTodayByShareKey(
		portfolio,
		[
			// The queue started it today but never recorded a finish.
			{ project: "ttech", state: "exited", costUsd: 1, startedAt: at(9) },
			// Neither stamp from the queue: the run's own start is the item's startedAt.
			{ project: "harness", state: "accepted", costUsd: 2, startedAt: at(8) },
		],
		day,
	);
	assert.deepEqual(spent, { ttech: 1, harness: 2 });
});

test("spendTodayByShareKey: an item with no stamp at all still counts, so spend errs towards blocking", () => {
	const spent = spendTodayByShareKey(portfolio, [{ project: "ttech", state: "failed", costUsd: 0.5 }], day);
	assert.deepEqual(spent, { ttech: 0.5 });
});

test("spendTodayByShareKey: a run the stamps place yesterday stays out", () => {
	const spent = spendTodayByShareKey(
		portfolio,
		[{ project: "ttech", state: "exited", costUsd: 4, startedAt: at(-3) }],
		day,
	);
	assert.deepEqual(spent, {});
});

test("utcDayStart: midnight UTC of the same day", () => {
	assert.equal(utcDayStart(day + 13 * 3_600_000 + 5), day);
});

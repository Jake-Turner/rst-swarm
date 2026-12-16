// Retries escalate on progress, not by default (cs26a; docs/plans/2026-12-16-power-up-testing.md §b):
// progress buys the next model up or twice the budget, capped; no progress splits the spec for free.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decideEscalation, type EscalationLadder, madeProgress } from "../../src/core/retry-escalation.ts";

const LADDER: EscalationLadder = {
	models: ["deepseek-v4-1-flash-1017", "zai-glm-5-3", "mistral-large-4-0"],
	budgetUsd: 3,
	maxBudgetUsd: 10,
	maxRetries: 2,
};

test("madeProgress: a commit, or more tests passing than at the start", () => {
	assert.equal(madeProgress({ commits: 1, testsPassing: 0, testsPassingAtStart: 0 }), true);
	assert.equal(madeProgress({ commits: 0, testsPassing: 4, testsPassingAtStart: 3 }), true);
	assert.equal(madeProgress({ commits: 0, testsPassing: 3, testsPassingAtStart: 3 }), false);
	assert.equal(
		madeProgress({ commits: 0, testsPassing: 2, testsPassingAtStart: 3 }),
		false,
		"fewer tests is not progress",
	);
});

test("escalation: an attempt that made progress takes the next model up and twice the budget", () => {
	const e = decideEscalation({ commits: 2, testsPassing: 9, testsPassingAtStart: 5 }, LADDER);
	assert.equal(e.verdict, "escalate");
	if (e.verdict !== "escalate") return;
	assert.equal(e.model, "zai-glm-5-3", "one step up the ladder, never straight to the top");
	assert.equal(e.budgetUsd, 6, "twice the failed attempt's budget");
	assert.equal(e.capped, false);
	assert.match(e.why, /progress/);
});

test("escalation: an attempt that made no progress splits the spec and spends no retry", () => {
	const e = decideEscalation({ commits: 0, testsPassing: 3, testsPassingAtStart: 3 }, LADDER);
	assert.equal(e.verdict, "split-the-spec");
	assert.deepEqual(Object.keys(e).sort(), ["verdict", "why"], "no model and no budget: nothing is spent");
	assert.match(e.why, /no progress/);
});

test("escalation: the cap holds on the model (past the end of the ladder) and on the budget", () => {
	const top = decideEscalation(
		{ commits: 1, testsPassing: 0, testsPassingAtStart: 0 },
		{
			...LADDER,
			models: ["deepseek-v4-1-flash-1017"],
		},
	);
	assert.equal(top.verdict, "escalate");
	if (top.verdict === "escalate") assert.equal(top.model, "deepseek-v4-1-flash-1017", "no model above the last one");

	// 2 x 8 = 16 would break the $10 cap, and no single retry may exceed twice the last budget anyway.
	const rich = decideEscalation(
		{ commits: 1, testsPassing: 0, testsPassingAtStart: 0 },
		{
			...LADDER,
			budgetUsd: 8,
			maxBudgetUsd: 10,
		},
	);
	assert.equal(rich.verdict, "escalate");
	if (rich.verdict === "escalate") assert.equal(rich.budgetUsd, 10, "capped at the ladder's ceiling");

	// The retry cap is a cap too: past it the rule still names the model but says it is the last retry.
	const spent = decideEscalation({ commits: 1, testsPassing: 0, testsPassingAtStart: 0 }, LADDER, 2);
	assert.equal(spent.verdict, "escalate");
	if (spent.verdict === "escalate") {
		assert.equal(spent.capped, true);
		assert.match(spent.why, /cap 2/);
	}
	const within = decideEscalation({ commits: 1, testsPassing: 0, testsPassingAtStart: 0 }, LADDER, 1);
	if (within.verdict === "escalate") assert.equal(within.capped, false, "one retry short of the cap is not capped");
});

// How long an explore may run (cs26b): a charter asks, the harness caps, and the run's deadline is its
// longest charter's.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	exploreMinutes,
	exploreRunMinutes,
	EXPLORE_MINUTES,
	MAX_EXPLORE_MINUTES,
} from "../../src/core/explore-minutes.ts";

test("exploreMinutes: a charter with no minutes of its own takes the run's, else the default 15", () => {
	assert.deepEqual(exploreMinutes({}, 30), { minutes: 30 });
	assert.deepEqual(exploreMinutes(undefined, undefined), { minutes: EXPLORE_MINUTES });
	assert.equal(EXPLORE_MINUTES, 15);
});

test("exploreMinutes: a journey charter asking for 30 gets 30", () => {
	assert.deepEqual(exploreMinutes({ minutes: 30 }, 15), { minutes: 30 });
});

test("exploreMinutes: the cap holds, and the charter is told it was capped", () => {
	const capped = exploreMinutes({ minutes: 120 }, 15);
	assert.equal(capped.minutes, MAX_EXPLORE_MINUTES);
	assert.equal(MAX_EXPLORE_MINUTES, 45);
	assert.match(String(capped.note), /120 minutes; capped at 45/, "the shortened charter says so");
	// The run's minutes are capped too: a CLI argument cannot raise the limit.
	assert.equal(exploreMinutes(undefined, 240).minutes, MAX_EXPLORE_MINUTES);
});

test("exploreMinutes: nonsense is the default, not a zero-length explore", () => {
	for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
		assert.deepEqual(exploreMinutes({ minutes: bad }, Number.NaN), { minutes: EXPLORE_MINUTES }, String(bad));
	}
});

test("exploreRunMinutes: the run runs as long as its slowest charter, the cap still holding", () => {
	assert.deepEqual(exploreRunMinutes([{}, { minutes: 30 }, { minutes: 45 }], 15), { minutes: 45 });
	assert.deepEqual(exploreRunMinutes([{}, {}], 30), { minutes: 30 }, "no charter minutes: the run's own");
	const capped = exploreRunMinutes([{ minutes: 90 }], 15);
	assert.equal(capped.minutes, MAX_EXPLORE_MINUTES);
	assert.match(String(capped.note), /capped at 45/, "the note travels to the charter that asked too much");
	assert.deepEqual(exploreRunMinutes([], 15), { minutes: 15 }, "no charters: the run's own minutes");
});

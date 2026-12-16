/**
 * The before/after measure of a stacked explore (core/tool-calibration.ts): two fixture runs of one
 * charter, one on main and one standing on a tool commit. The comparison says what moved; whether the
 * tool paid stays the founder's call.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrationNote, compareToolRun, type ExploreMeasure, previousRun } from "../../src/core/tool-calibration.ts";

const run = (o: Partial<ExploreMeasure> & { runId: string; startedAt: string }): ExploreMeasure => ({
	commands: 20,
	setupCommands: 12,
	areasReached: 2,
	areasExpected: 5,
	findings: 1,
	hitDeadline: true,
	...o,
});

const before = run({ runId: "2026-12-15T09-00-00-explore-aaa", startedAt: "2026-12-15T09:00:00Z" });
const after = run({
	runId: "2026-12-16T09-00-00-explore-bbb",
	startedAt: "2026-12-16T09:00:00Z",
	setupCommands: 4,
	areasReached: 4,
	findings: 3,
	hitDeadline: false,
});

test("tool calibration: the re-run is compared with the run before it on the four facts", () => {
	const c = compareToolRun({ project: "ttech", charterId: "portal", stack: ["abc1234"], before, after });
	assert.ok(c !== undefined);
	assert.equal(c.before.setupShare, 0.6);
	assert.equal(c.after.setupShare, 0.2);
	assert.deepEqual(
		{
			setupShare: c.delta.setupShare,
			areasReached: c.delta.areasReached,
			findings: c.delta.findings,
			deadline: c.delta.deadline,
		},
		{ setupShare: -0.4, areasReached: 2, findings: 2, deadline: "cleared" },
	);
	assert.deepEqual(c.stack, ["abc1234"]);
	assert.equal(c.verdict, "setup down (0.6 → 0.2), areas reached up (2 → 4), findings up (1 → 3), deadline cleared");
	assert.match(calibrationNote(c), /^Tool stack on ttech\/portal \(abc1234\): setup down/);
	assert.match(calibrationNote(c), /Whether the tool paid is the founder's call\.$/);
});

test("tool calibration: a run that moved nothing says so, and a new deadline hit is named", () => {
	const c = compareToolRun({
		project: "ttech",
		charterId: "portal",
		stack: ["abc1234"],
		before,
		after: { ...before, runId: "later", startedAt: "2026-12-16T09:00:00Z", hitDeadline: false },
	});
	assert.ok(c !== undefined);
	assert.equal(
		c.verdict,
		"setup level (0.6 → 0.6), areas reached level (2 → 2), findings level (1 → 1), deadline cleared",
	);
	const worse = compareToolRun({
		project: "ttech",
		charterId: "portal",
		stack: ["abc1234"],
		before: { ...before, hitDeadline: false },
		after: { ...after, hitDeadline: true },
	});
	assert.ok(worse !== undefined);
	assert.equal(worse.delta.deadline, "new");
	const both = compareToolRun({
		project: "ttech",
		charterId: "portal",
		stack: ["abc1234"],
		before,
		after: { ...after, hitDeadline: true },
	});
	assert.ok(both !== undefined);
	assert.equal(both.delta.deadline, "still hit");
});

test("tool calibration: a charter's first run is a baseline, not a result", () => {
	assert.equal(compareToolRun({ project: "ttech", charterId: "portal", stack: ["abc1234"], after }), undefined);
});

test("tool calibration: the previous run is the latest one that started before the re-run", () => {
	const older = run({ runId: "oldest", startedAt: "2026-12-10T09:00:00Z", findings: 9 });
	const middle = run({ runId: "middle", startedAt: "2026-12-14T09:00:00Z", findings: 5 });
	const later = run({ runId: "later", startedAt: "2026-12-17T09:00:00Z", findings: 7 });
	assert.equal(previousRun([older, middle, later, after], after)?.runId, "middle");
	assert.equal(previousRun([later], after), undefined, "a run after the re-run is not its before");
});

// test/core/integration-plan.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type AcceptedItem,
	branchSlug,
	checkVerdict,
	integrationReport,
	type ItemOutcome,
	notRunReason,
	orderForLanding,
	summarize,
} from "../../src/core/integration-plan.ts";

const item = (runId: string, lane: string, ranAt: string): AcceptedItem => ({
	runId,
	spec: `spec ${runId}`,
	sha: `sha${runId}`,
	lane,
	ranAt,
});

test("orderForLanding: lane as given first, then oldest run first inside a lane", () => {
	const items = [
		item("B-new", "b", "2026-12-03T00:00:00Z"),
		item("A-new", "a", "2026-12-02T00:00:00Z"),
		item("B-old", "b", "2026-12-01T00:00:00Z"),
	];
	// Lane b appears first in the input, so it lands first, oldest run first inside it.
	assert.deepEqual(
		orderForLanding(items).map((i) => i.runId),
		["B-old", "B-new", "A-new"],
	);
});

test("orderForLanding: an unparsable time sorts after the lane's real ones, in input order", () => {
	const items = [
		item("no-time", "a", "not a date"),
		item("later", "a", "2026-12-05T00:00:00Z"),
		item("also-none", "a", ""),
	];
	assert.deepEqual(
		orderForLanding(items).map((i) => i.runId),
		["later", "no-time", "also-none"],
	);
});

test("summarize: counts the three outcomes", () => {
	const outcomes: ItemOutcome[] = [
		{ item: item("1", "a", "x"), outcome: "landed", detail: "" },
		{ item: item("2", "a", "x"), outcome: "conflicted", detail: "" },
		{ item: item("3", "a", "x"), outcome: "conflicted", detail: "" },
		{ item: item("4", "a", "x"), outcome: "missing", detail: "" },
	];
	assert.deepEqual(summarize(outcomes), { landed: 1, conflicted: 2, missing: 1 });
});

test("branchSlug: a branch name becomes one path segment", () => {
	assert.equal(branchSlug("land/many-18"), "land-many-18");
	assert.equal(branchSlug("land/cs21 lane"), "land-cs21-lane");
});

test("notRunReason: a missing tool or a network error is 'not run', a real failure is not", () => {
	assert.match(notRunReason(2, "task: terraform: command not found")!, /tool is missing/);
	assert.match(notRunReason(1, "npm error code EAI_AGAIN")!, /network/);
	assert.match(notRunReason(127, "")!, /could not run/);
	assert.equal(notRunReason(1, "expected 2, got 3"), undefined);
	assert.equal(notRunReason(0, "command not found"), undefined, "a passing check is a pass");
});

test("checkVerdict: pass, not run with the reason, or FAIL with the log tail", () => {
	assert.deepEqual(checkVerdict("a", 0, ""), { status: "pass" });
	assert.equal(checkVerdict("b", 1, "sh: playwright: command not found").status, "not run");
	assert.deepEqual(checkVerdict("c", 1, "line1\nline2 failed"), { status: "FAIL", reason: "line1 / line2 failed" });
});

test("integrationReport: a table of every item, the counts, conflicts' next step, and the checks", () => {
	const md = integrationReport({
		branch: "land/many",
		repo: "/r/target",
		worktree: "/r/target-wt/land-many",
		outcomes: [
			{ item: item("R1", "a", "2026-12-01"), outcome: "landed", detail: "landed as abc" },
			{ item: item("R2", "a", "2026-12-02"), outcome: "conflicted", detail: "conflict, pick aborted: x" },
			{ item: item("R3", "b", "2026-12-03"), outcome: "missing", detail: "gone" },
		],
		checks: [
			{ name: "check:unit", status: "not run", durationMs: 1200, logPath: "/logs/unit.log", reason: "EAI_AGAIN" },
		],
	});
	assert.match(md, /^# Integration report: land\/many/m);
	assert.match(md, /Landed 1, conflicted 1, missing 1 of 3\./);
	assert.match(md, /\| R1 \| spec R1 \| a \| shaR1 \| landed \|/);
	assert.match(md, /Next step for R2: re-pick shaR2 by hand/);
	assert.match(md, /- check:unit: not run \(1\.2s\), log \/logs\/unit\.log/);
});

test("integrationReport: no checks section when checks did not run", () => {
	const md = integrationReport({
		branch: "b",
		repo: "/r",
		worktree: "/r/wt",
		outcomes: [{ item: item("R1", "a", "x"), outcome: "landed", detail: "" }],
	});
	assert.ok(!md.includes("## Checks"));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReviewLanes, classifyItem, LOOK_FILE_LIMIT, selfGateSizeOf } from "../../src/core/review-lanes.ts";
import type { ReviewItem } from "../../src/core/review-queue.ts";

const NOW = new Date("2026-12-16T12:00:00.000Z");

const item = (over: Partial<ReviewItem> & Pick<ReviewItem, "id">): ReviewItem => ({
	runId: "r1",
	spec: "s1",
	title: "Build the export button",
	createdAt: "2026-12-16T10:00:00.000Z",
	images: [],
	state: "pending",
	imageNotes: {},
	...over,
});

const laneOf = (over: Partial<ReviewItem> & Pick<ReviewItem, "id">, project?: string) =>
	classifyItem(item(over), project).lane;

test("review lanes: testability wording in the title or the frame puts an item in the testability lane", () => {
	assert.equal(laneOf({ id: "a", title: "Testability #4: no clock seam" }), "testability");
	assert.equal(laneOf({ id: "b", title: "Add a fixture for the consent form" }), "testability");
	assert.equal(laneOf({ id: "c", title: "Harness for the payment callback" }), "testability");
	assert.equal(laneOf({ id: "d", title: "Probe the rendered page" }), "testability");
	// The frame says it even when the title does not.
	assert.equal(laneOf({ id: "e", title: "Split the gateway client", frame: "testability" }), "testability");
});

test("review lanes: a claims oracle, or a title that says claim, goes to the claims lane", () => {
	assert.equal(laneOf({ id: "a", title: "P0: no false claims on the pricing page" }), "claims");
	assert.equal(laneOf({ id: "b", title: "Claim: the export is audited" }), "claims");
	assert.equal(laneOf({ id: "c", title: "Fix the wording" }), "look");
});

test("review lanes: money, compliance, auth or patient data needs a look", () => {
	for (const title of ["Show money owed", "Compliance footer", "Auth redirect loop", "Patient data export"]) {
		assert.equal(laneOf({ id: title, title }), "look", title);
	}
});

test(`review lanes: a self-gate size over ${LOOK_FILE_LIMIT} files needs a look whatever the title says`, () => {
	const wide = item({ id: "wide", title: "Rewrite the router" });
	assert.equal(classifyItem(wide, undefined, { files: LOOK_FILE_LIMIT + 1 }).lane, "look");
	// A small change with no signal is still a look, not a surprise: the default lane is look.
	assert.equal(classifyItem(wide, undefined, { files: 2 }).lane, "look");
	// The size never overrides a stronger signal.
	assert.equal(
		classifyItem({ ...wide, title: "Testability: router seam" }, undefined, { files: 40 }).lane,
		"testability",
	);
});

test("review lanes: an item from another project goes to other-projects, judged against the project that asked", () => {
	assert.equal(laneOf({ id: "a", project: "ttech", title: "Add money report" }, "waas"), "other-projects");
	// Same project (any case) is an ordinary review.
	assert.equal(laneOf({ id: "b", project: "TTech", title: "Money report" }, "ttech"), "look");
	// No project on either side: nothing to compare, so it stays in its own lane.
	assert.equal(laneOf({ id: "c", title: "Money report" }, "ttech"), "look");
});

test("review lanes: the reason line names the rule that fired", () => {
	assert.match(classifyItem(item({ id: "a", title: "Testability: fixture" })).reason, /testability/i);
	assert.match(classifyItem(item({ id: "b", title: "no false claims" })).reason, /claims/i);
	assert.match(classifyItem(item({ id: "c", title: "Money page" })).reason, /money/i);
	assert.match(classifyItem(item({ id: "d", title: "Big rewrite" }), undefined, { files: 12 }).reason, /12 files/);
	assert.match(classifyItem(item({ id: "e", project: "waas" }), "ttech").reason, /waas is not ttech/);
	for (const reason of [
		classifyItem(item({ id: "f", title: "Testability" })).reason,
		classifyItem(item({ id: "g", title: "plain" })).reason,
	]) {
		assert.ok(!reason.includes("\n"), "one line");
	}
});

test("review lanes: only pending items are grouped, oldest first within a lane", () => {
	const lanes = buildReviewLanes(
		[
			item({ id: "r1:new", title: "Testability: new seam", createdAt: "2026-12-16T11:00:00.000Z" }),
			item({ id: "r1:old", title: "Testability: old seam", createdAt: "2026-12-15T12:00:00.000Z" }),
			item({ id: "r1:mid", title: "Harness probe", createdAt: "2026-12-16T00:00:00.000Z" }),
			item({ id: "r1:done", title: "Testability: decided", state: "accepted" }),
			item({ id: "r1:claim", title: "no false claims", createdAt: "2026-12-16T01:00:00.000Z" }),
			item({ id: "r1:look", title: "Money page", createdAt: "2026-12-14T12:00:00.000Z" }),
			item({ id: "r1:other", title: "Another project", project: "waas", createdAt: "2026-12-10T00:00:00.000Z" }),
		],
		NOW,
		{ project: "ttech" },
	);
	assert.deepEqual(
		lanes.map((l) => l.id),
		["r1:old", "r1:mid", "r1:new", "r1:claim", "r1:look", "r1:other"],
	);
	assert.deepEqual(
		lanes.map((l) => l.lane),
		["testability", "testability", "testability", "claims", "look", "other-projects"],
	);
});

test("review lanes: age is whole hours since the item appeared, and the size comes from the self-gate verdict", () => {
	const lanes = buildReviewLanes(
		[
			item({ id: "r1:a", title: "Harness", createdAt: "2026-12-16T09:30:00.000Z" }),
			item({ id: "r1:b", title: "Harness", createdAt: "2026-12-17T09:30:00.000Z" }),
		],
		NOW,
		{ sizes: { "r1:a": selfGateSizeOf({ files: 3, added: 12, deleted: 1 }) } },
	);
	const byId = new Map(lanes.map((l) => [l.id, l]));
	assert.equal(byId.get("r1:a")!.ageHours, 2);
	assert.deepEqual(byId.get("r1:a")!.size, { files: 3, added: 12, deleted: 1 });
	assert.equal(byId.get("r1:b")!.ageHours, 0, "a clock skew never reads as a debt");
	assert.equal(byId.get("r1:b")!.size, undefined);
});

test("review lanes: the self-gate size reads the gate's field names and ignores anything else", () => {
	assert.deepEqual(selfGateSizeOf({ files: 4, insertions: 9, deletions: 2 }), { files: 4, added: 9, deleted: 2 });
	assert.deepEqual(selfGateSizeOf({ filesChanged: ["a.ts", "b.ts"] }), { files: 2 });
	assert.equal(selfGateSizeOf({ note: "ok" }), undefined);
	assert.equal(selfGateSizeOf(null), undefined);
	assert.equal(selfGateSizeOf("files: 4"), undefined);
});

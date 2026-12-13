import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildReviewQueue,
	compileRejectionNote,
	type Decision,
	REJECTION_NOTE_LIMIT,
	type RunSummary,
	runCreatedAt,
} from "../../src/core/review-queue.ts";

const run = (runId: string, createdAt: string, specs: RunSummary["specs"]): RunSummary => ({
	runId,
	createdAt,
	specs,
});

const decision = (over: Partial<Decision>): Decision => ({
	ts: "2026-12-13T00:00:00.000Z",
	runId: "r1",
	spec: "s1",
	verdict: "accepted",
	...over,
});

test("review queue: pending items with images come first, then newest, decided items last", () => {
	const queue = buildReviewQueue(
		[
			run("old", "2026-12-10T00:00:00.000Z", [
				{ spec: "s1", title: "Old visual", status: "verified", images: [{ agent: "builder-1", file: "a.png" }] },
			]),
			run("new", "2026-12-13T00:00:00.000Z", [
				{ spec: "s1", title: "New visual", status: "verified", images: [{ agent: "builder-1", file: "b.png" }] },
			]),
			run("backend", "2026-12-14T00:00:00.000Z", [{ spec: "s1", title: "Backend", status: "verified" }]),
		],
		[decision({ runId: "new", ts: "2026-12-13T01:00:00.000Z", verdict: "rejected" })],
	);
	assert.deepEqual(
		queue.map((i) => i.id),
		["old:s1", "backend:s1", "new:s1"],
	);
	assert.equal(queue[0]!.state, "pending");
	assert.equal(queue[2]!.state, "rejected");
});

test("review queue: keeps verified specs and specs with evidence, drops open specs without either", () => {
	const queue = buildReviewQueue([
		run("r1", "2026-12-13T00:00:00.000Z", [
			{ spec: "verified", status: "verified" },
			{ spec: "shot-only", status: "open", images: [{ agent: "tester-1", file: "x.png" }] },
			{ spec: "open-no-shot", status: "open" },
		]),
	]);
	assert.deepEqual(
		queue.map((i) => i.id),
		["r1:shot-only", "r1:verified"],
	);
});

test("review queue: a decision matches runId:spec, and a legacy runId: row matches its whole run", () => {
	const runs = [
		run("r1", "2026-12-13T00:00:00.000Z", [
			{ spec: "one", status: "verified" },
			{ spec: "two", status: "verified" },
		]),
	];
	const legacy = buildReviewQueue(runs, [decision({ spec: undefined, verdict: "accepted", note: "legacy ok" })]);
	assert.deepEqual(
		legacy.map((i) => i.state),
		["accepted", "accepted"],
	);
	const perSpec = buildReviewQueue(runs, [
		decision({ spec: "one", verdict: "rejected", note: "fix one", imageNotes: { "a.png": "cropped" } }),
	]);
	assert.equal(perSpec[0]!.state, "pending");
	assert.equal(perSpec[0]!.spec, "two");
	const one = perSpec.find((i) => i.spec === "one")!;
	assert.equal(one.state, "rejected");
	assert.equal(one.note, "fix one");
	assert.deepEqual(one.imageNotes, { "a.png": "cropped" });
});

test("review queue: the latest decision wins over an earlier one", () => {
	const queue = buildReviewQueue(
		[run("r1", "2026-12-13T00:00:00.000Z", [{ spec: "s1", status: "verified" }])],
		[
			decision({ ts: "2026-12-13T01:00:00.000Z", verdict: "accepted" }),
			decision({ ts: "2026-12-13T02:00:00.000Z", verdict: "rejected" }),
		],
	);
	assert.equal(queue[0]!.state, "rejected");
	assert.equal(queue[0]!.decidedAt, "2026-12-13T02:00:00.000Z");
});

test("runCreatedAt: reads the timestamp out of the run directory name", () => {
	assert.equal(runCreatedAt("2026-12-13T12-00-56-build-solo", "1970-01-01T00:00:00.000Z"), "2026-12-13T12:00:56.000Z");
	assert.equal(runCreatedAt("not-a-run", "2026-12-14T00:00:00.000Z"), "2026-12-14T00:00:00.000Z");
});

test("compileRejectionNote: overall note then one [file]: note line per image", () => {
	const note = compileRejectionNote("Hero image is the wrong crop", {
		"after.png": "cut off the CTA",
		"before.png": "",
	});
	assert.equal(note, "Hero image is the wrong crop\n[after.png]: cut off the CTA");
});

test("compileRejectionNote: keeps feedback verbatim below the limit and clips above it", () => {
	const long = "x".repeat(3000);
	const kept = compileRejectionNote(long, { "a.png": "y".repeat(900) });
	assert.equal(kept.length, 3000 + 1 + "[a.png]: ".length + 900);
	assert.ok(kept.endsWith("y".repeat(900)), "per-image notes are not truncated below the limit");
	const clipped = compileRejectionNote("z".repeat(REJECTION_NOTE_LIMIT + 500));
	assert.equal(clipped.length, REJECTION_NOTE_LIMIT);
	assert.equal(compileRejectionNote(""), "");
});

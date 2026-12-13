import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunFacts } from "../../src/core/metrics.ts";
import { summarise, toMarkdown } from "../../src/core/metrics.ts";

let seq = 0;
function facts(condition: string, tasks: RunFacts["tasks"], over: Partial<RunFacts> = {}): RunFacts {
	seq++;
	return {
		condition,
		runDir: `/runs/${seq}`,
		backend: "pi",
		costUsd: 0,
		durationMs: 0,
		reason: "done",
		tasks,
		messages: 0,
		reports: 0,
		rejectedReports: 0,
		refusedClaims: 0,
		...over,
	};
}
const build = (status: string, attempts = 1): RunFacts["tasks"][number] => ({
	id: "B1",
	kind: "build",
	status,
	attempts,
});

test("metrics: success rate is verified builds over build tasks; explores do not count", () => {
	const rows = summarise([
		facts("solo", [
			build("verified"),
			build("failed"),
			{ id: "X1", kind: "explore", status: "verified", attempts: 1 },
		]),
	]);
	assert.equal(rows[0]!.buildTasks, 2);
	assert.equal(rows[0]!.buildVerified, 1);
	assert.equal(rows[0]!.successRate, 0.5);
});

test("metrics: cost per verified build is null when nothing was verified, and divides otherwise", () => {
	const rows = summarise([
		facts("a", [build("failed")], { costUsd: 0.3 }),
		facts("b", [build("verified")], { costUsd: 0.2 }),
		facts("b", [build("verified")], { costUsd: 0.4 }),
	]);
	assert.equal(rows[0]!.costPerVerifiedBuild, null);
	assert.equal(rows[1]!.n, 2);
	assert.equal(rows[1]!.buildVerified, 2);
	assert.ok(Math.abs(rows[1]!.costUsd - 0.6) < 1e-9);
	assert.ok(Math.abs(rows[1]!.costPerVerifiedBuild! - 0.3) < 1e-9);
});

test("metrics: median wall-clock handles odd and even run counts", () => {
	const odd = summarise([1, 5, 3].map((m) => facts("o", [build("verified")], { durationMs: m * 60_000 })));
	assert.equal(odd[0]!.medianMinutes, 3);
	const even = summarise([1, 2, 3, 10].map((m) => facts("e", [build("verified")], { durationMs: m * 60_000 })));
	assert.equal(even[0]!.medianMinutes, 2.5);
});

test("metrics: rejected report rate is null without reports, else rejected / reports", () => {
	const rows = summarise([
		facts("quiet", [build("verified")]),
		facts("noisy", [build("verified")], { reports: 4, rejectedReports: 1 }),
	]);
	assert.equal(rows[0]!.rejectedReportRate, null);
	assert.equal(rows[1]!.rejectedReportRate, 0.25);
});

test("metrics: refused claims, messages per task and one row per condition", () => {
	const rows = summarise([
		facts("solo", [build("verified")], { messages: 3, refusedClaims: 2 }),
		facts("swarm", [build("verified"), { id: "X1", kind: "explore", status: "failed", attempts: 2 }], {
			messages: 8,
		}),
		facts("solo", [build("verified")], { messages: 1 }),
	]);
	assert.deepEqual(
		rows.map((r) => r.condition),
		["solo", "swarm"],
	);
	assert.equal(rows[0]!.n, 2);
	assert.equal(rows[0]!.refusedClaims, 2);
	assert.equal(rows[0]!.messagesPerTask, 2);
	assert.equal(rows[1]!.messagesPerTask, 4);
});

test("markdown: table columns, rounding and the n < 5 line", () => {
	const rows = summarise([
		facts("solo", [build("verified")], {
			costUsd: 0.0134,
			durationMs: 241_926,
			reports: 1,
		}),
		facts("swarm", [build("failed")], { costUsd: 0.338 }),
	]);
	const md = toMarkdown(rows);
	for (const column of [
		"Condition",
		"n",
		"Build tasks",
		"Verified",
		"Success",
		"Cost $",
		"$ per verified",
		"Median min",
		"Rejected reports",
		"Refused claims",
		"Msgs per task",
	]) {
		assert.ok(md.includes(column), `missing column ${column}`);
	}
	assert.match(md, /\| solo \| 1 \| 1 \| 1 \| 100% \| 0\.01 \| 0\.01 \| 4\.0 \|/);
	assert.match(md, /\| swarm \| 1 \| 1 \| 0 \| 0% \| 0\.34 \| n\/a \|/);
	assert.match(md, /^n < 5 for: solo, swarm$/m);
});

test("markdown: no n < 5 line once every condition has 5 runs", () => {
	const rows = summarise(Array.from({ length: 5 }, () => facts("solo", [build("verified")], { costUsd: 0.01 })));
	const md = toMarkdown(rows);
	assert.ok(!md.includes("n < 5"));
	assert.match(md, /\| solo \| 5 \| 5 \| 5 \| 100% \| 0\.05 \|/);
});

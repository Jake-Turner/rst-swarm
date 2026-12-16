import assert from "node:assert/strict";
import { test } from "node:test";
import {
	classifyLine,
	isLanded,
	parseBuildResult,
	parseQueueSpecs,
	renderSummary,
	summarise,
	tally,
} from "../../src/core/build-queue.ts";
import { isSignerError, protectedBranch } from "../../src/core/build-queue-port.ts";

const result = (branch: string, costUsd = 0.42) =>
	JSON.stringify({ dir: "/runs/x", backend: "vibe", branch, status: "verified", costUsd: costUsd.toFixed(3) });

test("a harness-task result line that is not JSON is an error, and never names a branch", () => {
	// The line that broke stack.sh: a log line that looked like output, taken as a branch name.
	for (const line of [
		"Switched to branch 'loop/cs14-testing-story-tool-mxqa6bva'",
		"warning: LF will be replaced by CRLF",
		"[harness] Unread messages: 2 (call read_messages).",
		'{"branch": "loop/cs14", "status": "verified"',
		'["loop/cs14"]',
		"null",
		'{"branch": "", "status": "verified"}',
		'{"branch": "loop/cs14"}',
		"",
	]) {
		const parsed = parseBuildResult(line);
		assert.equal(parsed.kind, "error", `${JSON.stringify(line)} was taken as a result`);
		const classified = classifyLine(line);
		assert.equal(classified.status, "error");
		assert.equal(classified.branch, undefined, `${JSON.stringify(line)} yielded a branch`);
		assert.equal(classified.costUsd, 0);
	}
});

test("a JSON result line is a result, with its branch, status and reported cost", () => {
	const parsed = parseBuildResult(result("loop/cs14-mxqa", 0.37));
	assert.deepEqual(parsed, {
		kind: "result",
		result: { branch: "loop/cs14-mxqa", status: "verified", costUsd: 0.37 },
	});
});

test("specs run in the order given; a budget is the numeric tail after the last colon", () => {
	assert.deepEqual(parseQueueSpecs(["a.json", "b.json:0.3", "/d/with:colon/c.json"], 0.5), [
		{ file: "a.json", budgetUsd: 0.5 },
		{ file: "b.json", budgetUsd: 0.3 },
		{ file: "/d/with:colon/c.json", budgetUsd: 0.5 },
	]);
});

test("summary carries the builds' own cost and one line per spec", () => {
	const records = [
		{
			index: 0,
			file: "a.json",
			budgetUsd: 0.5,
			build: "verified" as const,
			branch: "loop/a",
			buildStatus: "verified",
			costUsd: 0.2,
			merge: { kind: "reverted" as const, detail: "1 failing", attempts: 1 },
		},
		{
			index: 1,
			file: "b.json",
			budgetUsd: 0.5,
			build: "error" as const,
			buildStatus: "error",
			costUsd: 0.1,
			merge: { kind: "not-merged" as const, detail: "the build's result line was not JSON", attempts: 0 },
		},
	];
	const s = summarise({ into: "loop/q", startedAt: "t0", finishedAt: "t1", records });
	assert.equal(s.costUsd, 0.3);
	assert.deepEqual(tally(records), { merged: 0, unverified: 0, error: 1, reverted: 1, "not-merged": 1 });
	assert.equal(isLanded(records[0]!), false);
	const md = renderSummary(s);
	assert.match(md, /a\.json/);
	assert.match(md, /b\.json/);
	assert.match(md, /0\.300/);
});

test("only a signer failure is retried, and main branches are refused", () => {
	assert.equal(isSignerError("error: gpg failed to sign the data\nfatal: failed to write commit object"), true);
	assert.equal(isSignerError("error: gpg failed to sign the data"), true);
	assert.equal(isSignerError("gpg: signing failed: No secret key available"), true);
	assert.equal(isSignerError("commit failed"), false);
	assert.equal(isSignerError("CONFLICT (content): Merge conflict in src/a.ts"), false);
	assert.equal(protectedBranch("main"), true);
	assert.equal(protectedBranch("master"), true);
	assert.equal(protectedBranch("loop/cs23-queue"), false);
});

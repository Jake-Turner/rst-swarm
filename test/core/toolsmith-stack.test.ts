/**
 * The stack an explore row may name: core/toolsmith-stack.ts decides what a stack line means and what
 * happens to the run when a pick does not land. The git half is test/adapters/git/stack.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAX_STACK, parseStack, pickStack, type PickOne, stackBase } from "../../src/core/toolsmith-stack.ts";

const sha = (n: number): string => `${"a".repeat(8)}${String(n).padStart(4, "0")}`.slice(0, 12);

test("stack: a row with no stack runs on main, as every row before stacks did", () => {
	assert.deepEqual(parseStack(undefined), { ok: true, commits: [] });
	assert.deepEqual(parseStack(null), { ok: true, commits: [] });
	assert.equal(pickStack([], () => assert.fail("nothing to pick")).notRun, undefined);
});

test("stack: a stack line is commit ids, deduplicated, in the row's order", () => {
	const parsed = parseStack([sha(2).toUpperCase(), sha(1), sha(2)]);
	assert.deepEqual(parsed, { ok: true, commits: [sha(2), sha(1)] });
});

test("stack: a line that is not commit ids is refused before anything runs", () => {
	for (const raw of ["HEAD~1", [{ sha: sha(1) }], ["main"], ["abc"], ["z".repeat(12)]] as unknown[]) {
		const parsed = parseStack(raw);
		assert.equal(parsed.ok, false, `refused: ${JSON.stringify(raw)}`);
	}
	const tooMany = parseStack([sha(1), sha(2), sha(3), sha(4), sha(5), sha(6)]);
	assert.equal(tooMany.ok, false);
	assert.equal(parseStack(Array.from({ length: MAX_STACK }, (_, i) => sha(i))).ok, true);
});

test("stack: the commits are picked first, in order, and recorded with the picked ones", () => {
	const picked: string[] = [];
	const pick: PickOne = (s) => {
		picked.push(s);
		return { outcome: "landed", sha: `landed-${s}`, detail: "landed" };
	};
	const result = pickStack([sha(1), sha(2)], pick);
	assert.deepEqual(picked, [sha(1), sha(2)]);
	assert.equal(result.notRun, undefined);
	assert.deepEqual(result.stack, { commits: [sha(1), sha(2)], picked: [sha(1), sha(2)] });
	assert.match(result.detail, /stacked 2 tool commits/);
	assert.equal(stackBase("main", result), sha(2), "the worktree starts from the last pick");
});

test("stack: a conflicting pick is 'not run: stack conflict', and the rest are not tried", () => {
	const tried: string[] = [];
	const pick: PickOne = (s) => {
		tried.push(s);
		return s === sha(2)
			? { outcome: "conflicted", detail: "conflict, pick aborted: CONFLICT (content)" }
			: { outcome: "landed", sha: s, detail: "landed" };
	};
	const result = pickStack([sha(1), sha(2), sha(3)], pick);
	assert.deepEqual(tried, [sha(1), sha(2)], "a conflicted stack stops where it broke");
	assert.equal(result.notRun, "not run: stack conflict");
	assert.match(result.detail, new RegExp(`conflict picking ${sha(2)}`));
	assert.deepEqual(result.stack?.picked, [sha(1)]);
});

test("stack: a commit neither repo holds is the same 'not run' as a conflict", () => {
	const result = pickStack([sha(9)], () => ({ outcome: "missing", detail: "not a commit id in either repo" }));
	assert.equal(result.notRun, "not run: stack conflict");
	assert.match(result.detail, /missing picking/);
	assert.equal(stackBase("main", result), "main");
});

test("stack: explore.ts parses the row's stack and picks it before any tester exists", () => {
	const src = readFileSync(new URL("../../src/swarms/explore.ts", import.meta.url), "utf8");
	assert.match(src, /parseStack\(row\.stack\)/, "the row's stack is parsed");
	assert.match(src, /pickStack\(commits, pick\)/, "and picked onto the worktree");
	assert.ok(
		src.indexOf("not run: stack conflict") < src.indexOf("const agents = await Promise.all("),
		"a conflict ends the run before the agents are spawned",
	);
	assert.match(src, /stack: pick\.stack/, "outcome.json records the stack the charter stood on");
});

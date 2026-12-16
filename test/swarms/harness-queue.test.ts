import assert from "node:assert/strict";
import { test } from "node:test";
import { lastLine, parseArgs } from "../../src/swarms/harness-queue-cli.ts";

test("harness-queue args: --into, --push opt-in, --cap, specs in order", () => {
	const a = parseArgs(["--into", "loop/q", "a.json", "b.json:0.3"]);
	assert.equal(a.into, "loop/q");
	assert.equal(a.push, false, "pushing is explicit, never a default");
	assert.equal(a.capUsd, 0);
	assert.deepEqual(a.specs, ["a.json", "b.json:0.3"]);
	assert.equal(a.backend, process.env.HARNESS_BACKEND ?? "vibe");
	assert.equal(parseArgs(["--into=loop/q", "--push", "--cap=2", "a.json"]).push, true);
	assert.equal(parseArgs(["--into=loop/q", "--cap=2", "a.json"]).capUsd, 2);
});

test("harness-queue args: never a main branch, never no branch, never no spec", () => {
	assert.throws(() => parseArgs(["a.json"]), /--into/);
	assert.throws(() => parseArgs(["--into", "main", "a.json"]), /main branch/);
	assert.throws(() => parseArgs(["--into", "master", "a.json"]), /main branch/);
	assert.throws(() => parseArgs(["--into", "loop/q"]), /spec/);
});

test("the build's result is the last line it printed, blank lines ignored", () => {
	assert.equal(lastLine('log\n{"branch": "loop/a"}\n\n'), '{"branch": "loop/a"}');
	assert.equal(lastLine(""), "");
});

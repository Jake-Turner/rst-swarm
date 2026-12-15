import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gateVerifier, TTECH_ROOT, type GateShell } from "../src/adapters/ttech/gate.ts";
import type { Task } from "../src/core/board.ts";
import { MemoryTrace } from "./core/memory-trace.ts";
import { parseSwarmArgs } from "../src/swarms/workers.ts";

test("parseSwarmArgs: no flags keeps TTech's root and gate, and the backend default", () => {
	const a = parseSwarmArgs(["tasks.json", "swarm", "0.5", "3"], {});
	assert.equal(a.backend, "pi");
	assert.equal(a.root, TTECH_ROOT);
	assert.equal(a.gate, undefined);
	assert.deepEqual(a.args, ["tasks.json", "swarm", "0.5", "3"]);
});

test("parseSwarmArgs: --root and --gate are stripped wherever they appear, beside --backend", () => {
	const a = parseSwarmArgs(
		["--root", "/tmp/jobfind", "tasks.json", "--backend", "vibe", "--gate", "python -m pytest -q", "solo"],
		{},
	);
	assert.deepEqual(a, {
		backend: "vibe",
		root: "/tmp/jobfind",
		gate: "python -m pytest -q",
		prune: false,
		lab: undefined,
		args: ["tasks.json", "solo"],
	});
	assert.equal(parseSwarmArgs(["--root=/tmp/r", "--gate=pytest", "t.json"], {}).root, "/tmp/r", "--root= form");
	assert.equal(parseSwarmArgs(["--gate=pytest", "t.json"], {}).gate, "pytest", "--gate= form");
});

test("parseSwarmArgs: a missing path or command is refused", () => {
	assert.throws(() => parseSwarmArgs(["--root"], {}), /--root/);
	assert.throws(() => parseSwarmArgs(["--gate", "  "], {}), /--gate/);
	assert.throws(() => parseSwarmArgs(["--gate"], {}), /--gate/);
});

function repo() {
	const d = mkdtempSync(join(tmpdir(), "multirepo-"));
	const g = (...a: string[]) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	writeFileSync(join(d, "app.py"), "print('hi')\n");
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests", "test_app.py"), "def test_x():\n    assert True\n");
	g("add", "-A");
	g("commit", "-q", "-m", "init");
	return { d, g };
}

/** A fake shell: records every command and answers with the scripted result. */
function fakeShell(result: { ok: boolean; out: string } = { ok: true, out: "1 passed" }) {
	const commands: string[] = [];
	const shell: GateShell = (_cwd, command) => {
		commands.push(command);
		return result;
	};
	return { commands, shell };
}

const task = { id: "B1", title: "t" } as Task;
const rep = { verdict: "done", summary: "s", evidence: "e" } as never;

test("gateVerifier(--gate): runs only the custom command and commits without TTech's test-file convention", async () => {
	const { d, g } = repo();
	writeFileSync(join(d, "app.py"), "print('hello')\n");
	const { commands, shell } = fakeShell();
	const calls: Array<[string, string]> = [];
	const v = await gateVerifier(new MemoryTrace(), () => d, shell, {
		gate: "python -m pytest -q",
		onCommit: (id, sha) => calls.push([id, sha]),
	}).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, ["python -m pytest -q 2>&1"]);
	assert.match(v.detail, /python -m pytest -q/);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2", "the change is committed");
	assert.equal(calls.length, 1);
	assert.equal(calls[0][0], "B1");
	assert.equal(calls[0][1], g("rev-parse", "--short", "HEAD").trim());
});

test("gateVerifier(--gate): a non-zero custom gate fails the verdict and never commits", async () => {
	const { d, g } = repo();
	writeFileSync(join(d, "app.py"), "print('hello')\n");
	const { shell } = fakeShell({
		ok: false,
		out: "1 failed\nFAILED tests/test_app.py::test_x",
	});
	let commits = 0;
	const v = await gateVerifier(new MemoryTrace(), () => d, shell, {
		gate: "python -m pytest -q",
		onCommit: () => commits++,
	}).verify(task, rep);
	assert.equal(v.ok, false);
	assert.equal(v.retryable, undefined, "a failed gate is an attempt, not a precondition");
	assert.match(v.detail, /gate FAILED/);
	assert.match(v.detail, /1 failed/);
	assert.equal(commits, 0);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "1", "nothing was committed");
});

test("gateVerifier(--gate): still refuses an empty diff without running the command", async () => {
	const { d } = repo();
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell, {
		gate: "pytest",
	}).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no changes/);
	assert.deepEqual(commands, []);
});

test("parseSwarmArgs: --prune is off by default and stripped when given", () => {
	assert.equal(parseSwarmArgs(["t.json"], {}).prune, false);
	const a = parseSwarmArgs(["t.json", "--prune", "solo"], {});
	assert.equal(a.prune, true);
	assert.deepEqual(a.args, ["t.json", "solo"]);
});

test("parseSwarmArgs: --lab is stripped and refused together with --gate", () => {
	assert.equal(parseSwarmArgs(["--lab", "labs/x.json", "t.json"], {}).lab, "labs/x.json");
	assert.equal(parseSwarmArgs(["t.json"], {}).lab, undefined);
	assert.throws(() => parseSwarmArgs(["--lab", "l.json", "--gate", "pytest", "t.json"], {}), /--lab or --gate/);
	assert.throws(() => parseSwarmArgs(["--lab"], {}), /--lab/);
});

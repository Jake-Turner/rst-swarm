import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Task } from "../../../src/core/board.ts";
import { MemoryTrace } from "../../../src/core/trace.ts";
import { gateVerifier, type GateShell } from "../../../src/adapters/ttech/gate.ts";

function repo() {
	const d = mkdtempSync(join(tmpdir(), "ttechgate-"));
	const g = (...a: string[]) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	writeFileSync(join(d, "a.ts"), "export {}\n");
	g("add", "-A");
	g("commit", "-q", "-m", "init");
	return { d, g };
}

/** A fake shell: records each command and maps it to a scripted result. */
function fakeShell(results: Array<{ ok: boolean; out: string }> = []) {
	const commands: string[] = [];
	const shell: GateShell = (cwd, command) => {
		commands.push(command);
		return results[commands.length - 1] ?? { ok: true, out: "" };
	};
	return { commands, shell };
}

const task = { id: "TT", title: "t" } as Task;
const rep = { verdict: "done", summary: "s", evidence: "e" } as never;

test("ttech gate: refuses an empty diff without running anything", async () => {
	const { d } = repo();
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no changes/);
	assert.deepEqual(commands, []);
});

test("ttech gate: refuses a diff without a test file", async () => {
	const { d } = repo();
	writeFileSync(join(d, "a.ts"), "export const x = 1;\n");
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no unit test file/);
	assert.deepEqual(commands, []);
});

test("ttech gate: runs lint after pre-commit and before vitest", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	assert.equal(commands.length, 3, commands.join(" | "));
	assert.match(commands[0], /pre-commit\.mjs --check-only/);
	assert.match(commands[1], /npm run -s lint/);
	assert.match(commands[2], /vitest/);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2");
});

test("ttech gate: a lint failure returns ok:false and does not commit", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell([
		{ ok: true, out: "pre-commit ok" },
		{ ok: false, out: "src/a.ts:1:1 no-unused-vars" },
	]);
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /lint FAILED/);
	assert.match(v.detail, /no-unused-vars/);
	assert.equal(commands.length, 2, "lint failure must stop before vitest");
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "1");
});

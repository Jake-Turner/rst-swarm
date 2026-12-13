import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Task } from "../../../src/core/board.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import { makeHarnessWorktree, selfGate } from "../../../src/adapters/harness/self-gate.ts";
import { verifierContract } from "../../core/verifier.contract.ts";

function repo() {
	const d = mkdtempSync(join(tmpdir(), "selfgate-"));
	const g = (...a: string[]) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	writeFileSync(join(d, "a.ts"), "export {}\n");
	g("add", "-A");
	g("commit", "-q", "-m", "init");
	return { d, g };
}
const task = { id: "H", title: "t" } as Task;
const rep = { verdict: "done", summary: "s", evidence: "e" } as never;

test("self-gate: refuses an empty diff", async () => {
	const { d } = repo();
	const v = await selfGate(
		new MemoryTrace(),
		() => d,
		() => ({ ok: true, out: "" }),
	).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no changes/);
});

test("self-gate: refuses a diff without a test file", async () => {
	const { d } = repo();
	writeFileSync(join(d, "a.ts"), "export const x = 1;\n");
	const v = await selfGate(
		new MemoryTrace(),
		() => d,
		() => ({ ok: true, out: "" }),
	).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no test file/);
});

test("self-gate: failing checks do not commit; passing checks commit", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "test"));
	writeFileSync(join(d, "test/x.test.ts"), "// t\n");
	const bad = await selfGate(
		new MemoryTrace(),
		() => d,
		() => ({ ok: false, out: "boom" }),
	).verify(task, rep);
	assert.equal(bad.ok, false);
	assert.equal(bad.retryable, undefined, "a failed check is an attempt, not a precondition");
	assert.match(bad.detail, /boom/);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "1");
	const good = await selfGate(
		new MemoryTrace(),
		() => d,
		() => ({ ok: true, out: "ok" }),
	).verify(task, rep);
	assert.equal(good.ok, true);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2");
});

test("makeHarnessWorktree: branches from the given base (an unmerged branch), not only main", () => {
	const { d, g } = repo();
	g("branch", "-M", "main");
	g("checkout", "-q", "-b", "feat/x");
	writeFileSync(join(d, "b.ts"), "export {}\n");
	g("add", "-A");
	g("commit", "-q", "-m", "feat");
	const feat = g("rev-parse", "HEAD").trim();
	const onMain = makeHarnessWorktree("loop/a", { root: d });
	const onFeat = makeHarnessWorktree("loop/b", { root: d, base: "feat/x" });
	const head = (wt: string) =>
		execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: wt,
			encoding: "utf8",
		}).trim();
	assert.notEqual(head(onMain), feat);
	assert.equal(head(onFeat), feat);
	assert.ok(onFeat.startsWith(join(d, "runs", "harness-wt")));
});

verifierContract("selfGate", () => {
	const { d } = repo();
	return {
		verifier: selfGate(
			new MemoryTrace(),
			() => d,
			() => ({ ok: true, out: "" }),
		),
		task,
		report: { by: "w", status: "done", summary: "s", evidence: "e", at: 0 },
		// An empty worktree: the gate refuses before it checks anything.
		unmetPrecondition: () => {},
		change: () => {
			mkdirSync(join(d, "test"), { recursive: true });
			writeFileSync(join(d, "test", "x.test.ts"), "// t\n");
		},
	};
});

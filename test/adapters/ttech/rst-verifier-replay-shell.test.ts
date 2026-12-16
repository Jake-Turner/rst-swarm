// The verifier replays each cited command in a shell derived per task from the tester's sandbox spec
// (cs26b): an explore hands it one built from the same tester spec the tester ran in.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Report, Task } from "../../../src/core/board.ts";
import type { GateShell } from "../../../src/adapters/ttech/gate.ts";
import { pinLine, rstVerifier } from "../../../src/adapters/ttech/rst-verifier.ts";

const SHEET = [
	"## Charter",
	"Probe the avg CLI with odd inputs.",
	"",
	"## Testing story",
	"Product status: unconfirmed; I ran the CLI on several inputs.",
	"",
	"### How good the testing was",
	"Shallow; a few shell runs on a small surface.",
	"",
	"## Findings recorded (rst_finding)",
	"",
	"- Problem: avg of no numbers prints NaN",
	"  Example: `node calc.mjs avg`",
	"  Oracle: user expectation (a teacher expects a message, not NaN)",
	"",
	"## Not covered",
	"- negative numbers",
].join("\n");

function session() {
	const root = mkdtempSync(join(tmpdir(), "replay-shell-"));
	const rstDir = join(root, "rst", "tester-1");
	const worktree = join(root, "wt");
	mkdirSync(rstDir, { recursive: true });
	mkdirSync(worktree, { recursive: true });
	writeFileSync(join(rstDir, "sheet.md"), SHEET);
	writeFileSync(join(rstDir, "closed"), `2026-01-01T00:00:00.000Z\n${pinLine(SHEET)}\n`);
	const ledger = [
		{ kind: "tool", at: 1, id: "t0", name: "bash", args: { command: "node calc.mjs avg" }, error: false },
	];
	writeFileSync(join(rstDir, "ledger.jsonl"), ledger.map((e) => JSON.stringify(e)).join("\n") + "\n");
	const task = { id: "X1", kind: "explore", title: "Explore", spec: "s", eligible: ["tester-1"] } as unknown as Task;
	const report: Report = {
		by: "tester-1",
		status: "done",
		summary: "avg of empty input returns NaN",
		evidence: "s",
		at: 0,
	};
	return { rstDir, worktree, task, report };
}

test("rst verifier: replayShell wins, and is asked once for the task being verified", async () => {
	const s = session();
	const chosen: string[] = [];
	const commands: string[] = [];
	const replayShell = (task: Task): GateShell => {
		chosen.push(task.id);
		return (_cwd, command) => {
			commands.push(command);
			return { ok: true, out: "" };
		};
	};
	const v = await rstVerifier({
		worktreeOf: () => s.worktree,
		rstDirOf: () => s.rstDir,
		// The fallback shell must never run: the task's replay shell is the one a cite runs in.
		shell: () => assert.fail("the default shell must not run when a replay shell is given"),
		replayShell,
	}).verify(s.task, s.report);
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(chosen, ["X1"], "the shell is chosen for the task being verified");
	assert.deepEqual(commands, ["node calc.mjs avg"], "the cited command replays in it");
});

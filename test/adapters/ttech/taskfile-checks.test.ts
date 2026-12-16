// test/adapters/ttech/taskfile-checks.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseGateTasks, taskfileChecks } from "../../../src/adapters/ttech/taskfile-checks.ts";

const TASKFILE = `version: '3'

includes:
  check:
    taskfile: ./taskfiles/Taskfile_check.yml

tasks:
  gate:
    desc: 'Full verification gate'
    cmds:
      - task: check:lockfile
      - task: check:unit
      - task: build:all

  quick:
    desc: 'Rapid verification'
    cmds:
      - task: check:quick
`;

test("parseGateTasks: the gate's subtasks, in order, and no other task's", () => {
	assert.deepEqual(parseGateTasks(TASKFILE), ["check:lockfile", "check:unit", "build:all"]);
	assert.deepEqual(parseGateTasks(TASKFILE, "quick"), ["check:quick"]);
	assert.deepEqual(parseGateTasks(TASKFILE, "missing"), []);
});

test("taskfileChecks: lists the gate's tasks and runs one through the repo's own driver", () => {
	const repo = mkdtempSync(join(tmpdir(), "taskfile-"));
	writeFileSync(join(repo, "Taskfile.yml"), TASKFILE);
	mkdirSync(join(repo, "scripts"));
	// A stand-in for TTech's driver: exits 0 for 'green', 1 with a missing tool for 'no-tool'.
	writeFileSync(
		join(repo, "scripts/run-task.mjs"),
		[
			"const task = process.argv[2];",
			"if (task === 'green') { console.log('ok'); process.exit(0); }",
			"if (task === 'no-tool') { console.error('sh: playwright: command not found'); process.exit(2); }",
			"process.exit(1);",
		].join("\n"),
	);
	writeFileSync(
		join(repo, "Taskfile.yml"),
		"version: '3'\ntasks:\n  gate:\n    cmds:\n      - task: green\n      - task: no-tool\n",
	);
	const checks = taskfileChecks();
	assert.deepEqual(checks.list(repo), ["green", "no-tool"]);
	assert.deepEqual(checks.run(repo, "green", join(repo, "logs")), { exitCode: 0, log: "ok\n" });
	const bad = checks.run(repo, "no-tool", join(repo, "logs"));
	assert.equal(bad.exitCode, 2);
	assert.match(bad.log, /command not found/);
});

test("taskfileChecks: no Taskfile and no task list is no checks, not an error", () => {
	const repo = mkdtempSync(join(tmpdir(), "taskfile-empty-"));
	assert.deepEqual(taskfileChecks().list(repo), []);
	assert.deepEqual(taskfileChecks({ listTasks: () => ["a"] }).list(repo), ["a"]);
});

test("taskfileChecks: a missing runner is a missing tool (127), so the check reads 'not run'", () => {
	const repo = mkdtempSync(join(tmpdir(), "taskfile-norunner-"));
	writeFileSync(join(repo, "Taskfile.yml"), "version: '3'\ntasks:\n  gate:\n    cmds:\n      - task: green\n");
	const r = taskfileChecks().run(repo, "green", join(repo, "logs"));
	assert.equal(r.exitCode, 127);
	assert.match(r.log, /not found/);
});

// test/adapters/git/integration.contract.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gitIntegrationPort } from "../../../src/adapters/git/integration.ts";
import type { CheckRunner } from "../../../src/core/integration-plan.ts";
import { integrationContract, type IntegrationRig, runnerOf } from "../../core/integration.contract.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

function initRepo(path: string, files: Record<string, string>, branch = "main"): void {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q", "-b", branch);
	git(path, "config", "user.email", "t@example.invalid");
	git(path, "config", "user.name", "t");
	git(path, "config", "commit.gpgsign", "false");
	for (const [f, c] of Object.entries(files)) {
		writeFileSync(join(path, f), c);
	}
	git(path, "add", "-A");
	git(path, "commit", "-q", "--no-gpg-sign", "-m", "root");
}

integrationContract("git IntegrationPort", (runner: CheckRunner) => {
	const top = mkdtempSync(join(tmpdir(), "integration-"));
	const repo = join(top, "target");
	// Same line, different text: any cherry-pick of the source's change conflicts with it.
	initRepo(repo, { "shared.txt": "ours\n" });
	const source = join(top, "source");
	initRepo(source, { "shared.txt": "their base\n" });
	let made = 0;
	const rig: IntegrationRig = {
		port: gitIntegrationPort(runner),
		repo,
		source,
		commitInSource(branch, files, parents = []) {
			const n = ++made;
			const wt = join(top, `src-${n}`);
			// A detached worktree at the first parent; the branch is moved onto it afterwards, so
			// earlier worktrees stay behind and the commit is reachable only through the branch.
			git(source, "worktree", "add", "-q", "--detach", wt, parents[0] ?? "main");
			// A file that already differs from its HEAD needs an explicit index entry to be staged.
			for (const [f, c] of Object.entries(files)) writeFileSync(join(wt, f), c);
			git(wt, "add", "--", ...Object.keys(files));
			git(wt, "commit", "-q", "--no-gpg-sign", "-m", `${branch}: ${Object.keys(files).join(",")}`, "--allow-empty");
			// Advance the branch ref, then drop the worktree: the commit is reachable only by branch.
			git(source, "update-ref", `refs/heads/${branch}`, git(wt, "rev-parse", "HEAD"));
			const full = git(wt, "rev-parse", "HEAD");
			git(source, "worktree", "remove", "--force", wt);
			return { full, short: full.slice(0, 10) };
		},
		targetCheckout: () => ({
			head: git(repo, "rev-parse", "HEAD"),
			branch: git(repo, "rev-parse", "--abbrev-ref", "HEAD"),
		}),
		readFile: (wt, f) => {
			try {
				return readFileSync(join(wt, f), "utf8");
			} catch {
				return undefined;
			}
		},
		head: (wt) => git(wt, "rev-parse", "HEAD"),
	};
	return rig;
});

test("git IntegrationPort: a check whose log shows a missing tool or EAI_AGAIN is 'not run', not FAIL", () => {
	const top = mkdtempSync(join(tmpdir(), "integration-checks-"));
	const repo = join(top, "target");
	initRepo(repo, { "a.txt": "a\n" });
	const logs = join(top, "logs");
	const port = gitIntegrationPort(
		runnerOf({
			"check:terraform": { exitCode: 2, log: "task: terraform: command not found\n" },
			"check:unit": { exitCode: 1, log: "npm error code EAI_AGAIN\nnpm error network getaddrinfo\n" },
			"check:lint": { exitCode: 1, log: "src/x.ts:3 lint error\n" },
			"check:arch": { exitCode: 0, log: "ok\n" },
		}),
	);
	const wt = port.createWorktree(repo, "land/checks", "main");
	const checks = port.runChecks(wt, logs);
	const byName = new Map(checks.map((c) => [c.name, c]));
	assert.equal(byName.get("check:terraform")!.status, "not run");
	assert.match(byName.get("check:terraform")!.reason!, /tool is missing/);
	assert.equal(byName.get("check:unit")!.status, "not run");
	assert.match(byName.get("check:unit")!.reason!, /network/);
	assert.equal(byName.get("check:lint")!.status, "FAIL");
	assert.equal(byName.get("check:arch")!.status, "pass");
	for (const c of checks) {
		assert.ok(c.logPath, `${c.name} records its log path`);
		assert.equal(readFileSync(c.logPath!, "utf8").length > 0, true);
	}
});

test("git IntegrationPort: when dependencies cannot be prepared, every check is 'not run' and none runs", () => {
	const top = mkdtempSync(join(tmpdir(), "integration-prepare-"));
	const repo = join(top, "target");
	initRepo(repo, { "a.txt": "a\n" });
	const ran: string[] = [];
	const runner: CheckRunner = {
		list: () => ["check:unit", "build:all"],
		run: (_wt, name) => {
			ran.push(name);
			return { exitCode: 1, log: "Cannot find package 'yaml'\n" };
		},
		prepare: () => ({ ok: false, detail: "npm ci failed: offline" }),
	};
	const port = gitIntegrationPort(runner);
	const wt = port.createWorktree(repo, "land/prep", "main");
	const checks = port.runChecks(wt, join(top, "logs"));
	assert.deepEqual(ran, []);
	assert.deepEqual(
		checks.map((c) => c.status),
		["not run", "not run"],
	);
	assert.match(checks[0]!.reason!, /dependencies not installed \(npm ci failed: offline\)/);
	assert.match(readFileSync(checks[1]!.logPath!, "utf8"), /not run/);
});

test("git IntegrationPort: a rerun into the same log dir never keeps the last run's log", () => {
	const top = mkdtempSync(join(tmpdir(), "integration-relog-"));
	const repo = join(top, "target");
	initRepo(repo, { "a.txt": "a\n" });
	const logs = join(top, "logs");
	mkdirSync(logs, { recursive: true });
	writeFileSync(join(logs, "check-unit.log"), "stale: Cannot find package 'yaml'\n");
	const port = gitIntegrationPort(runnerOf({ "check:unit": { exitCode: 0, log: "fresh ok\n" } }));
	const wt = port.createWorktree(repo, "land/relog", "main");
	const [unit] = port.runChecks(wt, logs);
	assert.equal(readFileSync(unit!.logPath!, "utf8"), "fresh ok\n");
});

/**
 * The real AcceptedIntegrationPort over the real lander: a scratch repo, a commit to land, and
 * src/swarms/land.ts run exactly as integrate_accepted runs it. What is checked is what a Commander
 * relies on: the repo's own checkout never moves and nothing is pushed or merged to main, a conflict
 * names its item, and each check the repo declares is reported pass, FAIL or not run.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LandCliAdapter } from "../../../src/adapters/git/land-accepted.ts";
import type { AcceptedItem } from "../../../src/core/integration-plan.ts";

const HARNESS = process.cwd();
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

const initRepo = (path: string, files: Record<string, string>) => {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q", "-b", "main");
	git(path, "config", "user.email", "t@example.invalid");
	git(path, "config", "user.name", "t");
	git(path, "config", "commit.gpgsign", "false");
	for (const [f, c] of Object.entries(files)) {
		mkdirSync(join(path, f, ".."), { recursive: true });
		writeFileSync(join(path, f), c);
	}
	git(path, "add", "-A");
	git(path, "commit", "-q", "--no-gpg-sign", "-m", "root");
};

/** A commit on a branch of the repo: the verified build a reviewer would accept. */
const buildOnBranch = (repo: string, branch: string, files: Record<string, string>) => {
	git(repo, "checkout", "-q", "-b", branch, "main");
	for (const [f, c] of Object.entries(files)) writeFileSync(join(repo, f), c);
	git(repo, "add", "-A");
	git(repo, "commit", "-q", "--no-gpg-sign", "-m", branch);
	const sha = git(repo, "rev-parse", "HEAD");
	git(repo, "checkout", "-q", "main");
	return sha;
};

/** A Taskfile whose gate declares the given checks, plus a run-task.mjs that exits as the test says. */
const withChecks = (repo: string, outcomes: Record<string, number>) => {
	const tasks = Object.keys(outcomes)
		.map((name) => `  ${name}:\n    cmds:\n      - cmd: true`)
		.join("\n");
	const gate = Object.keys(outcomes)
		.map((name) => `      - task: ${name}`)
		.join("\n");
	writeFileSync(
		join(repo, "Taskfile.yml"),
		`version: "3"\ntasks:\n  gate:\n    cmds:\n${gate}\n${tasks}\n` +
			`  ${Object.keys(outcomes)[0]}:\n    cmds:\n      - cmd: true\n`,
	);
	const cases = Object.entries(outcomes)
		.map(([name, code]) =>
			code === -1
				? `if (t === ${JSON.stringify(name)}) { console.error("biome: command not found"); process.exit(1); }`
				: code === 0
					? `if (t === ${JSON.stringify(name)}) { console.log("ok"); process.exit(0); }`
					: `if (t === ${JSON.stringify(name)}) { console.error("1 failing"); process.exit(${code}); }`,
		)
		.join("\n");
	mkdirSync(join(repo, "scripts"), { recursive: true });
	writeFileSync(join(repo, "scripts", "run-task.mjs"), `const t = process.argv[2];\n${cases}\nprocess.exit(2);\n`);
	git(repo, "add", "-A");
	git(repo, "commit", "-q", "--no-gpg-sign", "-m", "checks");
};

const item = (sha: string, over: Partial<AcceptedItem> = {}): AcceptedItem => ({
	runId: "R1",
	spec: "s1",
	sha,
	lane: "testability",
	ranAt: "2026-12-01T00:00:00Z",
	...over,
});

/** The adapter pointed at this checkout, so the report lands under the harness runs dir... which is
 * not writable in a test. So the harness dir is a scratch copy of land.ts and its two imports. */
const scratchHarness = (top: string) => {
	const dir = join(top, "harness");
	for (const rel of [
		"src/swarms/land.ts",
		"src/core/integration-plan.ts",
		"src/core/integration-port.ts",
		"src/core/integration-run.ts",
		"src/adapters/git/integration.ts",
		"src/adapters/ttech/taskfile-checks.ts",
	]) {
		mkdirSync(join(dir, rel, ".."), { recursive: true });
		writeFileSync(join(dir, rel), readFileSync(join(HARNESS, rel), "utf8"));
	}
	return dir;
};

test("land --many: a clean pick lands, the repo's main never moves, and checks report pass/FAIL/not run", () => {
	const top = mkdtempSync(join(tmpdir(), "land-acc-"));
	try {
		const repo = join(top, "repo");
		initRepo(repo, { "root.txt": "r\n", "shared.txt": "ours\n" });
		withChecks(repo, { typecheck: 0, test: 1, lint: -1 });
		const mainBefore = git(repo, "rev-parse", "main");
		const sha = buildOnBranch(repo, "swarm/a", { "feature.txt": "x\n" });
		assert.equal(git(repo, "rev-parse", "main"), mainBefore);
		const adapter = new LandCliAdapter({ harnessDir: scratchHarness(top) });
		const result = adapter.integrate({
			project: "scratch",
			repo,
			branch: "land/x",
			base: "main",
			items: [item(sha)],
		});
		assert.deepEqual(
			result.report.outcomes.map((o) => o.outcome),
			["landed"],
		);
		assert.deepEqual(
			(result.report.checks ?? []).map((c) => c.name + " " + c.status),
			["typecheck pass", "test FAIL", "lint not run"],
		);
		assert.ok((result.report.checks ?? [])[2]!.reason?.includes("tool is missing"));
		// Never merges to main, never moves its checkout: the worktree is beside the repo, on its own branch.
		assert.equal(git(repo, "rev-parse", "main"), mainBefore);
		assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "main");
		assert.equal(existsSync(join(repo, "feature.txt")), false, "the checked-out main never got the landed file");
		assert.ok(git(repo, "branch", "--list", "land/x").includes("land/x"), "the branch exists, unmerged");
		// The branch moved by the pick, main did not: the landed feature.txt lives on the branch, not here.
		assert.notEqual(git(repo, "rev-parse", "land/x"), mainBefore, "the branch carries the pick");
		assert.equal(git(repo, "show", "land/x:feature.txt"), "x", "the branch has the landed file");
	} finally {
		rmSync(top, { recursive: true, force: true });
	}
});

test("land --many: a conflicting item is named in the report and the repo's checkout is left clean", () => {
	const top = mkdtempSync(join(tmpdir(), "land-acc-"));
	try {
		const repo = join(top, "repo");
		initRepo(repo, { "shared.txt": "ours\n" });
		git(repo, "checkout", "-q", "-b", "swarm/clash", "main");
		writeFileSync(join(repo, "shared.txt"), "theirs\n");
		git(repo, "add", "-A");
		git(repo, "commit", "-q", "--no-gpg-sign", "-m", "theirs");
		const sha = git(repo, "rev-parse", "HEAD");
		git(repo, "checkout", "-q", "main");
		// main moves on independently, so the pick of the build's shared.txt change clashes.
		writeFileSync(join(repo, "shared.txt"), "ours, later\n");
		git(repo, "add", "-A");
		git(repo, "commit", "-q", "--no-gpg-sign", "-m", "main moved");
		const adapter = new LandCliAdapter({ harnessDir: scratchHarness(top) });
		const result = adapter.integrate({
			project: "scratch",
			repo,
			branch: "land/clash",
			base: "main",
			items: [item(sha)],
		});
		assert.deepEqual(
			result.report.outcomes.map((o) => o.outcome + " " + o.item.spec),
			["conflicted s1"],
		);
		assert.match(result.report.outcomes[0]!.detail, /conflict/);
		assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "main");
	} finally {
		rmSync(top, { recursive: true, force: true });
	}
});

test("land --many: a base branch the repo does not have is a recorded failure, not a silent success", () => {
	const top = mkdtempSync(join(tmpdir(), "land-acc-"));
	try {
		const repo = join(top, "repo");
		initRepo(repo, { "root.txt": "r\n" });
		const adapter = new LandCliAdapter({ harnessDir: scratchHarness(top) });
		const result = adapter.integrate({
			project: "scratch",
			repo,
			branch: "land/nope",
			base: "no-such-base",
			items: [item("0000000")],
		});
		assert.deepEqual(result.report.outcomes, []);
		assert.ok(result.report.failure !== undefined && result.report.failure.length > 0);
	} finally {
		rmSync(top, { recursive: true, force: true });
	}
});

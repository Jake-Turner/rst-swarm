/**
 * The git half of a stack: a tool commit held only on a worktree branch of the repo is resolved and
 * cherry-picked onto the explore worktree (adapters/git/stack.ts over the IntegrationPort's pick).
 * A commit that conflicts is `not run: stack conflict` and the worktree is left clean.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gitIntegrationPort } from "../../../src/adapters/git/integration.ts";
import { stackPicker } from "../../../src/adapters/git/stack.ts";
import { pickStack } from "../../../src/core/toolsmith-stack.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

function initRepo(path: string, files: Record<string, string>): void {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q", "-b", "main");
	git(path, "config", "user.email", "t@example.invalid");
	git(path, "config", "user.name", "t");
	git(path, "config", "commit.gpgsign", "false");
	for (const [f, c] of Object.entries(files)) writeFileSync(join(path, f), c);
	git(path, "add", "-A");
	git(path, "commit", "-q", "--no-gpg-sign", "-m", "root");
}

/** A tool built on a branch of its own: the commit is reachable only through that branch. */
function toolCommit(repo: string, branch: string, files: Record<string, string>, base = "main"): string {
	const wt = mkdtempSync(join(tmpdir(), "tool-wt-"));
	execFileSync("git", ["worktree", "add", "-q", "--detach", wt, base], { cwd: repo, encoding: "utf8" });
	for (const [f, c] of Object.entries(files)) writeFileSync(join(wt, f), c);
	git(wt, "add", "--", ...Object.keys(files));
	git(wt, "commit", "-q", "--no-gpg-sign", "-m", `tool on ${branch}`);
	const full = git(wt, "rev-parse", "HEAD");
	git(repo, "update-ref", `refs/heads/${branch}`, full);
	git(repo, "worktree", "remove", "--force", wt);
	return full;
}

const port = () => gitIntegrationPort({ list: () => [], run: () => ({ exitCode: 0, log: "" }) });

test("stack adapter: a tool commit on its own branch lands first on the explore worktree", () => {
	const top = mkdtempSync(join(tmpdir(), "stack-ok-"));
	const repo = join(top, "repo");
	initRepo(repo, { "app.txt": "app\n" });
	const tool = toolCommit(repo, "swarm/tool", { "fixture.txt": "a login fixture\n" });
	const wt = port().createWorktree(repo, "explore/portal-1", "main");
	assert.equal(readFileSync(join(wt, "app.txt"), "utf8"), "app\n", "the worktree starts on main");
	const pick = pickStack([tool.slice(0, 10)], stackPicker(port(), { worktree: wt, repo }));
	assert.equal(pick.notRun, undefined, pick.detail);
	assert.deepEqual(pick.stack?.picked, [tool.slice(0, 10)], "the row's short sha is what is recorded");
	assert.equal(readFileSync(join(wt, "fixture.txt"), "utf8"), "a login fixture\n", "the tool is in the worktree");
	const subject = git(wt, "log", "-1", "--format=%s");
	assert.match(subject, /tool on swarm\/tool/);
	assert.match(git(wt, "log", "-1", "--format=%b"), new RegExp(`cherry picked from commit ${tool}`), "picked with -x");
	assert.equal(git(wt, "status", "--porcelain"), "", "no half-done pick is left behind");
});

test("stack adapter: a conflicting tool commit is 'not run: stack conflict' and the worktree stays clean", () => {
	const top = mkdtempSync(join(tmpdir(), "stack-clash-"));
	const repo = join(top, "repo");
	initRepo(repo, { "shared.txt": "ours\n" });
	const wt = port().createWorktree(repo, "explore/portal-2", "main");
	// The tool was built from a base whose shared.txt said something else: putting it on our main clashes.
	const base = mkdtempSync(join(tmpdir(), "tool-base-"));
	execFileSync("git", ["worktree", "add", "-q", "--detach", base, "main"], { cwd: repo, encoding: "utf8" });
	writeFileSync(join(base, "shared.txt"), "their base\n");
	git(base, "commit", "-q", "--no-gpg-sign", "-am", "their base");
	git(repo, "update-ref", "refs/heads/toolbase", git(base, "rev-parse", "HEAD"));
	git(repo, "worktree", "remove", "--force", base);
	const tool = toolCommit(repo, "swarm/tool", { "shared.txt": "theirs\n" }, "toolbase");
	const pick = pickStack([tool], stackPicker(port(), { worktree: wt, repo }));
	assert.equal(pick.notRun, "not run: stack conflict");
	assert.match(pick.detail, /^conflict picking/);
	assert.deepEqual(pick.stack?.picked, []);
	assert.equal(git(wt, "status", "--porcelain"), "", "the conflicted pick was aborted");
	assert.equal(git(wt, "rev-parse", "HEAD"), git(repo, "rev-parse", "main"), "the worktree is still main");
});

test("stack adapter: a sha neither the repo nor its source holds is missing, not an exception", () => {
	const top = mkdtempSync(join(tmpdir(), "stack-missing-"));
	const repo = join(top, "repo");
	initRepo(repo, { "app.txt": "app\n" });
	const wt = port().createWorktree(repo, "explore/portal-3", "main");
	const pick = pickStack(["0123456789ab"], stackPicker(port(), { worktree: wt, repo }));
	assert.equal(pick.notRun, "not run: stack conflict");
	assert.match(pick.detail, /^missing picking/);
});

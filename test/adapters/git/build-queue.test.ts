/**
 * The build queue's git port, against real git in a scratch repo:
 * - revParse is the branch's current tip, and it moves when the branch moves;
 * - merge --no-ff keeps the branch's history and is all-or-nothing (a conflict leaves the branch
 *   unmoved and reports the failure instead of throwing);
 * - revert undoes that one merge and leaves the commits before it;
 * - push pushes one named branch, and only that branch.
 * git answering with git's own signer text is exercised through isSignerError (build-queue.test.ts);
 * a git install that cannot produce a signing failure deterministically is not worth a flaky test.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GitBuildQueue } from "../../../src/adapters/git/build-queue.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

function repo() {
	const d = mkdtempSync(join(tmpdir(), "build-queue-"));
	git(d, "init", "-q", "-b", "main");
	git(d, "config", "user.email", "t@example.invalid");
	git(d, "config", "user.name", "t");
	git(d, "config", "commit.gpgsign", "false");
	writeFileSync(join(d, "base.txt"), "base\n");
	git(d, "add", "-A");
	git(d, "commit", "-q", "--no-gpg-sign", "-m", "root");
	git(d, "checkout", "-q", "-b", "loop/builds");
	return d;
}

/** A commit on the current branch; returns its sha. */
const commit = (d: string, file: string, content: string) => {
	writeFileSync(join(d, file), content);
	git(d, "add", "-A");
	git(d, "commit", "-q", "--no-gpg-sign", "-m", `${file} on ${git(d, "rev-parse", "--abbrev-ref", "HEAD")}`);
	return git(d, "rev-parse", "HEAD");
};

/** A build branch from `main`, checked back out to `from` when it returns. */
const buildBranch = (d: string, branch: string, file: string, content: string) => {
	const from = git(d, "rev-parse", "--abbrev-ref", "HEAD");
	git(d, "checkout", "-q", "-b", branch, "main");
	const sha = commit(d, file, content);
	git(d, "checkout", "-q", from);
	return sha;
};

test("revParse: the branch's current tip", () => {
	const d = repo();
	const port = new GitBuildQueue(d);
	assert.equal(port.revParse("loop/builds"), git(d, "rev-parse", "HEAD"));
	const before = port.revParse("loop/builds");
	commit(d, "moved.txt", "x\n");
	assert.notEqual(port.revParse("loop/builds"), before);
});

test("merge: --no-ff keeps the build's history, and reports a conflict without moving the branch", () => {
	const d = repo();
	const port = new GitBuildQueue(d);
	const tip = port.revParse("loop/builds");
	const sha = buildBranch(d, "loop/a", "a.txt", "a\n");
	assert.deepEqual(port.merge(sha, "loop/builds", "merge a"), port.merge(sha, "loop/builds", "merge a"));
	const merged = git(d, "rev-parse", "HEAD");
	assert.notEqual(merged, sha, "a merge commit, not a fast-forward");
	assert.equal(git(d, "rev-list", "--parents", "-n", "1", "HEAD").split(" ").length, 3);
	assert.equal(git(d, "rev-parse", "HEAD^1"), tip);

	// A conflicting build: the branch does not move, and the failure is a fact, not an exception.
	const clash = buildBranch(d, "loop/clash", "a.txt", "theirs\n");
	const bad = port.merge(clash, "loop/builds", "merge clash");
	assert.equal(bad.ok, false);
	assert.match(bad.detail, /CONFLICT/i);
	assert.equal(port.revParse("loop/builds"), merged, "a failed merge left the branch where it was");
	assert.equal(git(d, "status", "--porcelain"), "", "no half-merged index left behind");
});

test("revert: undoes that one merge and leaves the commits before it", () => {
	const d = repo();
	const port = new GitBuildQueue(d);
	const first = buildBranch(d, "loop/a", "a.txt", "a\n");
	assert.equal(port.merge(first, "loop/builds", "merge a").ok, true);
	const mergeA = port.revParse("loop/builds");
	const second = buildBranch(d, "loop/b", "b.txt", "b\n");
	assert.equal(port.merge(second, "loop/builds", "merge b").ok, true);
	const withBoth = port.revParse("loop/builds");

	const r = port.revert(withBoth, "loop/builds");
	assert.equal(r.ok, true, r.detail);
	const after = port.revParse("loop/builds");
	assert.equal(git(d, "rev-parse", "HEAD^"), withBoth, "the revert is one commit on top of the merged tip");
	assert.equal(git(d, "status", "--porcelain"), "");
	// Merge a survives; only merge b is undone.
	assert.doesNotThrow(() => git(d, "merge-base", "--is-ancestor", mergeA, after), "merge a was lost by the revert");
	assert.equal(existsSync(join(d, "a.txt")), true, "a is still there");
	assert.equal(existsSync(join(d, "b.txt")), false, "b is undone");
});

test("push: pushes the one named branch", () => {
	const d = repo();
	const bare = mkdtempSync(join(tmpdir(), "build-queue-origin-"));
	git(bare, "init", "-q", "--bare");
	git(d, "remote", "add", "origin", bare);
	const port = new GitBuildQueue(d);
	const r = port.push("loop/builds");
	assert.equal(r.ok, true, r.detail);
	assert.equal(git(bare, "rev-parse", "loop/builds"), git(d, "rev-parse", "loop/builds"));
	const branches = git(bare, "for-each-ref", "--format=%(refname:short)");
	assert.deepEqual(branches.split("\n").filter(Boolean), ["loop/builds"], "nothing else was pushed");
});

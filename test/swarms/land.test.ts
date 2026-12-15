// test/swarms/land.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchSource } from "../../src/swarms/land.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

test("land: fetches from the outcome's repo when recorded, else the worktree (older runs)", () => {
	assert.equal(fetchSource({ repo: "/r/clone" }, { worktree: "/r/wt/x" }), "/r/clone");
	assert.equal(fetchSource({}, { worktree: "/r/wt/x" }), "/r/wt/x");
	assert.equal(fetchSource({}, {}), undefined);
});

test("land: a verified sha is still fetchable from the repo after its worktree is removed", () => {
	const top = mkdtempSync(join(tmpdir(), "land-"));
	const repo = join(top, "repo");
	mkdirSync(repo);
	git(repo, "init", "-q", "-b", "main");
	git(repo, "config", "user.email", "t@example.invalid");
	git(repo, "config", "user.name", "t");
	git(repo, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "root");
	const wt = join(top, "wt");
	git(repo, "worktree", "add", "-q", "-b", "swarm/x", wt, "main");
	writeFileSync(join(wt, "f.txt"), "x\n");
	git(wt, "add", "-A");
	git(wt, "commit", "-q", "--no-gpg-sign", "-m", "work");
	const sha = git(wt, "rev-parse", "HEAD");
	git(repo, "worktree", "remove", "--force", wt);
	const target = join(top, "target");
	mkdirSync(target);
	git(target, "init", "-q");
	git(target, "fetch", "-q", fetchSource({ repo }, { worktree: wt })!, sha);
	assert.equal(git(target, "rev-parse", "FETCH_HEAD"), sha);
});

// test/adapters/git/worktree-archive.list.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listWorktrees } from "../../../src/adapters/git/worktree-archive.ts";

test("listWorktrees: the main checkout first and marked, every linked worktree with a touch time", () => {
	const top = mkdtempSync(join(tmpdir(), "wtlist-"));
	const repo = join(top, "repo");
	mkdirSync(repo);
	const g = (...a: string[]) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
	g("init", "-q", "-b", "main");
	g(
		"-c",
		"user.email=t@example.invalid",
		"-c",
		"user.name=t",
		"commit",
		"-q",
		"--allow-empty",
		"--no-gpg-sign",
		"-m",
		"r",
	);
	g("worktree", "add", "-q", "-b", "swarm/a", join(top, "a"), "main");
	const l = listWorktrees(repo);
	assert.equal(l.length, 2);
	assert.equal(l[0]!.main, true);
	assert.equal(l[1]!.path, join(top, "a"));
	assert.ok(l[1]!.touchedMs > 0);
});

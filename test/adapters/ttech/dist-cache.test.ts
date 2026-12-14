import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { distCacheFor, makeWorktree } from "../../../src/adapters/ttech/gate.ts";

/** A TTech-shaped repo root: the clone carries the git dir, so the worktrees land in <root>/wt. */
function repo() {
	const root = mkdtempSync(join(tmpdir(), "distcache-"));
	const clone = join(root, "clone");
	mkdirSync(clone);
	const g = (...a: string[]) => execFileSync("git", a, { cwd: clone, encoding: "utf8" }).trim();
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	writeFileSync(join(clone, "index.ts"), "export const ok = true;\n");
	g("add", "-A");
	g("commit", "-q", "-m", "init");
	return { root, clone, g, head: g("rev-parse", "HEAD") };
}

/** A pre-warmed build for a SHA: the cache sits beside the repo dir (next to clone/), never in a worktree. */
function warm(root: string, sha: string): string {
	const dir = join(root, ".dist-cache", sha, "dist");
	mkdirSync(join(dir, "_astro"), { recursive: true });
	writeFileSync(join(dir, "index.html"), "<h1>warm</h1>");
	writeFileSync(join(dir, "_astro", "site.css"), "body{}");
	return dir;
}

test("distCacheFor: HEAD's pre-warmed build, and only when it is a real build", () => {
	const { root, clone, head } = repo();
	assert.equal(distCacheFor(clone), null, "nothing warm yet, so a worktree must build");
	mkdirSync(join(root, ".dist-cache", head, "dist"), { recursive: true });
	assert.equal(distCacheFor(clone), null, "an empty cache dir is not a build");
	const warmDir = warm(root, head);
	assert.equal(distCacheFor(clone), warmDir);
});

test("makeWorktree: a cached build for HEAD is symlinked in, so every worktree shares one dist", () => {
	const { root, clone, head, g } = repo();
	const warmDir = warm(root, head);
	const first = makeWorktree("explore/a-1", root);
	const second = makeWorktree("explore/a-2", root);
	for (const wt of [first, second]) {
		assert.equal(realpathSync(join(wt, "dist")), realpathSync(warmDir));
		assert.equal(
			realpathSync(join(wt, "dist", "_astro", "site.css")),
			join(realpathSync(warmDir), "_astro", "site.css"),
		);
	}

	// A cold SHA still builds its own: the cache is keyed by HEAD, not by the repo.
	g("commit", "-q", "--allow-empty", "-m", "next");
	assert.equal(distCacheFor(clone), null);
	assert.equal(existsSync(join(makeWorktree("explore/a-3", root), "dist")), false);
});

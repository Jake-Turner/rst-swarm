// test/swarms/land.test.ts
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fetchSource, itemsFromOutcome, parseAcceptedItems, parseLandArgs } from "../../src/swarms/land.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

const initRepo = (path: string, files: Record<string, string>, branch = "main") => {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q", "-b", branch);
	git(path, "config", "user.email", "t@example.invalid");
	git(path, "config", "user.name", "t");
	git(path, "config", "commit.gpgsign", "false");
	for (const [f, c] of Object.entries(files)) writeFileSync(join(path, f), c);
	git(path, "add", "-A");
	git(path, "commit", "-q", "--no-gpg-sign", "-m", "root");
};

test("land: fetches from the outcome's repo when recorded, else the worktree (older runs)", () => {
	assert.equal(fetchSource({ repo: "/r/clone" }, { worktree: "/r/wt/x" }), "/r/clone");
	assert.equal(fetchSource({}, { worktree: "/r/wt/x" }), "/r/wt/x");
	assert.equal(fetchSource({}, {}), undefined);
});

test("land: a verified sha is still fetchable from the repo after its worktree is removed", () => {
	const top = mkdtempSync(join(tmpdir(), "land-"));
	const repo = join(top, "repo");
	initRepo(repo, { "root.txt": "r\n" });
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

test("land: --many and --checks parse, and a missing --repo or --branch is refused", () => {
	assert.deepEqual(parseLandArgs(["--many", "lane.json", "--repo", "/r", "--branch", "land/x", "--checks"]), {
		runId: undefined,
		many: "lane.json",
		repo: "/r",
		branch: "land/x",
		base: "main",
		checks: true,
	});
	assert.throws(() => parseLandArgs(["--many", "lane.json", "--repo", "/r"]), /--branch/);
	assert.throws(() => parseLandArgs(["--many", "lane.json", "--branch", "land/x"]), /--repo/);
	assert.throws(() => parseLandArgs(["--many", "lane.json", "R7", "--repo", "/r", "--branch", "b"]), /not both/);
});

test("land: a --many file is accepted items, and a missing field is refused by name", () => {
	const items = parseAcceptedItems(
		JSON.stringify({
			items: [{ runId: "R1", spec: "s", sha: "abc1234", lane: "a", ranAt: "2026-12-01T00:00:00Z" }],
		}),
	);
	assert.deepEqual(items, [{ runId: "R1", spec: "s", sha: "abc1234", lane: "a", ranAt: "2026-12-01T00:00:00Z" }]);
	assert.throws(
		() => parseAcceptedItems(JSON.stringify([{ runId: "R1", spec: "s", lane: "a", ranAt: "x" }])),
		/item 0: sha is required/,
	);
});

test("land: an outcome's verified shas become accepted items, the unverified ones dropped", () => {
	const items = itemsFromOutcome("R7", {
		repo: "/r/clone",
		startedAt: "2026-12-02T00:00:00Z",
		summary: [
			{ spec: "done", worktree: "/r/wt/a", drift: { verifiedSha: "aaaaaaa" } },
			{ spec: "failed", worktree: "/r/wt/b", drift: { verifiedSha: null } },
		],
	});
	assert.deepEqual(items, [
		{ runId: "R7", spec: "done", sha: "aaaaaaa", lane: "R7", ranAt: "2026-12-02T00:00:00Z", sourceRepo: "/r/clone" },
	]);
});

test("land: the single-run form lands in a worktree and never checks out in the target repo", () => {
	const top = mkdtempSync(join(tmpdir(), "land-cli-"));
	const repo = join(top, "target");
	initRepo(repo, { "shared.txt": "ours\n" });
	const source = join(top, "source");
	initRepo(source, { "shared.txt": "base\n" });
	const wt = join(top, "src-wt");
	git(source, "worktree", "add", "-q", "-b", "swarm/ok", wt, "main");
	writeFileSync(join(wt, "impl.txt"), "done\n");
	git(wt, "add", "-A");
	git(wt, "commit", "-q", "--no-gpg-sign", "-m", "impl");
	const sha = git(wt, "rev-parse", "HEAD");
	git(source, "update-ref", "refs/heads/swarm/ok", sha);
	git(source, "worktree", "remove", "--force", wt);
	const before = { head: git(repo, "rev-parse", "HEAD"), branch: git(repo, "rev-parse", "--abbrev-ref", "HEAD") };

	const many = join(top, "lane.json");
	writeFileSync(
		many,
		JSON.stringify([
			{ runId: "R9", spec: "impl", sha: sha.slice(0, 10), lane: "a", ranAt: "2026-12-01", sourceRepo: source },
		]),
	);
	const cli = resolve(import.meta.dirname, "../../src/swarms/land.ts");
	const r = spawnSync(process.execPath, [cli, "--many", many, "--repo", repo, "--branch", "land/many"], {
		encoding: "utf8",
		cwd: top,
	});
	assert.equal(r.status, 0, r.stderr);
	assert.deepEqual(
		{ head: git(repo, "rev-parse", "HEAD"), branch: git(repo, "rev-parse", "--abbrev-ref", "HEAD") },
		before,
	);
	const worktree = join(top, "target-wt", "land-many");
	assert.equal(readFileSync(join(worktree, "impl.txt"), "utf8"), "done\n");
	// The report lands beside the harness, not the repo; the printed path is where it went.
	const printed = r.stdout
		.trim()
		.split("\n")
		.filter((l) => l.endsWith("report.md"))
		.pop()!;
	assert.match(readFileSync(printed, "utf8"), /Landed 1, conflicted 0, missing 0 of 1\./);
	const json = JSON.parse(readFileSync(printed.replace(/report\.md$/, "report.json"), "utf8"));
	assert.deepEqual(json.summary, { landed: 1, conflicted: 0, missing: 0 });
});

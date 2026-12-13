#!/usr/bin/env node
/**
 * Cherry-pick verified commit(s) from a harness build run onto a clean branch in a target repo.
 * Usage: node src/swarms/land.ts <runId> [--repo <path>] [--branch <name>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const runId = args[0];
if (!runId) {
	console.error("usage: node src/swarms/land.ts <runId> [--repo <path>] [--branch <name>]");
	process.exit(2);
}

let repoPath = "/home/esp/dev/TTech-project";
let branchName = `land/${runId}`;
for (let i = 1; i < args.length; i++) {
	if (args[i] === "--repo" && args[i + 1]) repoPath = resolve(args[++i]!);
	else if (args[i] === "--branch" && args[i + 1]) branchName = args[++i]!;
}

const outcomePath = join(HARNESS_DIR, "runs", runId, "outcome.json");
if (!existsSync(outcomePath)) {
	console.error(`outcome.json not found: ${outcomePath}`);
	process.exit(1);
}
const outcome = JSON.parse(readFileSync(outcomePath, "utf8")) as {
	summary?: Array<{
		spec: string;
		worktree?: string;
		drift?: { verifiedSha?: string | null };
	}>;
};
const verified = (outcome.summary ?? []).filter((s) => s.drift?.verifiedSha && s.worktree);
if (!verified.length) {
	console.error(`No verified commits in ${runId}`);
	process.exit(1);
}

const git = (...a: string[]) => execFileSync("git", a, { cwd: repoPath, encoding: "utf8" }).trim();
git("checkout", "-b", branchName);
for (const item of verified) {
	const sha = item.drift!.verifiedSha!;
	git("fetch", item.worktree!, sha);
	git("-c", "commit.gpgsign=false", "cherry-pick", "--no-gpg-sign", "FETCH_HEAD");
	console.log(`Landed ${item.spec} (${sha}) onto ${branchName}`);
}
console.log(git("log", "-n", String(verified.length), "--oneline"));

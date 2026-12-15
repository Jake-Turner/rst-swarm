/**
 * P9 sweep: capture every stale linked worktree of a repo into the sweep run directory (captures/<name>/),
 * and with --prune remove those whose capture passed its check. Without --prune nothing is removed.
 * Usage: node src/swarms/sweep.ts --repo <repoDir> [--older-than-hours 24] [--prune]
 */
import { join } from "node:path";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { gitWorktreeArchive, listWorktrees } from "../adapters/git/worktree-archive.ts";
import { closeRunWorktrees, staleWorktrees } from "../core/worktree-disposition.ts";
import { runDir } from "./common.ts";

if (import.meta.main) {
	const argv = process.argv.slice(2);
	const flag = (n: string) => {
		const i = argv.indexOf(n);
		return i >= 0 ? argv[i + 1] : undefined;
	};
	const repo = flag("--repo");
	if (!repo) throw new Error("usage: sweep.ts --repo <repoDir> [--older-than-hours 24] [--prune]");
	const hours = Number(flag("--older-than-hours") ?? "24");
	const prune = argv.includes("--prune");
	const paths = staleWorktrees(listWorktrees(repo), Date.now(), hours * 3_600_000);
	const dir = runDir("sweep");
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	const ds = closeRunWorktrees(gitWorktreeArchive(), paths, { runDir: dir, remove: prune, trace });
	for (const d of ds) console.log(`${d.action.padEnd(7)} ${d.path}  ${d.reason}`);
	const summary = {
		stale: paths.length,
		removed: ds.filter((d) => d.action === "removed").length,
		kept: ds.filter((d) => d.action === "kept").length,
	};
	trace.write({ kind: "sweep_end", ...summary });
	console.log(JSON.stringify({ dir, ...summary }));
}

/**
 * The harness build queue: build specs in order, merge only what the self-gate verified, and keep
 * going past a build that did not (plan: control surface, cs23). Replaces the PM's stack.sh and
 * resume4.sh, whose two failures this exists to make impossible: a log line read as a branch name,
 * and a chain that stopped at the first unverified build.
 *
 * Usage: node src/swarms/harness-queue.ts --into <branch> [--push] [--cap <usd>]
 *          <spec.json[:budgetUsd]>...
 *
 * For each spec, in order:
 *  1. run src/swarms/harness-task.ts (vibe backend) from the current tip of --into;
 *  2. read its last output line as the result. Not JSON: recorded as an error, and the queue goes on;
 *  3. a verified build is merged --no-ff into --into; `npm run typecheck` then `npm run check` run
 *     on --into; if either fails, that one merge is reverted;
 *  4. a merge that failed on the commit signer is retried every 60 s, up to 60 times; another merge
 *     failure is recorded and the queue goes on.
 * Every step is a trace event (P5); the cost is what each build reported (P6). The run writes
 * runs/harness-queue/<stamp>/summary.json and summary.md. --into is never a main branch, and nothing
 * is pushed unless --push says so.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { classifyLine, type QueueEvent, parseQueueSpecs, renderSummary, summarise } from "../core/build-queue.ts";
import { runQueue } from "../core/build-queue-run.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { GitBuildQueue } from "../adapters/git/build-queue.ts";
import { HARNESS_ROOT, sandboxedChecks } from "../adapters/harness/self-gate.ts";
import { runDir } from "./common.ts";
import { parseArgs, runBuild } from "./harness-queue-cli.ts";

async function main() {
	const a = parseArgs(process.argv.slice(2));
	const entries = parseQueueSpecs(a.specs);
	const dir = runDir("harness-queue", join(HARNESS_ROOT, "runs", "harness-queue"));
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	const git = new GitBuildQueue(HARNESS_ROOT);
	const startedAt = new Date().toISOString();
	// What each spec's build printed, and the merge commit it made: the only facts a merge or a
	// revert may act on. Both are set by the step that observed them, never derived from a log.
	const built: Array<{ status: string; branch?: string; costUsd: number }> = [];
	const merges = new Map<number, string>();
	let tip = "";

	const result = await runQueue(
		{
			file: (i) => entries[i]!.file,
			build: async (i, base, budgetUsd) => {
				const { line } = await runBuild(HARNESS_ROOT, a.backend, entries[i]!.file, budgetUsd, base);
				built[i] = classifyLine(line);
			},
			outcome: async (i) => built[i] ?? { status: "error", costUsd: 0 },
			merge: async (i) => {
				const branch = built[i]?.branch;
				if (!branch) return { ok: false, detail: "no branch from a JSON result line: nothing to merge" };
				const r = git.merge(branch, a.into, `merge(${entries[i]!.file}): ${branch}`);
				if (r.ok) {
					merges.set(i, git.revParse(a.into));
					tip = merges.get(i)!;
				}
				return r;
			},
			// The same checks the self-gate runs, in the same sandbox (no network), on the merged branch.
			check: async () => {
				const { ok, out } = sandboxedChecks(HARNESS_ROOT);
				return { ok, detail: out.trim().split("\n").slice(-20).join("\n") };
			},
			revert: async (i) => {
				const sha = merges.get(i);
				return sha ? git.revert(sha, a.into) : { ok: false, detail: "no merge to revert" };
			},
			push: async () => git.push(a.into),
			trace: (e: QueueEvent) => {
				trace.write(e);
				if (e.kind === "build_start")
					console.log(`[${e.index + 1}/${entries.length}] build ${e.file} on ${e.base.slice(0, 12)}`);
				if (e.kind === "build_end")
					console.log(`    ${e.status}${e.branch ? ` on ${e.branch}` : ""}, cost $${e.costUsd.toFixed(3)}`);
				if (e.kind === "merge_end") console.log(`    merge ${e.ok ? "ok" : "failed"}: ${e.detail.split("\n")[0]}`);
				if (e.kind === "merge_retry")
					console.log(`    signer unavailable; retry ${e.attempt} in ${e.waitMs / 1000}s`);
			},
		},
		{
			into: a.into,
			budgets: entries.map((e) => e.budgetUsd ?? 0.5),
			capUsd: a.capUsd,
			push: a.push,
			base: () => tip || git.revParse(a.into),
		},
	);

	const summary = summarise({
		into: a.into,
		startedAt,
		finishedAt: new Date().toISOString(),
		records: result.records,
		...(result.stop ? { stop: result.stop } : {}),
		...(result.push ? { push: result.push } : {}),
	});
	trace.write({
		kind: "queue_end",
		verdicts: summary.verdicts,
		costUsd: summary.costUsd,
		...(summary.stop ? { stop: summary.stop } : {}),
	});
	writeFileSync(join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
	writeFileSync(join(dir, "summary.md"), renderSummary(summary));
	console.log(`\n${dir}\n${renderSummary(summary)}`);
}

await main();

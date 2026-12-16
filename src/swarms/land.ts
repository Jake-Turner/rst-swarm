#!/usr/bin/env node
/**
 * Land verified commit(s) from harness build runs onto one integration branch, in a worktree beside
 * the target repo: the human's own checkout is never switched (an earlier version ran `git checkout
 * -b` inside it). One branch can take a whole lane, then the repo's check list runs once there.
 *
 * Usage:
 *   node src/swarms/land.ts <runId> [--repo <path>] [--branch <name>] [--base main] [--checks]
 *   node src/swarms/land.ts --many <file.json> --repo <path> --branch <name> [--base main] [--checks]
 *
 * Commits are fetched from the run's repo (outcome.repo), which shares objects with every worktree,
 * so landing works after the worktrees are removed (P9). Never pushes, never merges to main.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gitIntegrationPort } from "../adapters/git/integration.ts";
import { taskfileChecks } from "../adapters/ttech/taskfile-checks.ts";
import { type AcceptedItem, integrationReport } from "../core/integration-plan.ts";
import { reportDirFor, runIntegration } from "../core/integration-run.ts";

/** Where to fetch a verified commit from: the run's repo, else the item's worktree (older runs). */
export const fetchSource = (outcome: { repo?: string }, item: { worktree?: string }) => outcome.repo ?? item.worktree;

export interface LandArgs {
	runId?: string;
	many?: string;
	repo: string;
	branch: string;
	base: string;
	checks: boolean;
}

/** Parse the CLI form; throws a usage message the caller prints. */
export function parseLandArgs(argv: string[]): LandArgs {
	const rest: string[] = [];
	let runId: string | undefined;
	let many: string | undefined;
	let repo: string | undefined;
	let branch: string | undefined;
	let base = "main";
	let checks = false;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--many" && argv[i + 1]) many = argv[++i]!;
		else if (a === "--repo" && argv[i + 1]) repo = resolve(argv[++i]!);
		else if (a === "--branch" && argv[i + 1]) branch = argv[++i]!;
		else if (a === "--base" && argv[i + 1]) base = argv[++i]!;
		else if (a === "--checks") checks = true;
		else if (a.startsWith("--")) throw new Error(`unknown flag: ${a}`);
		else rest.push(a);
	}
	runId = rest[0];
	if (many && runId) throw new Error("use a runId or --many, not both");
	if (!many && !runId) throw new Error("a runId or --many <file.json> is required");
	if (!repo) throw new Error("--repo <path> is required");
	if (!branch) throw new Error("--branch <name> is required");
	return { runId, many, repo, branch, base, checks };
}

/** The verified items of one finished run, as accepted items: only commits with a verified sha. */
export function itemsFromOutcome(
	runId: string,
	outcome: {
		repo?: string;
		startedAt?: string;
		lane?: string;
		summary?: Array<{ spec: string; lane?: string; worktree?: string; drift?: { verifiedSha?: string | null } }>;
	},
): AcceptedItem[] {
	return (outcome.summary ?? [])
		.filter((s) => s.drift?.verifiedSha && fetchSource(outcome, s))
		.map((s) => ({
			runId,
			spec: s.spec,
			sha: s.drift!.verifiedSha!,
			lane: s.lane ?? outcome.lane ?? runId,
			ranAt: outcome.startedAt ?? "",
			sourceRepo: fetchSource(outcome, s),
		}));
}

/** A `--many` file: the accepted items as written, each with the repo its commit lives in. */
export function parseAcceptedItems(text: string): AcceptedItem[] {
	const raw = JSON.parse(text) as unknown;
	const list = Array.isArray(raw) ? raw : ((raw as { items?: unknown[] }).items ?? []);
	return list.map((entry, i) => {
		const e = entry as Partial<AcceptedItem>;
		for (const key of ["runId", "spec", "sha", "lane", "ranAt"] as const) {
			if (typeof e[key] !== "string" || !e[key]!.trim()) throw new Error(`item ${i}: ${key} is required`);
		}
		if (e.sourceRepo !== undefined && typeof e.sourceRepo !== "string")
			throw new Error(`item ${i}: sourceRepo must be a string`);
		return {
			runId: e.runId!,
			spec: e.spec!,
			sha: e.sha!,
			lane: e.lane!,
			ranAt: e.ranAt!,
			...(e.sourceRepo ? { sourceRepo: e.sourceRepo } : {}),
		};
	});
}

if (import.meta.main) {
	const HARNESS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
	let args: LandArgs;
	try {
		args = parseLandArgs(process.argv.slice(2));
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		console.error(
			"usage: node src/swarms/land.ts <runId> | --many <file.json> --repo <path> --branch <name> [--base main] [--checks]",
		);
		process.exit(2);
	}
	let items: AcceptedItem[];
	try {
		if (args.many) {
			items = parseAcceptedItems(readFileSync(resolve(args.many), "utf8"));
		} else {
			const outcomePath = join(HARNESS_DIR, "runs", args.runId!, "outcome.json");
			if (!existsSync(outcomePath)) throw new Error(`outcome.json not found: ${outcomePath}`);
			const outcome = JSON.parse(readFileSync(outcomePath, "utf8")) as Parameters<typeof itemsFromOutcome>[1];
			items = itemsFromOutcome(args.runId!, outcome);
			if (!items.length) throw new Error(`No verified commits in ${args.runId}`);
		}
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		process.exit(1);
	}
	const port = gitIntegrationPort(taskfileChecks());
	const reportDir = join(HARNESS_DIR, reportDirFor(args.branch));
	const run = runIntegration(port, {
		repo: args.repo,
		branch: args.branch,
		base: args.base,
		items,
		...(args.checks ? { checksDir: join(reportDir, "checks") } : {}),
	});
	mkdirSync(reportDir, { recursive: true });
	const report = integrationReport({
		branch: run.branch,
		repo: args.repo,
		worktree: run.worktree,
		outcomes: run.outcomes,
		...(run.checks ? { checks: run.checks } : {}),
	});
	writeFileSync(join(reportDir, "report.json"), `${JSON.stringify({ ...run, repo: args.repo }, null, 2)}\n`);
	writeFileSync(join(reportDir, "report.md"), report);
	for (const o of run.outcomes) console.log(`${o.outcome.padEnd(10)} ${o.item.runId} ${o.item.spec} (${o.detail})`);
	const s = run.summary;
	console.log(`${args.branch}: landed ${s.landed}, conflicted ${s.conflicted}, missing ${s.missing}`);
	console.log(gitLogTail(run.worktree, Math.max(1, s.landed)));
	console.log(join(reportDir, "report.md"));
	process.exit(s.conflicted + s.missing > 0 ? 1 : 0);
}

/** The worktree's landed commits, newest last, for the operator reading the terminal. */
function gitLogTail(worktree: string, n: number): string {
	try {
		return execFileSync("git", ["log", "-n", String(n), "--oneline"], { cwd: worktree, encoding: "utf8" }).trim();
	} catch {
		return "";
	}
}

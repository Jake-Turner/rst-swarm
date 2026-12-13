/**
 * Headless self-hosted route for changes to the harness itself (supports both --backend pi and --backend vibe).
 * Usage: node src/swarms/harness-task.ts [--backend pi|vibe] [--base <ref>] <task.json> [budgetUsd]
 * task.json: { id, title, spec, acceptance }
 * One worker edits a harness worktree on branch loop/<id>-<stamp>; the self-gate
 * (typecheck + full test suite, sandboxed) is the only thing that can close the task.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Board } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { HARNESS_ROOT, makeHarnessWorktree, selfGate } from "../adapters/harness/self-gate.ts";
import { boardTools } from "../adapters/pi/swarm-tools.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { asWorkerTools, parseBackend, workerFactory } from "./workers.ts";

interface Spec {
	id: string;
	title: string;
	spec: string;
	acceptance: string;
}
const { backend, args: rest } = parseBackend(process.argv.slice(2));
const args = [...rest];
const at = args.indexOf("--base");
const base = at >= 0 ? args.splice(at, 2)[1] : undefined;
const [file, budget = "0.5"] = args;
const s: Spec = JSON.parse(readFileSync(file, "utf8"));
const dir = runDir(`harness-${s.id}`);
const trace = new JsonlTrace(join(dir, "trace.jsonl"));
const branch = `loop/${s.id}-${Date.now().toString(36)}`;
const wt = makeHarnessWorktree(branch, { base });
const mailbox = new Mailbox(["dev"], trace);
const board = new Board(trace, { build: selfGate(trace, () => wt) }, (n) => mailbox.unread(n));
board.create({
	id: s.id,
	kind: "build",
	title: s.title,
	eligible: ["dev"],
	maxAttempts: 4,
	spec: `${s.spec}\n\nACCEPTANCE: ${s.acceptance}\n\nThe gate stages your worktree, requires a test/**/*.test.ts file in the diff, and runs \`npm run typecheck\` and \`npm run check\` (node --test). Do not commit yourself.`,
});
const workers = await workerFactory(backend, dir);
const agent = await workers.create({
	name: "dev",
	cwd: wt,
	profile: "build",
	trace,
	sandbox: { ro: [HARNESS_ROOT], rw: [wt], cwd: wt },
	readRoots: [wt, `${HARNESS_ROOT}/vendor/pi/packages`, `${HARNESS_ROOT}/vendor/rst`],
	writeRoots: [wt],
	systemPrompt: `You are the developer for one change to a small TypeScript swarm harness (cwd = your git worktree, already on its branch). The repo is hexagonal: src/core holds pure ports and logic (no node:child_process, no pi imports), src/adapters hold adapters, src/swarms hold runnable compositions, test/ holds node:test tests (contract tests for ports, fake-model tests, no network, no API spend). Read docs/design.md §3 and the files the task names first. Make the smallest correct change and add tests that would fail without it. Run \`npm run typecheck\` and \`node --test <your test file>\` yourself before reporting. Node runs .ts directly: no parameter properties, no enums, imports end in .ts.\n${PROTOCOL}`,
	swarmTools: asWorkerTools(boardTools("dev", board)),
});
const outcome = await runSwarm({
	agents: [agent],
	mailbox,
	board,
	trace,
	budgetUsd: Number(budget),
	deadlineMs: 45 * 60_000,
	maxNudges: 4,
	briefs: { dev: "Claim your build task and do it." },
});
const t = board.get(s.id)!;
writeOutcome(dir, outcome, {
	backend: workers.backend,
	billing: workers.billing,
	task: s.id,
	branch,
	worktree: wt,
	status: t.status,
	verdicts: t.reports.map((r) => ({ verdict: r.verdict, summary: r.summary })),
});
console.log(
	JSON.stringify({
		dir,
		backend: workers.backend,
		branch,
		status: t.status,
		attempts: t.reports.length,
		reason: outcome.reason,
		costUsd: outcome.costUsd.toFixed(3),
		min: (outcome.durationMs / 60000).toFixed(1),
	}),
);
await agent.dispose();
process.exit(0);

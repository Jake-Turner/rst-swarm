/**
 * Build & Test swarm. Usage: node src/swarms/build.ts <tasks.json> <swarm|solo|bestof> [budgetUsd] [N]
 * tasks.json: [{ id, title, spec, acceptance, sources }]
 *  swarm : per task one builder + one RST tester, each task in its own worktree/branch swarm/<id>.
 *  solo  : one worker does the first task alone on branch baseline/<id> (the baseline floor).
 *  bestof: the first task attempted N times (default 3, max 5) by workers that cannot message each
 *          other, one branch bestof/<id>-<stamp>-<k> each (design §5's strong baseline).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Board } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { pickWinner } from "../core/metrics.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import { gateVerifier, makeWorktree, worktreeDrift, TTECH_ROOT } from "../adapters/ttech/gate.ts";
import { rstVerifier } from "../adapters/ttech/rst-verifier.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { asWorkerTools, parseBackend, workerFactory } from "./workers.ts";

interface Spec {
	id: string;
	title: string;
	spec: string;
	acceptance: string;
	sources: string[];
}
/** One build attempt: its build task B<k>, its worker, and its own worktree. */
interface Attempt {
	spec: Spec;
	taskId: string;
	agent: string;
	wt: string;
}
const { backend, args } = parseBackend(process.argv.slice(2));
const [file, mode = "swarm", budget = "0.5", nArg = "3"] = args;
if (!file || !["swarm", "solo", "bestof"].includes(mode))
	throw new Error("usage: build.ts [--backend pi|vibe] <tasks.json> <swarm|solo|bestof> [budgetUsd] [N]");
const specs: Spec[] = JSON.parse(readFileSync(file, "utf8"));
/** Independent workers in one run, capped so the run stays under 6 concurrent sessions. */
const N = Math.min(5, Math.max(1, Math.floor(Number(nArg)) || 3));
const chosen = mode === "solo" || mode === "bestof" ? specs.slice(0, 1) : specs;
const dir = runDir(`build-${mode}`);
const factory = await workerFactory(backend, dir);
const trace = new JsonlTrace(join(dir, "trace.jsonl"));
const clone = `${TTECH_ROOT}/clone`;
const prefix = mode === "solo" ? "baseline" : mode === "bestof" ? "bestof" : "swarm";
const branchOf = (s: Spec, k?: number) =>
	`${prefix}/${s.id}-${Date.now().toString(36)}${k === undefined ? "" : `-${k}`}`;

const attempts: Attempt[] = [];
for (const s of chosen) {
	// bestof: one attempt per worker, all on the same spec; solo: one worker; swarm: one builder per spec.
	const workers = mode === "bestof" ? Array.from({ length: N }, (_, j) => j + 1) : [undefined];
	for (const k of workers) {
		const n = attempts.length + 1;
		attempts.push({
			spec: s,
			taskId: `B${n}`,
			agent: mode === "bestof" ? `solo-${k}` : mode === "solo" ? "solo" : `builder-${n}`,
			wt: makeWorktree(branchOf(s, k)),
		});
	}
}
const testers = mode === "swarm" ? attempts.map((_, i) => `tester-${i + 1}`) : [];
const names = [...attempts.map((a) => a.agent), ...testers];
const mailbox = new Mailbox(names, trace);
const wtOf = new Map<string, string>();
for (const a of attempts) wtOf.set(a.taskId, a.wt);

const verifiedShas = new Map<string, string>();
const board = new Board(
	trace,
	{
		build: gateVerifier(trace, (t) => wtOf.get(t.id)!, undefined, {
			onCommit: (taskId, sha) => verifiedShas.set(taskId, sha),
		}),
		explore: rstVerifier({
			worktreeOf: (t) => wtOf.get(t.id)!,
			rstDirOf: (t) => join(dir, "rst", t.eligible[0]),
		}),
	},
	(n) => mailbox.unread(n),
);
attempts.forEach((a, i) => {
	board.create({
		id: a.taskId,
		kind: "build",
		title: a.spec.title,
		eligible: [a.agent],
		maxAttempts: 4,
		meta: { spec: a.spec.id },
		spec: `${a.spec.spec}\n\nACCEPTANCE: ${a.spec.acceptance}\nSOURCES: ${a.spec.sources.join(", ")}\n\nThe harness gate: stages your worktree, requires at least one tests/**/*.test.ts file in the diff, runs scripts/hooks/pre-commit.mjs --check-only and the related vitest unit tests. Do not commit yourself.`,
	});
	if (!testers[i]) return;
	const x = `X${i + 1}`;
	wtOf.set(x, a.wt);
	board.create({
		id: x,
		kind: "explore",
		title: `Explore: ${a.spec.title}`,
		eligible: [testers[i]!],
		after: [a.taskId],
		spec: `Exploratory test of ${a.taskId} (${a.spec.title}). Report findings as Problem / Example / Oracle, quoting the exact bash commands behind each finding (the harness replays up to 3 of them).`,
	});
});

const BUILDER = (s: Spec) =>
	`You are the BUILDER for task "${s.title}" in the TTech/waas repo (cwd = your own git worktree, already on its branch). Read CLAUDE.md/AGENTS.md conventions as needed, read the sources, make the smallest correct change, and add or extend a unit test under tests/ that would fail without your change. Run the relevant vitest unit tests yourself (npx vitest run -p unit <file>) and npx tsc --noEmit on touched files before reporting. Keep the diff small. If the task turns out to be already done or wrong, report blocked with evidence. After your build task is verified, any further change needs a new report; never commit yourself.`;
const TESTER = (
	s: Spec,
	dir: string,
) => `You are the TESTER for task "${s.title}" (Rapid Software Testing style). Your builder works in the same worktree (cwd). Do not edit source files; you may write probe tests ONLY under tests/probes/ (never committed).

Your session is an accountable RST session: the harness records everything in ${dir}. Work through it, do not summarise it afterwards:
- Declare what your time is going on with rst_mode (T = test design and execution, B = bug investigation, S = setup) whenever your activity switches. You never record times.
- Write notes as they happen with rst_note (no clock times).
- Record every problem you recognise with rst_finding: problem, a concrete example someone can repeat, and the oracle that let you recognise it (spec/ADR text, consistency, user expectation, comparable product, purpose, image, history). Never assign severity or priority; the client decides.
- Record obstacles and questions with rst_issue, and what you did not test with rst_not_covered. Silence on what you skipped is a red flag.
- While the builder works, read the sources and the builder's diff (git diff) and message the builder early about any problem you see, with a concrete example.
- When B is verified, claim your explore task and probe edges and failure paths with real experiments (run tests, write probes).
- Finish with rst_end: pass a markdown narrative with a '## Charter', a testing story that includes '### How good the testing was', and '## Not covered'. No certainty words ('works', 'verified that'), no severity words, no clock times. If lint problems come back, fix the narrative and call rst_end again until it is accepted.
- Only then report your explore task, citing the sheet path ${dir}/sheet.md.`;

const sandboxOf = (wt: string) => ({ ro: [TTECH_ROOT], rw: [wt, `${clone}/.git`, `${clone}/node_modules`], cwd: wt });
const othersOf = (name: string) => names.filter((n) => n !== name);

function builderAgent(a: Attempt) {
	// bestof workers get the same prompt as solo but no teammates and no mail tools: they are independent.
	const teammates = mode === "bestof" ? [] : othersOf(a.agent);
	return factory.create({
		name: a.agent,
		cwd: a.wt,
		profile: "build",
		trace,
		sandbox: sandboxOf(a.wt),
		readRoots: [a.wt],
		writeRoots: [a.wt],
		systemPrompt: `${BUILDER(a.spec)}\nTeammates: ${teammates.join(", ") || "none"}.\n${PROTOCOL}`,
		swarmTools: asWorkerTools([
			...(teammates.length ? mailTools(a.agent, mailbox, teammates) : []),
			...boardTools(a.agent, board),
		]),
		unread: () => mailbox.unread(a.agent),
	});
}

function testerAgent(a: Attempt, i: number) {
	const name = testers[i]!;
	const rstDir = join(dir, "rst", name);
	return factory.create({
		name,
		cwd: a.wt,
		profile: "build",
		trace,
		sandbox: sandboxOf(a.wt),
		readRoots: [a.wt],
		writeRoots: [join(a.wt, "tests/probes")],
		systemPrompt: `${TESTER(a.spec, rstDir)}\nTeammates: ${othersOf(name).join(", ") || "none"}.\n${PROTOCOL}`,
		swarmTools: asWorkerTools([...mailTools(name, mailbox, othersOf(name)), ...boardTools(name, board)]),
		rst: { dir: rstDir, toolbox: join(dir, "rst", "toolbox") },
	});
}

const agents = await Promise.all([
	...attempts.map(builderAgent),
	...(mode === "swarm" ? attempts.map(testerAgent) : []),
]);
const briefs: Record<string, string> = {};
for (const a of attempts) briefs[a.agent] = "Claim your build task and do it. Task spec follows on claim.";
attempts.forEach((a, i) => {
	if (testers[i])
		briefs[testers[i]!] =
			`Start your charter and review the sources now; your explore task unlocks when the build is verified. Message ${a.agent} with concrete problems.`;
});
const outcome = await runSwarm({
	agents,
	mailbox,
	board,
	trace,
	budgetUsd: Number(budget),
	deadlineMs: 45 * 60_000,
	maxNudges: 4,
	briefs,
});
// Await the close: it emits session_shutdown, which is when rst writes each tester's summary.json.
for (const a of agents) await a.close();
const readRstSummary = (name: string) => {
	const p = join(dir, "rst", name, "summary.json");
	return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined;
};
// One row per build task in every mode; bestof's rows are its N attempts, read by run-reader.
const summary = attempts.map((a, i) => {
	const b = board.get(a.taskId)!;
	const x = testers[i] ? board.get(`X${i + 1}`) : undefined;
	return {
		spec: a.spec.id,
		title: a.spec.title,
		worktree: a.wt,
		drift: worktreeDrift(a.wt, verifiedShas.get(a.taskId)),
		build: { status: b.status, attempts: b.reports.length, verdicts: b.reports.map((r) => r.verdict) },
		explore: x
			? {
					status: x.status,
					findings: x.reports.map((r) => ({ summary: r.summary, evidence: r.evidence })),
					rst: readRstSummary(testers[i]!),
				}
			: undefined,
	};
});
// Best-of succeeds if any attempt passes the gate: the winner is the first gate_pass in the trace.
const winner =
	mode === "bestof"
		? pickWinner(
				readFileSync(trace.path, "utf8")
					.split("\n")
					.filter((l) => l.trim())
					.map((l) => JSON.parse(l) as { kind: string; id?: string; t: number }),
				attempts.map((a) => a.taskId),
			)
		: undefined;
const billing = { backend: factory.backend, billing: factory.billing };
writeOutcome(
	dir,
	outcome,
	winner === undefined ? { mode, summary, ...billing } : { mode, summary, winner, ...billing },
);
console.log(
	JSON.stringify({
		dir,
		mode,
		reason: outcome.reason,
		costUsd: outcome.costUsd.toFixed(3),
		min: (outcome.durationMs / 60000).toFixed(1),
		board: board.list().map((t) => `${t.id}:${t.status}/${t.reports.length}`),
		...(winner === undefined ? {} : { winner }),
	}),
);
process.exit(0);

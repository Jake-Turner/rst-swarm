/**
 * Build & Test swarm. Usage: node src/swarms/build.ts [--backend pi|vibe] [--root <repo>] [--gate <cmd> | --lab <lab.json>] [--prune] <tasks.json> <swarm|solo|bestof> [budgetUsd] [N]
 *  --root: the target repo root (a clone at <root>/clone; worktrees under <root>/wt), default TTECH_ROOT.
 *  --gate: a shell command run in the worktree (via sandboxedShellFor(root)) as the whole gate; default
 *          TTech's pre-commit.mjs --check-only + lint + vitest. It replaces only the checks, not the
 *          requirement of a non-empty diff, and it does not need TTech's tests/ test-file convention.
 * tasks.json: [{ id, title, spec, acceptance, sources }]
 *  swarm : per task one builder + one RST tester, each task in its own worktree/branch swarm/<id>.
 *  solo  : one worker does the first task alone on branch baseline/<id> (the baseline floor).
 *  bestof: the first task attempted N times (default 3, max 5) by workers that cannot message each
 *          other, one branch bestof/<id>-<stamp>-<k> each (design §5's strong baseline).
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Board, type Task } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { pickWinner } from "../core/metrics.ts";
import { gateCommandFor, parseLabContract, preflight, runnerOutside } from "../core/lab-contract.ts";
import { runSwarm } from "../core/swarm.ts";
import { closeRunWorktrees } from "../core/worktree-disposition.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { sandboxProbeRunner } from "../adapters/sandbox/lab-probe.ts";
import { gitWorktreeArchive } from "../adapters/git/worktree-archive.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import {
	gateVerifier,
	makeWorktree,
	sandboxedShellFor,
	sandboxedSyntaxCheckFor,
	worktreeDrift,
} from "../adapters/ttech/gate.ts";
import { rstVerifier } from "../adapters/ttech/rst-verifier.ts";
import { PROTOCOL, runDir, writeLabBroken, writeOutcome } from "./common.ts";
import { gardenRun, loadVaultBrief } from "./garden.ts";
import { testerPrompt } from "./prompts.ts";
import { asWorkerTools, parseSwarmArgs, workerFactory } from "./workers.ts";

interface Spec {
	id: string;
	title: string;
	spec: string;
	acceptance: string;
	sources: string[];
	/** The risks and oracles the task names: the gate runs the heavy checks they call for (cs19). */
	risks?: string[];
	oracles?: string[];
}
/** One build attempt: its build task B<k>, its worker, and its own worktree. */
interface Attempt {
	spec: Spec;
	taskId: string;
	agent: string;
	wt: string;
}
const { backend, root, gate, prune, lab: labFile, args } = parseSwarmArgs(process.argv.slice(2));
const [file, mode = "swarm", budget = "0.5", nArg = "3"] = args;
if (!file || !["swarm", "solo", "bestof"].includes(mode))
	throw new Error(
		"usage: build.ts [--backend pi|vibe] [--root <repo>] [--gate <cmd> | --lab <lab.json>] [--prune] <tasks.json> <swarm|solo|bestof> [budgetUsd] [N]",
	);
const specs: Spec[] = JSON.parse(readFileSync(file, "utf8"));
/** Independent workers in one run, capped so the run stays under 6 concurrent sessions. */
const N = Math.min(5, Math.max(1, Math.floor(Number(nArg)) || 3));
const chosen = mode === "solo" || mode === "bestof" ? specs.slice(0, 1) : specs;
const dir = runDir(`build-${mode}`);
const factory = await workerFactory(backend, dir);
const trace = new JsonlTrace(join(dir, "trace.jsonl"));
const lab = labFile ? parseLabContract(JSON.parse(readFileSync(labFile, "utf8"))) : undefined;
if (lab) {
	// P11: a broken lab is refused before any worktree or worker exists.
	if (lab.root !== root) throw new Error(`lab ${lab.project} is for ${lab.root}, but --root is ${root}`);
	const pf = await preflight(lab, sandboxProbeRunner(root, lab.readOnly));
	trace.write({ kind: "lab_preflight", project: lab.project, ok: pf.ok, failures: pf.failures });
	if (!pf.ok) {
		writeLabBroken(dir, lab.project, pf.failures);
		console.error(JSON.stringify({ dir, reason: "lab-broken", failures: pf.failures }));
		process.exit(2);
	}
}
const gateCmd = gate ?? (lab ? gateCommandFor(lab) : undefined);
const clone = existsSync(`${root}/clone/.git`) ? `${root}/clone` : root;
const prefix = mode === "solo" ? "baseline" : mode === "bestof" ? "bestof" : "swarm";
const branchOf = (s: Spec, k?: number) =>
	`${prefix}/${s.id}-${Date.now().toString(36)}${k === undefined ? "" : `-${k}`}`;

/** What the board tells a builder its gate will do: the TTech default, or the custom command. */
const TTECH_GATE =
	"The harness gate: stages your worktree, requires at least one tests/**/*.test.ts file in the diff, runs scripts/hooks/pre-commit.mjs --check-only and the related vitest unit tests. Do not commit yourself.";
const gateNote = (g?: string) =>
	g === undefined
		? TTECH_GATE
		: `The harness gate: stages your worktree, requires a non-empty diff, then runs \`${g}\` inside the sandbox. It commits to your branch only if that exits 0. Do not commit yourself.`;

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
			wt: makeWorktree(branchOf(s, k), root),
		});
	}
}
if (lab)
	for (const a of attempts) if (!runnerOutside(lab, a.wt)) throw new Error(`lab runner is inside worktree ${a.wt}`);
const testers = mode === "swarm" ? attempts.map((_, i) => `tester-${i + 1}`) : [];
const names = [...attempts.map((a) => a.agent), ...testers];
const mailbox = new Mailbox(names, trace);
const wtOf = new Map<string, string>();
for (const a of attempts) wtOf.set(a.taskId, a.wt);

const verifiedShas = new Map<string, string>();
/** The risks and oracles a build task's spec carries: what its gate selects heavy checks by. */
const risksOf = (t: Task) => (t.meta.risks as string[] | undefined) ?? [];
const board = new Board(
	trace,
	{
		build: gateVerifier(trace, (t) => wtOf.get(t.id)!, sandboxedShellFor(root, { roOver: lab?.readOnly }), {
			gate: gateCmd,
			risksOf,
			onCommit: (taskId, sha) => verifiedShas.set(taskId, sha),
		}),
		explore: rstVerifier({
			worktreeOf: (t) => wtOf.get(t.id)!,
			rstDirOf: (t) => join(dir, "rst", t.eligible[0]),
			shell: sandboxedShellFor(root),
			syntaxCheck: sandboxedSyntaxCheckFor(root),
		}),
	},
	(n) => mailbox.unread(n),
);
attempts.forEach((a, i) => {
	const vaultBrief = loadVaultBrief({ root, spec: a.spec.id, title: a.spec.title });
	board.create({
		id: a.taskId,
		kind: "build",
		title: a.spec.title,
		eligible: [a.agent],
		maxAttempts: 4,
		meta: { spec: a.spec.id, risks: [...(a.spec.risks ?? []), ...(a.spec.oracles ?? [])] },
		spec: [
			a.spec.spec,
			`ACCEPTANCE: ${a.spec.acceptance ?? ""}\nSOURCES: ${(a.spec.sources ?? []).join(", ")}`,
			vaultBrief,
			gateNote(gateCmd),
		]
			.filter(Boolean)
			.join("\n\n"),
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
		spec: [
			`Exploratory test of ${a.taskId} (${a.spec.title}).`,
			vaultBrief,
			"Report findings as Problem / Example / Oracle, quoting the exact bash commands behind each finding (the harness replays up to 3 of them).",
		]
			.filter(Boolean)
			.join("\n\n"),
	});
});

const BUILDER = (s: Spec) =>
	`You are the BUILDER for task "${s.title}" in ${gateCmd === undefined ? "the TTech/waas repo" : `the repo rooted at ${root}`} (cwd = your own git worktree, already on its branch). Read CLAUDE.md/AGENTS.md conventions as needed, read the sources, make the smallest correct change, and add or extend a test that would fail without your change. Run the relevant ${gateCmd === undefined ? "vitest unit tests yourself (npx vitest run -p unit <file>) and npx tsc --noEmit on touched files" : `checks yourself (the harness runs \`${gateCmd}\`)`} before reporting. ONLY if your change alters visible UI/HTML (never for CLI/backend/library repos), serve the built site over http://127.0.0.1:<port> (wait until curl returns 200; never use file://), capture purposeful screenshots into $EVIDENCE_DIR using \`agent-browser\` that specifically demonstrate the fix, verify each PNG is non-blank (> 8 KB), and write $EVIDENCE_DIR/manifest.json as [{"file":"...png","purpose":"One-sentence statement of what this screenshot proves","url":"/path","viewport":"390x844"}]. Keep the diff small. If the task turns out to be already done or wrong, report blocked with evidence. After your build task is verified, any further change needs a new report; never commit yourself.`;
const testerOpening = (s: Spec) =>
	`You are the TESTER for task "${s.title}" (Rapid Software Testing style). Your builder works in the same worktree (cwd).`;

const sandboxOf = (wt: string, name: string) => {
	const evidenceDir = join(dir, "evidence", name);
	mkdirSync(evidenceDir, { recursive: true });
	const rw = [wt, `${clone}/.git`];
	if (existsSync(`${clone}/node_modules`)) rw.push(`${clone}/node_modules`);
	return { ro: [root], rw, cwd: wt, evidenceDir };
};
const othersOf = (name: string) => names.filter((n) => n !== name);

function builderAgent(a: Attempt) {
	// bestof workers get the same prompt as solo but no teammates and no mail tools: they are independent.
	const teammates = mode === "bestof" ? [] : othersOf(a.agent);
	return factory.create({
		name: a.agent,
		cwd: a.wt,
		profile: "build",
		trace,
		sandbox: sandboxOf(a.wt, a.agent),
		readRoots: [a.wt],
		writeRoots: [a.wt],
		systemPrompt: `${BUILDER(a.spec)}\nVisual evidence: \`agent-browser\` is on PATH and \`$EVIDENCE_DIR\` is writable. For UI/HTML changes, render and capture before/after screenshots into \`$EVIDENCE_DIR/*.png\` (\`agent-browser open <url>\`, \`agent-browser screenshot $EVIDENCE_DIR/after.png\`, \`agent-browser close\`) so the founder can inspect and accept directly from the dashboard.\nTeammates: ${teammates.join(", ") || "none"}.\n${PROTOCOL}`,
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
		sandbox: sandboxOf(a.wt, name),
		readRoots: [a.wt],
		writeRoots: [join(a.wt, "tests/probes")],
		systemPrompt: `${testerPrompt({ opening: testerOpening(a.spec), rstDir, roleRules: ["While the builder works, read the sources and the builder's diff (git diff) and message the builder early about any problem you see, with a concrete example.", "When B is verified, claim your explore task and probe edges and failure paths with real experiments (run tests, write probes)."] })}\nTeammates: ${othersOf(name).join(", ") || "none"}.\n${PROTOCOL}`,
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
		build: {
			status: b.status,
			attempts: b.reports.length,
			verdicts: b.reports.map((r) => r.verdict),
		},
		explore: x
			? {
					status: x.status,
					findings: x.reports.map((r) => ({
						summary: r.summary,
						evidence: r.evidence,
					})),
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
// P9: capture every worktree's uncommitted work into the run dir; remove only with --prune.
const dispositions = closeRunWorktrees(
	gitWorktreeArchive(),
	attempts.map((a) => a.wt),
	{ runDir: dir, remove: prune, trace },
);
writeOutcome(
	dir,
	outcome,
	winner === undefined
		? { mode, repo: clone, dispositions, summary, ...billing }
		: { mode, repo: clone, dispositions, summary, winner, ...billing },
);
try {
	await gardenRun(dir);
} catch {
	// non-fatal: build outcome is already recorded
}
console.log(
	JSON.stringify({
		dir,
		mode,
		reason: outcome.reason,
		costUsd: outcome.costUsd.toFixed(3),
		min: (outcome.durationMs / 60000).toFixed(1),
		board: board.list().map((t) => `${t.id}:${t.status}/${t.reports.length}`),
		kept: dispositions.filter((d) => d.action === "kept").length,
		...(winner === undefined ? {} : { winner }),
	}),
);
process.exit(0);

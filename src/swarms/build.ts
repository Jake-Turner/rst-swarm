/**
 * Build & Test swarm. Usage: node src/swarms/build.ts <tasks.json> <swarm|solo> [budgetUsd]
 * tasks.json: [{ id, title, spec, acceptance, sources }]
 *  swarm: per task one builder + one RST tester, each task in its own worktree/branch swarm/<id>.
 *  solo : one worker does the first task alone on branch baseline/<id> (the baseline).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Board, type Verifier } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { createLiveAgent } from "../adapters/pi/live-agent.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import { gateVerifier, makeWorktree, TTECH_ROOT } from "../adapters/ttech/gate.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";

interface Spec { id: string; title: string; spec: string; acceptance: string; sources: string[] }
const [file, mode = "swarm", budget = "0.5"] = process.argv.slice(2);
const specs: Spec[] = JSON.parse(readFileSync(file, "utf8"));
const chosen = mode === "solo" ? specs.slice(0, 1) : specs;
const dir = runDir(`build-${mode}`);
const trace = new JsonlTrace(join(dir, "trace.jsonl"));
const clone = `${TTECH_ROOT}/clone`;

const roles = chosen.flatMap((s, i) => (mode === "solo" ? [{ name: "solo", role: "builder" as const, s }] : [{ name: `builder-${i + 1}`, role: "builder" as const, s }, { name: `tester-${i + 1}`, role: "tester" as const, s }]));
const names = roles.map((r) => r.name);
const mailbox = new Mailbox(names, trace);
const wtOf = new Map<string, string>();
for (const s of chosen) wtOf.set(s.id, makeWorktree(`${mode === "solo" ? "baseline" : "swarm"}/${s.id}-${Date.now().toString(36)}`));

const toolCalls = (agent: string, tool: string) => readFileSync(trace.path, "utf8").split("\n").filter((l) => l.includes(`"kind":"tool","agent":"${agent}","tool":"${tool}"`)).length;
const exploreVerifier: Verifier = {
	async verify(task, r) {
		const n = toolCalls(task.owner!, "bash");
		if (n < 2) return { ok: false, detail: `UNSUPPORTED: you ran ${n} shell commands; exploration needs real experiments` };
		if (!/problem|finding|no problems|issue/i.test(r.summary + r.evidence)) return { ok: false, detail: "report findings as Problem / Example / Oracle (or say explicitly that you found no problems and what you tried)" };
		return { ok: true, detail: `findings recorded (${n} shell commands run)` };
	},
};
const board = new Board(trace, { build: gateVerifier(trace, (t) => wtOf.get(t.meta.spec as string)!), explore: exploreVerifier }, (n) => mailbox.unread(n));
chosen.forEach((s, i) => {
	const b = mode === "solo" ? "solo" : `builder-${i + 1}`;
	board.create({ id: `B${i + 1}`, kind: "build", title: s.title, eligible: [b], maxAttempts: 4, meta: { spec: s.id }, spec: `${s.spec}\n\nACCEPTANCE: ${s.acceptance}\nSOURCES: ${s.sources.join(", ")}\n\nThe harness gate: stages your worktree, requires at least one tests/**/*.test.ts file in the diff, runs scripts/hooks/pre-commit.mjs --check-only and the related vitest unit tests. Do not commit yourself.` });
	if (mode !== "solo") board.create({ id: `X${i + 1}`, kind: "explore", title: `Explore: ${s.title}`, eligible: [`tester-${i + 1}`], after: [`B${i + 1}`], spec: `Exploratory test of B${i + 1} (${s.title}). Report findings as Problem / Example / Oracle.` });
});

const BUILDER = (s: Spec) => `You are the BUILDER for task "${s.title}" in the TTech/waas repo (cwd = your own git worktree, already on its branch). Read CLAUDE.md/AGENTS.md conventions as needed, read the sources, make the smallest correct change, and add or extend a unit test under tests/ that would fail without your change. Run the relevant vitest unit tests yourself (npx vitest run -p unit <file>) and npx tsc --noEmit on touched files before reporting. Keep the diff small. If the task turns out to be already done or wrong, report blocked with evidence.`;
const TESTER = (s: Spec) => `You are the TESTER for task "${s.title}" (Rapid Software Testing style). Your builder works in the same worktree (cwd). Do not edit source files; you may write probe tests ONLY under tests/probes/ (never committed). First write yourself a short charter: mission, the risks, and your oracles (the ADR/spec text, consistency with similar code, user expectations, claims in docs). While the builder works, read the sources and the builder's diff (git diff), and message the builder early about any problem you see, with a concrete example. When B is verified, claim your explore task: probe edges and failure paths with real experiments (run tests, write probes), then report findings as Problem / Example / Oracle, plus what you did NOT cover.`;

const agents = await Promise.all(roles.map((r) => {
	const wt = wtOf.get(r.s.id)!;
	return createLiveAgent({
		name: r.name, cwd: wt, profile: "build", trace,
		sandbox: { ro: [TTECH_ROOT], rw: [wt, `${clone}/.git`, `${clone}/node_modules`], cwd: wt },
		readRoots: [wt], writeRoots: r.role === "builder" ? [wt] : [join(wt, "tests/probes")],
		systemPrompt: `${r.role === "builder" ? BUILDER(r.s) : TESTER(r.s)}\nTeammates: ${names.filter((n) => n !== r.name).join(", ") || "none"}.\n${PROTOCOL}`,
		swarmTools: [...(names.length > 1 ? mailTools(r.name, mailbox, names.filter((n) => n !== r.name)) : []), ...boardTools(r.name, board)],
	});
}));
const outcome = await runSwarm({
	agents, mailbox, board, trace, budgetUsd: Number(budget), deadlineMs: 45 * 60_000, maxNudges: 4,
	briefs: Object.fromEntries(roles.map((r, i) => [r.name, r.role === "builder" ? `Claim your build task and do it. Task spec follows on claim.` : `Start your charter and review the sources now; your explore task unlocks when the build is verified. Message builder-${Math.floor(i / 2) + 1} with concrete problems.`])),
});
const summary = chosen.map((s, i) => {
	const wt = wtOf.get(s.id)!;
	const b = board.get(`B${i + 1}`)!;
	const x = board.get(`X${i + 1}`);
	return { spec: s.id, title: s.title, worktree: wt, build: { status: b.status, attempts: b.reports.length, verdicts: b.reports.map((r) => r.verdict) }, explore: x ? { status: x.status, findings: x.reports.map((r) => ({ summary: r.summary, evidence: r.evidence })) } : undefined };
});
writeOutcome(dir, outcome, { mode, summary });
console.log(JSON.stringify({ dir, mode, reason: outcome.reason, costUsd: outcome.costUsd.toFixed(3), min: (outcome.durationMs / 60000).toFixed(1), board: board.list().map((t) => `${t.id}:${t.status}/${t.reports.length}`) }));
for (const a of agents) a.dispose();
process.exit(0);

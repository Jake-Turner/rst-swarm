/**
 * Exploration swarm: rst testers, one per charter, look for problems that threaten value in a target repo.
 * No builders. Testers share leads by mail, record everything as rst sessions, and report one explore
 * task each; the rst verifier accepts a report only if its sheet closed clean and its cited commands replay.
 * Usage: node src/swarms/explore.ts [--backend pi|vibe] <charters.json> [budgetUsd] [minutes]
 * charters.json: [{ id, title, charter }] or { root?, about?, stakeholders?, charters } (at most 5)
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Board } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import { makeWorktree, sandboxedShellFor, TTECH_ROOT } from "../adapters/ttech/gate.ts";
import { rstVerifier } from "../adapters/ttech/rst-verifier.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { asWorkerTools, parseBackend, workerFactory } from "./workers.ts";

export interface Charter {
	id: string;
	title: string;
	charter: string;
}

export interface ExploreSpec {
	root: string;
	about: string;
	stakeholders: string;
	charters: Charter[];
}

export function parseExploreSpec(raw: unknown): ExploreSpec {
	const obj: Partial<ExploreSpec> = Array.isArray(raw) ? { charters: raw } : (raw as Partial<ExploreSpec>);
	return {
		root: obj.root ?? TTECH_ROOT,
		about: obj.about ?? "the TTech/waas repo, a website-as-a-service platform for churches and charities",
		stakeholders: obj.stakeholders ?? "its customers, their visitors or TTech",
		charters: (obj.charters ?? []).slice(0, 5),
	};
}

const EXPLORER = (spec: ExploreSpec, c: Charter, rstDir: string) =>
	`You are an exploratory TESTER (Rapid Software Testing) on ${spec.about}. cwd is your own git worktree of the repo. Your mission: find important problems that threaten value for ${spec.stakeholders} in this area: ${c.title}. Do not edit source files; you may write probes ONLY under tests/probes/ (never committed). Run tests with --maxWorkers=1 (the machine is shared).

Your session is an accountable RST session: the harness records everything in ${rstDir}. Work through it, do not summarise it afterwards:
- Declare what your time is going on with rst_mode (T = test design and execution, B = bug investigation, S = setup) whenever your activity switches. You never record times.
- Write notes as they happen with rst_note (no clock times).
- Record every problem you recognise with rst_finding: problem, a concrete example someone can repeat, and the oracle that let you recognise it (ADR/spec text, consistency, user expectation, comparable product, purpose, statute, history). Say who it hurts. Never assign severity or priority; the client decides.
- Record obstacles and questions with rst_issue, and what you did not test with rst_not_covered. Silence on what you skipped is a red flag.
- Prefer real experiments (unit tests, probes calling the code) over reading alone. A problem you can show beats one you suspect; say which it is.
- Share leads with your teammates by message when you see something in their area, and read theirs: a pattern in one area often repeats in another. Do not duplicate their findings.
- Finish with rst_end: a markdown narrative with '## Charter', a testing story that includes '### How good the testing was', and '## Not covered'. No certainty words ('works', 'verified that'), no severity words, no clock times. If lint problems come back, fix the narrative and call rst_end again until it is accepted.
- Only then report your explore task, citing the sheet path ${rstDir}/sheet.md.`;

if (import.meta.main) {
	const { backend, args } = parseBackend(process.argv.slice(2));
	const [file, budget = "1.0", minutes = "30"] = args;
	if (!file) throw new Error("usage: explore.ts [--backend pi|vibe] <charters.json> [budgetUsd] [minutes]");
	const spec = parseExploreSpec(JSON.parse(readFileSync(file, "utf8")));
	const { charters, root } = spec;
	const dir = runDir("explore");
	const factory = await workerFactory(backend, dir);
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	const clone = `${root}/clone`;
	const stamp = Date.now().toString(36);
	const names = charters.map((c) => `tester-${c.id}`);
	const mailbox = new Mailbox(names, trace);
	const wtOf = new Map(charters.map((c) => [`X-${c.id}`, makeWorktree(`explore/${c.id}-${stamp}`, root)]));
	const board = new Board(
		trace,
		{
			explore: rstVerifier({
				worktreeOf: (t) => wtOf.get(t.id)!,
				rstDirOf: (t) => join(dir, "rst", t.eligible[0]),
				shell: sandboxedShellFor(root),
			}),
		},
		(n) => mailbox.unread(n),
	);
	for (const c of charters)
		board.create({
			id: `X-${c.id}`,
			kind: "explore",
			title: c.title,
			eligible: [`tester-${c.id}`],
			spec: `CHARTER: ${c.charter}\n\nReport findings as Problem / Example / Oracle, quoting the exact bash commands behind each finding (the harness replays up to 3 of them).`,
		});

	const agents = await Promise.all(
		charters.map((c) => {
			const name = `tester-${c.id}`;
			const wt = wtOf.get(`X-${c.id}`)!;
			const rstDir = join(dir, "rst", name);
			const peers = names.filter((n) => n !== name);
			return factory.create({
				name,
				cwd: wt,
				profile: "build",
				trace,
				sandbox: { ro: [root], rw: [wt, `${clone}/.git`, `${clone}/node_modules`], cwd: wt },
				readRoots: [wt],
				writeRoots: [join(wt, "tests/probes")],
				systemPrompt: `${EXPLORER(spec, c, rstDir)}\nTeammates: ${peers.join(", ")}.\n${PROTOCOL}`,
				swarmTools: asWorkerTools([...mailTools(name, mailbox, peers), ...boardTools(name, board)]),
				unread: () => mailbox.unread(name),
				rst: { dir: rstDir, toolbox: join(dir, "rst", "toolbox") },
			});
		}),
	);
	const outcome = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		budgetUsd: Number(budget),
		deadlineMs: Number(minutes) * 60_000,
		maxNudges: 4,
		briefs: Object.fromEntries(names.map((n) => [n, "Claim your explore task and start your charter."])),
	});
	// Await the close: it emits session_shutdown, which is when rst writes each tester's summary.json.
	for (const a of agents) await a.close();
	const rstSummary = (name: string) => {
		const p = join(dir, "rst", name);
		return existsSync(join(p, "summary.json"))
			? JSON.parse(readFileSync(join(p, "summary.json"), "utf8"))
			: undefined;
	};
	const summary = charters.map((c) => {
		const x = board.get(`X-${c.id}`)!;
		return {
			spec: c.id,
			title: c.title,
			worktree: wtOf.get(x.id),
			explore: {
				status: x.status,
				findings: x.reports.map((r) => ({ summary: r.summary, evidence: r.evidence })),
				rst: rstSummary(`tester-${c.id}`),
			},
		};
	});
	writeOutcome(dir, outcome, { mode: "explore", root, summary, backend: factory.backend, billing: factory.billing });
	console.log(
		JSON.stringify({
			dir,
			reason: outcome.reason,
			costUsd: outcome.costUsd.toFixed(3),
			min: (outcome.durationMs / 60000).toFixed(1),
			board: board.list().map((t) => `${t.id}:${t.status}/${t.reports.length}`),
		}),
	);
	process.exit(0);
}

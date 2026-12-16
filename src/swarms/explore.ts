/**
 * Exploration swarm: rst testers, one per charter, look for problems that threaten value in a target repo.
 * No builders. Testers share leads by mail, record everything as rst sessions, and report one explore
 * task each; the rst verifier accepts a report only if its sheet closed clean and its cited commands replay.
 * Usage: node src/swarms/explore.ts [--backend pi|vibe] [--prune] <charters.json> [budgetUsd] [minutes]
 * charters.json: [{ id, title, charter }] or { root?, about?, stakeholders?, charters } (at most 5)
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Board } from "../core/board.ts";
import { classifyOracles, type OracleFinding } from "../core/hiccups.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { closeRunWorktrees } from "../core/worktree-disposition.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { gitWorktreeArchive } from "../adapters/git/worktree-archive.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import {
	gitDirFor,
	makeWorktree,
	sandboxedShellFor,
	sandboxedSyntaxCheckFor,
	TTECH_ROOT,
} from "../adapters/ttech/gate.ts";
import { rstVerifier } from "../adapters/ttech/rst-verifier.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { runDebrief } from "./debrief.ts";
import { loadVaultBrief } from "./garden.ts";
import { testerPrompt } from "./prompts.ts";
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

const explorerOpening = (spec: ExploreSpec, c: Charter) =>
	`You are an exploratory TESTER (Rapid Software Testing) on ${spec.about}. cwd is your own git worktree of the repo. Your mission: find important problems that threaten value for ${spec.stakeholders} in this area: ${c.title}.`;

if (import.meta.main) {
	const prune = process.argv.includes("--prune");
	const { backend, args } = parseBackend(process.argv.slice(2).filter((a) => a !== "--prune"));
	const [file, budget = "1.0", minutes = "30"] = args;
	if (!file) throw new Error("usage: explore.ts [--backend pi|vibe] [--prune] <charters.json> [budgetUsd] [minutes]");
	const spec = parseExploreSpec(JSON.parse(readFileSync(file, "utf8")));
	const { charters, root } = spec;
	const dir = runDir("explore");
	const factory = await workerFactory(backend, dir);
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	const gitDir = gitDirFor(root);
	const repoDir = gitDir === `${root}/clone/.git` ? `${root}/clone` : root;
	const nodeModulesDir = `${repoDir}/node_modules`;
	const stamp = Date.now().toString(36);
	const names = charters.map((c) => `tester-${c.id}`);
	const mailbox = new Mailbox(names, trace);
	const wtOf = new Map(charters.map((c) => [`X-${c.id}`, makeWorktree(`explore/${c.id}-${stamp}`, root)]));
	const replayEvidence = join(dir, "evidence", "replay");
	mkdirSync(replayEvidence, { recursive: true });
	const board = new Board(
		trace,
		{
			explore: rstVerifier({
				worktreeOf: (t) => wtOf.get(t.id)!,
				rstDirOf: (t) => join(dir, "rst", t.eligible[0]),
				// Its own scratch evidence dir: a replay never overwrites the tester's screenshots.
				shell: sandboxedShellFor(root, { evidenceDir: replayEvidence }),
				syntaxCheck: sandboxedSyntaxCheckFor(root),
			}),
		},
		(n) => mailbox.unread(n),
	);
	for (const c of charters) {
		const vaultBrief = loadVaultBrief({ root, spec: c.id, title: c.title });
		board.create({
			id: `X-${c.id}`,
			kind: "explore",
			title: c.title,
			eligible: [`tester-${c.id}`],
			spec: [
				`CHARTER: ${c.charter}`,
				vaultBrief,
				"Report findings as Problem / Example / Oracle, quoting the exact bash commands behind each finding (the harness replays up to 3 of them).",
			]
				.filter(Boolean)
				.join("\n\n"),
		});
	}

	const agents = await Promise.all(
		charters.map((c) => {
			const name = `tester-${c.id}`;
			const wt = wtOf.get(`X-${c.id}`)!;
			const rstDir = join(dir, "rst", name);
			const evidenceDir = join(dir, "evidence", name);
			mkdirSync(evidenceDir, { recursive: true });
			const peers = names.filter((n) => n !== name);
			return factory.create({
				name,
				cwd: wt,
				profile: "build",
				trace,
				sandbox: {
					ro: [root],
					rw: [wt, gitDir, ...(existsSync(nodeModulesDir) ? [nodeModulesDir] : [])],
					cwd: wt,
					evidenceDir,
				},
				readRoots: [wt],
				writeRoots: [join(wt, "tests/probes")],
				systemPrompt: `${testerPrompt({ opening: explorerOpening(spec, c), rstDir, roleRules: ["Share leads with your teammates by message when you see something in their area, and read theirs: a pattern in one area often repeats in another. Do not duplicate their findings."] })}\nTeammates: ${peers.join(", ")}.\n${PROTOCOL}`,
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
	// I1: oracle coverage is a first-class run output. Every recorded finding is scanned for its
	// FEW HICCUPS lens (both the report's summary and its evidence are scanned, since the oracle
	// tag and the lens's own words can appear in either),
	// so outcome.json names the lenses used and the blind spots this run never looked through.
	const findings: OracleFinding[] = board
		.list()
		.flatMap((t) => t.reports.map((r) => ({ problem: r.summary, oracle: r.evidence })));
	const summary = charters.map((c) => {
		const x = board.get(`X-${c.id}`)!;
		return {
			spec: c.id,
			title: c.title,
			worktree: wtOf.get(x.id),
			explore: {
				status: x.status,
				findings: x.reports.map((r) => ({
					summary: r.summary,
					evidence: r.evidence,
				})),
				rst: rstSummary(`tester-${c.id}`),
			},
		};
	});
	// P9: capture every worktree's uncommitted work into the run dir; remove only with --prune.
	const dispositions = closeRunWorktrees(gitWorktreeArchive(), [...wtOf.values()], {
		runDir: dir,
		remove: prune,
		trace,
	});
	writeOutcome(dir, outcome, {
		mode: "explore",
		root,
		repo: repoDir,
		dispositions,
		summary,
		hiccups: classifyOracles(findings),
		backend: factory.backend,
		billing: factory.billing,
	});
	if (!process.argv.includes("--no-debrief")) {
		try {
			await runDebrief(dir);
		} catch (err) {
			console.error(`[debrief] warning: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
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

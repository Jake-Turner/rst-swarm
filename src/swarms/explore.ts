/**
 * Exploration swarm: rst testers, one per charter, look for problems that threaten value in a target repo.
 * No builders. Testers share leads by mail, record everything as rst sessions, and report one explore
 * task each; the rst verifier accepts a report only if its sheet closed clean and its cited commands replay.
 * Usage: node src/swarms/explore.ts [--backend pi|vibe] [--prune] <charters.json> [budgetUsd] [minutes]
 * charters.json: [{ id, title, charter }] or { root?, about?, stakeholders?, charters } (at most 5)
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Board } from "../core/board.ts";
import { exploreMinutes, type ExploreMinutes, exploreRunMinutes } from "../core/explore-minutes.ts";
import { classifyOracles, type OracleFinding } from "../core/hiccups.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { type ParseStack, parseStack, pickStack, type StackPick } from "../core/toolsmith-stack.ts";
import { closeRunWorktrees } from "../core/worktree-disposition.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { gitIntegrationPort } from "../adapters/git/integration.ts";
import { stackPicker } from "../adapters/git/stack.ts";
import { gitWorktreeArchive } from "../adapters/git/worktree-archive.ts";
import {
	type RunEvidence,
	replaySandbox,
	testerEvidenceDir,
	testerSandbox,
} from "../adapters/sandbox/tester-sandbox.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";
import {
	gitDirFor,
	makeWorktree,
	sandboxedShellFor,
	sandboxedSyntaxCheckFor,
	TTECH_ROOT,
} from "../adapters/ttech/gate.ts";
import { rstVerifier } from "../adapters/ttech/rst-verifier.ts";
import { measureToolRun, projectOf, vaultDirOf } from "../adapters/fs/tool-calibration.ts";
import { appendToolCalibration } from "../adapters/vault/tool-calibration.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { runDebrief } from "./debrief.ts";
import { loadVaultBrief } from "./garden.ts";
import { testerPrompt } from "./prompts.ts";
import { asWorkerTools, parseBackend, workerFactory } from "./workers.ts";

export interface Charter {
	id: string;
	title: string;
	charter: string;
	/** How long this charter's explore may run (default 15, cap 45: core/explore-minutes.ts). */
	minutes?: number;
}

/**
 * One explore row: a charter, and optionally the verified tool commits it stands on
 * (core/toolsmith-stack.ts). An explore with no `stack` runs on main, as it always did.
 */
export interface ExploreRow extends Charter {
	stack?: string[];
}

export interface ExploreSpec {
	root: string;
	about: string;
	stakeholders: string;
	charters: ExploreRow[];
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

/** The line a charter brief ends on: how long this charter's explore has. */
const minutesLine = (m: ExploreMinutes) =>
	`You have about ${m.minutes} minutes for this charter: plan the exploration to reach its areas within that.${
		m.note ? ` ${m.note}.` : ""
	}`;

const explorerOpening = (spec: ExploreSpec, c: Charter) =>
	`You are an exploratory TESTER (Rapid Software Testing) on ${spec.about}. cwd is your own git worktree of the repo. Your mission: find important problems that threaten value for ${spec.stakeholders} in this area: ${c.title}.`;

if (import.meta.main) {
	const prune = process.argv.includes("--prune");
	const { backend, args } = parseBackend(process.argv.slice(2).filter((a) => a !== "--prune"));
	const [file, budget = "1.0", runMinutes = "30"] = args;
	if (!file) throw new Error("usage: explore.ts [--backend pi|vibe] [--prune] <charters.json> [budgetUsd] [minutes]");
	const exploreSpec = parseExploreSpec(JSON.parse(readFileSync(file, "utf8")));
	const { root } = exploreSpec;
	// A stack that cannot be read is refused before anything is spawned: nothing is spent on a row the
	// harness could not stand on its base (P6).
	const stacks = new Map<string, ParseStack>();
	for (const row of exploreSpec.charters) stacks.set(row.id, parseStack(row.stack));
	const unreadable = [...stacks].filter(([, parsed]) => !parsed.ok);
	if (unreadable.length > 0) {
		throw new Error(
			`stack: not run: stack conflict (${unreadable.map(([id, p]) => `${id}: ${p.ok ? "" : p.error}`).join("; ")})`,
		);
	}
	const charters: Charter[] = exploreSpec.charters;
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
	// An explore row may name the verified tool commits it stands on (plan: power-up testing, step 4):
	// they are picked onto its worktree before a tester starts, and recorded in outcome.json. A pick
	// that conflicts ends the run as `not run: stack conflict`, before any model is asked anything.
	// Only a pick needs git here: the explore runs no check list, so the port's checks are never asked.
	const gitPort = () => gitIntegrationPort({ list: () => [], run: () => ({ exitCode: 0, log: "" }) });
	const pickOf = new Map<string, StackPick>();
	for (const c of charters) {
		const parsed = stacks.get(c.id);
		const commits = parsed?.ok ? parsed.commits : [];
		const pick = stackPicker(gitPort(), { worktree: wtOf.get(`X-${c.id}`)!, repo: repoDir, sourceRepo: root });
		pickOf.set(c.id, pickStack(commits, pick));
	}
	const conflicted = charters.filter((c) => pickOf.get(c.id)?.notRun !== undefined);
	if (conflicted.length > 0) {
		throw new Error(
			`stack: not run: stack conflict (${conflicted.map((c) => `${c.id}: ${pickOf.get(c.id)!.detail}`).join("; ")})`,
		);
	}
	const evidence: RunEvidence = { root: join(dir, "evidence"), replayDir: join(dir, "evidence", "replay") };
	mkdirSync(evidence.replayDir, { recursive: true });
	// One spec per tester, built once: the tester's shell runs in it and the verifier replays cites in a
	// copy of it that differs only in the evidence dir, so the two cannot drift apart (cs26b).
	const sandboxOf = (c: Charter) =>
		testerSandbox({
			root,
			gitDir,
			worktree: wtOf.get(`X-${c.id}`)!,
			nodeModulesDir,
			evidenceDir: testerEvidenceDir(evidence, `tester-${c.id}`),
			browsersCache: join(homedir(), ".cache/ms-playwright"),
		});
	const replayOf = (id: string) =>
		replaySandbox(sandboxOf(charters.find((c) => `X-${c.id}` === id)!), evidence.replayDir);
	const board = new Board(
		trace,
		{
			// A replay shell per cite: the tester's own spec, differing only in the evidence dir.
			explore: rstVerifier({
				worktreeOf: (t) => wtOf.get(t.id)!,
				rstDirOf: (t) => join(dir, "rst", t.eligible[0]),
				replayShell: (t) => sandboxedShellFor(root, { sandbox: replayOf(t.id) }),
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
				// The run's deadline is what stops a tester; saying the charter's minutes lets it plan
				// the exploration against them instead of being cut off mid-charter.
				minutesLine(exploreMinutes(c, Number(runMinutes))),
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
			const peers = names.filter((n) => n !== name);
			// The shell runs in the worktree, as the replay does: a cwd outside every bind cannot be entered
			// (bwrap refused every tester command on 2026-12-16), and a different cwd makes a relative
			// cite exit differently on replay.
			const spec = sandboxOf(c);
			return factory.create({
				name,
				cwd: spec.cwd,
				profile: "build",
				trace,
				sandbox: spec,
				readRoots: [wt],
				writeRoots: [join(wt, "tests/probes")],
				systemPrompt: `${testerPrompt({ opening: explorerOpening(exploreSpec, c), rstDir, roleRules: ["Share leads with your teammates by message when you see something in their area, and read theirs: a pattern in one area often repeats in another. Do not duplicate their findings."] })}\nTeammates: ${peers.join(", ")}.\n${PROTOCOL}`,
				swarmTools: asWorkerTools([...mailTools(name, mailbox, peers), ...boardTools(name, board)]),
				unread: () => mailbox.unread(name),
				rst: { dir: rstDir, toolbox: join(dir, "rst", "toolbox") },
			});
		}),
	);
	// Each charter may set its own minutes (default 15, cap 45); the run runs as long as its slowest one.
	const minutes = exploreRunMinutes(charters, Number(runMinutes));
	const outcome = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		budgetUsd: Number(budget),
		deadlineMs: minutes.minutes * 60_000,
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
		const pick = pickOf.get(c.id);
		return {
			spec: c.id,
			title: c.title,
			worktree: wtOf.get(x.id),
			// The tool commits this charter stood on: the re-run is only a measure if it says its base.
			...(pick?.stack === undefined ? {} : { stack: pick.stack }),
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
	// Step 5 of the toolsmith loop: a charter that stood on a tool is compared with the run before it,
	// and the measure is appended to the project Vault. No tool in the stack, no measure.
	for (const c of charters) {
		const stack = pickOf.get(c.id)?.stack?.picked ?? [];
		if (stack.length === 0) continue;
		try {
			const calibration = measureToolRun({
				runsDir: dirname(dir),
				project: projectOf(root),
				charterId: c.id,
				runDir: dir,
				stack,
			});
			if (calibration) appendToolCalibration(vaultDirOf(), calibration, new Date().toISOString());
		} catch (err) {
			console.error(`[calibration] warning: ${err instanceof Error ? err.message : String(err)}`);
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

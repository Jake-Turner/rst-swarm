/**
 * Toolsmith swarm entry: run the toolsmith persona over the latest explore cards and write the batch
 * to next_moves (plan: power-up testing, "Where it runs"; cs25b).
 *
 * The signals are computed by core/toolsmith-signals.ts from the finished runs; the persona reads them
 * and sharpens at most three into requests (core/toolsmith-requests.ts). The batch is written to
 * `<runDir>/next-moves.json` as moves of kind `toolsmith`, the same rows `next_moves` ranks and the
 * founder approves or vetoes. This swarm never queues, lands or ships anything: it only writes a file a
 * person and the orchestrator read.
 * Usage: node src/swarms/toolsmith.ts [--backend pi|vibe] [--project <name>] [--runs <dir>] [budgetUsd] [minutes]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CloseableAgentPort } from "../core/agent-port.ts";
import { TOOLSMITH_KIND, type ToolRequestCard } from "../core/next-moves.ts";
import { Board } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { type ToolsmithRequest, batchLine, refineToolRequests } from "../core/toolsmith-requests.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { readToolsmithCards } from "../adapters/fs/read-toolsmith-runs.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";
import { parseToolsmithAnswer, toolsmithPrompt } from "./toolsmith-prompt.ts";
import { asWorkerTools, parseBackend, workerFactory } from "./workers.ts";
import { boardTools } from "../adapters/pi/swarm-tools.ts";

/** The project a toolsmith run reads when nobody names one. */
export const DEFAULT_PROJECT = "ttech";

/** The file the batch is written to, under the run dir: what `next_moves` shows and the founder reads. */
export const BATCH_FILE = "next-moves.json";

export interface ToolsmithArgs {
	project: string;
	runsDir?: string;
}

/** `--project <name>` and `--runs <dir>`; everything else stays positional. */
export function parseToolsmithArgs(argv: string[]): { args: string[]; toolsmith: ToolsmithArgs } {
	const rest: string[] = [];
	let project = DEFAULT_PROJECT;
	let runsDir: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--project") project = argv[++i] ?? "";
		else if (a.startsWith("--project=")) project = a.slice("--project=".length);
		else if (a === "--runs") runsDir = argv[++i];
		else if (a.startsWith("--runs=")) runsDir = a.slice("--runs=".length);
		else rest.push(a);
	}
	return { args: rest, toolsmith: runsDir === undefined ? { project } : { project, runsDir } };
}

/** One request as the next_moves row it becomes: the card's fields, priced and explained. */
export function requestMove(request: ToolsmithRequest): Record<string, unknown> {
	return {
		id: request.card.id,
		source: "tool",
		project: request.card.project,
		kind: TOOLSMITH_KIND,
		title: request.card.title,
		estCostEur: request.card.estCostEur,
		client: request.card.client,
		obstacle: request.card.obstacle,
		tool: request.card.tool,
		oracle: request.card.oracle,
		killRule: request.card.killRule,
		...(request.reason === undefined ? {} : { reason: request.reason }),
	};
}

/** The batch file: the moves, and the one line saying what the batch holds. */
export function renderBatch(
	requests: readonly ToolsmithRequest[],
	meta: { runId: string; project: string; cards: number },
): string {
	return `${JSON.stringify(
		{
			runId: meta.runId,
			project: meta.project,
			cards: meta.cards,
			line: batchLine(requests),
			moves: requests.map(requestMove),
		},
		null,
		2,
	)}\n`;
}

if (import.meta.main) {
	const prune = process.argv.includes("--prune");
	const { backend, args } = parseBackend(process.argv.slice(2).filter((a) => a !== "--prune"));
	const parsed = parseToolsmithArgs(args);
	const [budget = "0.5", minutes = "10"] = parsed.args;
	const runsRoot = parsed.toolsmith.runsDir ?? join(import.meta.dirname, "..", "..", "runs");
	const cards: ToolRequestCard[] = readToolsmithCards(runsRoot, parsed.toolsmith.project);
	const dir = runDir(TOOLSMITH_KIND);
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	mkdirSync(dir, { recursive: true });
	const prompt = toolsmithPrompt(cards);
	const names = cards.length === 0 ? [] : ["toolsmith"];
	const mailbox = new Mailbox(names, trace);
	const board = new Board(trace, {}, (n) => mailbox.unread(n));
	const factory = await workerFactory(backend, dir);
	const agents: CloseableAgentPort[] = [];
	for (const name of names) {
		board.create({
			id: `T-${name}`,
			kind: TOOLSMITH_KIND,
			title: "Tool request batch",
			spec: "Refine the computed tool request cards into at most three requests for this batch.",
			eligible: [name],
		});
		agents.push(
			await factory.create({
				name,
				cwd: dir,
				profile: "read",
				trace,
				sandbox: { rw: [dir], cwd: dir },
				readRoots: [dir],
				writeRoots: [dir],
				swarmTools: asWorkerTools(boardTools(name, board)),
				systemPrompt: `${prompt}\n\n${PROTOCOL}`,
				unread: () => mailbox.unread(name),
			}),
		);
	}
	const outcome =
		agents.length === 0
			? undefined
			: await runSwarm({
					agents,
					mailbox,
					board,
					trace,
					budgetUsd: Number(budget),
					deadlineMs: Number(minutes) * 60_000,
					maxNudges: 2,
					briefs: Object.fromEntries(
						names.map((n) => [n, "Write the batch: claim your task and answer the cards."]),
					),
				});
	for (const a of agents) await a.close();
	const answers = board
		.list()
		.flatMap((t) => t.reports.map((r) => `${r.summary}\n${r.evidence}`))
		.join("\n\n");
	const requests = refineToolRequests(
		cards,
		parseToolsmithAnswer(
			answers,
			cards.map((c) => c.id),
		),
	);
	const batchPath = join(dir, BATCH_FILE);
	writeFileSync(
		batchPath,
		renderBatch(requests, { runId: dir, project: parsed.toolsmith.project, cards: cards.length }),
	);
	writeOutcome(
		dir,
		outcome ?? {
			reason: "done",
			costUsd: 0,
			durationMs: 0,
			perAgent: {},
			errors: [],
			unattempted: [],
			unreported: [],
		},
		{
			mode: TOOLSMITH_KIND,
			project: parsed.toolsmith.project,
			cards: cards.length,
			requests: requests.map((r) => r.card.id),
			batch: batchPath,
		},
	);
	console.log(JSON.stringify({ dir, batch: batchPath, cards: cards.length, requests: requests.length }));
	process.exit(0);
}

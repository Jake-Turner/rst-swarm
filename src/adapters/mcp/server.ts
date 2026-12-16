#!/usr/bin/env node
/**
 * The rst-swarm MCP server: JSON-RPC 2.0 over newline-delimited stdio, the six tools a Commander
 * calls, wired to the adapters that already hold the data (the Territory Map and Vault readers in
 * src/swarms/ui.ts, the Vault's decision logs, the ShipPort adapters and queue-state.json).
 *
 * Every tool goes through dispatch(deps), so the tests drive all six without spawning a process.
 * Conversation goes to stdout; anything logged goes to stderr, because a stray line on stdout is a
 * protocol error to the client.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { DecisionRecord, OracleCalibration } from "../../core/decision-loop.ts";
import { buildNote, type KnotNote, type NoteKind, type RefuteNote, validateNote } from "../../core/decision-notes.ts";
import {
	initializeResult,
	McpArgError,
	parseNextMovesArgs,
	parseNoticeBoardArgs,
	parseQueueHoldArgs,
	parseQueueReleaseArgs,
	parseQueueWorkArgs,
	parseRenderViewArgs,
	parseRequest,
	parseShipLaneArgs,
	parseSteerDecisionArgs,
	parseIntegrateAcceptedArgs,
	parseReviewDecideArgs,
	parseReviewQueueArgs,
	parseTerritoryMapArgs,
	parseTestingStoryArgs,
	RPC_INTERNAL_ERROR,
	RPC_METHOD_NOT_FOUND,
	rpcError,
	rpcResult,
	toolsListResult,
	type JsonRpcFailure,
	type JsonRpcReply,
	type JsonRpcRequest,
	type NextMovesArgs,
	type NoticeBoardArgs,
	type QueueHoldArgs,
	type QueueReleaseArgs,
	type QueueWorkArgs,
	type RenderViewArgs,
	type ShipLaneArgs,
	type SteerDecisionArgs,
	type TerritoryMapArgs,
	type TestingStoryArgs,
} from "../../core/mcp-protocol.ts";
import type { ProcessHealthReport } from "../../core/process-health.ts";
import { classifyShipOutcome, type ShipPort, type ShipRequest } from "../../core/ship-port.ts";
import { canonicalSubsystemId, type Scout, type TerritoryGraph } from "../../core/territory-map.ts";
import type { ProductElementNote } from "../../core/htsm-vault.ts";
import { readPace, readReviewQueue, readTerritoryMap, readVault, resolveVaultDir } from "../../swarms/ui.ts";
import { selectActiveBucket } from "../../core/budget-pace.ts";
import { areaCoverage } from "../../core/coverage.ts";
import type { LedgerItem } from "../../core/work-ledger.ts";
import type { LiveWork } from "../../core/live-work.ts";
import { type NextMove, rankNextMoves } from "../../core/next-moves.ts";
import { renderTestingStory, testingStory } from "../../core/testing-story.ts";
import { readToolsmithCards } from "../fs/read-toolsmith-runs.ts";
import { type Portfolio, spendHeadroomEur, spendTodayByShareKey, utcDayStart } from "../../core/portfolio.ts";
import { type LedgerRow, planQueueWork, queueWorkLine, refusalLine } from "../../core/queue-work.ts";
import {
	appendRows,
	heldSummary,
	holdRefusalLine,
	type HoldableRow,
	planQueueHold,
	planQueueRelease,
	writtenLine,
} from "../../core/queue-hold.ts";
import { buildReviewLanes, type Lane, type LaneItem } from "../../core/review-lanes.ts";
import type { Decision, ReviewItem } from "../../core/review-queue.ts";
import { planReviewDecision, type ReviewDecisionRow, reviewRefusalLine } from "../../core/review-decisions.ts";
import type { AcceptedItem } from "../../core/integration-plan.ts";
import type { AcceptedIntegrationPort } from "../../core/integration-port.ts";
import { integrationLandedEvent, integrationLandedLine } from "../../core/integration-trace.ts";
import type { TraceSink } from "../../core/trace.ts";
import type { EngineInbox, QueuedRow } from "../../core/engine-inbox-port.ts";
import { defaultEngineInbox } from "../engine/fs-engine-inbox.ts";
import { loadBillingConfig, loadPortfolio } from "../fs/billing-config.ts";
import { readWorkLedger, readEngineTodaySpendUsd } from "../engine/read-work-ledger.ts";
import type { NodeInput } from "../../core/territory-map.ts";
import { staleWhileRevalidate } from "../../core/stale-while-revalidate.ts";
import { collectProcessHealthOffThread } from "../health/health-worker.ts";
import { defaultEngineStateFile, readLiveWork } from "../live-work/read-live-work.ts";
import { GitMergeShipAdapter } from "../ship/git-merge.ts";
import { TTechShipAdapter } from "../ship/ttech-ship.ts";
import { appendCalibration, appendDecision, readCalibrations, readDecisions } from "../vault/decisions.ts";
import { LandCliAdapter } from "../git/land-accepted.ts";
import { JsonlTrace } from "../fs/jsonl-trace.ts";

/** One MCP tool result: text content, plus isError when the tool itself refused. */
export interface McpToolResult {
	content: { type: "text"; text: string }[];
	isError: boolean;
}

/** Everything the dispatcher needs from outside; the stdio entry point passes the real ones. */
export interface McpDeps {
	runsDir: string;
	vaultDir: string;
	/** A project's Shipping Lane. An unknown project says so rather than guessing an adapter. */
	shipPort: (project: string) => ShipPort;
	/** queue-state.json as the swarm writes it, already parsed. */
	readQueue: () => unknown;
	/** inbox.jsonl as the engine writes it: the unread backlog. */
	readInbox: () => unknown[];
	readTerritory: () => Promise<TerritoryGraph>;
	readVault: () => unknown;
	readPace: () => unknown;
	/** P13 process health, informational. Optional: a reader that is absent or throws leaves the pulse as it was. */
	readHealth?: () => Promise<ProcessHealthReport>;
	/** How long the pulse waits for a cold health scan before saying it is still scanning; 2 s by default. */
	healthWaitMs?: number;
	/** What is running now: the dispatcher and each in-flight run. Optional, like readHealth. */
	readLive?: () => LiveWork;
	/** A local page read as data: what the probe reports about it. */
	probeUrl: (url: string, viewport?: string) => Promise<string>;
	now: () => Date;
	/**
	 * The already-ranked moves with the figures they were ranked against, so the tool only prints.
	 * Optional, like readHealth: absent, the tool says it has nothing to rank.
	 */
	readNextMoves?: () => Promise<NextMovesView>;
	/**
	 * The engine's work ledger that testing_story folds into coverage. Optional: absent, the engine's
	 * files are read from their default place, so a test injects its own and never reads the live engine.
	 */
	readLedger?: () => LedgerItem[];
	/**
	 * The only write: re-rank now and queue the approved move, or refuse it. Optional, like readNextMoves.
	 * It answers the one line a Commander reads.
	 */
	queueWork?: (id: string, approvedBy: string) => Promise<string>;
	/**
	 * Hold and release work. Optional, like queueWork: absent, both tools say the server has no inbox. Each
	 * plans against what the inbox holds (core/queue-hold.ts), appends the rows or refuses, and answers
	 * the one line a reader reads.
	 */
	queueHold?: (args: QueueHoldArgs) => string;
	queueRelease?: (args: QueueReleaseArgs) => string;
	/**
	 * The review queue as core/review-queue.ts builds it, undecided items included. Optional, like
	 * readNextMoves: absent, review_queue has nothing to lay out and review_decide refuses.
	 */
	readReviewItems?: () => Promise<ReviewItem[]>;
	/**
	 * The integration port for accepted builds. Optional: absent, integrate_accepted says so and
	 * touches nothing.
	 */
	integration?: AcceptedIntegrationPort;
	/** The append-only trace (P5): an integration's outcome is one event here. */
	trace?: TraceSink;
	/** Who this session's human is, when the server can name one. Absent, review_decide refuses. */
	reviewer?: () => string | undefined;
	/** The checkout a project's commits land in; absent or empty, integrate_accepted refuses. */
	projectRepo?: (project: string) => string | undefined;
}

/** The ranked moves plus what the reader spent and the cap it spent against, per share key. */
export interface NextMovesView {
	moves: NextMove[];
	spentTodayByKey: Record<string, number>;
	dailyCapEur: number;
	/** The weights the share headroom is read from; the live ranking fills it in, a plain view may not. */
	portfolio?: Portfolio;
}

const textResult = (value: unknown): McpToolResult => ({
	content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
	isError: false,
});

const errorResult = (message: string): McpToolResult => ({
	content: [{ type: "text", text: "ERROR: " + message }],
	isError: true,
});

const str = (value: unknown): string => (typeof value === "string" ? value : "");

const rows = (value: unknown): Record<string, unknown>[] =>
	Array.isArray(value)
		? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
		: [];

/** A worker still on the queue is a scout; one that says it finished is not. */
export function liveScouts(queue: unknown, project?: string): Scout[] {
	const raw = Array.isArray(queue) ? queue : (queue as { workers?: unknown } | undefined)?.workers;
	return rows(raw)
		.filter((worker) => !/^(done|idle|stopped|closed|failed)$/i.test(str(worker.status)))
		.filter((worker) => !project || str(worker.project).toLowerCase() === project)
		.map((worker) => ({
			worker: str(worker.worker) || str(worker.id) || "worker",
			activity: str(worker.activity) || str(worker.title),
			elapsedMs: 0,
		}));
}

/** The graph as a Commander reads it: one line per node, its fog, its beacons and its scouts. */
export function renderTerritoryMap(graph: TerritoryGraph, project?: string): string {
	const wanted = project?.toLowerCase();
	const projects = graph.projects.filter((p) => !wanted || p.name.toLowerCase() === wanted);
	if (projects.length === 0) return wanted ? "no territory modelled for " + wanted : "no territories modelled yet";
	const lines: string[] = [];
	for (const territory of projects) {
		if (territory.kind === "territory") lines.push(territory.name + ":");
		for (const node of territory.nodes) {
			const beacons = node.beacons.map((b) => b.kind + ": " + b.label).join("; ");
			const scouts = node.scouts.map((s) => s.worker + (s.activity ? " (" + s.activity + ")" : "")).join(", ");
			const tail = [beacons, scouts ? "scouts: " + scouts : ""].filter(Boolean).join(" | ");
			lines.push("  - " + node.id + " [" + node.depth + "] " + node.title + (tail ? " | " + tail : ""));
		}
		for (const ticket of territory.runway)
			lines.push("  runway " + ticket.id + " " + ticket.state + " " + ticket.branch);
	}
	lines.push(
		"",
		graph.scouts.length === 0
			? "no live scouts"
			: graph.scouts.length + " live scout(s): " + graph.scouts.map((s) => s.worker).join(", "),
	);
	return lines.join("\n");
}

/** One line per headline, newest first, cut to the limit. */
export function renderNoticeBoard(news: Record<string, unknown>[], limit: number): string {
	if (news.length === 0) return "no news";
	return news
		.slice(0, limit)
		.map((row) => {
			const where = [str(row.project), str(row.subsystem), str(row.runId)].filter(Boolean).join(" / ");
			const kind = str(row.kind) || "news";
			const title = str(row.title) || str(row.finding) || str(row.obstacle);
			return (
				"- " + (where ? where + ": " : "") + kind + " - " + title + (str(row.ts) ? " (" + str(row.ts) + ")" : "")
			);
		})
		.join("\n");
}

/**
 * The founder's acts and the Vault's recent obstacles as headlines, newest first. A subsystem filter
 * folds the requested name the way the map does, so the board and the map agree on what an area is.
 */
export function noticeBoardRows(deps: McpDeps, args: NoticeBoardArgs): Record<string, unknown>[] {
	const vault = deps.readVault() as { projects?: string[]; recentObstacles?: Record<string, unknown>[] };
	const news: Record<string, unknown>[] = [];
	for (const project of vault.projects ?? []) {
		for (const decision of readDecisions(deps.vaultDir, project))
			news.push({
				kind: decision.act,
				project: decision.project,
				subsystem: decision.subsystem,
				title: decision.title,
				ts: decision.ts,
			});
		for (const calibration of readCalibrations(deps.vaultDir, project)) {
			if (calibration.active === false) continue;
			news.push({
				kind: "refute",
				project: calibration.project,
				subsystem: calibration.subsystem,
				title: calibration.note,
				ts: calibration.ts,
			});
		}
	}
	for (const obstacle of vault.recentObstacles ?? []) news.push({ ...obstacle, kind: "obstacle" });
	return news
		.filter((row) => !args.project || str(row.project).toLowerCase() === args.project)
		.filter((row) =>
			!args.subsystem
				? true
				: canonicalSubsystemId(str(row.project).toLowerCase(), str(row.subsystem)) ===
					canonicalSubsystemId(str(row.project).toLowerCase(), args.subsystem),
		)
		.sort((a, b) => str(b.ts).localeCompare(str(a.ts)));
}

/** The Vault view: each note with its testing depth and open risks, then the coaching backlog. */
export function renderVault(vault: unknown, project?: string): string {
	const v = (vault ?? {}) as { notes?: Record<string, unknown>[]; coachingCount?: number };
	const wanted = project?.toLowerCase();
	const notes = (v.notes ?? []).filter((note) => !wanted || str(note.project).toLowerCase() === wanted);
	if (notes.length === 0) return wanted ? "no vault notes for " + wanted : "the Vault has no notes yet";
	const lines = notes.map((note) => {
		const story = note.story as { howIsTheTesting?: { depth?: string } } | undefined;
		const risks = Array.isArray(note.openRisks) ? note.openRisks.length : 0;
		const state = (story?.howIsTheTesting?.depth || "untested") + (risks > 0 ? ", " + risks + " open risk(s)" : "");
		return "- " + str(note.project) + "/" + str(note.id) + ": " + str(note.title) + " [" + state + "]";
	});
	if (v.coachingCount) lines.push("", v.coachingCount + " coaching note(s) waiting");
	return lines.join("\n");
}

/** The pace view: today's plan brief, as the pace CLI prints it. */
export function renderPace(pace: unknown): string {
	return str((pace as { brief?: string } | undefined)?.brief) || JSON.stringify(pace, null, 2);
}

/**
 * ship_lane over the project's ShipPort. The submit builds its approval from `approvedBy` and this
 * exact sha; the ShipPort validates again, so neither side alone can drop the human.
 */
export async function callShipLane(deps: McpDeps, args: ShipLaneArgs): Promise<string> {
	const port = deps.shipPort(args.project ?? "");
	if (args.action === "list") {
		const tickets = await port.list();
		if (tickets.length === 0) return "No open ship tickets on " + port.adapter + ".";
		return tickets
			.map((t) => t.id + "  " + t.state + "  " + t.branch + "  -> " + classifyShipOutcome(t).action)
			.join("\n");
	}
	if (args.action === "status") {
		const status = await port.status(args.ticket ?? "");
		const next = classifyShipOutcome(status);
		const sha = status.sha ?? "?";
		return (
			status.id +
			" [" +
			status.state +
			"] " +
			status.branch +
			" @ " +
			sha +
			" -> " +
			next.action +
			": " +
			next.reason
		);
	}
	const sha = args.sha ?? "";
	const request: ShipRequest = {
		project: args.project ?? "",
		branch: args.branch ?? "",
		sha,
		summary: args.summary ?? "",
		approval: { by: args.approvedBy ?? "", at: deps.now().toISOString(), sha },
	};
	const ticket = await port.submit(request);
	return (
		"Submitted " +
		ticket.id +
		" (" +
		ticket.state +
		") via " +
		port.adapter +
		": " +
		ticket.branch +
		" @ " +
		ticket.sha
	);
}

/**
 * steer_decision: one append-only Vault row, the same shape the Notice Board writes (core/decision-notes).
 * A queue is a knot whose wake-up trigger is the finding itself, so it comes back with the next wave.
 */
export function steerDecision(deps: McpDeps, args: SteerDecisionArgs): string {
	const kind: NoteKind = args.act === "refute" ? "refute" : "knot";
	const row: Record<string, unknown> = {
		project: args.project,
		subsystem: args.subsystem,
		...(kind === "knot"
			? {
					findingTitle: args.findingTitle,
					rationale: args.rationale,
					wakeTrigger: args.wakeTrigger ?? "queued finding: " + args.findingTitle,
				}
			: { refutedClaim: args.findingTitle, correction: args.correction }),
	};
	const errors = validateNote(kind, row);
	if (errors.length > 0) throw new McpArgError(errors.join("; "));
	const ts = deps.now().toISOString();
	if (kind === "knot") {
		const taken = new Set(readDecisions(deps.vaultDir, args.project).map((note) => note.id));
		const note = buildNote<KnotNote>("knot", row, ts, taken);
		const record: DecisionRecord = {
			id: note.id,
			project: note.project,
			subsystem: note.subsystem,
			frame: args.frame,
			epistemic: "hunch",
			act: args.act === "queue" ? "act" : "knot",
			title: note.findingTitle,
			rationale: note.rationale,
			wakeTrigger: { paths: [note.wakeTrigger] },
			by: "agent",
			ts: note.ts,
		};
		appendDecision(deps.vaultDir, record);
		return (record.act === "knot" ? "Knot " : "Act ") + record.id + ": " + record.title;
	}
	const rows = readJsonl(join(deps.vaultDir, args.project, "decisions.jsonl")).concat(
		readJsonl(join(deps.vaultDir, args.project, "calibrations.jsonl")),
	);
	const taken = new Set(rows.map((row) => str((row as { id?: unknown }).id)));
	const note = buildNote<RefuteNote>("refute", row, ts, taken);
	const calibration: OracleCalibration = {
		project: note.project,
		subsystem: note.subsystem,
		frame: args.frame,
		note: note.refutedClaim,
		oracle: note.correction,
		ts: note.ts,
	};
	appendCalibration(deps.vaultDir, calibration);
	return "Refuted " + calibration.subsystem + ": " + calibration.note;
}

/**
 * review_queue: the pending items of the queue sorted into lanes, from the reader the deps hand in.
 * A reader that throws leaves nothing pending rather than failing the call: an empty queue is true.
 */
export async function liveReviewQueue(
	deps: { readItems: () => Promise<ReviewItem[]> | ReviewItem[] },
	project: string,
	now: Date = new Date(),
): Promise<string> {
	let items: ReviewItem[] = [];
	try {
		items = await deps.readItems();
	} catch {
		items = [];
	}
	return renderReviewLanes(buildReviewLanes(items, now, { project }), project);
}

/** One heading per lane, oldest first: the id, its age, its size and the reason it sits in this lane. */
export function renderReviewLanes(lanes: readonly LaneItem[], project: string): string {
	if (lanes.length === 0) return "no pending reviews for " + project;
	const lines = ["pending reviews for " + project + ": " + lanes.length];
	let current: Lane | undefined;
	for (const lane of lanes) {
		if (lane.lane !== current) {
			current = lane.lane;
			lines.push("", current + ":");
		}
		const size = lane.size?.files === undefined ? "" : " | " + lane.size.files + " files";
		lines.push("- " + lane.id + " (" + lane.ageHours + "h" + size + ") " + lane.reason);
	}
	return lines.join("\n");
}

/**
 * The deps one review_decide needs: the queue as it stands now, who may judge, the ledger to append
 * to, and the clock. All injected, so the decision is core/review-decisions.ts's and the test drives
 * it without a Vault or a runs dir on disk.
 */
export interface ReviewDecideDeps {
	readItems: () => Promise<ReviewItem[]> | ReviewItem[];
	/** Who judges: the session's named human. Empty when the server has no way to name one. */
	by: () => string;
	/** Append the rows a decision makes; the decision itself is made before this is called. */
	append: (rows: ReviewDecisionRow[]) => void;
}

/** review_decide: plan in core, append only when the plan holds, answer the one line a Commander reads. */
export async function liveReviewDecide(
	deps: ReviewDecideDeps,
	input: { ids: string[]; verdict: string; note?: string },
	nowIso: string,
): Promise<string> {
	const by = deps.by().trim();
	let items: ReviewItem[] = [];
	try {
		items = by === "" ? [] : await deps.readItems();
	} catch {
		items = [];
	}
	const plan = planReviewDecision({
		items,
		ids: input.ids,
		verdict: input.verdict,
		...(input.note ? { note: input.note } : {}),
		by,
		nowIso,
	});
	if (!plan.ok) return reviewRefusalLine(plan.reason);
	deps.append(plan.decisions);
	const judged = plan.decisions.map((d) => d.verdict + " " + d.runId + ":" + d.spec).join(", ");
	return judged + " by " + by + " (" + plan.decisions.length + " item(s))";
}

/**
 * integrate_accepted: the accepted items the lander has not landed yet, handed to the port, and the
 * one trace event the outcome deserves. What is accepted comes from the caller; nothing here decides
 * acceptance, and nothing reimplements landing.
 */
export function liveIntegrateAccepted(
	deps: { port: AcceptedIntegrationPort; trace: TraceSink },
	input: { project: string; repo: string; branch: string; base: string; by: string; items: readonly AcceptedItem[] },
): string {
	if (input.by.trim() === "") return reviewRefusalLine("no-reviewer");
	if (input.items.length === 0) return "nothing to integrate onto " + input.branch + ": no accepted build is unlanded";
	const result = deps.port.integrate({
		project: input.project,
		repo: input.repo,
		branch: input.branch,
		base: input.base,
		items: input.items,
	});
	const event = integrationLandedEvent({
		project: input.project,
		branch: input.branch,
		by: input.by,
		base: input.base,
		result,
	});
	deps.trace.write(event);
	return integrationLandedLine(event);
}

/** The queue as the deps' reader returns it; a reader that is absent or throws is an empty queue. */
async function reviewItemsOf(deps: McpDeps): Promise<ReviewItem[]> {
	try {
		return (await deps.readReviewItems?.()) ?? [];
	} catch {
		return [];
	}
}

/** One move as a Commander reads it: its rank, what it is, its score and why, and what blocks it. */
export function renderNextMoves(view: NextMovesView, project?: string, limit = 8): string {
	const wanted = project?.toLowerCase();
	const spend = Object.entries(view.spentTodayByKey)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, spent]) => key + " €" + spent.toFixed(2))
		.join(", ");
	const head = "spend today: " + (spend || "nothing") + " of €" + view.dailyCapEur.toFixed(2) + " cap";
	const moves = view.moves.filter((move) => !wanted || move.project.toLowerCase() === wanted).slice(0, limit);
	if (moves.length === 0) return head + "\nno next moves: nothing held, queued or unexplored";
	return [
		head,
		...moves.map((move, i) => {
			const score = move.score;
			return (
				"#" +
				(i + 1) +
				" [" +
				move.kind +
				"] " +
				move.project +
				" " +
				move.title +
				" | score " +
				score.total +
				" (" +
				[score.weight, score.value, score.risk, score.unlock].join("·") +
				" / " +
				score.cost +
				") | " +
				move.why +
				(move.blockedBy === undefined ? "" : " | BLOCKED: " + move.blockedBy)
			);
		}),
	].join("\n");
}

/** Health for the pulse: the report, "scanning" when a cold scan outlasts the wait, or undefined when absent or broken. */
async function readHealthSafely(deps: McpDeps): Promise<ProcessHealthReport | "scanning" | undefined> {
	if (!deps.readHealth) return undefined;
	let timer: NodeJS.Timeout | undefined;
	const wait = new Promise<"scanning">((ok) => {
		timer = setTimeout(() => ok("scanning"), deps.healthWaitMs ?? 2_000);
	});
	try {
		return await Promise.race([deps.readHealth(), wait]);
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

/** The dispatcher and every in-flight run, one line each, for the pulse. */
export function renderLiveWork(live: LiveWork): string[] {
	const d = live.dispatcher;
	const dispatcher =
		d.state === "absent"
			? "dispatcher: absent (no engine queue state)"
			: [
					"dispatcher: " + d.state,
					d.heartbeatAgeS === null ? "" : "heartbeat " + d.heartbeatAgeS + "s",
					d.todaySpendUsd === undefined ? "" : "$" + d.todaySpendUsd.toFixed(2) + " spent today",
					d.dailyCapEur === undefined ? "" : "cap EUR " + d.dailyCapEur,
					d.maxConcurrent === undefined ? "" : d.maxConcurrent + " slots",
				]
					.filter(Boolean)
					.join(", ");
	const items = live.inFlight.map((i) =>
		[
			"- [" + i.state + "] " + i.id + (i.title !== i.id ? ": " + i.title : ""),
			i.activeMin +
				(i.deadlineMin === undefined ? "" : " of " + i.deadlineMin) +
				" active min (" +
				i.wallMin +
				" wall)",
			i.budgetUsd === undefined ? "" : "budget $" + i.budgetUsd,
			i.lastEventMin === null ? "no trace yet" : "last event " + i.lastEventMin + " min ago",
			i.runId && i.runId !== i.id ? "run " + i.runId : "",
		]
			.filter(Boolean)
			.join(" | "),
	);
	return ["in flight: " + live.headline, dispatcher, ...items];
}

function readLiveSafely(deps: McpDeps): LiveWork | undefined {
	try {
		return deps.readLive?.();
	} catch {
		return undefined;
	}
}

/** The swarm pulse: who is live, what is unread, what today costs. */
export function renderPulse(
	deps: McpDeps,
	graph: TerritoryGraph,
	health?: ProcessHealthReport | "scanning",
	live?: LiveWork,
): string {
	const scouts = liveScouts(deps.readQueue());
	const mail = deps.readInbox().length;
	const names =
		scouts.length === 0 ? "none" : scouts.map((s) => s.worker + (s.activity ? " " + s.activity : "")).join(", ");
	const head =
		health === "scanning"
			? ["Process health: still scanning worktrees (first scan after start); ask again shortly"]
			: health
				? [
						health.summaryLine,
						...health.anomalies.map(
							(a) =>
								`- [${a.severity.toUpperCase()}] ${a.project}/${a.category}: ${a.headline} -> ${a.actionHint}`,
						),
					]
				: [];
	return [
		...head,
		...(live ? renderLiveWork(live) : []),
		"live scouts: " + names,
		"on the map: " + graph.scouts.length + " live scout(s)",
		"inbox rows: " + mail,
		"pace: " + renderPace(deps.readPace()).split("\n")[0],
	].join("\n");
}

async function viewTerritoryMap(deps: McpDeps, args: TerritoryMapArgs): Promise<string> {
	return renderTerritoryMap(await deps.readTerritory(), args.project?.toLowerCase());
}

/**
 * testing_story: the three stories per canonical area, joined from the readers this server already
 * holds — the Territory Map's graph, the Vault's notes and the ranked moves. The coverage is the
 * same core fold next_moves ranks against, so an area is never described differently by the two.
 * A server without a ledger has no coverage to read, so it says so rather than inventing one.
 */
async function viewTestingStory(deps: McpDeps, args: TestingStoryArgs): Promise<string> {
	const graph = await deps.readTerritory();
	const vault = deps.readVault() as { notes?: ProductElementNote[] };
	const notes = (vault?.notes ?? []).filter((note) => (note.project ?? "").toLowerCase() === args.project);
	if (notes.length === 0) return "no testing story: the Vault has no note for " + args.project;
	if (!deps.readNextMoves) return "no testing story: this server has no engine ledger to rank moves";
	const moves = await deps.readNextMoves();
	const coverage = areaCoverage({
		graph,
		notes: notes as unknown as NodeInput[],
		ledger: (deps.readLedger ?? (() => readWorkLedger({ runsDir: deps.runsDir })))(),
	});
	const report = testingStory({
		notes,
		coverage,
		moves: moves.moves,
		project: args.project,
		...(args.area ? { area: args.area } : {}),
		limit: args.limit,
	});
	return renderTestingStory(report, args.area, args.limit);
}

/** A built-in view, or a loopback page read by the injected probe. */
async function renderView(deps: McpDeps, args: RenderViewArgs): Promise<string> {
	if (args.url) return deps.probeUrl(args.url, args.viewport);
	if (args.target === "vault") return renderVault(deps.readVault());
	if (args.target === "pace") return renderPace(deps.readPace());
	return renderNoticeBoard(noticeBoardRows(deps, parseNoticeBoardArgs({})), 20);
}

/** One tools/call: the tool's text, or isError with the reason (a wrong argument never throws out). */
export async function callTool(deps: McpDeps, name: string, args: Record<string, unknown>): Promise<McpToolResult> {
	try {
		if (name === "view_territory_map") return textResult(await viewTerritoryMap(deps, parseTerritoryMapArgs(args)));
		if (name === "view_notice_board") {
			const board = parseNoticeBoardArgs(args);
			return textResult(renderNoticeBoard(noticeBoardRows(deps, board), board.limit));
		}
		if (name === "render_view") return textResult(await renderView(deps, parseRenderViewArgs(args)));
		if (name === "steer_decision") return textResult(steerDecision(deps, parseSteerDecisionArgs(args)));
		if (name === "ship_lane") return textResult(await callShipLane(deps, parseShipLaneArgs(args)));
		if (name === "next_moves") {
			const moves = parseNextMovesArgs(args);
			if (!deps.readNextMoves) return textResult("no next moves: this server has no engine ledger to rank");
			return textResult(renderNextMoves(await deps.readNextMoves(), moves.project, moves.limit));
		}
		if (name === "testing_story") return textResult(await viewTestingStory(deps, parseTestingStoryArgs(args)));
		if (name === "queue_work") {
			const work = parseQueueWorkArgs(args);
			if (!deps.queueWork) return textResult(refusalLine("no-approver") + " (this server has no engine inbox)");
			return textResult(await deps.queueWork(work.id, work.approvedBy));
		}
		if (name === "queue_hold") {
			const hold = parseQueueHoldArgs(args);
			if (!deps.queueHold) return textResult(refusalLine("no-approver") + " (this server has no engine inbox)");
			return textResult(deps.queueHold(hold));
		}
		if (name === "queue_release") {
			const release = parseQueueReleaseArgs(args);
			if (!deps.queueRelease) return textResult(refusalLine("no-approver") + " (this server has no engine inbox)");
			return textResult(deps.queueRelease(release));
		}
		if (name === "review_queue") {
			const queue = parseReviewQueueArgs(args);
			if (!deps.readReviewItems) return textResult("no review queue: this server has no queue reader");
			return textResult(await liveReviewQueue({ readItems: deps.readReviewItems }, queue.project));
		}
		if (name === "review_decide") {
			const decision = parseReviewDecideArgs(args);
			return textResult(
				await liveReviewDecide(
					{
						readItems: () => reviewItemsOf(deps),
						by: () => deps.reviewer?.() ?? "",
						append: (chosen: ReviewDecisionRow[]) => {
							appendDecisions(deps.runsDir, chosen);
						},
					},
					decision,
					deps.now().toISOString(),
				),
			);
		}
		if (name === "integrate_accepted") {
			const integrate = parseIntegrateAcceptedArgs(args);
			if (!deps.integration || !deps.trace)
				return textResult("no integration port: this server cannot land anywhere");
			if (!deps.readReviewItems) return textResult("no review queue: this server cannot tell what was accepted");
			const repo = projectRepo(deps, integrate.project);
			if (repo === "") return textResult("no repo for project " + integrate.project + ": nothing was integrated");
			const accepted = acceptedItemsOf(await reviewItemsOf(deps));
			return textResult(
				liveIntegrateAccepted(
					{ port: deps.integration, trace: deps.trace },
					{ ...integrate, repo, items: accepted },
				),
			);
		}
		if (name === "swarm_pulse")
			return textResult(
				renderPulse(deps, await deps.readTerritory(), await readHealthSafely(deps), readLiveSafely(deps)),
			);
		throw new McpArgError("unknown tool " + name);
	} catch (e) {
		return errorResult((e as Error).message);
	}
}

/** Dispatch one parsed request to its reply. Notifications never reach here (parseRequest drops them). */
export async function dispatch(deps: McpDeps, request: JsonRpcRequest): Promise<JsonRpcReply> {
	const id = request.id ?? null;
	const params = request.params ?? {};
	if (request.method === "initialize") return rpcResult(id, initializeResult());
	if (request.method === "ping") return rpcResult(id, {});
	if (request.method === "tools/list") return rpcResult(id, toolsListResult());
	if (request.method === "tools/call") {
		const name = typeof params.name === "string" ? params.name : "";
		const args = params.arguments ?? {};
		if (!name) return rpcError(id, { code: RPC_INTERNAL_ERROR, message: "tools/call needs a tool name" });
		if (!args || typeof args !== "object" || Array.isArray(args))
			return rpcError(id, { code: RPC_INTERNAL_ERROR, message: "arguments must be an object" });
		return rpcResult(id, await callTool(deps, name, args as Record<string, unknown>));
	}
	return rpcError(id, { code: RPC_METHOD_NOT_FOUND, message: "method not found: " + request.method });
}

/** Answer one raw stdio line: the reply, or null when the line was a notification. */
export async function handleLine(deps: McpDeps, line: string): Promise<JsonRpcReply | null> {
	const request = parseRequest(line);
	if (request === null) return null;
	if (!("method" in request)) return rpcError(null, request as JsonRpcFailure);
	return dispatch(deps, request);
}

/** The real Shipping Lane for a project: the same mapping the ship-lane CLI uses. */
export function resolveShipPort(project: string): ShipPort {
	const p = project.toLowerCase();
	if (p === "ttech" || p === "waas")
		return new TTechShipAdapter({ repoRoot: process.env.TTECH_REPO_ROOT ?? join(homedir(), "dev", "TTech-project") });
	if (p === "harness")
		return new GitMergeShipAdapter({
			repoRoot: process.env.HARNESS_REPO_ROOT ?? join(homedir(), "projects", "harness"),
			targetBranch: "main",
		});
	if (p === "jobfind")
		return new GitMergeShipAdapter({
			repoRoot: process.env.JOBFIND_REPO_ROOT ?? join(homedir(), "projects", "jobfind"),
			targetBranch: "main",
		});
	if (p === "house")
		return new GitMergeShipAdapter({
			repoRoot: process.env.HOUSE_REPO_ROOT ?? join(homedir(), "dev", "house"),
			targetBranch: "main",
		});
	throw new McpArgError("unknown ship project: " + project);
}

function readJson(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function readJsonl(path: string): unknown[] {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	const out: unknown[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			out.push(JSON.parse(line));
		} catch {
			// a torn tail: the writer died mid-line
		}
	}
	return out;
}

/** A local page read as data: its status, size, stylesheet failures and headings. */
async function probeSummary(url: string, viewport?: string): Promise<string> {
	const { fetchStylesheetFailures } = await import("../sandbox/page-probe.ts");
	const response = await fetch(url, { redirect: "follow" });
	const body = await response.text();
	const failed = await fetchStylesheetFailures(url);
	const headings = [...body.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)].map((m) =>
		(m[1] ?? "").replace(/<[^>]+>/g, "").trim(),
	);
	return [
		url + " -> " + response.status + (viewport ? " at " + viewport : ""),
		"bytes: " + body.length,
		"stylesheet failures: " + (failed.length === 0 ? "none" : failed.join(", ")),
		...headings.slice(0, 12).map((h) => "heading: " + h),
	].join("\n");
}

/** The vetoes the Cockpit recorded: one JSONL row per vetoed move. A torn line is skipped. */
export function readVetoes(runsDir: string): Set<string> {
	return new Set(readJsonl(join(runsDir, "next-moves-vetoes.jsonl")).map((row) => str((row as { id?: unknown }).id)));
}

/** Today's cap for the ranking: the active bucket's daily cap, or nothing when no bucket is active. */
function dailyCapOf(configPath?: string): number {
	const bucket = selectActiveBucket(loadBillingConfig(configPath).buckets, Date.now());
	return bucket?.bucket.dailyCapEur ?? 0;
}

/**
 * The live ranked moves: the ledger, the coverage view and the portfolio over the engine's inbox,
 * today's spend and today's cap. Spend is not per share key in the engine yet, so the ranking starts
 * from an empty ledger of spend; the vetoes the Cockpit recorded are honoured.
 */
async function liveNextMoves(runsDir: string): Promise<NextMovesView> {
	const ledger = readWorkLedger({ runsDir });
	const vaultDir = resolveVaultDir(runsDir);
	const portfolio = loadPortfolio();
	const graph = await readTerritoryMap(runsDir);
	const coverage = areaCoverage({
		graph,
		notes: readVault(runsDir, vaultDir).notes as unknown as NodeInput[],
		ledger,
	});
	const dailyCapEur = dailyCapOf();
	const spentTodayByKey = spendTodayByShareKey(portfolio, ledger, utcDayStart(Date.now()), readEngineTodaySpendUsd());
	return {
		moves: rankNextMoves({
			ledger,
			coverage,
			portfolio,
			spentTodayByKey,
			dailyCapEur,
			vetoed: readVetoes(runsDir),
			// The explores are run against the TTech repo, so their obstacles are TTech tool requests.
			toolsmith: readToolsmithCards(runsDir, "ttech"),
		}),
		spentTodayByKey,
		dailyCapEur,
		portfolio,
	};
}

/**
 * One review verdict appended to the runs ledger: the rows core/review-decisions.ts planned, in the
 * shape core/review-queue.ts already reads (core/review-queue.ts's Decision, the verdict spelled
 * "accepted"/"rejected", plus who judged). A torn tail is closed first, so a killed writer never
 * swallows the next verdict. The UI reads this same file, so a decision made here is not offered again.
 */
export function appendDecisions(runsDir: string, rows: readonly ReviewDecisionRow[]): void {
	const path = join(runsDir, "decisions.jsonl");
	mkdirSync(runsDir, { recursive: true });
	for (const row of rows) {
		const decision: Decision & { by: string } = {
			ts: row.ts,
			runId: row.runId,
			spec: row.spec,
			verdict: row.verdict,
			by: row.by,
			...(row.note ? { note: row.note } : {}),
		};
		let torn = false;
		try {
			const text = readFileSync(path, "utf8");
			torn = text !== "" && !text.endsWith("\n");
		} catch {
			torn = false;
		}
		if (torn) appendFileSync(path, "\n");
		appendFileSync(path, JSON.stringify(decision) + "\n");
	}
}

/** The accepted but not yet landed builds of a queue: what integrate_accepted may hand the lander. */
export function acceptedItemsOf(items: readonly ReviewItem[]): AcceptedItem[] {
	return items
		.filter((item) => item.state === "accepted" && item.sha !== undefined && item.sha.trim() !== "")
		.map((item) => ({
			runId: item.runId,
			spec: item.spec,
			sha: item.sha!.trim(),
			lane: buildReviewLanes([item]).find((lane) => lane.id === item.id)?.lane ?? "look",
			ranAt: item.createdAt,
			...(item.worktree ? { sourceRepo: item.worktree } : {}),
		}));
}

/** The repo a project's integration runs in: a known checkout under the harness root, else none. */
export function projectRepo(deps: McpDeps, project: string): string {
	return deps.projectRepo?.(project) ?? "";
}

/**
 * queue_work: re-rank now, so the caps are checked against today's spend rather than the ranking a
 * Commander read a minute ago, then let the core decide. Only an approved, unblocked move is appended.
 */
export async function liveQueueWork(
	runsDir: string,
	id: string,
	approvedBy: string,
	deps: {
		inbox?: EngineInbox;
		readMoves?: (runsDir: string) => Promise<NextMovesView>;
		readLedger?: (runsDir: string) => LedgerRow[];
	} = {},
): Promise<string> {
	const view = await (deps.readMoves ?? liveNextMoves)(runsDir);
	const move = view.moves.find((candidate) => candidate.id === id);
	if (!move) return refusalLine("unknown-move");
	const ledger = (deps.readLedger ?? ((dir: string) => readWorkLedger({ runsDir: dir })))(runsDir);
	const portfolio = view.portfolio ?? loadPortfolio();
	const result = planQueueWork({
		move,
		approvedBy,
		ledger,
		spend: { portfolio, spentTodayByKey: view.spentTodayByKey, dailyCapEur: view.dailyCapEur },
		nowIso: new Date().toISOString(),
	});
	if (!result.ok) return refusalLine(result.reason);
	(deps.inbox ?? defaultEngineInbox()).append(result.row);
	const headroom = spendHeadroomEur(
		portfolio,
		result.row.project ?? move.project,
		view.spentTodayByKey,
		view.dailyCapEur,
	);
	return queueWorkLine(result.row, headroom);
}

/**
 * queue_hold and queue_release over the real inbox: read what it holds now, let the core decide which
 * items match and what the rows say, append them through the port and answer the line a reader reads.
 * A hold is written as a closed row carrying the held fields until the engine skips "held" itself.
 */
export function liveQueueHold(args: QueueHoldArgs, deps: { inbox?: EngineInbox; now?: () => Date } = {}): string {
	const inbox = deps.inbox ?? defaultEngineInbox();
	const rows = inbox.read() as HoldableRow[];
	const planned = planQueueHold({
		rows,
		filter: {
			project: args.project,
			...(args.kind ? { kind: args.kind } : {}),
			...(args.ids ? { ids: args.ids } : {}),
		},
		by: args.by,
		why: args.why,
		nowIso: (deps.now?.() ?? new Date()).toISOString(),
	});
	if (!planned.ok) return holdRefusalLine(planned.reason);
	appendRows(inbox, planned.held as QueuedRow[]);
	return writtenLine(planned.held.length, heldSummary([...rows, ...planned.held]));
}

/** The same path for a release: only what the inbox holds right now is released, and it is on record. */
export function liveQueueRelease(args: QueueReleaseArgs, deps: { inbox?: EngineInbox; now?: () => Date } = {}): string {
	const inbox = deps.inbox ?? defaultEngineInbox();
	const rows = inbox.read() as HoldableRow[];
	const planned = planQueueRelease({
		rows,
		filter: {
			project: args.project,
			...(args.kind ? { kind: args.kind } : {}),
			...(args.ids ? { ids: args.ids } : {}),
		},
		by: args.by,
		nowIso: (deps.now?.() ?? new Date()).toISOString(),
	});
	if (!planned.ok) return holdRefusalLine(planned.reason);
	const released = planned.released ?? [];
	appendRows(inbox, released);
	return writtenLine(released.length, heldSummary([...rows, ...released]));
}

/** The live dependencies: runs/, the Vault, the ShipPorts and today's pace. */
export function liveDeps(env: Record<string, string | undefined> = process.env): McpDeps {
	const runsDir = resolve(env.RUNS_DIR ?? join(import.meta.dirname, "..", "..", "..", "runs"));
	const vaultDir = resolveVaultDir(runsDir);
	const health = staleWhileRevalidate(() => collectProcessHealthOffThread({ runsDir }), 60_000, Date.now);
	return {
		runsDir,
		vaultDir,
		shipPort: resolveShipPort,
		readQueue: () => readJson(join(runsDir, "queue-state.json")),
		readInbox: () =>
			readJsonl(env.ENGINE_INBOX_FILE ?? join(homedir(), "dev", "TTech-project", "engine", "inbox.jsonl")),
		readTerritory: () => readTerritoryMap(runsDir),
		readVault: () => readVault(runsDir, vaultDir),
		readPace: () => readPace(),
		readHealth: () => health.get(),
		readLive: () => readLiveWork({ runsDir, engineStateFile: defaultEngineStateFile(env) }),
		probeUrl: probeSummary,
		now: () => new Date(),
		readNextMoves: () => liveNextMoves(runsDir),
		queueWork: (id, approvedBy) => liveQueueWork(runsDir, id, approvedBy, { inbox: defaultEngineInbox(env) }),
		queueHold: (hold) => liveQueueHold(hold, { inbox: defaultEngineInbox(env) }),
		queueRelease: (release) => liveQueueRelease(release, { inbox: defaultEngineInbox(env) }),
		readReviewItems: async () => readReviewQueue(runsDir),
		// An integration only ever lands on a branch a caller names: main is a base, never a target.
		integration: new LandCliAdapter({ harnessDir: resolve(import.meta.dirname, "..", "..", "..") }),
		trace: new JsonlTrace(join(runsDir, "mcp-trace.jsonl")),
		reviewer: () => env.REVIEWER?.trim() ?? "",
		projectRepo: (project) =>
			({
				...(env.TTECH_REPO_ROOT ? { ttech: env.TTECH_REPO_ROOT, waas: env.TTECH_REPO_ROOT } : {}),
				...(env.HARNESS_REPO_ROOT ? { harness: env.HARNESS_REPO_ROOT } : {}),
				...(env.JOBFIND_REPO_ROOT ? { jobfind: env.JOBFIND_REPO_ROOT } : {}),
				...(env.HOUSE_REPO_ROOT ? { house: env.HOUSE_REPO_ROOT } : {}),
				...(env.INTEGRATION_REPO_ROOT ? { [project]: env.INTEGRATION_REPO_ROOT } : {}),
			})[project],
	};
}

/** Newline-delimited JSON-RPC over stdin/stdout; stdout carries replies and nothing else. */
export function serve(
	streams: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream } = {
		input: process.stdin,
		output: process.stdout,
	},
): void {
	const deps = liveDeps();
	deps.readHealth?.().catch(() => {}); // warm the worktree scan so the first pulse does not wait for it
	const write = (reply: JsonRpcReply | null) => {
		if (reply) streams.output.write(JSON.stringify(reply) + "\n");
	};
	const rl = createInterface({ input: streams.input, crlfDelay: Number.POSITIVE_INFINITY });
	rl.on("line", (line) => {
		if (!line.trim()) return;
		void handleLine(deps, line).then(write, (e: Error) => {
			process.stderr.write("mcp: " + e.message + "\n");
			write(rpcError(null, { code: RPC_INTERNAL_ERROR, message: e.message }));
		});
	});
}

if (process.argv[1]?.endsWith("mcp/server.ts")) serve();

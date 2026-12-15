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
import { readFileSync } from "node:fs";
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
	parseQueueWorkArgs,
	parseRenderViewArgs,
	parseRequest,
	parseShipLaneArgs,
	parseSteerDecisionArgs,
	parseTerritoryMapArgs,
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
	type QueueWorkArgs,
	type RenderViewArgs,
	type ShipLaneArgs,
	type SteerDecisionArgs,
	type TerritoryMapArgs,
} from "../../core/mcp-protocol.ts";
import type { ProcessHealthReport } from "../../core/process-health.ts";
import { classifyShipOutcome, type ShipPort, type ShipRequest } from "../../core/ship-port.ts";
import { canonicalSubsystemId, type Scout, type TerritoryGraph } from "../../core/territory-map.ts";
import { readPace, readTerritoryMap, readVault, resolveVaultDir } from "../../swarms/ui.ts";
import { selectActiveBucket } from "../../core/budget-pace.ts";
import { areaCoverage } from "../../core/coverage.ts";
import type { LiveWork } from "../../core/live-work.ts";
import { type NextMove, rankNextMoves } from "../../core/next-moves.ts";
import { type Portfolio, spendHeadroomEur, spendTodayByShareKey, utcDayStart } from "../../core/portfolio.ts";
import { type LedgerRow, planQueueWork, queueWorkLine, refusalLine } from "../../core/queue-work.ts";
import type { EngineInbox } from "../../core/engine-inbox-port.ts";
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
	 * The only write: re-rank now and queue the approved move, or refuse it. Optional, like readNextMoves.
	 * It answers the one line a Commander reads.
	 */
	queueWork?: (id: string, approvedBy: string) => Promise<string>;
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
		if (name === "queue_work") {
			const work = parseQueueWorkArgs(args);
			if (!deps.queueWork) return textResult(refusalLine("no-approver") + " (this server has no engine inbox)");
			return textResult(await deps.queueWork(work.id, work.approvedBy));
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
		moves: rankNextMoves({ ledger, coverage, portfolio, spentTodayByKey, dailyCapEur, vetoed: readVetoes(runsDir) }),
		spentTodayByKey,
		dailyCapEur,
		portfolio,
	};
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

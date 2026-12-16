/**
 * The rst-swarm MCP server's pure half: JSON-RPC 2.0 framing, the MCP initialize/tools answers and the
 * argument validators for the six tools a Commander calls (Territory Map, Notice Board, Vault/Pace
 * views, the founder's steer, the Shipping Runway and the swarm pulse).
 *
 * No transport, no fs, no process: the stdio adapter in src/adapters/mcp/server.ts does the I/O and
 * hands plain deps in, so every tool is testable without spawning anything.
 */

export const PROTOCOL_VERSION = "2024-11-05";
export const SERVER_INFO = { name: "rst-swarm", version: "0.1.0" } as const;

/** JSON-RPC 2.0 error codes (the reserved range plus the two MCP-relevant ones). */
export const RPC_PARSE_ERROR = -32700;
export const RPC_INVALID_REQUEST = -32600;
export const RPC_METHOD_NOT_FOUND = -32601;
export const RPC_INVALID_PARAMS = -32602;
export const RPC_INTERNAL_ERROR = -32603;

export type JsonRpcId = string | number | null;

export interface JsonRpcFailure {
	code: number;
	message: string;
}

export type JsonRpcReply =
	| { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
	| { jsonrpc: "2.0"; id: JsonRpcId; error: JsonRpcFailure };

export interface JsonRpcRequest {
	jsonrpc: "2.0";
	id?: JsonRpcId;
	method: string;
	params?: Record<string, unknown>;
}

/** A tool call the caller got wrong: the message goes back as a JSON-RPC invalid-params error. */
export class McpArgError extends Error {}

export function invalid(message: string): JsonRpcFailure {
	return { code: RPC_INVALID_PARAMS, message };
}

/** A reply that carries a result. `id` is null only for a request with no usable id. */
export function rpcResult(id: JsonRpcId, result: unknown): JsonRpcReply {
	return { jsonrpc: "2.0", id, result };
}

export function rpcError(id: JsonRpcId, failure: JsonRpcFailure): JsonRpcReply {
	return { jsonrpc: "2.0", id, error: failure };
}

/**
 * One newline-delimited line to a request, or the failure to answer with. A notification (no id) that
 * parses is null: the caller must stay silent, because JSON-RPC forbids replying to one.
 */
export function parseRequest(line: string): JsonRpcRequest | JsonRpcFailure | null {
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		return { code: RPC_PARSE_ERROR, message: "parse error: not JSON" };
	}
	if (!value || typeof value !== "object" || Array.isArray(value))
		return { code: RPC_INVALID_REQUEST, message: "invalid request: expected a JSON-RPC object" };
	const message = value as Record<string, unknown>;
	const method = message.method;
	if (typeof method !== "string" || !method)
		return { code: RPC_INVALID_REQUEST, message: "invalid request: method must be a non-empty string" };
	const params = message.params;
	if (params !== undefined && params !== null && (typeof params !== "object" || Array.isArray(params)))
		return { code: RPC_INVALID_REQUEST, message: "invalid request: params must be an object" };
	const id = message.id;
	if (id !== undefined && id !== null && typeof id !== "string" && typeof id !== "number")
		return { code: RPC_INVALID_REQUEST, message: "invalid request: id must be a string or a number" };
	if (id === undefined) return null;
	return {
		jsonrpc: "2.0",
		id,
		method,
		...(params ? { params: params as Record<string, unknown> } : {}),
	};
}

export function initializeResult(): unknown {
	return {
		protocolVersion: PROTOCOL_VERSION,
		capabilities: { tools: { listChanged: false } },
		serverInfo: SERVER_INFO,
	};
}

/** The tool names, as one union, so a missing tool is a type error rather than a runtime surprise. */
export type McpToolName =
	| "view_territory_map"
	| "view_notice_board"
	| "render_view"
	| "steer_decision"
	| "ship_lane"
	| "swarm_pulse"
	| "next_moves"
	| "queue_work"
	| "queue_hold"
	| "queue_release"
	| "review_queue"
	| "review_decide"
	| "integrate_accepted"
	| "testing_story";

export interface McpObjectSchema {
	type: "object";
	properties: Record<string, unknown>;
	required?: string[];
	additionalProperties: false;
}

export interface McpToolSchema {
	name: McpToolName;
	description: string;
	inputSchema: McpObjectSchema;
}

const str = (description: string): object => ({ type: "string", description });
const enumOf = (values: readonly string[], description: string): object => ({
	type: "string",
	enum: values,
	description,
});

const PROJECT = str("Project id in the Vault (e.g. the repo the swarm is working in). Omit for every project.");
const SUBSYSTEM = str("Canonical subsystem id as the Territory Map shows it. A raw wave/note name is folded.");
const FRAME = enumOf(
	["realization", "intention", "discipline", "testability"],
	"Which RST frame the decision belongs to; discipline when omitted.",
);

/** Every tool the server offers, with the schema MCP clients see. */
export const MCP_TOOLS: readonly McpToolSchema[] = [
	{
		name: "view_territory_map",
		description:
			"The live Territory Map: each project's canonical subsystems with fog-of-war depth, satellite beacons, live scouts and the Shipping Runway. Read-only.",
		inputSchema: { type: "object", properties: { project: PROJECT }, additionalProperties: false },
	},
	{
		name: "view_notice_board",
		description:
			"The Notice Board, newest first: run verdicts and findings, recent obstacles, the testing-depth backlog and tool requests. Read-only; news is read, never cleared.",
		inputSchema: {
			type: "object",
			properties: {
				project: PROJECT,
				subsystem: str("Only news about this subsystem (folded the same way as the map)."),
				limit: { type: "integer", minimum: 1, maximum: 200, description: "Headlines to return; 20 by default." },
			},
			additionalProperties: false,
		},
	},
	{
		name: "render_view",
		description:
			"Render a read-only view as text: the notice board, the Vault, today's pace plan, or a page on a local http://127.0.0.1 server (its stylesheet failures and DOM summary).",
		inputSchema: {
			type: "object",
			properties: {
				target: enumOf(["notice-board", "vault", "pace"], "A built-in view, or any http://127.0.0.1 URL."),
				viewport: {
					type: "string",
					description: "WxH for a URL view, e.g. 390x844. A bare http://127.0.0.1 URL is also accepted as target.",
				},
			},
			required: ["target"],
			additionalProperties: false,
		},
	},
	{
		name: "steer_decision",
		description:
			"The founder's steer: knot a deferral (with its wake-up trigger), refute an oracle, or queue a finding. Appends one row to the project's Vault.",
		inputSchema: {
			type: "object",
			properties: {
				act: enumOf(["knot", "refute", "queue"], "What the founder did with the finding."),
				project: str("Project the finding belongs to."),
				subsystem: SUBSYSTEM,
				findingTitle: str("The finding, as one impact-first line."),
				rationale: str("Why this act, in one line."),
				wakeTrigger: str("Required for a knot: the path globs or milestone that bring it back."),
				correction: str("Required for a refute: what is true instead."),
				frame: FRAME,
			},
			required: ["act", "project", "subsystem", "findingTitle", "rationale"],
			additionalProperties: false,
		},
	},
	{
		name: "ship_lane",
		description:
			"The Shipping Runway: list tickets, read one ticket's status and next action, or submit a branch+sha. A submit is refused unless it names the human who approved that exact sha.",
		inputSchema: {
			type: "object",
			properties: {
				action: enumOf(["list", "status", "submit"], "What to do on the lane."),
				project: str("Project whose Shipping Lane to drive."),
				ticket: str("Ticket id for status."),
				branch: str("Branch to submit."),
				sha: str("The exact commit sha the human approved."),
				approvedBy: str("Required for submit: who approved this sha. Never inferred."),
				summary: str("Required for submit: one line saying what ships."),
			},
			required: ["action", "project"],
			additionalProperties: false,
		},
	},
	{
		name: "swarm_pulse",
		description:
			"The swarm's live pulse: live scouts, unread mail, open and claimed board tasks, today's pace, stage and the last trace events. Read-only.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "next_moves",
		description:
			"What the factory should do next, ranked and explained: each move's score, the factors behind it and whether a spend share or the daily cap blocks it. Read-only.",
		inputSchema: {
			type: "object",
			properties: {
				project: PROJECT,
				limit: { type: "integer", minimum: 1, maximum: 50, description: "Moves to return; 8 by default." },
			},
			additionalProperties: false,
		},
	},
	{
		name: "testing_story",
		description:
			"One project's testing story per canonical area, in RST's three parts: how the product stands (open risks by evidence grade, stale and refuted), how we know (sessions, last tested sha, what was never looked at) and how good the testing was (depth, obstacles, setup drag), then the area's next moves. An area with no proven evidence says so instead of claiming it was tested. Read-only.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project id in the Vault whose story to tell. Required."),
				area: str("One canonical subsystem id as the Territory Map shows it; a raw note name is folded."),
				limit: { type: "integer", minimum: 1, maximum: 20, description: "Next moves kept per area; 3 by default." },
			},
			required: ["project"],
			additionalProperties: false,
		},
	},
	{
		name: "queue_work",
		description:
			"The only write: queue one ranked move into the engine's inbox, within the founder's caps. It re-ranks at call time, so today's spend decides. A blocked, already open or unnamed move is refused.",
		inputSchema: {
			type: "object",
			properties: {
				id: str("The move's id as next_moves printed it: a ledger id, or gap:<project>:<areaId>."),
				approvedBy: str("Who approves this move. Required: nothing is queued anonymously."),
			},
			required: ["id", "approvedBy"],
			additionalProperties: false,
		},
	},
	{
		name: "queue_hold",
		description:
			"Hold engine queue items so the engine does not run them, on record with who held them and why. It appends one row per open, not-started item the filters name. A hold names its holder and its reason, or is refused.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project whose queue items to hold: only its items match. Required."),
				kind: str("Only items of this kind, as the inbox spells it (e.g. build). Omit for every kind."),
				ids: {
					type: "array",
					items: { type: "string" },
					description: "The work item ids to hold, or one comma-separated string. Omit for every match.",
				},
				by: str("Who holds this work. Required: nothing is held anonymously."),
				why: str("Why it is held, in the holder's words. Required: a hold without a reason cannot be revisited."),
			},
			required: ["project", "by", "why"],
			additionalProperties: false,
		},
	},
	{
		name: "queue_release",
		description:
			"Release held engine queue items so the engine may run them again. It appends one open row per held item the filters name, stamped with who released it and when.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project whose held queue items to release: only its items match. Required."),
				kind: str("Only items of this kind, as the inbox spells it (e.g. build). Omit for every kind."),
				ids: {
					type: "array",
					items: { type: "string" },
					description: "The work item ids to release, or one comma-separated string. Omit for every match.",
				},
				by: str("Who releases this work. Required: nothing is released anonymously."),
			},
			required: ["project", "by"],
			additionalProperties: false,
		},
	},
	{
		name: "review_queue",
		description:
			"The review queue laid out in lanes (testability, claims, look, other projects), oldest first, each item with its size, its age and why it sits where it does. Read-only.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project asking for the review: items of another project go to the other-projects lane."),
			},
			required: ["project"],
			additionalProperties: false,
		},
	},
	{
		name: "review_decide",
		description:
			"Record the reviewer's verdict on one or more pending queue items. A verdict names the human who made it; an unknown or already judged item is refused. Appends to the decision ledger.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project the review belongs to."),
				ids: {
					type: "array",
					items: { type: "string" },
					description: "The queue item ids (runId:spec), or one comma-separated string.",
				},
				verdict: enumOf(["accept", "reject"], "What the reviewer decided."),
				note: str("The reviewer's words, kept with the verdict."),
				by: str("Required: who judged. Never inferred."),
			},
			required: ["project", "ids", "verdict", "by"],
			additionalProperties: false,
		},
	},
	{
		name: "integrate_accepted",
		description:
			"Land the accepted, not yet landed builds of a project onto a branch, with the repo's checks, and record the outcome in the trace. Never pushes, never merges to main.",
		inputSchema: {
			type: "object",
			properties: {
				project: str("Project whose accepted builds to integrate."),
				branch: str("Integration branch to land onto."),
				by: str("Required: who asked for this integration. Never inferred."),
				base: str("Branch or commit the integration branch starts from; main by default."),
			},
			required: ["project", "branch", "by"],
			additionalProperties: false,
		},
	},
];

export function toolsListResult(): unknown {
	return { tools: MCP_TOOLS.map((tool) => ({ ...tool })) };
}

/** One argument as a string: missing and non-strings are empty, so a required check reads the same way. */
function text(args: Record<string, unknown>, key: string): string {
	const value = args[key];
	return typeof value === "string" ? value.trim() : "";
}

function requireFields(args: Record<string, unknown>, keys: readonly string[]): void {
	const missing = keys.filter((key) => text(args, key) === "");
	if (missing.length > 0) throw new McpArgError("missing required argument(s): " + missing.join(", "));
}

function limitOf(args: Record<string, unknown>, fallback: number): number {
	const raw = args.limit;
	if (raw === undefined || raw === null) return fallback;
	const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
	if (!Number.isInteger(value) || value < 1 || value > 200)
		throw new McpArgError("limit must be an integer between 1 and 200");
	return value;
}

export interface TerritoryMapArgs {
	project?: string;
}

export function parseTerritoryMapArgs(args: Record<string, unknown>): TerritoryMapArgs {
	const project = text(args, "project");
	return { ...(project ? { project } : {}) };
}

export interface NoticeBoardArgs {
	project?: string;
	subsystem?: string;
	limit: number;
}

export function parseNoticeBoardArgs(args: Record<string, unknown>): NoticeBoardArgs {
	const project = text(args, "project");
	const subsystem = text(args, "subsystem");
	return { ...(project ? { project } : {}), ...(subsystem ? { subsystem } : {}), limit: limitOf(args, 20) };
}

export type ViewTarget = "notice-board" | "vault" | "pace";
const VIEW_TARGETS: readonly ViewTarget[] = ["notice-board", "vault", "pace"];
const LOCAL_URL = /^http:\/\/127\.0\.0\.1(:\d{1,5})?(\/[^\s]*)?$/i;

export interface RenderViewArgs {
	target: ViewTarget | string;
	url?: string;
	viewport?: string;
}

/**
 * The target view: one of the built-in views, or a local page. Only loopback http is accepted, so a
 * render can never make the harness fetch the network.
 */
export function parseRenderViewArgs(args: Record<string, unknown>): RenderViewArgs {
	const viewport = text(args, "viewport");
	if (viewport && !/^\d{1,4}x\d{1,4}$/i.test(viewport))
		throw new McpArgError("viewport must be WIDTHxHEIGHT, e.g. 390x844");
	const raw = text(args, "target");
	if (!raw) throw new McpArgError("missing required argument(s): target");
	if ((VIEW_TARGETS as readonly string[]).includes(raw)) return { target: raw, ...(viewport ? { viewport } : {}) };
	if (LOCAL_URL.test(raw)) return { target: raw, url: raw, ...(viewport ? { viewport } : {}) };
	throw new McpArgError("target must be one of " + VIEW_TARGETS.join(", ") + " or an http://127.0.0.1 URL");
}

export type SteerAct = "knot" | "refute" | "queue";
export type SteerFrame = "realization" | "intention" | "discipline" | "testability";

export interface SteerDecisionArgs {
	act: SteerAct;
	project: string;
	subsystem: string;
	findingTitle: string;
	rationale: string;
	wakeTrigger?: string;
	correction?: string;
	frame: SteerFrame;
}

const STEER_ACTS: readonly SteerAct[] = ["knot", "refute", "queue"];
const STEER_FRAMES: readonly SteerFrame[] = ["realization", "intention", "discipline", "testability"];

/** A knot without a wake-up trigger would never come back; a refute with no correction teaches nothing. */
export function parseSteerDecisionArgs(args: Record<string, unknown>): SteerDecisionArgs {
	requireFields(args, ["act", "project", "subsystem", "findingTitle", "rationale"]);
	const act = text(args, "act");
	if (!(STEER_ACTS as readonly string[]).includes(act))
		throw new McpArgError("act must be one of " + STEER_ACTS.join(", "));
	const frame = text(args, "frame") || "discipline";
	if (!(STEER_FRAMES as readonly string[]).includes(frame))
		throw new McpArgError("frame must be one of " + STEER_FRAMES.join(", "));
	const wakeTrigger = text(args, "wakeTrigger");
	const correction = text(args, "correction");
	if (act === "knot") requireFields(args, ["wakeTrigger"]);
	if (act === "refute") requireFields(args, ["correction"]);
	return {
		act: act as SteerAct,
		project: text(args, "project").toLowerCase(),
		subsystem: text(args, "subsystem"),
		findingTitle: text(args, "findingTitle"),
		rationale: text(args, "rationale"),
		...(wakeTrigger ? { wakeTrigger } : {}),
		...(correction ? { correction } : {}),
		frame: frame as SteerFrame,
	};
}

export interface NextMovesArgs {
	project?: string;
	limit: number;
}

/** `next_moves`: an optional project filter, and at most 50 moves. */
export function parseNextMovesArgs(args: Record<string, unknown>): NextMovesArgs {
	const project = text(args, "project");
	const raw = args.limit;
	if (raw !== undefined && raw !== null) {
		const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
		if (!Number.isInteger(value) || value < 1 || value > 50)
			throw new McpArgError("limit must be an integer between 1 and 50");
	}
	return { ...(project ? { project } : {}), limit: limitOf(args, 8) };
}

export interface TestingStoryArgs {
	project: string;
	area?: string;
	limit: number;
}

/** `testing_story`: a project is required, and an area and a per-area move limit are optional. */
export function parseTestingStoryArgs(args: Record<string, unknown>): TestingStoryArgs {
	requireFields(args, ["project"]);
	const area = text(args, "area");
	return { project: text(args, "project").toLowerCase(), ...(area ? { area } : {}), limit: limitOf(args, 3) };
}

export interface QueueWorkArgs {
	id: string;
	approvedBy: string;
}

/** `queue_work`: the move's id and who stands behind it; both are required. */
export function parseQueueWorkArgs(args: Record<string, unknown>): QueueWorkArgs {
	requireFields(args, ["id", "approvedBy"]);
	return { id: text(args, "id"), approvedBy: text(args, "approvedBy") };
}

/** One filter both queue tools share: a project (required by the tool), a kind, and ids. */
export interface QueueFilterArgs {
	project: string;
	kind?: string;
	/** The ids named, from a list or one comma-separated string; empty means every item the filter matches. */
	ids?: string[];
}

/** `ids` as the caller wrote it: a list or one comma-separated string, trimmed, empties dropped. */
function idsOf(raw: unknown): string[] {
	const list = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : [];
	const ids = list.map((id) => (typeof id === "string" ? id.trim() : "")).filter((id) => id !== "");
	return [...new Set(ids)];
}

export interface QueueHoldArgs extends QueueFilterArgs {
	/** Who holds the work. Required: nothing is held anonymously (P8). */
	by: string;
	/** Why it is held. Required: a hold nobody can revisit is a stall with no owner. */
	why: string;
}

/** `queue_hold`: which items to hold, who holds them and why; `by` and `why` are required. */
export function parseQueueHoldArgs(args: Record<string, unknown>): QueueHoldArgs {
	requireFields(args, ["project", "by", "why"]);
	const kind = text(args, "kind");
	const ids = idsOf(args.ids);
	return {
		project: text(args, "project").toLowerCase(),
		...(kind ? { kind } : {}),
		...(ids.length > 0 ? { ids } : {}),
		by: text(args, "by"),
		why: text(args, "why"),
	};
}

export interface QueueReleaseArgs extends QueueFilterArgs {
	/** Who releases the work. Required: nothing is released anonymously (P8). */
	by: string;
}

/** `queue_release`: which held items to release, and who; `by` is required. */
export function parseQueueReleaseArgs(args: Record<string, unknown>): QueueReleaseArgs {
	requireFields(args, ["project", "by"]);
	const kind = text(args, "kind");
	const ids = idsOf(args.ids);
	return {
		project: text(args, "project").toLowerCase(),
		...(kind ? { kind } : {}),
		...(ids.length > 0 ? { ids } : {}),
		by: text(args, "by"),
	};
}

export type ReviewDecideVerdict = "accept" | "reject";

export interface ReviewQueueArgs {
	project: string;
}

/** `review_queue`: whose queue to lay out in lanes. Required: the lanes depend on which project asked. */
export function parseReviewQueueArgs(args: Record<string, unknown>): ReviewQueueArgs {
	requireFields(args, ["project"]);
	return { project: text(args, "project").toLowerCase() };
}

export interface ReviewDecideArgs {
	project: string;
	/** The queue item ids, `runId:spec`, in the order asked. */
	ids: string[];
	verdict: ReviewDecideVerdict;
	/** Who judged. Required and never inferred: no verdict is recorded anonymously. */
	by: string;
	note?: string;
}

/**
 * `review_decide`: one verdict over one or more items, and the reviewer's name. `ids` may be a list or
 * one comma-separated string; an empty list is refused here, and what happens to an unknown or already
 * judged id is core/review-decisions.ts's decision.
 */
export function parseReviewDecideArgs(args: Record<string, unknown>): ReviewDecideArgs {
	requireFields(args, ["project", "verdict", "by"]);
	const verdict = text(args, "verdict").toLowerCase();
	if (verdict !== "accept" && verdict !== "reject") throw new McpArgError("verdict must be accept or reject");
	const raw = args.ids;
	const list = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : [];
	const ids = list.map((id) => (typeof id === "string" ? id.trim() : "")).filter((id) => id !== "");
	if (ids.length === 0) throw new McpArgError("missing required argument(s): ids");
	const note = text(args, "note");
	return {
		project: text(args, "project").toLowerCase(),
		ids,
		verdict,
		by: text(args, "by"),
		...(note ? { note } : {}),
	};
}

export interface IntegrateAcceptedArgs {
	project: string;
	branch: string;
	/** Who asked for the integration. Required: nothing lands anonymously. */
	by: string;
	/** The base the branch starts from; main, never a branch to merge into. */
	base: string;
}

/** `integrate_accepted`: the lane, the branch and who asked. `base` defaults to main. */
export function parseIntegrateAcceptedArgs(args: Record<string, unknown>): IntegrateAcceptedArgs {
	requireFields(args, ["project", "branch", "by"]);
	return {
		project: text(args, "project").toLowerCase(),
		branch: text(args, "branch"),
		by: text(args, "by"),
		base: text(args, "base") || "main",
	};
}

export type ShipLaneAction = "list" | "status" | "submit";

export interface ShipLaneArgs {
	action: ShipLaneAction;
	project?: string;
	ticket?: string;
	branch?: string;
	sha?: string;
	approvedBy?: string;
	summary?: string;
}

const SHIP_ACTIONS: readonly ShipLaneAction[] = ["list", "status", "submit"];

/**
 * The lane request. Validating the approval here, before the ShipPort sees it, is the point: a submit
 * that does not name a human, or whose approval is not tied to this exact sha, never leaves the server.
 */
export function parseShipLaneArgs(args: Record<string, unknown>): ShipLaneArgs {
	requireFields(args, ["action"]);
	const action = text(args, "action").toLowerCase();
	if (!(SHIP_ACTIONS as readonly string[]).includes(action))
		throw new McpArgError("action must be one of " + SHIP_ACTIONS.join(", "));
	if (action === "status") requireFields(args, ["ticket"]);
	if (action === "submit") requireFields(args, ["project", "branch", "sha", "approvedBy", "summary"]);
	const optional = (key: string): Record<string, string> => {
		const value = text(args, key);
		return value ? { [key]: value } : {};
	};
	const submitOnly = (key: string) => (action === "submit" ? optional(key) : {});
	return {
		action: action as ShipLaneAction,
		...optional("project"),
		...optional("ticket"),
		...submitOnly("branch"),
		...submitOnly("sha"),
		...submitOnly("approvedBy"),
		...submitOnly("summary"),
	};
}

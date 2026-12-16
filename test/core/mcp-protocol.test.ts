/**
 * The rst-swarm MCP server's pure half: JSON-RPC framing, the initialize/tools answers and the
 * argument rules each tool enforces before any data is touched.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	initializeResult,
	McpArgError,
	MCP_TOOLS,
	parseNoticeBoardArgs,
	parseQueueHoldArgs,
	parseQueueReleaseArgs,
	parseQueueWorkArgs,
	parseRenderViewArgs,
	parseRequest,
	parseShipLaneArgs,
	parseSteerDecisionArgs,
	parseTestingStoryArgs,
	parseTerritoryMapArgs,
	PROTOCOL_VERSION,
	RPC_INVALID_REQUEST,
	RPC_PARSE_ERROR,
	rpcResult,
	toolsListResult,
} from "../../src/core/mcp-protocol.ts";

const line = (value: unknown): string => JSON.stringify(value);

test("mcp-protocol: initialize answers the 2024-11-05 handshake with the rst-swarm identity", () => {
	assert.deepEqual(initializeResult(), {
		protocolVersion: PROTOCOL_VERSION,
		capabilities: { tools: { listChanged: false } },
		serverInfo: { name: "rst-swarm", version: "0.1.0" },
	});
	assert.equal(PROTOCOL_VERSION, "2024-11-05");
});

test("mcp-protocol: tools/list carries exactly the fourteen tools, each with a closed object schema", () => {
	const { tools } = toolsListResult() as { tools: { name: string; inputSchema: Record<string, unknown> }[] };
	assert.deepEqual(tools.map((tool) => tool.name).sort(), [
		"integrate_accepted",
		"next_moves",
		"queue_hold",
		"queue_release",
		"queue_work",
		"render_view",
		"review_decide",
		"review_queue",
		"ship_lane",
		"steer_decision",
		"swarm_pulse",
		"testing_story",
		"view_notice_board",
		"view_territory_map",
	]);
	for (const tool of tools) {
		assert.equal(tool.inputSchema.type, "object", tool.name + " takes an object");
		assert.equal(tool.inputSchema.additionalProperties, false, tool.name + " refuses unknown arguments");
	}
	const named = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema as Record<string, unknown>;
	assert.deepEqual(named("ship_lane").required, ["action", "project"]);
	assert.deepEqual(named("steer_decision").required, ["act", "project", "subsystem", "findingTitle", "rationale"]);
	assert.deepEqual(named("render_view").required, ["target"]);
	assert.deepEqual(Object.keys(named("swarm_pulse").properties as object), [], "the pulse takes no arguments");
	assert.deepEqual(Object.keys(named("next_moves").properties as object).sort(), ["limit", "project"]);
	assert.deepEqual(named("next_moves").required, undefined, "next_moves ranks everything when told nothing");
	assert.deepEqual(named("queue_work").required, ["id", "approvedBy"], "an approval names the move and the human");
	assert.deepEqual(
		named("queue_hold").required,
		["project", "by", "why"],
		"a hold names what it holds, who holds it and why",
	);
	assert.deepEqual(named("queue_release").required, ["project", "by"], "a release names what it releases and who");
	assert.deepEqual(Object.keys(named("queue_hold").properties as object).sort(), [
		"by",
		"ids",
		"kind",
		"project",
		"why",
	]);
	assert.deepEqual(named("testing_story").required, ["project"], "a testing story names its project");
	assert.deepEqual(Object.keys(named("testing_story").properties as object).sort(), ["area", "limit", "project"]);
	assert.equal(MCP_TOOLS.length, 14);
});

test("mcp-protocol: parseQueueHoldArgs needs a project, a holder and a reason, and reads ids either way", () => {
	assert.deepEqual(parseQueueHoldArgs({ project: " TTech ", by: " founder ", why: " slots go to exploration " }), {
		project: "ttech",
		by: "founder",
		why: "slots go to exploration",
	});
	assert.deepEqual(
		parseQueueHoldArgs({ project: "ttech", kind: "build", ids: "wave-a, wave-b ,wave-a", by: "f", why: "w" }),
		{ project: "ttech", kind: "build", ids: ["wave-a", "wave-b"], by: "f", why: "w" },
	);
	assert.deepEqual(parseQueueHoldArgs({ project: "ttech", ids: ["wave-a"], by: "f", why: "w" }), {
		project: "ttech",
		ids: ["wave-a"],
		by: "f",
		why: "w",
	});
	for (const bad of [
		{},
		{ project: "ttech" },
		{ project: "ttech", by: "f" },
		{ project: "ttech", why: "w" },
		{ by: "f", why: "w" },
	])
		assert.throws(() => parseQueueHoldArgs(bad), McpArgError, JSON.stringify(bad));
	assert.throws(
		() => parseQueueHoldArgs({ project: "ttech", by: "founder", why: "  " }),
		/missing required argument\(s\): why/,
	);
});

test("mcp-protocol: parseQueueReleaseArgs needs a project and a releaser", () => {
	assert.deepEqual(parseQueueReleaseArgs({ project: "ttech", by: "founder" }), { project: "ttech", by: "founder" });
	assert.deepEqual(parseQueueReleaseArgs({ project: "ttech", kind: "build", ids: "a,b", by: " founder " }), {
		project: "ttech",
		kind: "build",
		ids: ["a", "b"],
		by: "founder",
	});
	for (const bad of [{}, { project: "ttech" }, { by: "founder" }, { project: "ttech", by: " " }])
		assert.throws(() => parseQueueReleaseArgs(bad), McpArgError, JSON.stringify(bad));
	assert.throws(() => parseQueueReleaseArgs({ project: "ttech" }), /missing required argument\(s\): by/);
});

test("mcp-protocol: parseQueueWorkArgs needs the move and a name, and trims both", () => {
	assert.deepEqual(parseQueueWorkArgs({ id: " wave-portal ", approvedBy: " founder " }), {
		id: "wave-portal",
		approvedBy: "founder",
	});
	for (const bad of [{}, { id: "wave-portal" }, { approvedBy: "founder" }, { id: "wave-portal", approvedBy: "  " }])
		assert.throws(() => parseQueueWorkArgs(bad), McpArgError, JSON.stringify(bad));
	assert.throws(() => parseQueueWorkArgs({}), /missing required argument\(s\): id, approvedBy/);
});

test("mcp-protocol: parseTestingStoryArgs needs a project, and trims and bounds the rest", () => {
	assert.deepEqual(
		parseTestingStoryArgs({ project: " TTech " }),
		{ project: "ttech", limit: 3 },
		"three moves per area",
	);
	assert.deepEqual(parseTestingStoryArgs({ project: "ttech", area: " Portal & Editor ", limit: 5 }), {
		project: "ttech",
		area: "Portal & Editor",
		limit: 5,
	});
	for (const bad of [{}, { project: " " }, { area: "portal-and-editor" }])
		assert.throws(() => parseTestingStoryArgs(bad), McpArgError, JSON.stringify(bad));
	assert.throws(() => parseTestingStoryArgs({}), /missing required argument\(s\): project/);
	assert.throws(() => parseTestingStoryArgs({ project: "ttech", limit: 0 }), McpArgError);
	assert.throws(() => parseTestingStoryArgs({ project: "ttech", limit: 201 }), McpArgError);
});

test("mcp-protocol: parseRequest separates requests, notifications and malformed lines", () => {
	assert.deepEqual(parseRequest(line({ jsonrpc: "2.0", id: 7, method: "tools/list" })), {
		jsonrpc: "2.0",
		id: 7,
		method: "tools/list",
	});
	assert.deepEqual(
		parseRequest(line({ jsonrpc: "2.0", id: "a", method: "tools/call", params: { name: "swarm_pulse" } })),
		{
			jsonrpc: "2.0",
			id: "a",
			method: "tools/call",
			params: { name: "swarm_pulse" },
		},
	);
	assert.equal(
		parseRequest(line({ jsonrpc: "2.0", method: "notifications/initialized" })),
		null,
		"a notification is silent",
	);
	const parse = parseRequest("{not json") as { code: number };
	assert.equal(parse.code, RPC_PARSE_ERROR);
	const noMethod = parseRequest(line({ jsonrpc: "2.0", id: 1 })) as { code: number };
	assert.equal(noMethod.code, RPC_INVALID_REQUEST);
	const badParams = parseRequest(line({ jsonrpc: "2.0", id: 1, method: "tools/list", params: [] })) as {
		code: number;
	};
	assert.equal(badParams.code, RPC_INVALID_REQUEST);
	assert.equal((parseRequest(line([1, 2])) as { code: number }).code, RPC_INVALID_REQUEST);
});

test("mcp-protocol: a reply echoes the request id", () => {
	assert.deepEqual(rpcResult(3, { ok: true }), { jsonrpc: "2.0", id: 3, result: { ok: true } });
});

test("mcp-protocol: view_territory_map takes an optional project", () => {
	assert.deepEqual(parseTerritoryMapArgs({}), {});
	assert.deepEqual(parseTerritoryMapArgs({ project: "ttech" }), { project: "ttech" });
});

test("mcp-protocol: view_notice_board defaults to 20 headlines and bounds the limit", () => {
	assert.deepEqual(parseNoticeBoardArgs({}), { limit: 20 });
	assert.deepEqual(parseNoticeBoardArgs({ project: "ttech", subsystem: "portal-and-editor", limit: 3 }), {
		project: "ttech",
		subsystem: "portal-and-editor",
		limit: 3,
	});
	for (const limit of [0, -1, 201, 2.5, "many"])
		assert.throws(() => parseNoticeBoardArgs({ limit }), McpArgError, "limit " + String(limit) + " is refused");
});

test("mcp-protocol: render_view accepts the three built-in views or a loopback URL, nothing else", () => {
	assert.deepEqual(parseRenderViewArgs({ target: "notice-board" }), { target: "notice-board" });
	assert.deepEqual(parseRenderViewArgs({ target: "pace" }), { target: "pace" });
	assert.deepEqual(parseRenderViewArgs({ target: "http://127.0.0.1:4710/", viewport: "390x844" }), {
		target: "http://127.0.0.1:4710/",
		url: "http://127.0.0.1:4710/",
		viewport: "390x844",
	});
	assert.throws(() => parseRenderViewArgs({}), McpArgError, "target is required");
	for (const target of ["http://example.com/", "https://127.0.0.1:4710/", "file:///etc/passwd", "vault="])
		assert.throws(() => parseRenderViewArgs({ target }), McpArgError, target + " is not a local view");
	assert.throws(() => parseRenderViewArgs({ target: "vault", viewport: "wide" }), McpArgError);
});

test("mcp-protocol: steer_decision requires a wake trigger on a knot and a correction on a refute", () => {
	const knot = parseSteerDecisionArgs({
		act: "knot",
		project: "TTech",
		subsystem: "portal-and-editor",
		findingTitle: "hero photo stale",
		rationale: "not the top blocker",
		wakeTrigger: "src/portal/**",
	});
	assert.deepEqual(knot, {
		act: "knot",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "hero photo stale",
		rationale: "not the top blocker",
		wakeTrigger: "src/portal/**",
		frame: "discipline",
	});
	const needsTrigger = () =>
		parseSteerDecisionArgs({
			act: "knot",
			project: "ttech",
			subsystem: "portal-and-editor",
			findingTitle: "x",
			rationale: "y",
		});
	assert.throws(needsTrigger, /wakeTrigger/, "a knot without a wake trigger never comes back");
	const needsCorrection = () =>
		parseSteerDecisionArgs({
			act: "refute",
			project: "ttech",
			subsystem: "portal-and-editor",
			findingTitle: "x",
			rationale: "y",
		});
	assert.throws(needsCorrection, /correction/, "a refute with no correction teaches nothing");
	assert.equal(
		parseSteerDecisionArgs({ act: "queue", project: "ttech", subsystem: "s", findingTitle: "f", rationale: "r" }).act,
		"queue",
	);
	assert.throws(
		() => parseSteerDecisionArgs({ act: "ignore", project: "t", subsystem: "s", findingTitle: "f", rationale: "r" }),
		McpArgError,
	);
	assert.throws(
		() => parseSteerDecisionArgs({ act: "queue", project: "", subsystem: "s", findingTitle: "f", rationale: "r" }),
		McpArgError,
	);
	assert.throws(
		() =>
			parseSteerDecisionArgs({
				act: "queue",
				project: "t",
				subsystem: "s",
				findingTitle: "f",
				rationale: "r",
				frame: "vibes",
			}),
		McpArgError,
	);
});

test("mcp-protocol: ship_lane refuses a submit that does not name who approved the sha", () => {
	assert.deepEqual(parseShipLaneArgs({ action: "list", project: "ttech" }), { action: "list", project: "ttech" });
	assert.deepEqual(parseShipLaneArgs({ action: "status", project: "ttech", ticket: "SHIP-0040" }), {
		action: "status",
		project: "ttech",
		ticket: "SHIP-0040",
	});
	assert.throws(() => parseShipLaneArgs({ action: "status", project: "ttech" }), /ticket/);
	const submit = { action: "submit", project: "ttech", branch: "feat/hero", sha: "abc1234", summary: "hero" };
	assert.throws(() => parseShipLaneArgs(submit), /approvedBy/);
	assert.throws(
		() => parseShipLaneArgs({ ...submit, approvedBy: "   " }),
		/missing required argument\(s\): approvedBy/,
		"a blank approver is not an approval",
	);
	assert.throws(
		() =>
			parseShipLaneArgs({
				action: "submit",
				project: "ttech",
				branch: "feat/hero",
				sha: "abc1234",
				approvedBy: "jake",
			}),
		/summary/,
	);
	assert.deepEqual(parseShipLaneArgs({ ...submit, approvedBy: "jake" }), {
		action: "submit",
		project: "ttech",
		branch: "feat/hero",
		sha: "abc1234",
		approvedBy: "jake",
		summary: "hero",
	});
	assert.throws(() => parseShipLaneArgs({ action: "ship", project: "ttech" }), /action must be one of/);
	assert.throws(() => parseShipLaneArgs({ project: "ttech" }), /action/);
});

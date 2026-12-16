/**
 * The stdio MCP server, driven through its dispatcher: initialize, tools/list, and all six tools over a
 * fixture runs dir and Vault. No process, no network, no git: the ShipPort is the in-memory mock and
 * the pace view is plain data, so what is checked is the server's own behaviour.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	callTool,
	dispatch,
	handleLine,
	liveScouts,
	type McpDeps,
	type NextMovesView,
	liveQueueHold,
	liveQueueRelease,
	liveQueueWork,
	renderNextMoves,
	renderNoticeBoard,
	resolveShipPort,
} from "../../../src/adapters/mcp/server.ts";
import { MockShipAdapter } from "../../../src/adapters/ship/mock-ship.ts";
import type { QueuedRow } from "../../../src/core/engine-inbox-port.ts";
import { FakeEngineInbox } from "../engine/fake-engine-inbox.ts";
import type { NextMove } from "../../../src/core/next-moves.ts";
import type { TerritoryGraph } from "../../../src/core/territory-map.ts";

const RUN = "2026-12-13T12-00-56-explore-solo";

/** A runs dir with one live worker and one finished one, plus a Vault project with a note. */
function fixture(): { runsDir: string; vaultDir: string } {
	const root = mkdtempSync(join(tmpdir(), "rst-mcp-"));
	const runsDir = join(root, "runs");
	const vaultDir = join(root, "vault");
	mkdirSync(join(runsDir, RUN), { recursive: true });
	writeFileSync(join(runsDir, RUN, "trace.jsonl"), JSON.stringify({ t: 1, kind: "run_start", agent: "solo" }) + "\n");
	writeFileSync(
		join(runsDir, "queue-state.json"),
		JSON.stringify({
			workers: [
				{ worker: "vibe-1", project: "ttech", spec: "wave-ttech-portal-outlook-1", activity: "explore" },
				{ worker: "vibe-2", status: "done" },
			],
		}),
	);
	const elements = join(vaultDir, "ttech", "product-elements");
	mkdirSync(elements, { recursive: true });
	writeFileSync(
		join(elements, "portal.json"),
		JSON.stringify({
			id: "wave-ttech-portal-outlook-1",
			project: "ttech",
			title: "Portal & Editor",
			status: "risks-open",
			openRisks: [{ id: "hero", risk: "hero photo stale", status: "open" }],
			story: { howIsTheTesting: { depth: "deep", obstacles: [] } },
		}),
	);
	return { runsDir, vaultDir };
}

function graph(): TerritoryGraph {
	return {
		projects: [
			{
				name: "ttech",
				kind: "territory",
				nodes: [
					{
						id: "portal-and-editor",
						title: "Portal & Editor",
						depth: "deep",
						staleRisks: 0,
						beacons: [{ kind: "realization", label: "hero photo stale" }],
						scouts: [{ worker: "vibe-1", activity: "explore", elapsedMs: 0 }],
					},
				],
				runway: [{ id: "SHIP-0040", branch: "feat/hero", sha: "abc1234", state: "verified" }],
			},
			{ name: "harness", kind: "territory", nodes: [], runway: [] },
		],
		scouts: [{ worker: "vibe-1", activity: "explore", elapsedMs: 0 }],
	};
}

function deps(overrides: Partial<McpDeps> = {}): McpDeps {
	const { runsDir, vaultDir } = fixture();
	const ship = new MockShipAdapter();
	return {
		runsDir,
		vaultDir,
		shipPort: () => ship,
		readQueue: () => ({
			workers: [
				{ worker: "vibe-1", activity: "explore" },
				{ worker: "vibe-2", status: "done" },
			],
		}),
		readInbox: () => [{ id: "wave-ttech-outlook-1" }, { id: "wave-ttech-outlook-2" }],
		readTerritory: async () => graph(),
		readLedger: () => [],
		readVault: () => ({
			projects: ["ttech"],
			coachingCount: 2,
			notes: [
				{
					id: "portal",
					project: "ttech",
					title: "Portal & Editor",
					openRisks: [{ risk: "x" }],
					story: { howIsTheTesting: { depth: "deep" } },
				},
			],
			recentObstacles: [],
		}),
		readPace: () => ({ brief: "Day 3 of 7: EUR 2.40 left" }),
		probeUrl: async (url, viewport) => url + " -> 200" + (viewport ? " at " + viewport : ""),
		now: () => new Date("2026-12-13T12:00:00.000Z"),
		...overrides,
	};
}

/** One tools/call over the wire, unwrapped: the JSON-RPC reply's result. */
async function call(d: McpDeps, name: string, args: Record<string, unknown> = {}) {
	const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
	const reply = await handleLine(d, request);
	assert.ok(reply && "result" in reply, name + " answers with a result");
	return (reply as { result: { content: { text: string }[]; isError: boolean } }).result;
}
/** The Vault's JSONL rows for a project, one file. */
function vaultRows(vaultDir: string, file: string): Record<string, unknown>[] {
	return readFileSync(join(vaultDir, "ttech", file), "utf8")
		.trim()
		.split("\n")
		.map((row) => JSON.parse(row));
}

test("mcp server: initialize and tools/list answer over the line protocol", async () => {
	const d = deps();
	const init = await handleLine(d, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
	assert.deepEqual((init as { result: unknown }).result, {
		protocolVersion: "2024-11-05",
		capabilities: { tools: { listChanged: false } },
		serverInfo: { name: "rst-swarm", version: "0.1.0" },
	});
	const list = await handleLine(d, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
	const names = (list as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
	assert.equal(names.length, 14);
	assert.ok(names.includes("testing_story"), "the server lists the testing story");
	assert.ok(
		names.includes("queue_hold") && names.includes("queue_release"),
		"the server lists the queue hold and release",
	);
	assert.equal(await handleLine(d, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), null);
	assert.equal(((await handleLine(d, "{oops")) as { error: { code: number } }).error.code, -32700);
	const unknown = (await handleLine(d, JSON.stringify({ jsonrpc: "2.0", id: 3, method: "resources/list" }))) as {
		error: { code: number };
	};
	assert.equal(unknown.error.code, -32601);
});

test("mcp server: view_territory_map renders the map and filters by project", async () => {
	const d = deps();
	const all = await call(d, "view_territory_map");
	assert.equal(all.isError, false);
	const text = all.content[0]!.text;
	assert.match(text, /ttech:/);
	assert.match(
		text,
		/- portal-and-editor \[deep\] Portal & Editor \| realization: hero photo stale \| scouts: vibe-1 \(explore\)/,
	);
	assert.match(text, /runway SHIP-0040 verified feat\/hero/);
	assert.match(text, /1 live scout\(s\): vibe-1/);
	const only = await call(d, "view_territory_map", { project: "harness" });
	assert.ok(!only.content[0]!.text.includes("portal-and-editor"), "a project filter drops the other territories");
	assert.equal(
		(await call(d, "view_territory_map", { project: "nope" })).content[0]!.text,
		"no territory modelled for nope",
	);
});

test("mcp server: view_notice_board lists the Vault news and honours project, subsystem and limit", async () => {
	const d = deps();
	assert.equal((await call(d, "view_notice_board")).content[0]!.text, "no news", "an empty Vault has no headlines");
	const steered = await call(d, "steer_decision", {
		act: "knot",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "hero photo stale",
		rationale: "not the top blocker",
		wakeTrigger: "src/portal/**",
	});
	assert.equal(steered.isError, false, steered.content[0]!.text);
	const board = await call(d, "view_notice_board", { project: "ttech", subsystem: "wave-ttech-portal-outlook-1" });
	assert.match(board.content[0]!.text, /knot - hero photo stale/, "a raw wave name folds onto the map's area");
	assert.equal(
		(await call(d, "view_notice_board", { subsystem: "public-sites-and-demos" })).content[0]!.text,
		"no news",
	);
	assert.equal((await call(d, "view_notice_board", { limit: 0 })).isError, true, "an out-of-range limit is refused");
});

test("mcp server: render_view renders the board, the Vault, the pace plan and a local page", async () => {
	const d = deps();
	const vault = await call(d, "render_view", { target: "vault" });
	assert.match(vault.content[0]!.text, /ttech\/portal: Portal & Editor \[deep, 1 open risk\(s\)\]/);
	assert.match(vault.content[0]!.text, /2 coaching note\(s\) waiting/);
	assert.equal((await call(d, "render_view", { target: "pace" })).content[0]!.text, "Day 3 of 7: EUR 2.40 left");
	const page = await call(d, "render_view", { target: "http://127.0.0.1:4710/", viewport: "390x844" });
	assert.equal(page.content[0]!.text, "http://127.0.0.1:4710/ -> 200 at 390x844");
	assert.equal((await call(d, "render_view", { target: "notice-board" })).isError, false);
	assert.equal(
		(await call(d, "render_view", { target: "http://example.com/" })).isError,
		true,
		"the network is refused",
	);
});

test("mcp server: steer_decision appends a knot, a queue and a refute to the project Vault", async () => {
	const d = deps();
	const knot = await call(d, "steer_decision", {
		act: "knot",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "hero photo stale",
		rationale: "not the top blocker",
		wakeTrigger: "src/portal/**",
		frame: "realization",
	});
	assert.equal(knot.isError, false, knot.content[0]!.text);
	assert.equal(knot.content[0]!.text, "Knot knot-1797163200000: hero photo stale");
	const rows = vaultRows(d.vaultDir, "decisions.jsonl");
	assert.equal(rows.length, 1);
	assert.equal(rows[0]!.id, "knot-1797163200000");
	assert.equal(rows[0]!.act, "knot");
	assert.equal(rows[0]!.frame, "realization");
	assert.deepEqual(rows[0]!.wakeTrigger, { paths: ["src/portal/**"] });
	assert.equal(rows[0]!.epistemic, "hunch");
	const queued = await call(d, "steer_decision", {
		act: "queue",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "demos have no offline fixture",
		rationale: "needs the fixture work first",
	});
	assert.equal(
		queued.content[0]!.text,
		"Act knot-1797163200000-2: demos have no offline fixture",
		"a same-millisecond id stays unique",
	);
	const refute = await call(d, "steer_decision", {
		act: "refute",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "hero photo is stale",
		rationale: "ADR 0089 allows the archived photo",
		correction: "photo age is not a defect",
	});
	assert.equal(refute.isError, false, refute.content[0]!.text);
	const calibrations = vaultRows(d.vaultDir, "calibrations.jsonl");
	assert.equal(calibrations.length, 1);
	assert.equal(calibrations[0]!.note, "hero photo is stale");
	assert.equal(calibrations[0]!.oracle, "photo age is not a defect");
	const missingTrigger = await call(d, "steer_decision", {
		act: "knot",
		project: "ttech",
		subsystem: "portal-and-editor",
		findingTitle: "x",
		rationale: "y",
	});
	assert.equal(missingTrigger.isError, true, "a knot without a wake trigger writes nothing");
	assert.match(missingTrigger.content[0]!.text, /wakeTrigger/);
	assert.equal(vaultRows(d.vaultDir, "decisions.jsonl").length, 2);
});

test("mcp server: ship_lane lists, reports status and submits with an explicit approval", async () => {
	const d = deps();
	const empty = await call(d, "ship_lane", { action: "list", project: "ttech" });
	assert.match(empty.content[0]!.text, /No open ship tickets/);
	const submitted = await call(d, "ship_lane", {
		action: "submit",
		project: "ttech",
		branch: "feat/hero",
		sha: "abc1234",
		approvedBy: "jake",
		summary: "hero photo",
	});
	assert.equal(submitted.isError, false, submitted.content[0]!.text);
	assert.match(submitted.content[0]!.text, /Submitted SHIP-0001 \(queued\) via mock-ship: feat\/hero @ abc1234/);
	const status = await call(d, "ship_lane", { action: "status", project: "ttech", ticket: "SHIP-0001" });
	assert.match(status.content[0]!.text, /SHIP-0001 \[queued\] feat\/hero @ abc1234 -> wait/);
	assert.match((await call(d, "ship_lane", { action: "list", project: "ttech" })).content[0]!.text, /SHIP-0001/);
});

test("mcp server: ship_lane refuses a submit with no approvedBy and never reaches the ShipPort", async () => {
	const ship = new MockShipAdapter();
	const d = deps({ shipPort: () => ship });
	const refused = await call(d, "ship_lane", {
		action: "submit",
		project: "ttech",
		branch: "feat/hero",
		sha: "abc1234",
		summary: "hero photo",
	});
	assert.equal(refused.isError, true);
	assert.match(refused.content[0]!.text, /approvedBy/);
	assert.equal(ship.submitted.length, 0, "nothing is submitted without a named approver");
	const blank = {
		action: "submit",
		project: "ttech",
		branch: "feat/hero",
		sha: "abc1234",
		approvedBy: " ",
		summary: "x",
	};
	assert.equal((await call(d, "ship_lane", blank)).isError, true);
	assert.equal(ship.submitted.length, 0);
});

test("mcp server: swarm_pulse reports live scouts, the map and how much of the inbox is unread", async () => {
	const d = deps();
	const pulse = await call(d, "swarm_pulse");
	assert.equal(pulse.isError, false);
	const text = pulse.content[0]!.text;
	assert.match(text, /live scouts: vibe-1 explore/);
	assert.ok(!text.includes("vibe-2"), "a finished worker is not a live scout");
	assert.match(text, /inbox rows: 2/);
	assert.match(text, /pace: Day 3 of 7/);
	assert.deepEqual(
		liveScouts({ workers: [{ worker: "a" }, { worker: "b", status: "done" }] }).map((s) => s.worker),
		["a"],
	);
});

test("mcp server: an unknown tool and a bad argument are tool errors, not crashes", async () => {
	const d = deps();
	const unknown = await call(d, "explode");
	assert.equal(unknown.isError, true);
	assert.match(unknown.content[0]!.text, /unknown tool explode/);
	assert.equal(
		(await call(d, "view_notice_board", { project: 7 })).isError,
		false,
		"a non-string is absent, not fatal",
	);
	const noName = (await dispatch(d, { jsonrpc: "2.0", id: 9, method: "tools/call", params: {} })) as {
		error: { code: number };
	};
	assert.equal(noName.error.code, -32603);
	const notObject = { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "swarm_pulse", arguments: [1] } };
	const reply = (await dispatch(d, notObject as never)) as { error: { code: number } };
	assert.equal(reply.error.code, -32603);
	assert.equal((await callTool(d, "ship_lane", { action: "ship" })).isError, true);
});

test("mcp server: renderNoticeBoard cuts the headlines to the limit and labels the news", () => {
	const news = [
		{
			kind: "knot",
			project: "ttech",
			subsystem: "portal-and-editor",
			title: "hero photo stale",
			ts: "2026-12-13T12:00:00.000Z",
		},
		{ kind: "obstacle", title: "no offline fixture", ts: "2026-12-13T11:00:00.000Z" },
	];
	assert.equal(
		renderNoticeBoard(news, 1),
		"- ttech / portal-and-editor: knot - hero photo stale (2026-12-13T12:00:00.000Z)",
	);
	assert.equal(renderNoticeBoard(news, 20).split("\n").length, 2, "the limit cuts, it does not reorder");
	assert.equal(renderNoticeBoard([], 20), "no news");
});

test("mcp server: an unknown Shipping Lane project is refused rather than guessed", () => {
	assert.throws(() => resolveShipPort("nope"), /unknown ship project/);
	assert.equal(resolveShipPort("harness").adapter, "git-merge");
	assert.equal(resolveShipPort("ttech").adapter, "ttech-ship");
	assert.equal(resolveShipPort("house").adapter, "git-merge", "house routes like the ship-lane CLI does");
});

test("mcp server: swarm_pulse leads with process health and lists each anomaly before the live scouts", async () => {
	const health = async () => ({
		overall: "blocked" as const,
		advisory: true as const,
		checkedAt: "2026-12-15T09:50:00.000Z",
		anomalies: [
			{
				id: "ship:ttech:SHIP-0046",
				severity: "critical" as const,
				category: "ship" as const,
				project: "ttech",
				headline: "SHIP-0046 rejected on feat/palette",
				detail: "e2e failed",
				actionHint: "Ack or supersede",
				ackId: "SHIP-0046",
			},
		],
		summaryLine: "Process health: blocked (1 critical, 0 warn) - SHIP-0046 rejected on feat/palette",
		backlog: [],
	});
	const text = (await call(deps({ readHealth: health }), "swarm_pulse")).content[0]!.text;
	assert.match(text, /^Process health: blocked/);
	assert.ok(text.indexOf("[CRITICAL] ttech/ship: SHIP-0046 rejected") < text.indexOf("live scouts:"));
	const broken = await call(
		deps({
			readHealth: async () => {
				throw new Error("ship queue down");
			},
		}),
		"swarm_pulse",
	);
	assert.match(broken.content[0]!.text, /^live scouts:/, "a failing health reader must not break the pulse");
});

test("mcp server: swarm_pulse names the dispatcher and each in-flight run with its active time and budget", async () => {
	const readLive = () => ({
		dispatcher: {
			state: "running" as const,
			heartbeatAgeS: 2,
			todaySpendUsd: 9.66,
			dailyCapEur: 50,
			maxConcurrent: 3,
		},
		inFlight: [
			{
				id: "tt-fix-x",
				runId: "r1",
				title: "Fix consent",
				state: "active" as const,
				wallMin: 240,
				activeMin: 39.5,
				lastEventMin: 0.5,
				budgetUsd: 3,
				deadlineMin: 45,
				pid: 42,
			},
		],
		headline: "1 running",
	});
	const text = (await call(deps({ readLive }), "swarm_pulse")).content[0]!.text;
	assert.match(text, /in flight: 1 running/);
	assert.match(text, /dispatcher: running, heartbeat 2s, \$9\.66 spent today, cap EUR 50, 3 slots/);
	assert.match(
		text,
		/- \[active\] tt-fix-x: Fix consent \| 39\.5 of 45 active min \(240 wall\) \| budget \$3 \| last event 0\.5 min ago \| run r1/,
	);
	assert.ok(text.indexOf("in flight:") < text.indexOf("live scouts:"));
});

/** Two moves, one of them over its share, so the renderer has both shapes to print. */
function moveView(): NextMovesView {
	const move = (over: Partial<NextMove> & Pick<NextMove, "id" | "project" | "title">): NextMove => ({
		source: "ledger",
		kind: "build",
		estCostEur: 1.5,
		score: { weight: 3, value: 1, risk: 1.5, unlock: 1, cost: 1.5, total: 4.5 },
		why: "ttech ×3 · untouched fog · €1.5",
		...over,
	});
	return {
		moves: [
			move({ id: "wave-portal", project: "ttech", title: "Wave the portal" }),
			move({
				id: "gap:jobfind:ats-adapters",
				source: "gap",
				kind: "explore",
				project: "jobfind",
				title: "Explore ATS adapters",
				blockedBy: "share",
				why: "jobfind ×0.3 · untouched fog · €1.5",
			}),
		],
		spentTodayByKey: { ttech: 2.5, other: 0.5 },
		dailyCapEur: 40,
	};
}

test("mcp server: renderNextMoves prints the spend against the cap, then rank, score, why and the block", () => {
	const text = renderNextMoves(moveView());
	assert.deepEqual(text.split("\n"), [
		"spend today: other €0.50, ttech €2.50 of €40.00 cap",
		"#1 [build] ttech Wave the portal | score 4.5 (3·1·1.5·1 / 1.5) | ttech ×3 · untouched fog · €1.5",
		"#2 [explore] jobfind Explore ATS adapters | score 4.5 (3·1·1.5·1 / 1.5) | jobfind ×0.3 · untouched fog · €1.5 | BLOCKED: share",
	]);
	assert.equal(
		renderNextMoves(moveView(), "jobfind").split("\n").length,
		2,
		"a project filter keeps the header and that project's move",
	);
	assert.equal(renderNextMoves(moveView(), undefined, 1).split("\n").length, 2, "the limit cuts the list");
	assert.match(
		renderNextMoves({ ...moveView(), moves: [] }),
		/\nno next moves: nothing held, queued or unexplored$/,
		"the header still carries today's spend when there is nothing to rank",
	);
});

test("mcp server: next_moves answers over tools/call, filters by project and refuses a bad limit", async () => {
	const d = deps({ readNextMoves: async () => moveView() });
	const all = await call(d, "next_moves");
	assert.equal(all.isError, false);
	assert.match(all.content[0]!.text, /^spend today: other €0.50, ttech €2.50 of €40.00 cap\n#1 \[build\] ttech/);
	const only = await call(d, "next_moves", { project: "jobfind" });
	assert.match(only.content[0]!.text, /#1 \[explore\] jobfind Explore ATS adapters/);
	assert.ok(!only.content[0]!.text.includes("Wave the portal"), "the project filter drops the TTech move");
	assert.equal((await call(d, "next_moves", { limit: 0 })).isError, true);
	assert.equal((await call(d, "next_moves", { limit: 51 })).isError, true);
	assert.match(
		(await call(deps(), "next_moves")).content[0]!.text,
		/no next moves: this server has no engine ledger to rank/,
	);
});

test("mcp server: testing_story tells the project's story from the Vault, the map and the moves", async () => {
	const d = deps({ readNextMoves: async () => moveView() });
	const story = await call(d, "testing_story", { project: "TTech" });
	assert.equal(story.isError, false, story.content[0]!.text);
	const text = story.content[0]!.text;
	assert.match(text, /^testing story: ttech \| 1 area\(s\)/);
	assert.match(
		text,
		/# portal-and-editor \[skimmed\] Portal & Editor/,
		"a claimed deep with no proven risk is a skim",
	);
	assert.match(text, /- product: 1 open risk\(s\) \(unknown 1\)/);
	assert.match(
		text,
		/- how we know: unknown at best, never proven, 0 session\(s\)/,
		"x carries no evidence, so nothing is proven",
	);
	assert.match(text, /- next: \[build\] Wave the portal \| score 4\.5/, "the area keeps its own move");
	assert.ok(!text.includes("Explore ATS adapters"), "another project's move stays out");
	assert.ok(!text.includes("Wave the portal | score 4.5; "), "one move for one area");
	const only = await call(d, "testing_story", { project: "ttech", area: "wave-ttech-portal-outlook-1" });
	assert.match(only.content[0]!.text, /# portal-and-editor /, "a raw wave name folds onto the map's area");
	assert.equal(
		(await call(d, "testing_story", { project: "nope" })).content[0]!.text,
		"no testing story: the Vault has no note for nope",
	);
	assert.equal((await call(d, "testing_story")).isError, true, "a story names its project");
	assert.equal((await call(d, "testing_story", { project: "ttech", limit: 0 })).isError, true);
	assert.match(
		(await call(deps(), "testing_story", { project: "ttech" })).content[0]!.text,
		/no testing story: this server has no engine ledger to rank moves/,
	);
});

test("mcp server: a cold health scan does not hold the pulse past its wait", async () => {
	const started = Date.now();
	const text = (await call(deps({ readHealth: () => new Promise(() => {}), healthWaitMs: 20 }), "swarm_pulse"))
		.content[0]!.text;
	assert.ok(Date.now() - started < 1_000);
	assert.match(text, /^Process health: still scanning/);
});

/** queue_work over the wire: the line a Commander reads, the row that lands, and every refusal. */
function queueWorkDeps(): { d: McpDeps; inbox: FakeEngineInbox; root: string } {
	const root = mkdtempSync(join(tmpdir(), "mcp-queue-"));
	const inbox = new FakeEngineInbox();
	const ledger = [
		{ id: "wave-portal", state: "held", project: "ttech", kind: "build", title: "Wave the portal", estCostEur: 1.5 },
	];
	const d = deps({
		queueWork: (id, by) =>
			liveQueueWork(root, id, by, { inbox, readMoves: async () => moveView(), readLedger: () => ledger }),
	});
	return { d, inbox, root };
}

test("mcp server: queue_work queues an approved move and prints the row, its cost and the share left", async () => {
	const { d, inbox } = queueWorkDeps();
	const result = await call(d, "queue_work", { id: "wave-portal", approvedBy: " founder " });
	assert.equal(result.isError, false);
	// The ttech share is 70% of the €40 cap, less the €2.50 the fixture says is already spent.
	assert.equal(result.content[0]!.text, "queued wave-portal (€1.5, ttech share left €25.50)");
	const [row] = inbox.read();
	assert.equal(row?.id, "wave-portal");
	assert.equal((row as unknown as QueuedRow).status, "open");
	assert.equal((row as unknown as QueuedRow).source, "pace-wave");
	assert.equal((row as unknown as QueuedRow).approvedBy, "founder");
	assert.equal((row as unknown as QueuedRow).planRef, "next_moves");
	assert.equal(row?.title, "Wave the portal");
});

test("mcp server: queue_work refuses a blocked move by name, and appends nothing", async () => {
	const { d, inbox } = queueWorkDeps();
	const blocked = await call(d, "queue_work", { id: "gap:jobfind:ats-adapters", approvedBy: "founder" });
	assert.equal(blocked.isError, false);
	assert.equal(blocked.content[0]!.text, "refused: blocked", "a move over its share is never queued");
	assert.deepEqual(inbox.read(), [], "a refusal writes nothing");
});

test("mcp server: queue_work refuses an unnamed approver and an unknown move, and appends nothing", async () => {
	const { d, inbox } = queueWorkDeps();
	assert.match((await call(d, "queue_work", { id: "wave-portal" })).content[0]!.text, /missing required argument/);
	assert.match(
		(await call(d, "queue_work", { id: "wave-portal", approvedBy: "   " })).content[0]!.text,
		/missing required argument\(s\): approvedBy/,
		"a blank approver is not an approver",
	);
	assert.equal(
		(await call(d, "queue_work", { id: "no-such-move", approvedBy: "founder" })).content[0]!.text,
		"refused: unknown-move",
	);
	assert.deepEqual(inbox.read(), [], "nothing is queued from a refused call");
});

test("mcp server: queue_work with no engine inbox says so instead of throwing", async () => {
	const text = (await call(deps(), "queue_work", { id: "wave-portal", approvedBy: "founder" })).content[0]!.text;
	assert.equal(text, "refused: no-approver (this server has no engine inbox)");
});

/** queue_hold and queue_release over the wire: the rows that land in the fake inbox, and every refusal. */
function holdDeps(): { d: McpDeps; inbox: FakeEngineInbox } {
	const inbox = new FakeEngineInbox([
		{
			id: "wave-portal",
			project: "ttech",
			kind: "build",
			title: "Wave the portal",
			source: "pace-wave",
			status: "open",
		},
		{
			id: "wave-pricing",
			project: "ttech",
			kind: "build",
			title: "Price the pack",
			source: "pace-wave",
			status: "open",
		},
		{ id: "wave-outreach", project: "ttech", kind: "explore", title: "Explore outreach", status: "open" },
		{ id: "harness-ledger", project: "harness", kind: "build", title: "Fix the ledger", status: "open" },
	]);
	const now = () => new Date("2026-12-16T09:30:00.000Z");
	const d = deps({
		now,
		queueHold: (hold) => liveQueueHold(hold, { inbox, now }),
		queueRelease: (release) => liveQueueRelease(release, { inbox, now }),
	});
	return { d, inbox };
}

test("mcp server: queue_hold writes one held row per matching build and says how many are held and why", async () => {
	const { d, inbox } = holdDeps();
	const result = await call(d, "queue_hold", {
		project: "ttech",
		kind: "build",
		by: "founder",
		why: "slots go to exploration",
	});
	assert.equal(result.isError, false);
	assert.equal(result.content[0]!.text, "2 rows written; 2 items held (2: slots go to exploration)");
	const held = inbox.read().filter((row) => row.heldBy !== undefined);
	assert.deepEqual(
		held.map((row) => row.id),
		["wave-portal", "wave-pricing"],
		"only the ttech builds are held",
	);
	const [first] = held;
	assert.equal(first?.status, "closed", "the engine skips closed today, so the hold works before it knows 'held'");
	assert.equal(first?.heldAt, "2026-12-16T09:30:00.000Z");
	assert.equal(first?.project, "ttech");
});

test("mcp server: queue_hold and queue_release refuse without who, without why, and with nothing to do", async () => {
	const { d, inbox } = holdDeps();
	assert.match((await call(d, "queue_hold", { project: "ttech", by: "founder" })).content[0]!.text, /why/);
	assert.match((await call(d, "queue_hold", { project: "ttech", why: "w" })).content[0]!.text, /by/);
	assert.match((await call(d, "queue_release", { project: "ttech" })).content[0]!.text, /by/);
	assert.equal(
		(await call(d, "queue_hold", { project: "jobfind", by: "founder", why: "w" })).content[0]!.text,
		"refused: nothing-to-hold",
	);
	assert.equal(
		(await call(d, "queue_release", { project: "ttech", by: "founder" })).content[0]!.text,
		"refused: nothing-held",
	);
	assert.equal(inbox.read().length, 4, "a refused call appends nothing");
});

test("mcp server: queue_release opens the held builds again, and they are no longer held", async () => {
	const { d, inbox } = holdDeps();
	await call(d, "queue_hold", { project: "ttech", kind: "build", by: "founder", why: "slots go to exploration" });
	const released = await call(d, "queue_release", { project: "ttech", kind: "build", by: "founder" });
	assert.equal(released.isError, false);
	assert.equal(released.content[0]!.text, "2 rows written; nothing held");
	const open = inbox.read().slice(6);
	assert.deepEqual(
		open.map((row) => [row.id, row.status, row.releasedBy, row.heldBy]),
		[
			["wave-portal", "open", "founder", undefined],
			["wave-pricing", "open", "founder", undefined],
		],
	);
});

test("mcp server: queue_hold and queue_release with no engine inbox say so instead of throwing", async () => {
	const text = (await call(deps(), "queue_hold", { project: "ttech", by: "founder", why: "w" })).content[0]!.text;
	assert.equal(text, "refused: no-approver (this server has no engine inbox)");
	const release = (await call(deps(), "queue_release", { project: "ttech", by: "founder" })).content[0]!.text;
	assert.equal(release, "refused: no-approver (this server has no engine inbox)");
});

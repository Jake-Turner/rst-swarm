/**
 * The review and integration tools over the dispatcher, against a fake integration port. No process,
 * no git, no network: what is checked is the server's own behaviour -- the lanes it lays out, the
 * refusals core decides, and the one trace event an integration leaves (landed, conflicted, a check
 * FAIL, a check not run). The real lander is covered by test/adapters/git/land-accepted.test.ts.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	acceptedItemsOf,
	appendDecisions,
	callTool,
	dispatch,
	liveIntegrateAccepted,
	liveReviewQueue,
	type McpDeps,
	renderReviewLanes,
} from "../../../src/adapters/mcp/server.ts";
import type { AcceptedItem } from "../../../src/core/integration-plan.ts";
import type { AcceptedIntegrationPort, IntegrateResult, LandReport } from "../../../src/core/integration-port.ts";
import type { ReviewItem } from "../../../src/core/review-queue.ts";
import type { TraceEvent, TraceSink } from "../../../src/core/trace.ts";

/** Records every integration asked of it and answers with the report the test set. */
class FakeIntegration implements AcceptedIntegrationPort {
	readonly calls: { project: string; repo: string; branch: string; base: string; items: readonly AcceptedItem[] }[] =
		[];
	report: Partial<LandReport> = {};
	integrates = 0;

	integrate(input: {
		project: string;
		repo: string;
		branch: string;
		base: string;
		items: readonly AcceptedItem[];
	}): IntegrateResult {
		this.integrates++;
		this.calls.push(input);
		return {
			reportPath: "/runs/integrations/land-x/report.json",
			report: {
				project: input.project,
				repo: input.repo,
				branch: input.branch,
				base: input.base,
				outcomes: [],
				...this.report,
			},
		};
	}
}

class MemoryTrace implements TraceSink {
	readonly events: Omit<TraceEvent, "t">[] = [];
	write(event: Omit<TraceEvent, "t">): void {
		this.events.push(event);
	}
}

const NOW = new Date("2026-12-13T12:00:00.000Z");

const item = (over: Partial<ReviewItem> = {}): ReviewItem => ({
	id: "2026-12-13T10-00-00-run:s1",
	runId: "2026-12-13T10-00-00-run",
	spec: "s1",
	title: "A change to the claim checker",
	createdAt: "2026-12-13T10:00:00.000Z",
	images: [],
	state: "pending",
	imageNotes: {},
	...over,
});

/** Two pending items in two lanes, one already accepted with a sha, one from another project. */
const items = (): ReviewItem[] => [
	item(),
	item({ id: "r2:look", runId: "r2", spec: "look", title: "Money screen" }),
	item({ id: "r5:landed", runId: "r5", spec: "landed", title: "A tested claim", state: "accepted", sha: "abc1234" }),
	item({ id: "r3:other", runId: "r3", spec: "other", project: "house", title: "House roof" }),
	item({ id: "r4:taken", runId: "r4", spec: "taken", state: "rejected" }),
];

function deps(overrides: Partial<McpDeps> = {}): McpDeps {
	return {
		runsDir: join(tmpdir(), "rst-mcp-review-unused"),
		vaultDir: join(tmpdir(), "rst-mcp-vault-unused"),
		shipPort: () => {
			throw new Error("no ship lane in this test");
		},
		readQueue: () => ({ workers: [] }),
		readInbox: () => [],
		readTerritory: async () => ({ projects: [], scouts: [] }),
		readVault: () => ({ projects: [], notes: [], recentObstacles: [] }),
		readPace: () => ({ brief: "day 1" }),
		probeUrl: async () => "",
		now: () => NOW,
		...overrides,
	};
}

const text = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");

test("review_queue: the pending items are laid out in lanes, oldest first, and judged ones left out", async () => {
	// Asked for by its own project, r3:other is not cross-project: three pending items, two lanes.
	const lines = await liveReviewQueue({ readItems: items }, "house", NOW);
	assert.ok(lines.startsWith("pending reviews for house: 3\n"), lines);
	assert.match(lines, /claims:\n- 2026-12-13T10-00-00-run:s1 \(2h\) claims oracle/);
	assert.match(lines, /look:\n- r2:look \(2h\)/);
	assert.ok(!lines.includes("other-projects:"));
	assert.ok(!lines.includes("r4:taken"), "a rejected item is not a reviewer's work");
	// Lanes in order: the cheapest decision first, other projects last.
	assert.ok(lines.indexOf("claims:") < lines.indexOf("look:"));
});

test("review_queue: a project filter keeps its own items out of the other-projects lane", async () => {
	const lines = await liveReviewQueue({ readItems: items }, "ttech", NOW);
	assert.match(lines, /other-projects:\n- r3:other \(2h\) project house is not ttech/);
});

test("review_queue: an empty queue and a reader that throws both read as nothing pending", async () => {
	assert.equal(renderReviewLanes([], "ttech"), "no pending reviews for ttech");
	assert.equal(await liveReviewQueue({ readItems: () => [] }, "ttech", NOW), "no pending reviews for ttech");
	assert.equal(
		await liveReviewQueue(
			{
				readItems: () => {
					throw new Error("no queue file");
				},
			},
			"ttech",
			NOW,
		),
		"no pending reviews for ttech",
	);
});

test("review_decide: an accept appends one ledger row and the UI reads it back as decided", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "rst-mcp-decide-"));
	try {
		const answer = await callTool(
			deps({ runsDir, readReviewItems: async () => items(), reviewer: () => "founder" }),
			"review_decide",
			{ project: "ttech", ids: ["2026-12-13T10-00-00-run:s1"], verdict: "accept", by: "founder", note: "good" },
		);
		assert.equal(answer.isError, false);
		assert.match(text(answer), /accepted 2026-12-13T10-00-00-run:s1 by founder/);
		const rows = readFileSync(join(runsDir, "decisions.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l));
		assert.deepEqual(rows, [
			{
				ts: "2026-12-13T12:00:00.000Z",
				runId: "2026-12-13T10-00-00-run",
				spec: "s1",
				verdict: "accepted",
				by: "founder",
				note: "good",
			},
		]);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("review_decide: no reviewer is a refusal, and nothing is written", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "rst-mcp-decide-"));
	try {
		for (const reviewer of [undefined, () => "", () => "   "]) {
			const answer = await callTool(
				deps({ runsDir, readReviewItems: async () => items(), ...(reviewer ? { reviewer } : {}) }),
				"review_decide",
				{ project: "ttech", ids: ["2026-12-13T10-00-00-run:s1"], verdict: "accept", by: "" },
			);
			assert.equal(text(answer), "ERROR: missing required argument(s): by");
		}
		// The tool refuses before the ledger: nothing was appended for any of them.
		assert.throws(() => readFileSync(join(runsDir, "decisions.jsonl"), "utf8"), /ENOENT/);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
	// And the core refuses a server whose reader has no name for a reviewer, saying which refusal.
	const refused = await callTool(deps({ readReviewItems: async () => items() }), "review_decide", {
		project: "ttech",
		ids: ["x"],
		verdict: "accept",
		by: "someone",
	});
	assert.equal(text(refused), "refused: no-reviewer");
});

test("review_decide: an unknown id and an already judged item are refused by core, nothing appended", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "rst-mcp-decide-"));
	try {
		const d = deps({ runsDir, readReviewItems: async () => items(), reviewer: () => "founder" });
		const unknown = await callTool(d, "review_decide", {
			project: "ttech",
			ids: ["r9:nope"],
			verdict: "accept",
			by: "founder",
		});
		assert.equal(text(unknown), "refused: unknown-item");
		const judged = await callTool(d, "review_decide", {
			project: "ttech",
			ids: ["2026-12-13T10-00-00-run:s1", "r4:taken"],
			verdict: "accept",
			by: "founder",
		});
		assert.equal(text(judged), "refused: already-judged");
		assert.throws(() => readFileSync(join(runsDir, "decisions.jsonl"), "utf8"), /ENOENT/);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("review_decide: an id list may arrive as one comma-separated string, and a bad verdict is refused", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "rst-mcp-decide-"));
	try {
		const d = deps({ runsDir, readReviewItems: async () => items(), reviewer: () => "founder" });
		const answer = await callTool(d, "review_decide", {
			project: "ttech",
			ids: "2026-12-13T10-00-00-run:s1, r2:look",
			verdict: "reject",
			by: "founder",
		});
		assert.equal(text(answer), "rejected 2026-12-13T10-00-00-run:s1, rejected r2:look by founder (2 item(s))");
		const lines = readFileSync(join(runsDir, "decisions.jsonl"), "utf8").trim().split("\n");
		assert.equal(lines.length, 2);
		assert.equal((JSON.parse(lines[1]!) as { spec: string }).spec, "look");
		const bad = await callTool(d, "review_decide", { project: "ttech", ids: ["x"], verdict: "maybe", by: "founder" });
		assert.equal(text(bad), "ERROR: verdict must be accept or reject");
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("review_decide: a torn ledger tail is closed before the verdict, so the row is its own line", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "rst-mcp-decide-"));
	try {
		mkdirSync(runsDir, { recursive: true });
		writeFileSync(join(runsDir, "decisions.jsonl"), '{"ts":"t","runId":"old","verdict":"accepted"}');
		appendDecisions(runsDir, [
			{ ts: "2026-12-13T12:00:00.000Z", runId: "r1", spec: "s1", verdict: "accepted", by: "founder" },
		]);
		const lines = readFileSync(join(runsDir, "decisions.jsonl"), "utf8").split("\n");
		assert.equal(lines.length, 3);
		assert.equal((JSON.parse(lines[1]!) as { runId: string }).runId, "r1");
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("acceptedItemsOf: only accepted items carrying a sha are handed to the lander", () => {
	const accepted = acceptedItemsOf([
		item({ state: "accepted", sha: " abc1234 " }),
		item({ id: "r2:no-sha", runId: "r2", spec: "no-sha", state: "accepted" }),
		item({ id: "r3:pending", runId: "r3", spec: "pending", sha: "ddd9999" }),
	]);
	assert.deepEqual(accepted, [
		{ runId: "2026-12-13T10-00-00-run", spec: "s1", sha: "abc1234", lane: "look", ranAt: "2026-12-13T10:00:00.000Z" },
	]);
});

const accepted = (): AcceptedItem[] => [
	{ runId: "R1", spec: "s1", sha: "abc1234", lane: "claims", ranAt: "2026-12-01T00:00:00Z" },
];

const integrate = (port: FakeIntegration, trace: MemoryTrace, by = "founder") =>
	liveIntegrateAccepted(
		{ port, trace },
		{ project: "ttech", repo: "/dev/ttech", branch: "land/x", base: "main", by, items: accepted() },
	);

test("integrate_accepted: landed -- the port gets the items and one trace event records the outcome", () => {
	const port = new FakeIntegration();
	port.report = { outcomes: [{ item: accepted()[0]!, outcome: "landed", detail: "landed as abc1234" }] };
	const trace = new MemoryTrace();
	const line = integrate(port, trace);
	assert.deepEqual(port.calls, [
		{ project: "ttech", repo: "/dev/ttech", branch: "land/x", base: "main", items: accepted() },
	]);
	assert.equal(trace.events.length, 1);
	const event = trace.events[0] as { kind: string; landed: number; by: string; branch: string };
	assert.equal(event.kind, "integration_landed");
	assert.equal(event.landed, 1);
	assert.equal(event.by, "founder");
	assert.match(line, /integrated land\/x from main: landed 1, conflicted 0, missing 0/);
});

test("integrate_accepted: a conflict names which item conflicted", () => {
	const port = new FakeIntegration();
	port.report = {
		outcomes: [
			{ item: accepted()[0]!, outcome: "landed", detail: "landed as abc1234" },
			{ item: { ...accepted()[0]!, spec: "s2" }, outcome: "conflicted", detail: "conflict, pick aborted: a.txt" },
		],
	};
	const trace = new MemoryTrace();
	const line = integrate(port, trace);
	const event = trace.events[0] as { conflicted: number; failed: { spec: string; outcome: string }[] };
	assert.equal(event.conflicted, 1);
	assert.deepEqual(
		event.failed.map((f) => f.outcome + " " + f.spec),
		["conflicted s2"],
	);
	assert.match(line, /conflicted R1:s2/);
	assert.match(line, /conflicted 1/);
});

test("integrate_accepted: a check FAIL and a check not run are both recorded, and the branch is not called green", () => {
	const port = new FakeIntegration();
	port.report = {
		outcomes: [{ item: accepted()[0]!, outcome: "landed", detail: "landed" }],
		checks: [
			{ name: "typecheck", status: "pass" },
			{ name: "test", status: "FAIL", reason: "1 failing / exit 1" },
			{ name: "lint", status: "not run", reason: "not run: a tool is missing (biome)" },
		],
	};
	const trace = new MemoryTrace();
	const line = integrate(port, trace);
	const event = trace.events[0] as {
		checksGreen: boolean;
		checks: { name: string; status: string; reason?: string }[];
	};
	assert.equal(event.checksGreen, false);
	assert.deepEqual(
		event.checks.map((c) => c.name + " " + c.status),
		["typecheck pass", "test FAIL", "lint not run"],
	);
	assert.equal(event.checks[2]!.reason, "not run: a tool is missing (biome)");
	assert.match(line, /checks red \(typecheck pass, test FAIL, lint not run\)/);
});

test("integrate_accepted: no name is a refusal and the port is never asked to land", () => {
	const port = new FakeIntegration();
	const trace = new MemoryTrace();
	assert.equal(integrate(port, trace, "  "), "refused: no-reviewer");
	assert.equal(port.integrates, 0);
	assert.deepEqual(trace.events, []);
});

test("integrate_accepted: nothing accepted means nothing lands, and the port is not called", () => {
	const port = new FakeIntegration();
	const trace = new MemoryTrace();
	const line = liveIntegrateAccepted(
		{ port, trace },
		{ project: "ttech", repo: "/dev/ttech", branch: "land/x", base: "main", by: "founder", items: [] },
	);
	assert.match(line, /nothing to integrate onto land\/x/);
	assert.equal(port.integrates, 0);
	assert.deepEqual(trace.events, []);
});

test("integrate_accepted: over the dispatcher, a server with no port or no repo refuses and lands nothing", async () => {
	const noPort = await callTool(deps({ readReviewItems: async () => items() }), "integrate_accepted", {
		project: "ttech",
		branch: "land/x",
		by: "founder",
	});
	assert.equal(text(noPort), "no integration port: this server cannot land anywhere");
	const unusedPort = new FakeIntegration();
	const noRepo = await callTool(
		deps({ readReviewItems: async () => items(), integration: unusedPort, trace: new MemoryTrace() }),
		"integrate_accepted",
		{ project: "house", branch: "land/x", by: "founder" },
	);
	assert.equal(text(noRepo), "no repo for project house: nothing was integrated");
	assert.equal(unusedPort.integrates, 0);
});

test("integrate_accepted: a project that resolves to no repo is refused and lands nothing", async () => {
	const unusedPort = new FakeIntegration();
	const answer = await callTool(
		deps({ readReviewItems: async () => items(), integration: unusedPort, trace: new MemoryTrace() }),
		"integrate_accepted",
		{ project: "ttech", branch: "land/x", by: "founder" },
	);
	assert.equal(text(answer), "no repo for project ttech: nothing was integrated");
	assert.equal(unusedPort.integrates, 0);
});

test("integrate_accepted: over the dispatcher, the accepted item of the queue is what lands", async () => {
	const port = new FakeIntegration();
	const trace = new MemoryTrace();
	port.report = { outcomes: [{ item: accepted()[0]!, outcome: "landed", detail: "landed" }] };
	const answer = await dispatch(
		deps({
			readReviewItems: async () => items(),
			integration: port,
			trace,
			reviewer: () => "founder",
			projectRepo: (project) => (project === "ttech" ? "/dev/ttech" : undefined),
		}),
		{
			jsonrpc: "2.0",
			id: 7,
			method: "tools/call",
			params: {
				name: "integrate_accepted",
				arguments: { project: "ttech", branch: "land/x", by: "founder" },
			},
		},
	);
	assert.ok("result" in answer);
	assert.equal(port.calls.length, 1);
	assert.equal(port.calls[0]!.repo, "/dev/ttech");
	assert.equal(port.calls[0]!.base, "main");
	// The one accepted item with a sha, and nothing else: a pending item never lands.
	assert.deepEqual(
		port.calls[0]!.items.map((i) => i.runId + ":" + i.spec),
		["r5:landed"],
	);
	assert.equal((trace.events[0] as { kind: string }).kind, "integration_landed");
});

test("the three tools are on tools/list with their required arguments", async () => {
	const list = await dispatch(deps(), { jsonrpc: "2.0", id: 1, method: "tools/list" });
	const tools = (list as { result: { tools: { name: string; inputSchema: { required?: string[] } }[] } }).result.tools;
	const byName = new Map(tools.map((t) => [t.name, t]));
	assert.deepEqual(byName.get("review_queue")?.inputSchema.required, ["project"]);
	assert.deepEqual(byName.get("review_decide")?.inputSchema.required, ["project", "ids", "verdict", "by"]);
	assert.deepEqual(byName.get("integrate_accepted")?.inputSchema.required, ["project", "branch", "by"]);
});

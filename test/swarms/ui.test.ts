/**
 * Command Center adapter: the HTTP surface the reviewer uses. Loopback only, no network.
 * The queue logic itself is covered by test/core/review-queue.test.ts; here we check routing,
 * path safety, and that both append-only files get the rows the UI promises.
 */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startUi } from "../../src/swarms/ui.ts";
import { recordFinding } from "../adapters/fs/record-finding.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const RUN = "2026-12-13T12-00-56-build-solo";

/** One finished solo run: a verified spec whose builder left a screenshot, plus a trace. */
function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "command-center-"));
	const runDir = join(root, RUN);
	mkdirSync(join(runDir, "evidence", "solo"), { recursive: true });
	writeFileSync(join(runDir, "evidence", "solo", "after.png"), PNG);
	writeFileSync(
		join(runDir, "outcome.json"),
		JSON.stringify({
			reason: "done",
			costUsd: 0.02,
			durationMs: 38_000,
			mode: "solo",
			summary: [
				{
					spec: "jobfind-task6",
					title: "ATS adapters",
					worktree: "/tmp/wt",
					drift: { verifiedSha: "abc1234" },
					build: { status: "verified", attempts: 1 },
				},
			],
		}),
	);
	writeFileSync(
		join(runDir, "trace.jsonl"),
		`${JSON.stringify({ t: 1, kind: "run_start", agent: "solo" })}\n${JSON.stringify({ t: 2, kind: "report", id: "B1", verdict: "verified" })}\n`,
	);
	return root;
}

async function withUi(fn: (base: string, root: string) => Promise<void>): Promise<void> {
	const root = fixture();
	await withRoot(root, (base) => fn(base, root));
}

/** Start the server against a test-built runs dir and always close it. */
async function withRoot(root: string, fn: (base: string) => Promise<void>): Promise<void> {
	const { url, server } = await startUi(root, 0);
	try {
		await fn(url);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
	}
}

const json = async (res: Response) => (await res.json()) as Record<string, any>;

test("ui: /api/state flattens the run into a review item with its evidence image and trace tail", async () => {
	await withUi(async (base) => {
		const state = await json(await fetch(`${base}api/state`));
		assert.equal(state.queue.length, 1);
		assert.equal(state.queue[0].id, `${RUN}:jobfind-task6`);
		assert.equal(state.queue[0].state, "pending");
		assert.equal(state.queue[0].sha, "abc1234");
		assert.deepEqual(state.queue[0].images, [{ agent: "solo", file: "after.png" }]);
		assert.equal(state.runs[0].runId, RUN);
		assert.equal(state.runs[0].reason, "done");
		assert.equal(state.trace.runId, RUN);
		assert.deepEqual(
			state.trace.events.map((e: { kind: string }) => e.kind),
			["run_start", "report"],
		);
	});
});

test("ui: /evidence serves the screenshot and refuses paths outside the run's evidence dir", async () => {
	await withUi(async (base) => {
		const res = await fetch(`${base}evidence/${RUN}/solo/after.png`);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("content-type"), "image/png");
		assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
		const traversals = [
			`evidence/${RUN}/solo/%2e%2e%2Foutcome.json`,
			"evidence/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
			`evidence/${RUN}/solo/.hidden.png`,
			`evidence/${RUN}/solo`,
		];
		for (const path of traversals) assert.equal((await fetch(`${base}${path}`)).status, 404, path);
		assert.equal((await fetch(`${base}evidence/${RUN}/solo/missing.png`)).status, 404);
	});
});

test("ui: POST /api/image-feedback appends a capped row to runs/image-feedback.jsonl", async () => {
	await withUi(async (base, root) => {
		const res = await fetch(`${base}api/image-feedback`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				runId: RUN,
				spec: "jobfind-task6",
				agent: "solo",
				file: "after.png",
				note: "x".repeat(5000),
			}),
		});
		assert.equal(res.status, 200);
		const rows = readFileSync(join(root, "image-feedback.jsonl"), "utf8").trim().split("\n");
		assert.equal(rows.length, 1);
		const row = JSON.parse(rows[0]!) as Record<string, unknown>;
		assert.equal(row.runId, RUN);
		assert.equal(row.file, "after.png");
		assert.equal(String(row.note).length, 4000);
		assert.ok(typeof row.ts === "string");
	});
});

test("ui: POST /api/decision appends the compiled rejection note and the queue reflects it", async () => {
	await withUi(async (base, root) => {
		const res = await fetch(`${base}api/decision`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				runId: RUN,
				spec: "jobfind-task6",
				sha: "abc1234",
				worktree: "/tmp/wt",
				title: "ATS adapters",
				verdict: "rejected",
				note: "hero is wrong",
				imageNotes: { "after.png": "CTA cut off" },
			}),
		});
		assert.equal(res.status, 200);
		const path = join(root, "decisions.jsonl");
		assert.ok(existsSync(path));
		const row = JSON.parse(readFileSync(path, "utf8").trim()) as Record<string, any>;
		assert.equal(row.verdict, "rejected");
		assert.equal(row.note, "hero is wrong\n[after.png]: CTA cut off");
		assert.deepEqual(row.imageNotes, { "after.png": "CTA cut off" });
		const state = await json(await fetch(`${base}api/state`));
		assert.equal(state.queue[0].state, "rejected");
		assert.equal(state.queue[0].note, "hero is wrong\n[after.png]: CTA cut off");
	});
});

test("ui: POST /api/decision refuses an unknown verdict", async () => {
	await withUi(async (base, root) => {
		const res = await fetch(`${base}api/decision`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ runId: RUN, spec: "jobfind-task6", verdict: "maybe" }),
		});
		assert.equal(res.status, 400);
		assert.equal(existsSync(join(root, "decisions.jsonl")), false);
	});
});

test("ui: /api/state carries the Testing Story, PROOF debrief, uncut deduplicated findings and evidence metadata", async () => {
	const root = fixture();
	const runDir = join(root, RUN);
	const story = {
		runId: RUN,
		project: "harness",
		subsystemId: "harness-orchestrator-and-sandbox",
		subsystemTitle: "Harness Orchestrator, Sandbox & RST",
		status: "risks-open",
		sha: "abc1234",
		story: {
			howIsTheProduct: {
				summary: "Lane policy holds; the report gate still races the trace tail.",
				working: ["Gate re-runs the suite"],
				openRisks: ["Torn trace tail on abort"],
				changedThisRun: ["Lane denial now blocks writes"],
			},
			howIsTheTesting: {
				summary: "One deep session with two probes.",
				depth: "deep",
				sfdpotCovered: ["Function", "Interfaces"],
				sfdpotDark: ["Structure", "Data", "Platform", "Operations", "Time"],
				hiccupsCovered: ["Claims"],
				hiccupsBlindSpots: ["History"],
				obstacles: [],
			},
			howDoWeKnow: {
				summary: "Claims are backed by two live probes.",
				provenClaims: ["the gate exits 0"],
				unverifiedClaims: ["the UI never flickers"],
			},
		},
	};
	writeFileSync(join(runDir, "story.json"), JSON.stringify(story));
	writeFileSync(
		join(runDir, "debrief.json"),
		JSON.stringify([
			{
				sessionId: RUN,
				tester: "tester-jobfind-task6",
				telemetry: { tPct: 30, bPct: 50, sPct: 20, bashRuns: 4, probeWrites: 2, findings: 1, warnings: [] },
				past: "Prior session found the same gap.",
				challengedFindings: [{ finding: "CTA cut off", verdict: "proven", challenge: "replayed at 390px" }],
				obstacles: [{ obstacle: "no seed fixture", kind: "testability", impact: "slow setup" }],
				toolRequests: [{ tool: "agent-browser", why: "see the layout", payoff: "5x faster" }],
				lessonsLearned: ["seed data before claiming"],
				outlook: [],
				coachingNote: "probe before claiming",
			},
		]),
	);
	// One 1500-char finding (beyond the 240-char trace feed cap), recorded twice, and a second distinct one,
	// through the real recorder. The trace also holds a call the recorder refused: an attempt, not a finding.
	const long = "L".repeat(1500);
	const rstDir = join(runDir, "rst", "solo");
	for (const draft of [
		{ problem: long, example: "GET / returns 500", oracle: "[Claims] gate" },
		{ problem: long, example: "GET / returns 500", oracle: "[Claims] gate" },
		{ problem: "Second finding", example: "reports replay", oracle: "[History] outcome.json" },
	])
		assert.match(await recordFinding(rstDir, draft), /^finding recorded/);
	const refused = { problem: "Refused attempt", example: "", oracle: "[Claims] gate" };
	assert.match(await recordFinding(rstDir, refused), /^rejected/);
	appendFileSync(
		join(runDir, "trace.jsonl"),
		`${JSON.stringify({ t: 3, kind: "tool", agent: "solo", tool: "rst_finding", input: refused })}\n`,
	);
	writeFileSync(
		join(runDir, "evidence", "solo", "manifest.json"),
		JSON.stringify([
			{ file: "after.png", purpose: "Accept button after the fix", url: "/queue", viewport: "390x844" },
		]),
	);

	await withRoot(root, async (base) => {
		const state = await json(await fetch(`${base}api/state`));
		const item = state.queue[0];
		assert.deepEqual(item.images, [{ agent: "solo", file: "after.png" }], "existing images shape is untouched");
		assert.equal(item.story.subsystemTitle, "Harness Orchestrator, Sandbox & RST");
		assert.deepEqual(item.story.story.howIsTheTesting.sfdpotCovered, ["Function", "Interfaces"]);
		assert.equal(item.debrief[0].tester, "tester-jobfind-task6");
		assert.equal(item.debrief[0].toolRequests[0].tool, "agent-browser");
		assert.equal(item.findings.length, 2, "a finding recorded twice shows once; the refused attempt not at all");
		assert.equal(item.findings[0].problem.length, 1500, "findings are uncut up to 2000 chars");
		assert.equal(item.findings[1].problem, "Second finding");
		assert.deepEqual(item.evidenceMeta["solo/after.png"], {
			bytes: 8,
			suspectBlank: true,
			purpose: "Accept button after the fix",
			url: "/queue",
			viewport: "390x844",
		});
	});
});

test("ui: /api/vault returns the modelled vault notes and the coaching tool backlog", async () => {
	const root = fixture();
	const vaultDir = join(root, "vault");
	const elementsDir = join(vaultDir, "harness", "product-elements");
	mkdirSync(elementsDir, { recursive: true });
	const note = {
		id: "harness-orchestrator-and-sandbox",
		project: "harness",
		title: "Harness Orchestrator, Sandbox & RST",
		updatedAt: "2026-12-13T12:30:00.000Z",
		lastTestedSha: "abc1234",
		status: "risks-open",
		sfdpot: {
			Structure: ["src/swarms/ui.ts"],
			Function: [],
			Data: [],
			Interfaces: [],
			Platform: [],
			Operations: [],
			Time: [],
		},
		qualityCriteria: { Reliability: "one open risk" },
		openRisks: [
			{
				id: "torn-tail",
				risk: "torn trace tail on abort",
				oracle: "[Claims] trace",
				status: "open",
				firstSeen: RUN,
				lastSeen: RUN,
			},
			{
				id: "fixed-hero",
				risk: "hero photo stale",
				oracle: "[Image] screenshot",
				status: "resolved",
				firstSeen: RUN,
				lastSeen: RUN,
			},
		],
		sessions: [RUN],
		story: {
			howIsTheProduct: {
				summary: "Mostly steady.",
				working: ["gate"],
				openRisks: ["torn tail"],
				changedThisRun: [],
			},
			howIsTheTesting: {
				summary: "Deep on Function.",
				depth: "deep",
				sfdpotCovered: ["Function", "Structure"],
				sfdpotDark: ["Data", "Interfaces", "Platform", "Operations", "Time"],
				hiccupsCovered: [],
				hiccupsBlindSpots: [],
				obstacles: [],
			},
			howDoWeKnow: {
				summary: "Two probes.",
				provenClaims: ["gate exits 0"],
				unverifiedClaims: [],
				evidenceRefs: [],
			},
		},
	};
	writeFileSync(join(elementsDir, "harness-orchestrator-and-sandbox.json"), JSON.stringify(note));
	writeFileSync(
		join(root, "coaching-log.jsonl"),
		`${JSON.stringify({
			ts: "2026-12-13T12:31:00.000Z",
			runId: RUN,
			tester: "tester-jobfind-task6",
			toolRequests: [
				{ tool: "agent-browser", why: "see the layout", payoff: "5x faster" },
				{ tool: "agent-browser", why: "duplicate request" },
			],
			obstacles: [{ obstacle: "no seed fixture", kind: "testability", impact: "slow setup" }],
		})}\n`,
	);
	const previous = process.env.HARNESS_VAULT_DIR;
	process.env.HARNESS_VAULT_DIR = vaultDir;
	try {
		await withRoot(root, async (base) => {
			const vault = await json(await fetch(`${base}api/vault`));
			assert.deepEqual(vault.projects, ["harness"]);
			assert.equal(vault.notes.length, 1);
			assert.equal(vault.notes[0].id, "harness-orchestrator-and-sandbox");
			assert.equal(vault.coachingCount, 1);
			assert.deepEqual(
				vault.toolBacklog.map((t: { tool: string }) => t.tool),
				["agent-browser"],
				"tool requests are a deduplicated backlog",
			);
			assert.equal(vault.toolBacklog[0].runId, RUN);
			assert.equal(vault.toolBacklog[0].tester, "tester-jobfind-task6");
			assert.equal(vault.toolBacklog[0].why, "see the layout");
			assert.equal(vault.toolBacklog[0].payoff, "5x faster");
			assert.equal(vault.recentObstacles[0].obstacle, "no seed fixture");
			assert.equal(vault.recentObstacles[0].kind, "testability");
		});
	} finally {
		if (previous === undefined) delete process.env.HARNESS_VAULT_DIR;
		else process.env.HARNESS_VAULT_DIR = previous;
	}
});

test("ui: /api/pace returns the pace plan and the formatted brief from the billing config", async () => {
	const root = fixture();
	const configPath = join(root, "harness.config.json");
	writeFileSync(
		configPath,
		JSON.stringify({
			buckets: [
				{
					id: "vibe-sub",
					label: "Vibe Subscription",
					backend: "vibe",
					billing: "subscription",
					allowanceEur: 100,
					spentEur: 10,
					resetsOn: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
					dailyCapEur: 10,
					enabled: true,
				},
			],
			goals: [
				{
					id: "harness",
					title: "Harness parity",
					project: "harness",
					weight: 1,
					activities: [
						{ id: "explore", size: "large", title: "Explore the Command Center", estCostEur: 4, kind: "explore" },
						{ id: "build", size: "small", title: "Polish the queue", estCostEur: 2, kind: "build" },
					],
				},
			],
		}),
	);
	const previous = process.env.HARNESS_CONFIG;
	process.env.HARNESS_CONFIG = configPath;
	try {
		await withRoot(root, async (base) => {
			const pace = await json(await fetch(`${base}api/pace`));
			assert.equal(pace.plan.activeBucket.bucket.id, "vibe-sub");
			assert.ok(pace.plan.picked.length > 0);
			assert.equal(typeof pace.brief, "string");
			assert.match(pace.brief, /Active bucket: Vibe Subscription/);
			const tuned = await json(await fetch(`${base}api/pace?minExplore=0.9`));
			assert.ok(tuned.plan, "the minExplore query parameter is accepted");
			assert.match(tuned.brief, /exploration/);
		});
	} finally {
		if (previous === undefined) delete process.env.HARNESS_CONFIG;
		else process.env.HARNESS_CONFIG = previous;
	}
});

test("ui: / serves the Vault Memory and Pace & Wave tabs with valid inline JavaScript", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		for (const text of [
			"Vault Memory",
			"Pace &amp; Wave",
			"Next moves",
			"fetchNextMoves",
			"/api/next-moves/veto",
			'data-act="move-approve"',
			'data-act="move-veto"',
			"Knotted Deferrals",
			"Oracle Calibrations",
			"Testability Seam Backlog",
			"Budget Burn",
			"Discipline Mix",
			"Details &#9656;",
		])
			assert.ok(html.includes(text), `missing ${text}`);
		const script = html.match(/<script>([\s\S]*?)<\/script>/);
		assert.ok(script, "inline script is present");
		assert.doesNotThrow(() => new Function(script[1]!), "inline script parses");
	});
});

test("ui: /api/next-moves ranks the open work and the vacant areas the founder's portfolio weighs", async () => {
	const root = fixture();
	// The engine's inbox holds one held TTech build and one held JobFind build; the Vault knows one
	// TTech area (deep) and nothing of JobFind.
	const engine = join(root, "engine");
	mkdirSync(engine, { recursive: true });
	writeFileSync(
		join(engine, "inbox.jsonl"),
		[
			{
				id: "wave-ttech-portal-outlook-1",
				project: "ttech",
				kind: "build",
				title: "Wave the portal",
				estCostEur: 2,
			},
			{ id: "jobfind-ats-adapters-1", project: "jobfind", kind: "build", title: "Wire the ATS", estCostEur: 2 },
		]
			.map((row) => JSON.stringify(row))
			.join("\n") + "\n",
	);
	writeFileSync(join(engine, "queue-state.json"), JSON.stringify({ items: {} }));
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engine;
	try {
		await withRoot(root, async (base) => {
			const view = (await (await fetch(`${base}api/next-moves`)).json()) as {
				moves: { id: string; project: string; score: { weight: number; total: number }; why: string }[];
				dailyCapEur: number;
			};
			const ids = view.moves.map((m) => m.id);
			assert.ok(
				ids.indexOf("wave-ttech-portal-outlook-1") < ids.indexOf("jobfind-ats-adapters-1"),
				"TTech outranks JobFind",
			);
			assert.equal(view.moves[0]!.score.weight, 3);
			assert.match(view.moves[0]!.why, /ttech ×3/);
			assert.ok(
				ids.some((id) => id.startsWith("gap:jobfind:")),
				"an area the map never explored is offered as a gap",
			);
			assert.equal(typeof view.dailyCapEur, "number");
		});
	} finally {
		process.env = previous;
	}
});

test("ui: POST /api/next-moves/veto appends one row and the ranking sorts that move last", async () => {
	const root = fixture();
	const engine = join(root, "engine");
	mkdirSync(engine, { recursive: true });
	writeFileSync(
		join(engine, "inbox.jsonl"),
		// The row the engine writes: open and paced, so the ranking offers it until someone vetoes it.
		JSON.stringify({
			id: "wave-ttech-portal-outlook-1",
			project: "ttech",
			kind: "build",
			title: "Wave the portal",
			estCostEur: 2,
			source: "pace-wave",
			status: "open",
		}) + "\n",
	);
	writeFileSync(join(engine, "queue-state.json"), JSON.stringify({ items: {} }));
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engine;
	try {
		await withRoot(root, async (base) => {
			const before = (await (await fetch(`${base}api/next-moves`)).json()) as {
				moves: { id: string; blockedBy?: string }[];
			};
			assert.equal(before.moves.find((m) => m.id === "wave-ttech-portal-outlook-1")?.blockedBy, undefined);
			const res = await fetch(`${base}api/next-moves/veto`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: "wave-ttech-portal-outlook-1", by: "cockpit reviewer", reason: "not now" }),
			});
			assert.equal(res.status, 200);
			const file = join(root, "next-moves-vetoes.jsonl");
			assert.deepEqual(
				readFileSync(file, "utf8")
					.trim()
					.split("\n")
					.map((line) => JSON.parse(line)),
				[
					{
						ts: JSON.parse(readFileSync(file, "utf8").trim()).ts,
						id: "wave-ttech-portal-outlook-1",
						by: "cockpit reviewer",
						reason: "not now",
					},
				],
			);
			const after = (await (await fetch(`${base}api/next-moves`)).json()) as {
				moves: { id: string; blockedBy?: string }[];
			};
			const vetoed = after.moves.find((m) => m.id === "wave-ttech-portal-outlook-1")!;
			assert.equal(vetoed.blockedBy, "vetoed");
			assert.equal(after.moves[after.moves.length - 1]!.id, "wave-ttech-portal-outlook-1", "a veto sorts last");
			assert.equal((await fetch(`${base}api/next-moves/veto`, { method: "POST", body: "{}" })).status, 400);
		});
	} finally {
		process.env = previous;
	}
});

test("ui: / serves the two-pane Territory & Attention tab beside the map, with no verdict buttons", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		for (const text of [
			"Notice Board",
			"Territory Map",
			"Territory &amp; Attention",
			"Ship-Blockers",
			"Testability Walls",
		])
			assert.ok(html.includes(text), `missing ${text}`);
		for (const gone of ["Review Queue", "Mission Control", "Accept (A)", "Reject (R)", "Z zoom", "Testing Obstacles"])
			assert.ok(!html.includes(gone), `${gone} belongs to the retired layout`);
		assert.match(html, /html,body\{height:100%;margin:0;overflow:hidden\}/);
	});
});

test("ui: POST /api/next-moves/approve queues the move into the engine inbox within the caps", async () => {
	const root = fixture();
	const engine = join(root, "engine");
	mkdirSync(engine, { recursive: true });
	// The inbox row as the engine wrote it before any decision: no queue entry, so the ledger reads it
	// as held and approving it releases it (core/queue-work.ts), which is the route this test drives.
	const inboxRow = {
		id: "wave-ttech-portal-outlook-1",
		project: "ttech",
		kind: "build",
		title: "Wave the portal",
		estCostEur: 2,
	};
	writeFileSync(join(engine, "inbox.jsonl"), JSON.stringify(inboxRow) + "\n");
	writeFileSync(join(engine, "queue-state.json"), JSON.stringify({ items: {} }));
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engine;
	try {
		await withRoot(root, async (base) => {
			const view = (await (await fetch(`${base}api/next-moves`)).json()) as {
				moves: { id: string; blockedBy?: string; source: string }[];
			};
			const res = await fetch(`${base}api/next-moves/approve`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: "wave-ttech-portal-outlook-1", by: "cockpit reviewer" }),
			});
			assert.equal(res.status, 200);
			const answer = (await res.json()) as { ok: boolean; answer: string };
			assert.equal(answer.ok, true, answer.answer + " / " + JSON.stringify(view.moves));
			assert.match(
				answer.answer,
				/^queued wave-ttech-portal-outlook-1 \(€2, ttech share left €[0-9]+\.[0-9]{2}\)$/,
				"the answer names the row, its cost and the share left",
			);
			const rows = readFileSync(join(engine, "inbox.jsonl"), "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			assert.equal(rows.length, 2, "the approved row is appended, nothing is rewritten");
			assert.deepEqual(rows[0], inboxRow, "the row as the engine wrote it is untouched");
			const queued = rows[1] as Record<string, unknown>;
			assert.equal(queued.id, "wave-ttech-portal-outlook-1");
			assert.equal(queued.status, "open");
			assert.equal(queued.source, "pace-wave");
			assert.equal(queued.approvedBy, "cockpit reviewer");
			assert.equal(queued.planRef, "next_moves");
			assert.equal(typeof queued.approvedAt, "string");

			// A second approval is refused: the engine already holds the row.
			const again = (await (
				await fetch(`${base}api/next-moves/approve`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ id: "wave-ttech-portal-outlook-1", by: "cockpit reviewer" }),
				})
			).json()) as { ok: boolean; answer: string };
			assert.equal(again.ok, false);
			assert.match(again.answer, /^refused: (already-open|unknown-move)$/);
			assert.equal(
				readFileSync(join(engine, "inbox.jsonl"), "utf8").trim().split("\n").length,
				2,
				"a refusal appends nothing",
			);
			assert.equal((await fetch(`${base}api/next-moves/approve`, { method: "POST", body: "{}" })).status, 400);
		});
	} finally {
		process.env = previous;
	}
});

test("ui: /api/queue/hold holds the project's builds and says how many and why; /api/queue/release opens them", async () => {
	const root = fixture();
	const engine = join(root, "engine");
	mkdirSync(engine, { recursive: true });
	writeFileSync(
		join(engine, "inbox.jsonl"),
		[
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
			{ id: "wave-explore", project: "ttech", kind: "explore", title: "Explore outreach", status: "open" },
		]
			.map((row) => JSON.stringify(row))
			.join("\n") + "\n",
	);
	writeFileSync(join(engine, "queue-state.json"), JSON.stringify({ items: {} }));
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engine;
	const post = (path: string, body: unknown) =>
		fetch(base + path, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	let base = "";
	try {
		await withRoot(root, async (url) => {
			base = url;
			const held = (await (
				await post("api/queue/hold", {
					project: "ttech",
					kind: "build",
					by: "cockpit reviewer",
					why: "slots go to exploration",
				})
			).json()) as {
				ok: boolean;
				answer: string;
				held: { held: number; reasons: { why: string; count: number }[] };
			};
			assert.equal(held.ok, true);
			assert.equal(held.answer, "2 rows written; 2 items held (2: slots go to exploration)");
			assert.deepEqual(held.held.reasons, [{ why: "slots go to exploration", count: 2 }]);

			// The ranking answers with the holds, so the panel can say how many and why.
			const view = (await (await fetch(base + "api/next-moves")).json()) as { held: { held: number } };
			assert.equal(view.held.held, 2);
			const rows = readFileSync(join(engine, "inbox.jsonl"), "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as Record<string, unknown>);
			assert.deepEqual(
				rows.slice(3).map((row) => [row.id, row.status, row.heldBy, row.heldWhy]),
				[
					["wave-portal", "closed", "cockpit reviewer", "slots go to exploration"],
					["wave-pricing", "closed", "cockpit reviewer", "slots go to exploration"],
				],
				"the hold is appended, with who and why",
			);

			// A hold with no reason is refused: a stall with no owner cannot be revisited.
			const whyNot = (await (await post("api/queue/hold", { project: "ttech", kind: "build" })).json()) as {
				ok: boolean;
				answer: string;
			};
			assert.equal(whyNot.ok, false);
			assert.equal(whyNot.answer, "refused: no-why");
			assert.equal((await fetch(base + "api/queue/hold", { method: "POST", body: "{}" })).status, 400);

			const released = (await (await post("api/queue/release", { project: "ttech", kind: "build" })).json()) as {
				ok: boolean;
				answer: string;
				held: { held: number };
			};
			assert.equal(released.ok, true);
			assert.equal(released.answer, "2 rows written; nothing held");
			assert.equal(released.held.held, 0);
		});
	} finally {
		process.env = previous;
	}
});

test("ui: POST /api/next-moves/approve turns a gap move into one explore row", async () => {
	// The UI reads `runs/`, and the Vault sits beside it: an area the map names but never explored is a gap.
	const root = join(mkdtempSync(join(tmpdir(), "command-center-")), "runs");
	mkdirSync(root, { recursive: true });
	const elements = join(root, "..", "vault", "ttech", "product-elements");
	mkdirSync(elements, { recursive: true });
	writeFileSync(
		join(elements, "billing.json"),
		JSON.stringify({ id: "wave-ttech-billing-1", project: "ttech", title: "Billing", status: "open", openRisks: [] }),
	);
	const engine = join(root, "engine");
	mkdirSync(engine, { recursive: true });
	writeFileSync(join(engine, "inbox.jsonl"), "");
	writeFileSync(join(engine, "queue-state.json"), JSON.stringify({ items: {} }));
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engine;
	try {
		await withRoot(root, async (base) => {
			const view = (await (await fetch(`${base}api/next-moves`)).json()) as { moves: { id: string }[] };
			const gap = view.moves.find((m) => m.id === "gap:ttech:outreach-and-billing");
			assert.ok(gap, "an unexplored area is offered: " + view.moves.map((m) => m.id).join(","));
			const res = await fetch(`${base}api/next-moves/approve`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: gap.id }),
			});
			const answer = (await res.json()) as { ok: boolean; answer: string };
			assert.equal(answer.ok, true, answer.answer);
			assert.match(
				answer.answer,
				/^queued nm-ttech-outreach-and-billing-[0-9a-z]+ \(€1.5, ttech share left €[0-9]+\.[0-9]{2}\)$/,
			);
			const lines = readFileSync(join(engine, "inbox.jsonl"), "utf8").trim().split("\n");
			assert.equal(lines.length, 1, "one row, appended to an empty inbox");
			const queued = JSON.parse(lines[0]!) as Record<string, unknown>;
			assert.match(String(queued.id), /^nm-ttech-outreach-and-billing-[0-9a-z]+$/);
			assert.equal(queued.project, "ttech");
			assert.equal(queued.kind, "explore");
			assert.equal(queued.title, "Explore Outreach & Billing");
			assert.equal(queued.estCostEur, 1.5);
			assert.equal(queued.source, "pace-wave");
			assert.deepEqual(queued.unlocks, []);
			assert.equal(queued.planRef, "next_moves");
		});
	} finally {
		process.env = previous;
	}
});

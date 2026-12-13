/**
 * Command Center adapter: the HTTP surface the reviewer uses. Loopback only, no network.
 * The queue logic itself is covered by test/core/review-queue.test.ts; here we check routing,
 * path safety, and that both append-only files get the rows the UI promises.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startUi } from "../../src/swarms/ui.ts";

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
	const { url, server } = await startUi(root, 0);
	try {
		await fn(url, root);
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

test("ui: / serves the zero-scroll review queue with Mission Control and the keyboard shortcuts", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		for (const text of [
			"Review Queue",
			"Mission Control",
			"Visual",
			"Accept (A)",
			"Reject (R)",
			"Z zoom",
			"Live trace",
		])
			assert.ok(html.includes(text), `missing ${text}`);
		assert.match(html, /html,body\{height:100%;margin:0;overflow:hidden\}/);
	});
});

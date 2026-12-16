/**
 * Command Center decisions across two ledgers: with an engine decisions file configured,
 * POST /api/decision writes the project's engine file and runs/decisions.jsonl, and /api/state reads
 * both, so an item judged in either is not pending. Temp dirs only (os.tmpdir()).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startUi } from "../../src/swarms/ui.ts";

const RUN = "2026-12-16T09-00-00-build-solo";
const SPEC = "ttech-export";

/** One finished run with a verified spec: the minimum the review queue offers a reviewer. */
function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "command-center-ledgers-"));
	mkdirSync(join(root, RUN), { recursive: true });
	writeFileSync(
		join(root, RUN, "outcome.json"),
		JSON.stringify({
			reason: "done",
			mode: "solo",
			summary: [{ spec: SPEC, title: "Export button", build: { status: "verified" } }],
		}),
	);
	return root;
}

const rowsOf = (file: string): Record<string, unknown>[] =>
	readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as Record<string, unknown>);

/** Start the UI against a fresh fixture with ENGINE_DECISIONS_FILE set to the temp engine dir. */
async function withEngineLedger(fn: (base: string, root: string) => Promise<void>): Promise<void> {
	const root = fixture();
	const engineFile = join(root, "engine", "decisions.jsonl");
	const previous = process.env.ENGINE_DECISIONS_FILE;
	process.env.ENGINE_DECISIONS_FILE = engineFile;
	const { url, server } = await startUi(root, 0);
	try {
		await fn(url, root);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
		if (previous === undefined) delete process.env.ENGINE_DECISIONS_FILE;
		else process.env.ENGINE_DECISIONS_FILE = previous;
		rmSync(root, { recursive: true, force: true });
	}
}

const post = (base: string, body: unknown) =>
	fetch(`${base}api/decision`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});

test("ui: with an engine decisions file configured, POST /api/decision writes it and runs/decisions.jsonl", async () => {
	await withEngineLedger(async (base, root) => {
		const res = await post(base, { runId: RUN, spec: SPEC, verdict: "accepted", note: "" });
		assert.equal(res.status, 200);
		for (const file of [join(root, "engine", "decisions.jsonl"), join(root, "decisions.jsonl")]) {
			const rows = rowsOf(file);
			assert.equal(rows.length, 1, file);
			assert.equal(rows[0]!.runId, RUN, file);
			assert.equal(rows[0]!.spec, SPEC, file);
			assert.equal(rows[0]!.verdict, "accepted", file);
		}
	});
});

test("ui: an item judged only in the engine decisions file is not pending in /api/state", async () => {
	const root = fixture();
	mkdirSync(join(root, "engine"), { recursive: true });
	const row = { ts: "2026-12-16T10:00:00.000Z", runId: RUN, spec: SPEC, verdict: "rejected", note: "from the engine" };
	writeFileSync(join(root, "engine", "decisions.jsonl"), JSON.stringify(row) + "\n");
	const previous = process.env.ENGINE_DECISIONS_FILE;
	process.env.ENGINE_DECISIONS_FILE = join(root, "engine", "decisions.jsonl");
	const { url, server } = await startUi(root, 0);
	try {
		const state = (await (await fetch(`${url}api/state`)).json()) as { queue: { id: string; state: string }[] };
		assert.deepEqual(
			state.queue.map((item) => [item.id, item.state]),
			[[`${RUN}:${SPEC}`, "rejected"]],
		);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
		if (previous === undefined) delete process.env.ENGINE_DECISIONS_FILE;
		else process.env.ENGINE_DECISIONS_FILE = previous;
		rmSync(root, { recursive: true, force: true });
	}
});

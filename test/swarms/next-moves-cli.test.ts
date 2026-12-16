/**
 * The dispatch order's CLI (plan: control surface, cs18): the adapter the engine's queue-runner calls
 * each tick. A temp fixture runs dir and a temp engine dir stand in for the live ones, so the test
 * spends and reads nothing outside itself; the last two tests run the real command line.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { dispatchOrder } from "../../src/core/dispatch-order.ts";
import { NEXT_MOVE_WEIGHTS } from "../../src/core/next-moves.ts";
import { parseArgs, parseCandidates } from "../../src/swarms/next-moves.ts";
import { readNextMoves } from "../../src/swarms/ui.ts";

/** An engine dir with `n` open inbox items, and a runs dir the reads treat as empty. */
function fixture(n: number): { runsDir: string; engineDir: string; ids: string[]; candidates: { id: string }[] } {
	const root = mkdtempSync(join(tmpdir(), "dispatch-order-"));
	const runsDir = join(root, "runs");
	const engineDir = join(root, "engine");
	mkdirSync(runsDir, { recursive: true });
	mkdirSync(engineDir, { recursive: true });
	const ids = Array.from({ length: n }, (_, i) => `open-item-${String(i + 1).padStart(2, "0")}`);
	writeFileSync(
		join(engineDir, "inbox.jsonl"),
		ids
			.map((id) =>
				JSON.stringify({ id, project: "ttech", kind: "explore", title: `Explore area ${id}`, status: "open" }),
			)
			.join("\n") + "\n",
	);
	writeFileSync(join(engineDir, "queue-state.json"), JSON.stringify({ items: {} }));
	return { runsDir, engineDir, ids, candidates: ids.map((id) => ({ id, priority: 0 })) };
}

/** Run `fn` with the engine pointed at the fixture's dir, then put the environment back. */
async function withEngine<T>(engineDir: string, fn: () => Promise<T>): Promise<T> {
	const previous = { ...process.env };
	process.env.ENGINE_DIR = engineDir;
	try {
		return await fn();
	} finally {
		process.env = previous;
	}
}

/** The command line as the engine calls it, with the fixture's engine dir, run from the repo root. */
function runCli(args: string[], stdin: string, engineDir: string) {
	return spawnSync(process.execPath, ["src/swarms/next-moves.ts", ...args], {
		cwd: resolve("."),
		input: stdin,
		encoding: "utf8",
		env: { ...process.env, ENGINE_DIR: engineDir },
		timeout: 20_000,
	});
}

test("next-moves cli: the default ranking cuts at the shortlist, and asking for more ranks the whole inbox", async () => {
	const { runsDir, engineDir, ids } = fixture(12);
	await withEngine(engineDir, async () => {
		// The default cut is what starved the queue: 12 items open, 8 ranked, 4 nowhere to be seen.
		assert.ok(ids.length > NEXT_MOVE_WEIGHTS.defaultLimit, "the fixture holds more items than the shortlist");
		const shortlist = await readNextMoves(runsDir);
		assert.equal(shortlist.moves.length, NEXT_MOVE_WEIGHTS.defaultLimit);
		const all = await readNextMoves(runsDir, undefined, Date.now(), ids.length);
		assert.equal(all.moves.length, ids.length, "the limit must no longer drop open ledger items");
		assert.deepEqual(all.moves.map((move) => move.id).sort(), [...ids].sort());
	});
});

test("next-moves cli: every candidate the CLI orders is ranked, so no inbox item is treated as unranked", async () => {
	const { runsDir, engineDir, ids } = fixture(12);
	await withEngine(engineDir, async () => {
		const view = await readNextMoves(runsDir, undefined, Date.now(), ids.length);
		const { order, why } = dispatchOrder({ candidates: ids.map((id) => ({ id })), moves: view.moves });
		assert.equal(order.length, ids.length);
		for (const id of ids) assert.match(why[id]!, /rule \(b\): ranked move/, `${id} came from the ranking`);
	});
});

test("next-moves cli: a candidate array parses, and anything else is refused", () => {
	assert.deepEqual(parseCandidates('[{"id":"a"},{"id":"b","priority":0},{"id":"c","priority":"high"}]'), [
		{ id: "a" },
		{ id: "b", priority: 0 },
		{ id: "c" },
	]);
	assert.throws(() => parseCandidates('{"id":"a"}'), /must be a JSON array/);
	assert.throws(() => parseCandidates('[{"id":""}]'), /no id/);
	assert.throws(() => parseArgs([]), /--runs <dir> is required/);
	assert.equal(parseArgs(["--runs", "r", "--json"]).runsDir, "r");
});

test("next-moves cli: --runs <temp dir> --json with candidates on stdin prints one JSON object and exits 0", () => {
	const { runsDir, engineDir, ids } = fixture(10);
	const candidates = [...ids].reverse().map((id) => ({ id }));
	const run = runCli(["--runs", runsDir, "--json"], JSON.stringify(candidates), engineDir);
	assert.equal(run.status, 0, run.stderr);
	const lines = run.stdout.trim().split("\n");
	assert.equal(lines.length, 1, `one JSON object and nothing else, got: ${run.stdout}`);
	const printed = JSON.parse(lines[0]!) as Record<string, unknown>;
	assert.deepEqual(Object.keys(printed).sort(), ["moveCount", "order", "rankedAt", "why"]);
	assert.equal(printed.moveCount, ids.length);
	assert.deepEqual(printed.order, ids, "the ranking names every item, in its order");
	assert.equal(typeof (printed.why as Record<string, string>)[ids[0]!], "string");
	assert.equal(typeof printed.rankedAt, "string");
	assert.ok(!Number.isNaN(Date.parse(String(printed.rankedAt))));
});

test("next-moves cli: an unreadable runs dir prints {error} and exits 1 so the caller falls back", () => {
	const { engineDir } = fixture(1);
	const missing = join(tmpdir(), "dispatch-order-no-such-runs-dir", "runs");
	const run = spawnSync(process.execPath, ["src/swarms/next-moves.ts", "--runs", missing, "--json"], {
		cwd: resolve("."),
		input: "not json",
		encoding: "utf8",
		env: { ...process.env, ENGINE_DIR: engineDir },
		timeout: 20_000,
	});
	assert.equal(run.status, 1);
	const printed = JSON.parse(run.stdout.trim()) as Record<string, unknown>;
	assert.deepEqual(Object.keys(printed), ["error"]);
	assert.equal(typeof printed.error, "string");
});

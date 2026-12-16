/**
 * The DecisionLedger contract against the file adapter, plus the wiring the Command Center uses:
 * with an engine decisions file configured, POST /api/decision writes there and to runs/decisions.jsonl,
 * and the review queue sees the item decided whichever file holds the verdict.
 *
 * Temp dirs only (os.tmpdir()), never the working directory.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it, test } from "node:test";
import { configuredEngineDecisionsFile, fsDecisionLedger } from "../../../src/adapters/engine/fs-decision-ledger.ts";
import { buildReviewQueue, type Decision, type RunSummary } from "../../../src/core/review-queue.ts";
import { decisionLedgerContract, verdict, type DecisionLedgerRig } from "./decision-ledger.contract.ts";

/** One temp root: runs/decisions.jsonl plus engine/decisions.jsonl, both removed after the file's tests. */
function tempLedgers(): { runs: string; engine: string; clean: () => void } {
	const root = mkdtempSync(join(tmpdir(), "decision-ledger-"));
	return {
		runs: join(root, "runs", "decisions.jsonl"),
		engine: join(root, "engine", "decisions.jsonl"),
		clean: () => rmSync(root, { recursive: true, force: true }),
	};
}

/** Seed a ledger file the adapter did not write, creating its directory first. */
const seed = (file: string, rows: Decision[]) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
};

const rowsOf = (file: string): Decision[] =>
	readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as Decision);

const run = (): RunSummary => ({
	runId: "2026-12-16T09-00-00-abcd",
	createdAt: "2026-12-16T09:00:00.000Z",
	specs: [{ spec: "ttech-export", title: "Export button", status: "verified" }],
});

describe("decision ledger contract", () => {
	decisionLedgerContract("fs (engine configured)", () => {
		const files = tempLedgers();
		after(files.clean);
		const rig: DecisionLedgerRig = {
			ledger: () => fsDecisionLedger(files.runs, files.engine),
			seedEngine: (rows) => seed(files.engine, rows),
			seedRuns: (rows) => seed(files.runs, rows),
			damageTail: () => writeFileSync(files.engine, readFileSync(files.engine, "utf8") + '{"runId":"half","ver'),
		};
		return rig;
	});

	decisionLedgerContract("fs (runs only)", () => {
		const files = tempLedgers();
		after(files.clean);
		const rig: DecisionLedgerRig = {
			ledger: () => fsDecisionLedger(files.runs),
			seedRuns: (rows) => seed(files.runs, rows),
			damageTail: () => writeFileSync(files.runs, readFileSync(files.runs, "utf8") + '{"runId":"half","ver'),
		};
		return rig;
	});

	describe("fs adapter", () => {
		it("writes the verdict to the engine file and to runs/decisions.jsonl", () => {
			const files = tempLedgers();
			try {
				const row = verdict({ runId: "run-1", verdict: "rejected", note: "torn screenshot" });
				fsDecisionLedger(files.runs, files.engine).append(row);
				assert.deepEqual(rowsOf(files.engine), [row]);
				assert.deepEqual(rowsOf(files.runs), [row]);
			} finally {
				files.clean();
			}
		});

		it("without an engine file, writes only runs/decisions.jsonl (the legacy file)", () => {
			const files = tempLedgers();
			try {
				fsDecisionLedger(files.runs).append(verdict({ runId: "run-1" }));
				assert.deepEqual(
					rowsOf(files.runs).map((r) => r.runId),
					["run-1"],
				);
			} finally {
				files.clean();
			}
		});

		it("an item judged in the engine file alone is not pending in the queue", () => {
			const files = tempLedgers();
			try {
				seed(files.engine, [verdict({ runId: run().runId, spec: "ttech-export" })]);
				const decisions = fsDecisionLedger(files.runs, files.engine).read();
				const queue = buildReviewQueue([run()], decisions);
				assert.equal(queue.length, 1);
				assert.equal(queue[0]!.state, "accepted");
			} finally {
				files.clean();
			}
		});

		it("an item judged in runs/decisions.jsonl alone is not pending either", () => {
			const files = tempLedgers();
			try {
				seed(files.runs, [verdict({ runId: run().runId, spec: "ttech-export", verdict: "rejected" })]);
				const decisions = fsDecisionLedger(files.runs, files.engine).read();
				assert.equal(buildReviewQueue([run()], decisions)[0]!.state, "rejected");
			} finally {
				files.clean();
			}
		});

		it("rows without a verdict or a runId are skipped, so they cannot decide anything", () => {
			const files = tempLedgers();
			try {
				mkdirSync(dirname(files.runs), { recursive: true });
				writeFileSync(
					files.runs,
					['{"runId":"r","verdict":"maybe"}', '{"verdict":"accepted"}', JSON.stringify(verdict({ runId: "kept" }))]
						.map((line) => line + "\n")
						.join(""),
				);
				assert.deepEqual(
					fsDecisionLedger(files.runs, files.engine)
						.read()
						.map((r) => r.runId),
					["kept"],
				);
			} finally {
				files.clean();
			}
		});
	});
});

test("configured engine decisions file: ENGINE_DECISIONS_FILE when set, nothing otherwise", () => {
	assert.equal(configuredEngineDecisionsFile({ ENGINE_DECISIONS_FILE: "/e/decisions.jsonl" }), "/e/decisions.jsonl");
	assert.equal(configuredEngineDecisionsFile({ ENGINE_DECISIONS_FILE: "  " }), undefined);
	assert.equal(configuredEngineDecisionsFile({}), undefined);
});

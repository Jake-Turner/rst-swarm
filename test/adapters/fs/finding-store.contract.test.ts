/**
 * The fs FindingStore against the contract. Findings are recorded through vendor/rst's real
 * rst_finding tool, so the adapter is held to the format the recorder actually writes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FsFindingStore } from "../../../src/adapters/fs/finding-store.ts";
import type { FindingDraft } from "../../../src/core/findings.ts";
import { findingStoreContract } from "../../core/finding-store.contract.ts";
import { recordFinding } from "./record-finding.ts";

findingStoreContract("fs finding store", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "finding-store-"));
	return {
		store: new FsFindingStore(runsDir),
		async record(runId: string, agent: string, draft: FindingDraft, at: Date) {
			const reply = await recordFinding(join(runsDir, runId, "rst", agent), { ...draft }, () => at.getTime());
			assert.match(reply, /^finding recorded/);
		},
	};
});

test("fs finding store: a call the recorder refused is not a finding", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "finding-store-"));
	const rstDir = join(runsDir, "run-1", "rst", "tester");
	mkdirSync(rstDir, { recursive: true });
	writeFileSync(join(runsDir, "run-1", "trace.jsonl"), "");
	const refused = await recordFinding(rstDir, { problem: "p", example: "", oracle: "o" });
	assert.match(refused, /^rejected/);
	assert.deepEqual(new FsFindingStore(runsDir).recorded("run-1"), []);
});

test("fs finding store: retractions land in the run's trace as finding_retracted events", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "finding-store-"));
	mkdirSync(join(runsDir, "run-1"), { recursive: true });
	new FsFindingStore(runsDir).appendRetraction("run-1", { findingId: "abc", reason: "probe", by: "reviewer" });
	const row = JSON.parse(readFileSync(join(runsDir, "run-1", "trace.jsonl"), "utf8").trim());
	assert.equal(row.kind, "finding_retracted");
	assert.equal(typeof row.t, "number");
	assert.equal(row.findingId, "abc");
});

test("fs finding store: a run id that is not one plain segment reads nothing", () => {
	const store = new FsFindingStore(mkdtempSync(join(tmpdir(), "finding-store-")));
	assert.deepEqual(store.recorded("../etc"), []);
	assert.throws(() => store.appendRetraction("../etc", { findingId: "a", reason: "r", by: "b" }));
});

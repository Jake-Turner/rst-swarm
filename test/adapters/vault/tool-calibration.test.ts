/**
 * The tool calibration as the project Vault holds it: an append-only `calibrations.jsonl` row whose
 * note is the measure (core/tool-calibration-vault.ts + adapters/vault/tool-calibration.ts).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendToolCalibration } from "../../../src/adapters/vault/tool-calibration.ts";
import {
	calibrationsPath,
	loadCalibrationsForSubsystem,
	readCalibrations,
} from "../../../src/adapters/vault/decisions.ts";
import type { ToolCalibration } from "../../../src/core/tool-calibration.ts";
import {
	calibrationSubsystem,
	renderToolCalibration,
	toolCalibrationRow,
} from "../../../src/core/tool-calibration-vault.ts";

const calibration: ToolCalibration = {
	project: "ttech",
	charterId: "X-portal",
	stack: ["abc123456789", "def456789012"],
	before: { runId: "before", setupShare: 0.6, setupCommands: 12, areasReached: 2, findings: 1, hitDeadline: true },
	after: { runId: "after", setupShare: 0.2, setupCommands: 4, areasReached: 4, findings: 3, hitDeadline: false },
	delta: { setupShare: -0.4, areasReached: 2, findings: 2, deadline: "cleared" },
	verdict: "setup down (0.6 → 0.2), areas reached up (2 → 4), findings up (1 → 3), deadline cleared",
};

test("tool calibration: the row is an oracle calibration on the charter's ground", () => {
	const row = toolCalibrationRow(calibration, "2026-12-16T12:00:00.000Z");
	assert.equal(row.project, "ttech");
	assert.equal(row.subsystem, "portal");
	assert.equal(calibrationSubsystem("ttech", "X-portal"), "portal");
	assert.equal(row.frame, "testability");
	assert.equal(row.note, calibration.verdict);
	assert.equal(row.oracle, "stack abc123456789, def456789012");
	assert.equal(row.ts, "2026-12-16T12:00:00.000Z");
	assert.match(
		renderToolCalibration(calibration),
		/\*\*X-portal\*\* · stack abc123456789, def456789012 · setup 0.6 → 0.2/,
	);
});

test("tool calibration: the Vault row is appended, not rewritten, and the next explore of the ground carries it", () => {
	const vault = mkdtempSync(join(tmpdir(), "vault-calibration-"));
	try {
		const path = appendToolCalibration(vault, calibration, "2026-12-16T12:00:00.000Z");
		appendToolCalibration(vault, { ...calibration, verdict: "setup down (0.2 → 0.1)" }, "2026-12-17T12:00:00.000Z");
		assert.equal(path, calibrationsPath(vault, "ttech"));
		assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 2, "one row per measure");
		const rows = readCalibrations(vault, "ttech");
		assert.deepEqual(
			rows.map((r) => r.note),
			[
				"setup down (0.6 → 0.2), areas reached up (2 → 4), findings up (1 → 3), deadline cleared",
				"setup down (0.2 → 0.1)",
			],
		);
		// The explore of that ground asks for its evidence by the run's charter id; the row is filed by area.
		assert.equal(loadCalibrationsForSubsystem(vault, "X-portal").length, 2);
	} finally {
		rmSync(vault, { recursive: true, force: true });
	}
});

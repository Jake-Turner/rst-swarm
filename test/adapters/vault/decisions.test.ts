import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	appendCalibration,
	appendDecision,
	calibrationsPath,
	decisionsPath,
	loadCalibrationsForSubsystem,
	readAllCalibrations,
	readCalibrations,
	readDecisions,
	vaultProjects,
} from "../../../src/adapters/vault/decisions.ts";
import type { DecisionRecord, OracleCalibration } from "../../../src/core/decision-loop.ts";

const vaultDir = (): string => mkdtempSync(join(tmpdir(), "vault-decisions-"));

const decision = (over: Partial<DecisionRecord> = {}): DecisionRecord => ({
	id: "d1",
	project: "ttech",
	subsystem: "portal-editing-and-auth",
	frame: "realization",
	epistemic: "corroborated",
	act: "knot",
	title: "Save drops photos over 8 MB",
	ts: "2026-12-13T10:00:00.000Z",
	wakeTrigger: { paths: ["src/portal"] },
	...over,
});

const calibration = (over: Partial<OracleCalibration> = {}): OracleCalibration => ({
	project: "ttech",
	subsystem: "portal-editing-and-auth",
	frame: "intention",
	note: "Not a bug: ADR 0091 allows Y.",
	ts: "2026-12-13T09:00:00.000Z",
	...over,
});

test("a decision appended to an empty Vault lands under vault/<project>/decisions.jsonl", () => {
	const dir = vaultDir();
	const path = appendDecision(dir, decision());
	assert.equal(path, decisionsPath(dir, "ttech"));
	assert.equal(path, join(dir, "ttech", "decisions.jsonl"));
	assert.ok(existsSync(path), "the adapter creates the project directory");
	const [stored] = readDecisions(dir, "ttech");
	assert.equal(stored?.id, "d1");
	assert.ok(stored?.wakeTrigger, "a knot keeps its wake trigger");
});

test("append keeps every row and folds the subsystem onto the canonical area", () => {
	const dir = vaultDir();
	appendDecision(dir, decision({ id: "d1", subsystem: "colours-lane-and-photo-library" }));
	appendDecision(dir, decision({ id: "d2", act: "act", frame: "discipline", wakeTrigger: undefined }));
	const rows = readDecisions(dir, "ttech");
	assert.deepEqual(
		rows.map((r) => [r.id, r.subsystem, r.act]),
		[
			["d1", "Portal & Editor", "knot"],
			["d2", "Portal & Editor", "act"],
		],
	);
});

test("a knot with no wake trigger is refused: it would never come back", () => {
	const dir = vaultDir();
	assert.throws(() => appendDecision(dir, decision({ wakeTrigger: undefined })), /wake trigger/);
	assert.deepEqual(readDecisions(dir, "ttech"), []);
});

test("unsafe project names are refused on write and never read", () => {
	const dir = vaultDir();
	assert.throws(() => appendDecision(dir, decision({ project: "../escape" })), /unsafe/);
	assert.throws(() => appendCalibration(dir, calibration({ project: ".." })), /unsafe/);
	assert.deepEqual(readDecisions(dir, "../escape"), []);
});

test("calibrations round-trip, superseded ones stay readable but out of the prompt set", () => {
	const dir = vaultDir();
	appendCalibration(dir, calibration({ note: "Old opinion", active: false }));
	appendCalibration(dir, calibration({ note: "Not a bug: ADR 0091 allows Y.", oracle: "[Statutes] ADR 0091" }));
	assert.equal(calibrationsPath(dir, "ttech"), join(dir, "ttech", "calibrations.jsonl"));
	assert.equal(readCalibrations(dir, "ttech").length, 2);
	assert.deepEqual(
		readAllCalibrations(dir).map((c) => c.note),
		["Not a bug: ADR 0091 allows Y."],
	);
});

test("loadCalibrationsForSubsystem finds the corrections whichever name asks for the ground", () => {
	const dir = vaultDir();
	appendCalibration(dir, calibration());
	appendCalibration(
		dir,
		calibration({ project: "jobfind", subsystem: "jobfind-pipeline-and-scoring", note: "Other" }),
	);
	for (const asked of ["portal-editing-and-auth", "Portal & Editor", "colours-lane-and-photo-library"]) {
		assert.deepEqual(
			loadCalibrationsForSubsystem(dir, asked).map((c) => c.note),
			["Not a bug: ADR 0091 allows Y."],
			`asked as ${asked}`,
		);
	}
	assert.deepEqual(loadCalibrationsForSubsystem(dir, ""), []);
});

test("a torn tail and an unreadable row cost only themselves", () => {
	const dir = vaultDir();
	appendDecision(dir, decision({ id: "d1" }));
	const path = decisionsPath(dir, "ttech");
	// a whole row, a torn mid-write line, then a row that is not a decision at all
	const torn = '{"id":"torn","proj';
	writeFileSync(path, `${JSON.stringify({ id: "d2", subsystem: "x" })}\n${torn}\n{"note":"no id"}\n`);
	assert.deepEqual(
		readDecisions(dir, "ttech").map((d) => [d.id, d.project, d.frame, d.act, d.epistemic]),
		[["d2", "ttech", "discipline", "act", "hunch"]],
	);
});

test("reading a Vault that does not exist is empty, not an error", () => {
	const dir = join(vaultDir(), "missing");
	assert.deepEqual(readDecisions(dir, "ttech"), []);
	assert.deepEqual(readCalibrations(dir, "ttech"), []);
	assert.deepEqual(readAllCalibrations(dir), []);
	assert.deepEqual(loadCalibrationsForSubsystem(dir, "portal-editing-and-auth"), []);
	assert.deepEqual(vaultProjects(dir), []);
});

test("vaultProjects lists the project directories", () => {
	const dir = vaultDir();
	appendDecision(dir, decision({ project: "ttech" }));
	appendDecision(dir, decision({ project: "harness", subsystem: "ship-shipyard-lane" }));
	assert.deepEqual(vaultProjects(dir), ["harness", "ttech"]);
});

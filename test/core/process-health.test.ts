import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Clock } from "../../src/core/clock.ts";
import {
	DEFAULT_HEALTH_THRESHOLDS,
	evaluateProcessHealth,
	type ProcessHealthInput,
} from "../../src/core/process-health.ts";

const fixedClock = (ms: number): Clock => ({ now: () => ms, every: () => () => {} });
const EMPTY: ProcessHealthInput = { ships: [], labs: [], worktrees: [], acknowledgedShipIds: [] };

describe("evaluateProcessHealth", () => {
	it("returns healthy with empty anomalies when all signals are clean", () => {
		const report = evaluateProcessHealth(EMPTY, fixedClock(1_797_325_000_000));
		assert.equal(report.overall, "healthy");
		assert.equal(report.anomalies.length, 0);
		assert.equal(report.checkedAt, new Date(1_797_325_000_000).toISOString());
		assert.match(report.summaryLine, /healthy/i);
	});

	it("marks an un-superseded rejected ship ticket as critical/blocked", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
						detail: "e2e_playwright failed",
					},
				],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "blocked");
		assert.equal(report.anomalies.length, 1);
		assert.equal(report.anomalies[0]!.severity, "critical");
		assert.equal(report.anomalies[0]!.category, "ship");
		assert.match(report.anomalies[0]!.headline, /SHIP-0046/);
	});

	it("clears a rejected ship ticket when superseded by a newer ticket on the same branch", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
					},
					{
						id: "SHIP-0047",
						project: "ttech",
						branch: "feat/palette",
						state: "queued",
						updatedAt: "2026-12-15T08:45:00.000Z",
					},
				],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "healthy");
		assert.equal(report.anomalies.length, 0);
	});

	it("supersedes by ticket number when the ship list carries no timestamps", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{ id: "SHIP-0046", project: "waas", branch: "feat/palette", state: "rejected", updatedAt: "" },
					{ id: "SHIP-0047", project: "waas", branch: "feat/palette", state: "verified", updatedAt: "" },
				],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "healthy");
	});

	it("clears a rejected ship ticket when acknowledged by founder (P8)", () => {
		const report = evaluateProcessHealth(
			{
				...EMPTY,
				ships: [
					{
						id: "SHIP-0046",
						project: "ttech",
						branch: "feat/palette",
						state: "rejected",
						updatedAt: "2026-12-15T08:00:00.000Z",
					},
				],
				acknowledgedShipIds: ["SHIP-0046"],
			},
			fixedClock(1_797_325_000_000),
		);
		assert.equal(report.overall, "healthy");
	});

	it("ignores captured dirty worktrees, alerts on failed capture or sharp daily growth, and sorts critical first", () => {
		const report = evaluateProcessHealth(
			{
				ships: [],
				labs: [
					{
						project: "jobfind",
						ok: false,
						checkedAt: "2026-12-15T09:00:00.000Z",
						failures: [{ name: "pytest", detail: "not found" }],
					},
				],
				worktrees: [
					{
						project: "ttech",
						total: 202,
						yesterdayTotal: 200,
						capturedKept: 97,
						captureFailed: 1,
						dirtyUncaptured: 0,
					},
				],
				acknowledgedShipIds: [],
			},
			fixedClock(1_797_325_000_000),
			DEFAULT_HEALTH_THRESHOLDS,
		);
		assert.equal(report.overall, "blocked");
		assert.equal(report.anomalies.length, 2);
		assert.equal(report.anomalies[0]!.severity, "critical");
		assert.equal(report.anomalies[0]!.category, "lab");
		assert.equal(report.anomalies[1]!.severity, "warn");
		assert.equal(report.anomalies[1]!.category, "worktree");
	});
});

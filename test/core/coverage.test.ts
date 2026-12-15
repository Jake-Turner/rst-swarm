import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type AreaCoverage, areaCoverage, coverageGaps } from "../../src/core/coverage.ts";
import { buildTerritoryGraph, type NodeInput } from "../../src/core/territory-map.ts";
import { foldWorkLedger, type LedgerItem, type LedgerState } from "../../src/core/work-ledger.ts";

const T0 = Date.parse("2026-12-15T19:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const note = (over: Partial<NodeInput> & { id: string; project: string }): NodeInput => ({
	title: over.id,
	...over,
});

/** An explore item that has finished, so it counts. */
const explored = (over: Partial<LedgerItem> & { id: string; project: string; title: string }): LedgerItem => ({
	kind: "explore",
	state: "accepted",
	...over,
});

const coverage = (notes: NodeInput[], ledger: LedgerItem[]): AreaCoverage[] => {
	// The real fold, so the vault notes become graph nodes the same way an adapter would.
	const graph = buildTerritoryGraph({ notes, nowMs: T0 });
	return areaCoverage({ graph, notes, ledger });
};

const area = (cov: AreaCoverage[], project: string, areaId: string): AreaCoverage => {
	const found = cov.find((c) => c.project === project && c.areaId === areaId);
	assert.ok(found, "expected " + project + "/" + areaId + " in " + JSON.stringify(cov));
	return found;
};

const weightsOf =
	(table: Record<string, number>, fallback: number) =>
	(project: string): number =>
		table[project] ?? fallback;

describe("areaCoverage", () => {
	it("an untouched area with no work is untouched, unexamined and unblocked", () => {
		const cov = coverage([note({ id: "h-1", project: "harness", title: "Sandbox probe runner" })], []);
		const sandbox = area(cov, "harness", "sandbox-and-probes");
		assert.equal(sandbox.depth, "untouched");
		assert.equal(sandbox.explores, 0);
		assert.equal(sandbox.lastExploredAt, undefined);
		assert.equal(sandbox.openRisks, 0);
		assert.deepEqual(sandbox.obstacles, []);
		assert.deepEqual(sandbox.unlockedBy, []);
		assert.equal(sandbox.pendingWork, 0);
		assert.equal(sandbox.title, "Sandbox & Probes");
	});

	it("counts finished explores per canonical area and picks the latest one", () => {
		const cov = coverage(
			[note({ id: "h-1", project: "harness", title: "Sandbox probe runner" })],
			[
				explored({
					id: "explore-a",
					project: "harness",
					title: "Wave sandbox probe sweep",
					state: "accepted",
					verdictAt: iso(T0 + 1_000),
					finishedAt: iso(T0 + 60_000),
				}),
				explored({
					id: "explore-b",
					project: "harness",
					title: "Explore bwrap sandbox escape",
					state: "exited",
					finishedAt: iso(T0 + 900_000),
				}),
				explored({
					id: "explore-c",
					project: "harness",
					title: "explore sandbox probes again",
					state: "rejected",
					verdictAt: iso(T0 + 500_000),
				}),
				// still running: not an exploration yet
				explored({
					id: "explore-open",
					project: "harness",
					title: "explore sandbox probes live",
					state: "running",
				}),
				// a differently shaped id is not an explore at all
				{
					id: "build-1",
					project: "harness",
					kind: "build",
					title: "Build sandbox probe runner",
					state: "accepted",
				},
			],
		);
		const sandbox = area(cov, "harness", "sandbox-and-probes");
		assert.equal(sandbox.explores, 3);
		// The latest of verdictAt and finishedAt across the finished explores: the bwrap exit.
		assert.equal(sandbox.lastExploredAt, iso(T0 + 900_000));
		assert.equal(sandbox.pendingWork, 1);
	});

	it("unlockedBy lists only items that are not finished", () => {
		const item = (id: string, state: LedgerState): LedgerItem => ({
			id,
			project: "ttech",
			kind: "build",
			title: "Testability probe for the editor",
			state,
			unlocks: ["portal-and-editor"],
		});
		const cov = coverage(
			[note({ id: "t-1", project: "ttech", title: "Portal editor reload" })],
			[
				item("held-1", "held"),
				item("queued-1", "queued"),
				item("running-1", "running"),
				item("done-1", "accepted"),
				item("done-2", "exited"),
				item("failed-1", "failed"),
				{
					id: "other-area",
					project: "ttech",
					kind: "build",
					title: "x",
					state: "queued",
					unlocks: ["outreach-and-billing"],
				},
			],
		);
		// The finished ones (accepted, exited) and the failed one are over: only live work counts.
		assert.deepEqual(area(cov, "ttech", "portal-and-editor").unlockedBy, [
			"failed-1",
			"held-1",
			"queued-1",
			"running-1",
		]);
	});

	it("folds open risks and obstacles from the notes like the map does", () => {
		const cov = coverage(
			[
				note({
					id: "t-1",
					project: "ttech",
					title: "Portal editor reload",
					openRisks: [{ risk: "reload loses the claim" }, { risk: "already fixed", status: "resolved" }],
				}),
				note({
					id: "t-2",
					project: "ttech",
					title: "Editor composition",
					story: {
						howIsTheTesting: { depth: "moderate", obstacles: ["no stable selector", "no stable selector"] },
					},
				}),
			],
			[],
		);
		const portal = area(cov, "ttech", "portal-and-editor");
		assert.equal(portal.openRisks, 1);
		assert.deepEqual(portal.obstacles, ["no stable selector"]);
		assert.equal(portal.depth, "blocked");
	});
});

describe("coverageGaps", () => {
	it("ranks a skimmed TTech area above an untouched JobFind area at weights 3 and 0.3", () => {
		const cov = coverage(
			[
				note({
					id: "t-1",
					project: "ttech",
					title: "Portal editor reload",
					story: { howIsTheTesting: { depth: "moderate" } },
				}),
				note({ id: "j-1", project: "jobfind", title: "Pipeline sync scoring" }),
			],
			[],
		);
		const ranked = coverageGaps(cov, weightsOf({ ttech: 3, jobfind: 0.3 }, 1));
		assert.deepEqual(
			ranked.map((c) => c.project + "/" + c.areaId),
			["ttech/portal-and-editor", "jobfind/pipeline-and-ui"],
		);
	});

	it("puts the deepest gap first inside one project and leaves the input alone", () => {
		const cov = coverage(
			[
				note({
					id: "t-1",
					project: "ttech",
					title: "Portal editor reload",
					story: { howIsTheTesting: { depth: "deep" } },
				}),
				note({ id: "t-2", project: "ttech", title: "Billing invoice pricing" }),
			],
			[],
		);
		const before = cov.map((c) => c.project + "/" + c.areaId);
		const ranked = coverageGaps(cov, weightsOf({ ttech: 3 }, 1));
		assert.deepEqual(
			ranked.map((c) => c.areaId),
			["outreach-and-billing", "portal-and-editor"],
		);
		assert.deepEqual(
			cov.map((c) => c.project + "/" + c.areaId),
			before,
		);
	});
});

describe("foldWorkLedger finishedAt", () => {
	it("carries the queue's finish time onto the ledger item", () => {
		const items = foldWorkLedger({
			inbox: [{ id: "harness-1", kind: "explore", title: "Explore pace", project: "harness" }],
			queue: { "harness-1": { status: "done", startedAt: iso(T0), finishedAt: iso(T0 + 120_000) } },
			decisions: [],
			runs: [],
		});
		assert.equal(items[0]?.finishedAt, iso(T0 + 120_000));
	});
});

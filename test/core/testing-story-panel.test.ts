/**
 * The Testing Story panel's rows (cs15): one model, two renderings. These tests prove the panel rows
 * are the cs14 core output for the same input — not a second opinion about an area — and that the
 * grade is carried by a word and a shape, never by colour alone.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AreaCoverage } from "../../src/core/coverage.ts";
import { emptySfdpot, type ProductElementNote, type VaultRisk } from "../../src/core/htsm-vault.ts";
import type { NextMove } from "../../src/core/next-moves.ts";
import { renderTestingStory, testingStory } from "../../src/core/testing-story.ts";
import { type TestingStoryPanelRow, testingStoryPanel } from "../../src/core/testing-story-panel.ts";

const T0 = "2026-12-15T19:00:00.000Z";

function risk(over: Partial<VaultRisk> & { id: string }): VaultRisk {
	return {
		risk: over.id + " risk",
		oracle: "[Consistency]",
		status: "open",
		evidence: "code-read",
		lastCheckedRun: "run-1",
		lastCheckedAt: T0,
		firstSeen: "run-1",
		lastSeen: "run-1",
		...over,
	};
}

function note(over: Partial<ProductElementNote> & { id: string; title: string }): ProductElementNote {
	return {
		project: "ttech",
		updatedAt: T0,
		lastTestedSha: "abc1234",
		status: "risks-open",
		sfdpot: emptySfdpot(),
		qualityCriteria: {},
		openRisks: [],
		sessions: ["run-1"],
		story: {
			howIsTheProduct: { summary: "", working: [], openRisks: [], changedThisRun: [] },
			howIsTheTesting: {
				summary: "",
				depth: "moderate",
				sfdpotCovered: [],
				sfdpotDark: [],
				hiccupsCovered: [],
				hiccupsBlindSpots: [],
				obstacles: [],
			},
			howDoWeKnow: { summary: "", provenClaims: [], unverifiedClaims: [], evidenceRefs: [], priorSessions: [] },
		},
		...over,
	};
}

const coverageRow = (over: Partial<AreaCoverage> & { areaId: string; title: string }): AreaCoverage => ({
	project: "ttech",
	depth: "skimmed",
	explores: 1,
	openRisks: 0,
	obstacles: [],
	unlockedBy: [],
	pendingWork: 0,
	...over,
});

const move = (over: Partial<NextMove> & Pick<NextMove, "id" | "title">): NextMove => ({
	source: "ledger",
	project: "ttech",
	kind: "build",
	estCostEur: 1.5,
	score: { weight: 3, value: 1, risk: 1.5, unlock: 1, cost: 1.5, total: 4.5 },
	why: "",
	...over,
});

/** Two areas with different evidence, so the panel's rows have an order to disagree with. */
const notes = [
	note({
		id: "portal",
		title: "Portal & Editor",
		openRisks: [
			risk({ id: "p", evidence: "proven" }),
			risk({ id: "w", evidence: "weak-oracle" }),
			risk({ id: "r", evidence: "refuted", status: "resolved" }),
		],
		sfdpot: { ...emptySfdpot(), Interfaces: ["editor"] },
		sessions: ["run-1", "run-2"],
	}),
	note({
		id: "billing",
		title: "Outreach & Billing",
		openRisks: [risk({ id: "c", evidence: "code-read" })],
		sessions: ["run-1"],
	}),
];

const coverage = [
	coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "deep" }),
	coverageRow({ areaId: "outreach-and-billing", title: "Outreach & Billing", depth: "untouched" }),
];

const moves = [move({ id: "gap:ttech:portal-and-editor", title: "Explore Portal & Editor", source: "gap" })];

const report = testingStory({ notes, coverage, moves, project: "ttech" });
const text = renderTestingStory(report);

describe("testingStoryPanel: one model, two renderings", () => {
	it("every row is the core report's area, in the core report's order", () => {
		const panel = testingStoryPanel(report, text);
		assert.ok(panel);
		assert.deepEqual(
			panel.rows.map((row) => row.areaId),
			report.areas.map((area) => area.areaId),
			"the panel never reorders what the core ranked",
		);
		assert.deepEqual(
			panel.rows.map((row) => row.areaId),
			["outreach-and-billing", "portal-and-editor"],
			"weakest evidence on the most valuable area first",
		);
	});

	it("counts, grades, staleness and refutations equal the report's own product rows", () => {
		const panel = testingStoryPanel(report, text);
		assert.ok(panel);
		for (const area of report.areas) {
			const row: TestingStoryPanelRow | undefined = panel.rows.find((candidate) => candidate.areaId === area.areaId);
			assert.ok(row, "missing row for " + area.areaId);
			if (!row) return;
			assert.deepEqual(
				row.grades,
				area.product.groups.map((group) => ({ evidence: group.evidence, count: group.risks.length })),
			);
			assert.equal(row.openRisks, area.product.openRisks);
			assert.equal(row.staleCount, area.product.stale);
			assert.equal(row.refutedCount, area.product.refuted);
			assert.deepEqual(row.product, area.product);
			assert.deepEqual(row.know, area.know);
			assert.equal(row.depth, area.testing.depth);
			assert.equal(row.title, area.title);
		}
	});

	it("the panel's lines are the report text's lines, not a second phrasing", () => {
		const panel = testingStoryPanel(report, text);
		assert.ok(panel);
		assert.ok(text.includes(panel.rows[0]!.statusLine), "status line is in the report");
		assert.ok(text.includes(panel.rows[0]!.notLookedAtLine), "not-looked-at line is in the report");
		assert.ok(text.includes(panel.rows[0]!.testingLine), "testing line is in the report");
		const portal = panel.rows.find((row) => row.areaId === "portal-and-editor");
		assert.ok(portal);
		assert.equal(portal.statusLine, "2 open risk(s) (proven 1, weak-oracle 1), 1 refuted");
		assert.match(portal.testingLine, /^deep fog · claimed moderate/);
		assert.doesNotMatch(panel.rows[0]!.notLookedAtLine, /^$/);
	});

	it("the top move is the area's own first ranked move", () => {
		const panel = testingStoryPanel(report, text);
		assert.ok(panel);
		const portal = panel.rows.find((row) => row.areaId === "portal-and-editor");
		assert.deepEqual(portal?.topMove, {
			kind: "build",
			title: "Explore Portal & Editor",
			score: 4.5,
		});
		const billing = panel.rows.find((row) => row.areaId === "outreach-and-billing");
		assert.equal(billing?.topMove, undefined, "an area with no move says so with no move");
	});

	it("a grade reads as a word and a shape, never colour alone", () => {
		const panel = testingStoryPanel(report, text);
		assert.ok(panel);
		const tags = panel.rows.flatMap((row) => row.gradeTags);
		assert.ok(tags.length > 0);
		for (const tag of tags) {
			assert.notEqual(tag.label, "", tag.evidence + " has a word");
			assert.notEqual(tag.shape, "", tag.evidence + " has a shape");
		}
		assert.deepEqual(
			new Set(tags.map((tag) => tag.shape)).size >= 2,
			true,
			"different grades are different shapes, so shape carries meaning too",
		);
		const proven = tags.find((tag) => tag.evidence === "proven");
		const weak = tags.find((tag) => tag.evidence === "weak-oracle");
		assert.deepEqual([proven?.label, proven?.shape], ["Proven", "square"]);
		assert.deepEqual([weak?.label, weak?.shape], ["Weak oracle", "triangle"]);
	});

	it("is read-only: it hands back the report it was given and mutates nothing", () => {
		const before = JSON.parse(JSON.stringify(report));
		const panel = testingStoryPanel(report, text, ["no risk carries proven evidence"]);
		assert.deepEqual(JSON.parse(JSON.stringify(report)), before);
		assert.equal(panel?.text, text);
		assert.deepEqual(panel?.evidenceLines, ["no risk carries proven evidence"]);
	});

	it("a project with no area has no panel, and says so instead of showing an empty one", () => {
		const empty = testingStory({ notes: [], coverage: [], moves: [], project: "nope" });
		assert.equal(testingStoryPanel(empty, renderTestingStory(empty)), undefined);
	});

	it("without the report text the rows still carry the counts, in the report's grade order", () => {
		const panel = testingStoryPanel(report);
		assert.ok(panel);
		const portal = panel.rows.find((row) => row.areaId === "portal-and-editor");
		assert.deepEqual(portal?.grades, [
			{ evidence: "proven", count: 1 },
			{ evidence: "weak-oracle", count: 1 },
		]);
		assert.equal(portal?.statusLine, "proven 1, weak-oracle 1");
	});
});

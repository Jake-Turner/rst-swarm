/**
 * The testing story per canonical area: risks by evidence grade, what was never looked at, the
 * testing's own quality, and the moves that follow. Pure: notes, coverage and moves in, a report out.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AreaCoverage } from "../../src/core/coverage.ts";
import { emptySfdpot, type ProductElementNote, type TestingDepth, type VaultRisk } from "../../src/core/htsm-vault.ts";
import type { NextMove } from "../../src/core/next-moves.ts";
import { renderTestingStory, testingStory } from "../../src/core/testing-story.ts";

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

/** A Vault note for one area, with the fields the story reads filled in only when asked. */
function note(over: Partial<ProductElementNote> & { id: string; title: string; project?: string }): ProductElementNote {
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

const areaOf = (notes: ProductElementNote[], coverage: AreaCoverage[], moves: NextMove[], project = "ttech") =>
	testingStory({ notes, coverage, moves, project });

const byId = (report: ReturnType<typeof testingStory>, areaId: string) => {
	const found = report.areas.find((area) => area.areaId === areaId);
	assert.ok(found, "expected " + areaId + " in " + JSON.stringify(report.areas.map((a) => a.areaId)));
	return found;
};

describe("testingStory: the product", () => {
	it("groups open risks by evidence grade, proven first, and leaves out the resolved", () => {
		const report = areaOf(
			[
				note({
					id: "portal",
					title: "Portal & Editor",
					openRisks: [
						risk({ id: "weak", evidence: "weak-oracle" }),
						risk({ id: "proven-b", evidence: "proven" }),
						risk({ id: "read", evidence: "code-read" }),
						risk({ id: "proven-a", evidence: "proven" }),
						risk({ id: "gone", evidence: "proven", status: "resolved" }),
					],
				}),
			],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.deepEqual(
			portal.product.groups.map((group) => [group.evidence, group.risks.map((r) => r.id)]),
			[
				["proven", ["proven-a", "proven-b"]],
				["code-read", ["read"]],
				["weak-oracle", ["weak"]],
			],
			"proven first, then by the strength of the claim, each grade's risks by id",
		);
		assert.equal(portal.product.openRisks, 4, "a resolved risk is not an open one");
		assert.equal(portal.know.proven, true);
		assert.equal(portal.know.strongestEvidence, "proven");
	});
});

describe("testingStory: how we know", () => {
	it("counts the stale and refuted risks and names the sha the area was last tested at", () => {
		const sessions = ["run-1", "run-2", "run-3", "run-4", "run-5"];
		const report = areaOf(
			[
				note({
					id: "portal",
					title: "Portal & Editor",
					sessions,
					lastTestedSha: "deadbee",
					openRisks: [
						// Checked at run-1 with four later sessions: stale.
						risk({ id: "old", lastCheckedRun: "run-1", evidence: "code-read" }),
						risk({ id: "fresh", lastCheckedRun: "run-5", evidence: "code-read" }),
						risk({ id: "wrong", status: "resolved", evidence: "refuted" }),
					],
				}),
			],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.equal(portal.product.stale, 1, "only the risk no session re-checked is stale");
		assert.equal(portal.product.groups[0]!.risks.find((r) => r.id === "old")?.stale, true);
		assert.equal(portal.product.refuted, 1, "a resolved risk refuted by evidence is counted");
		assert.equal(portal.know.sessions, 5);
		assert.deepEqual(portal.know.lastTestedShas, ["deadbee"]);
		assert.equal(portal.know.strongestEvidence, "code-read");
		assert.equal(portal.know.proven, false, "a read is never proof");
	});

	it("reports an area with no notes as not looked at, never as tested", () => {
		const report = areaOf(
			[],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "untouched" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.equal(portal.know.notes, 0);
		assert.equal(portal.know.proven, false);
		assert.equal(portal.know.strongestEvidence, undefined);
		assert.equal(portal.know.notLookedAt.sfdpot.length, 7, "every SFDPOT dimension is dark");
		assert.equal(portal.know.notLookedAt.qualityCriteria.length, 7, "every criterion is dark");
		const text = renderTestingStory(report);
		assert.match(text, /- how we know: not looked at yet, no Vault note records this area/);
		const claims = text
			.split("\n")
			.filter((line) => !line.startsWith("- not looked at:") && !line.startsWith("- last tested at:"))
			.join("\n");
		assert.doesNotMatch(claims, /\b(tested|passing|passes|works)\b/, "no line claims a test that never ran");
	});

	it("derives the not-looked-at list from the SFDPOT dimensions and criteria no note covered", () => {
		const sfdpot = emptySfdpot();
		sfdpot.Structure = ["routes", "stores"];
		sfdpot.Time = ["timeouts"];
		const report = areaOf(
			[
				note({
					id: "portal",
					title: "Portal & Editor",
					sfdpot,
					qualityCriteria: { Capability: "editing works", Reliability: "" },
				}),
			],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.deepEqual(portal.know.notLookedAt.sfdpot, ["Function", "Data", "Interfaces", "Platform", "Operations"]);
		assert.deepEqual(
			portal.know.notLookedAt.qualityCriteria,
			["Reliability", "Usability", "Security & Privacy", "Accessibility", "Performance", "Compatibility"],
			"an empty criterion is as dark as a missing one",
		);
		assert.deepEqual(portal.testing.sfdpotCovered, ["Structure", "Time"]);
	});
});

describe("testingStory: how good the testing was", () => {
	/** A note whose own story claims a depth and records a telemetry split. */
	const claiming = (over: { depth: TestingDepth; obstacles?: string[]; sPct?: number }): ProductElementNote => {
		const base = note({
			id: "portal",
			title: "Portal & Editor",
			openRisks: [risk({ id: "read", evidence: "code-read" })],
		});
		return {
			...base,
			story: {
				...base.story,
				howIsTheTesting: {
					...base.story.howIsTheTesting,
					depth: over.depth,
					...(over.sPct === undefined ? {} : { tbs: { tPct: 100 - over.sPct, bPct: 0, sPct: over.sPct } }),
					obstacles: over.obstacles ?? [],
				},
			},
		};
	};

	it("caps a claimed depth its evidence does not earn, and records the setup drag", () => {
		const report = areaOf(
			[claiming({ depth: "deep", sPct: 40 })],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "skimmed" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.equal(portal.testing.depth, "skimmed", "a self-reported deep with no proven risk is only a skim");
		assert.deepEqual(portal.testing.claimedDepth, ["deep"]);
		assert.equal(portal.testing.setupDragPct, 40);
		assert.match(renderTestingStory(report), /setup drag 40%/);
	});

	it("marks an area with a recorded obstacle blocked, and lists the obstacle", () => {
		const report = areaOf(
			[claiming({ depth: "deep", obstacles: ["no fixture data"] })],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "skimmed" })],
			[],
		);
		const portal = byId(report, "portal-and-editor");
		assert.equal(portal.testing.depth, "blocked", "an obstacle blocks observation whatever the note claims");
		assert.deepEqual(portal.testing.obstacles, ["no fixture data"]);
		assert.match(renderTestingStory(report), /obstacles: no fixture data/);
	});

	it("earns deep fog when an open risk carries proven evidence", () => {
		const report = areaOf(
			[note({ id: "portal", title: "Portal & Editor", openRisks: [risk({ id: "r", evidence: "proven" })] })],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "deep" })],
			[],
		);
		assert.equal(byId(report, "portal-and-editor").testing.depth, "deep");
	});
});

describe("testingStory: what next and the ordering of areas", () => {
	const notes = [
		note({ id: "portal", title: "Portal & Editor", openRisks: [risk({ id: "p", evidence: "proven" })] }),
		note({ id: "public", title: "Public sites & demos", openRisks: [risk({ id: "s", evidence: "code-read" })] }),
	];
	const coverage = [
		coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "deep" }),
		coverageRow({ areaId: "public-sites-and-demos", title: "Public Sites & Demos", depth: "skimmed" }),
		coverageRow({
			areaId: "dental-funnel-and-demos",
			title: "Dental Funnel, Onboarding & Demos",
			depth: "untouched",
		}),
	];
	const moves = [
		move({ id: "wave-portal", title: "Wave the portal" }),
		move({ id: "gap:ttech:dental-funnel-and-demos", source: "gap", kind: "explore", title: "Explore dental funnel" }),
		move({ id: "wave-other", project: "jobfind", title: "Wave jobfind" }),
	];

	it("puts the top next moves of each area under it, and no other project's", () => {
		const report = areaOf(notes, coverage, moves);
		assert.deepEqual(
			byId(report, "portal-and-editor").next.map((m) => m.id),
			["wave-portal"],
		);
		assert.deepEqual(
			byId(report, "dental-funnel-and-demos").next.map((m) => m.id),
			["gap:ttech:dental-funnel-and-demos"],
		);
		assert.deepEqual(byId(report, "public-sites-and-demos").next, [], "an area with no move says nothing next");
		assert.equal(report.areas.length, 3, "the coverage's own areas are stories too");
	});

	it("orders the weakest evidence on the highest-value area first", () => {
		const report = areaOf(notes, coverage, moves);
		assert.deepEqual(
			report.areas.map((area) => area.areaId),
			["dental-funnel-and-demos", "public-sites-and-demos", "portal-and-editor"],
			"untouched, then a read, then proven: the dark important area is the most exposed",
		);
	});

	it("filters to one area and folds a raw note name onto its canonical id", () => {
		const only = testingStory({
			notes,
			coverage,
			moves,
			project: "TTech",
			area: "wave-ttech-portal-outlook-4",
		});
		assert.deepEqual(
			only.areas.map((area) => area.areaId),
			["portal-and-editor"],
		);
		assert.equal(only.project, "ttech");
	});

	it("keeps at most limit moves per area", () => {
		const many = [
			move({ id: "a", title: "Wave the portal" }),
			move({ id: "b", title: "Portal settings" }),
			move({ id: "c", title: "Portal themes" }),
		];
		const report = testingStory({
			notes,
			coverage,
			moves: many,
			project: "ttech",
			area: "portal-and-editor",
			limit: 2,
		});
		assert.equal(byId(report, "portal-and-editor").next.length, 2);
	});
});

describe("testingStory: a note the gardener has not finished", () => {
	it("tells its story from a partial note instead of throwing", () => {
		// readVault hands over whatever the gardener wrote, so a note may have no sessions or story yet.
		const partial = {
			id: "portal",
			project: "ttech",
			title: "Portal & Editor",
			openRisks: [{ risk: "x" }],
		} as unknown as ProductElementNote;
		const report = areaOf([partial], [coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor" })], []);
		const portal = byId(report, "portal-and-editor");
		assert.equal(portal.product.openRisks, 1);
		assert.equal(portal.product.stale, 0);
		assert.equal(portal.know.sessions, 0);
		assert.deepEqual(portal.know.lastTestedShas, []);
		assert.deepEqual(portal.testing.obstacles, []);
	});
});

describe("renderTestingStory", () => {
	it("prints the house style: a header, then each area's three stories and its next moves", () => {
		const report = areaOf(
			[
				note({
					id: "portal",
					title: "Portal & Editor",
					sessions: ["run-1", "run-2"],
					openRisks: [risk({ id: "p", evidence: "proven" })],
				}),
			],
			[coverageRow({ areaId: "portal-and-editor", title: "Portal & Editor", depth: "deep" })],
			[move({ id: "wave-portal", title: "Wave the portal" })],
		);
		const lines = renderTestingStory(report).split("\n");
		assert.equal(lines[0], "testing story: ttech | 1 area(s)");
		assert.equal(lines[1], "# portal-and-editor [deep] Portal & Editor");
		assert.match(lines[2]!, /^- product: 1 open risk\(s\) \(proven 1\)$/);
		assert.equal(lines[3], "proven (1):");
		assert.match(lines[4]!, /^- \[proven\] p: p risk \(\[Consistency\]\)$/);
		assert.match(lines.join("\n"), /- how we know: proven evidence, 2 session\(s\)/);
		assert.match(lines.join("\n"), /- last tested at: abc1234/);
		assert.match(lines.join("\n"), /- next: \[build\] Wave the portal \| score 4\.5$/);
	});

	it("says so when the project has no area at all", () => {
		assert.equal(
			renderTestingStory(testingStory({ notes: [], coverage: [], moves: [], project: "nope" })),
			"testing story: nope | 0 area(s)\nno areas: nothing is modelled for nope",
		);
	});
});

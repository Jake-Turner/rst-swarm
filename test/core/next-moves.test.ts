/**
 * next_moves: the ranked, explained shortlist. Pure: the ledger, the coverage view, the portfolio and
 * today's spend are all plain values, so each ranking rule is checked on its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AreaCoverage } from "../../src/core/coverage.ts";
import { NEXT_MOVE_WEIGHTS, rankNextMoves } from "../../src/core/next-moves.ts";
import type { Portfolio } from "../../src/core/portfolio.ts";
import type { ItemValue, LedgerItem } from "../../src/core/work-ledger.ts";

/** The founder's portfolio, as harness.config.json carries it. */
const PORTFOLIO: Portfolio = {
	weights: { ttech: 3, harness: 1.5 },
	defaultWeight: 0.3,
	spendShare: { ttech: 0.7, harness: 0.25, other: 0.05 },
	riskStaleSessions: 3,
	mission: {
		title: "Batch 1: first paying dental practice",
		steps: [
			{ id: "presentation", title: "Hosted audit report and live dental demo" },
			{ id: "outreach", title: "Outreach pack in the founder's voice" },
			{ id: "compliance", title: "Verified defects, PECR-safe recipients" },
			{ id: "factory", title: "Harness reliability that lets the above ship" },
		],
	},
};

function area(over: Partial<AreaCoverage> & Pick<AreaCoverage, "project" | "areaId">): AreaCoverage {
	return {
		title: over.areaId,
		depth: "untouched",
		explores: 0,
		openRisks: 0,
		obstacles: [],
		unlockedBy: [],
		pendingWork: 0,
		...over,
	};
}

function item(over: Partial<LedgerItem> & Pick<LedgerItem, "id" | "project">): LedgerItem {
	return { kind: "build", title: over.id, state: "queued", ...over };
}

const COVERAGE: AreaCoverage[] = [
	area({ project: "ttech", areaId: "portal-and-editor", title: "Portal", depth: "skimmed" }),
	area({ project: "ttech", areaId: "billing", title: "Billing", depth: "deep" }),
	area({ project: "jobfind", areaId: "ats-adapters", title: "ATS adapters", depth: "untouched" }),
];

function rank(over: Partial<Parameters<typeof rankNextMoves>[0]>) {
	return rankNextMoves({
		ledger: [],
		coverage: COVERAGE,
		portfolio: PORTFOLIO,
		spentTodayByKey: {},
		dailyCapEur: 40,
		vetoed: new Set<string>(),
		...over,
	});
}

/** The ledger moves only, in rank order: the synthetic gaps are Task 5's own test below. */
const ledgerMoves = (over: Partial<Parameters<typeof rankNextMoves>[0]>) =>
	rank({ limit: 50, ...over }).filter((move) => move.source === "ledger");

test("next moves: a held item is ranked, so its cost shows, but blocked by the hold", () => {
	const moves = ledgerMoves({
		ledger: [
			item({
				id: "held-build",
				project: "ttech",
				title: "Wave the portal",
				state: "held",
				heldBy: "founder",
				heldWhy: "slots go to exploration",
				heldAt: "2026-12-16T09:30:00.000Z",
				estCostEur: 1,
			}),
			item({
				id: "queued-explore",
				project: "ttech",
				kind: "explore",
				title: "Billing",
				state: "queued",
				estCostEur: 4,
			}),
		],
	});
	assert.deepEqual(
		moves.map((m) => [m.id, m.blockedBy]),
		[
			["queued-explore", undefined],
			["held-build", "held"],
		],
		"the held build scores higher and still sorts after the move a person may approve",
	);
});

test("next moves: a hold is named ahead of a cap, and a veto is still named a veto", () => {
	// One move per case, because a move over the day's cap blocks everything after it in the same ranking.
	const by = (over: Partial<Parameters<typeof rankNextMoves>[0]>) =>
		ledgerMoves({
			ledger: [
				item({
					id: "move",
					project: "ttech",
					title: "Wave the portal",
					state: "held",
					heldBy: "founder",
					estCostEur: 1,
				}),
			],
			...over,
		})[0]?.blockedBy;
	assert.equal(by({}), "held", "a hold blocks, and the caps do not name it instead");
	assert.equal(by({ vetoed: new Set(["move"]) }), "vetoed", "the founder's veto is named as a veto");
	const capped = ledgerMoves({
		ledger: [
			item({
				id: "capped",
				project: "ttech",
				title: "Wave the portal",
				state: "held",
				heldBy: "founder",
				estCostEur: 40,
			}),
		],
	})[0];
	assert.equal(capped?.blockedBy, "held", "a held move over its share is still held: a person, not a number");
});

test("next moves: only a recorded hold blocks a move; waiting for approval does not", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "waiting", project: "ttech", title: "Wave the portal", state: "held", estCostEur: 50 }),
			item({
				id: "held",
				project: "ttech",
				title: "Price the pack",
				state: "held",
				heldBy: "founder",
				estCostEur: 1,
			}),
		],
	});
	const by = (id: string) => moves.find((m) => m.id === id)?.blockedBy;
	assert.equal(by("waiting"), "share", "an item held by nobody's word is still ranked on its merits");
	assert.equal(by("held"), "held", "a hold someone recorded always blocks");
});

test("next moves: TTech beats JobFind at equal cost", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "jobfind-build", project: "jobfind", title: "Wire the ATS", estCostEur: 2 }),
			item({ id: "ttech-build", project: "ttech", title: "Wave the portal", estCostEur: 2 }),
		],
	});
	assert.deepEqual(
		moves.map((m) => m.id),
		["ttech-build", "jobfind-build"],
	);
	assert.equal(moves[0]!.score.weight, 3);
	assert.equal(moves[1]!.score.weight, 0.3);
	assert.ok(moves[0]!.score.total > moves[1]!.score.total);
});

test("next moves: a testability build that unlocks a skimmed TTech area beats a TTech explore of a deep area", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "explore-billing", project: "ttech", kind: "explore", title: "Billing", estCostEur: 3 }),
			item({
				id: "testability-portal",
				project: "ttech",
				kind: "build",
				title: "Add a seam to the portal",
				estCostEur: 3,
				unlocks: ["portal-and-editor"],
			}),
		],
	});
	assert.equal(moves[0]!.id, "testability-portal");
	assert.equal(moves[0]!.score.unlock, 1 + 3 * NEXT_MOVE_WEIGHTS.unlockingGap);
	assert.ok(moves[0]!.why.includes("unlocks Portal (skimmed)"));
	assert.equal(moves[1]!.score.unlock, 1);
	assert.ok(moves[0]!.score.total > moves[1]!.score.total);
});

test("next moves: a cheap fix beats an expensive feature of equal value", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "feature", project: "ttech", title: "Wave the new report", estCostEur: 4 }),
			item({ id: "fix", project: "ttech", title: "Fix the stale hero", estCostEur: 1 }),
		],
	});
	assert.equal(moves[0]!.id, "fix");
	assert.equal(moves[0]!.score.cost, 1);
	assert.equal(moves[1]!.score.cost, 4);
});

test("next moves: cost of delay and a mission step raise a move's value", () => {
	const value: ItemValue = { missionStep: "outreach", costOfDelay: "high" };
	const moves = ledgerMoves({ ledger: [item({ id: "outreach-pack", project: "ttech", value })] });
	assert.equal(moves[0]!.score.value, NEXT_MOVE_WEIGHTS.baseValue + NEXT_MOVE_WEIGHTS.missionBonus + 1);
	// A mission step the portfolio does not have is worth nothing extra.
	const stray = ledgerMoves({ ledger: [item({ id: "stray", project: "ttech", value: { missionStep: "nope" } })] });
	assert.equal(stray[0]!.score.value, NEXT_MOVE_WEIGHTS.baseValue);
});

test("next moves: a vetoed move sorts last and says why", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "best", project: "ttech", title: "Wave the portal", estCostEur: 3 }),
			item({ id: "vetoed", project: "ttech", title: "Wave the report", estCostEur: 1 }),
		],
		vetoed: new Set(["vetoed"]),
	});
	assert.equal(moves[0]!.id, "best");
	assert.equal(moves[1]!.id, "vetoed");
	assert.equal(moves[1]!.blockedBy, "vetoed");
	assert.ok(moves[1]!.score.total > moves[0]!.score.total, "the veto, not the score, is what moves it down");
});

test("next moves: a move over its project's spend share is blocked as share, and at the cap as cap", () => {
	// ttech keeps 0.7 of a €10 cap: €7. €6.5 already gone leaves €0.50.
	const share = ledgerMoves({
		ledger: [item({ id: "big", project: "ttech", title: "Wave the portal", estCostEur: 2 })],
		dailyCapEur: 10,
		spentTodayByKey: { ttech: 6.5 },
	});
	assert.equal(share[0]!.blockedBy, "share");

	// JobFind keeps 0.05 of the €10 cap, so its own share is never the reason; the cap is.
	const cap = ledgerMoves({
		ledger: [item({ id: "cheap", project: "jobfind", title: "Wire the ATS", estCostEur: 0.3 })],
		dailyCapEur: 10,
		spentTodayByKey: { ttech: 9.8 },
	});
	assert.equal(cap[0]!.blockedBy, "cap");
});

test("next moves: a gap explore is synthesised, and skipped where an explore is already queued", () => {
	const alone = rank({});
	assert.deepEqual(
		alone.map((m) => [m.source, m.id]),
		[
			["gap", "gap:ttech:portal-and-editor"],
			["gap", "gap:ttech:billing"],
			["gap", "gap:jobfind:ats-adapters"],
		],
		"the top three gaps, widest for their weight first",
	);
	assert.equal(alone[0]!.estCostEur, NEXT_MOVE_WEIGHTS.gapCostEur);

	const covered = rank({
		ledger: [item({ id: "portal-explore", project: "ttech", kind: "explore", title: "Portal", state: "queued" })],
	});
	assert.ok(!covered.some((m) => m.id === "gap:ttech:portal-and-editor"), "the queued explore takes its place");
	assert.ok(covered.some((m) => m.id === "gap:ttech:billing"));

	// A finished explore does not reserve the area: the gap still hides something.
	const finished = rank({
		ledger: [item({ id: "portal-explore", project: "ttech", kind: "explore", title: "Portal", state: "accepted" })],
	});
	assert.ok(finished.some((m) => m.id === "gap:ttech:portal-and-editor"));
});

test("next moves: only held and queued items are candidates, and the limit is honoured", () => {
	const moves = ledgerMoves({
		ledger: [
			item({ id: "running", project: "ttech", state: "running" }),
			item({ id: "accepted", project: "ttech", state: "accepted" }),
			item({ id: "held", project: "ttech", state: "held" }),
		],
	});
	assert.deepEqual(
		moves.map((m) => m.id),
		["held"],
	);
	assert.equal(rank({ limit: 2 }).length, 2);
});

test("next moves: the score is weight × value × risk × unlock / cost, rounded to two places", () => {
	// "Billing" folds to the Billing area, which is deep; the Fix bonus is what lifts the risk above 0.8.
	const [move] = ledgerMoves({ ledger: [item({ id: "fix", project: "ttech", title: "Fix billing", estCostEur: 2 })] });
	const s = move!.score;
	assert.equal(s.weight, 3);
	assert.equal(s.value, 1);
	assert.equal(s.risk, NEXT_MOVE_WEIGHTS.risk.untouched + NEXT_MOVE_WEIGHTS.fixBonus);
	assert.equal(s.unlock, 1);
	assert.equal(s.cost, 2);
	assert.equal(s.total, Math.round(((3 * 1 * 1.8 * 1) / 2) * 100) / 100);
	assert.equal(move!.why.split(" · ").at(-1), "€2");
});

test("rankNextMoves: an unlock naming a vault note id is read through the map's canonical fold", async () => {
	const { canonicalSubsystemId } = await import("../../src/core/territory-map.ts");
	const { parsePortfolio } = await import("../../src/core/portfolio.ts");
	const areaId = canonicalSubsystemId("ttech", "portal-editing-and-auth");
	assert.notEqual(areaId, "portal-editing-and-auth");
	const [move] = rankNextMoves({
		ledger: [
			{
				id: "t1",
				project: "ttech",
				kind: "build",
				title: "Testability [Portal]: seams",
				state: "queued",
				estCostEur: 1,
				unlocks: ["portal-editing-and-auth"],
			},
		],
		coverage: [
			{
				project: "ttech",
				areaId,
				title: "Portal",
				depth: "skimmed",
				explores: 1,
				openRisks: 3,
				obstacles: [],
				unlockedBy: [],
				pendingWork: 1,
			},
		],
		portfolio: parsePortfolio({
			weights: { ttech: 3 },
			defaultWeight: 0.3,
			spendShare: { ttech: 1 },
			mission: { title: "m", steps: [] },
		}),
		spentTodayByKey: {},
		dailyCapEur: 40,
		vetoed: new Set(),
	});
	assert.match(move.why, /\(skimmed\)/);
	assert.equal(move.score.unlock, 4);
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderProductElementMarkdown, riskFreshness, type VaultRisk } from "../../src/core/htsm-vault.ts";
import { DEFAULT_RISK_STALE_SESSIONS, parsePortfolio } from "../../src/core/portfolio.ts";
import { buildTerritoryGraph, knowledgeDepth } from "../../src/core/territory-map.ts";

function risk(over: Partial<VaultRisk>): VaultRisk {
	return {
		id: "r1",
		risk: "Palette resets itself",
		oracle: "[Consistency]",
		status: "open",
		evidence: "code-read",
		lastCheckedRun: "run-1",
		lastCheckedAt: "2026-12-15T10:00:00.000Z",
		firstSeen: "run-1",
		lastSeen: "run-1",
		...over,
	};
}

const SESSIONS = ["run-1", "run-2", "run-3", "run-4", "run-5"];

describe("risk freshness", () => {
	it("goes stale after N later sessions without a re-check, and fresh again once re-checked", () => {
		const r = risk({ lastCheckedRun: "run-1" });
		assert.equal(riskFreshness(r, { sessions: ["run-1", "run-2", "run-3"] }, 3), "fresh", "two later sessions");
		assert.equal(riskFreshness(r, { sessions: SESSIONS }, 3), "stale", "four later sessions");
		assert.equal(riskFreshness({ ...r, lastCheckedRun: "run-3" }, { sessions: SESSIONS }, 3), "fresh", "re-checked");
	});

	it("measures a risk no run ever checked from the note's first session", () => {
		const r = risk({ lastCheckedRun: "" });
		assert.equal(riskFreshness(r, { sessions: ["run-1", "run-2", "run-3"] }, 3), "fresh");
		assert.equal(riskFreshness(r, { sessions: SESSIONS }, 3), "stale");
	});

	it("never marks a resolved risk stale", () => {
		assert.equal(
			riskFreshness(risk({ status: "resolved", lastCheckedRun: "run-1" }), { sessions: SESSIONS }, 3),
			"fresh",
		);
	});

	it("reads N from the portfolio config, defaulting to three sessions", () => {
		assert.equal(parsePortfolio({ weights: { ttech: 1 } }).riskStaleSessions, DEFAULT_RISK_STALE_SESSIONS);
		assert.equal(DEFAULT_RISK_STALE_SESSIONS, 3);
		assert.equal(parsePortfolio({ weights: { ttech: 1 }, riskStaleSessions: 5 }).riskStaleSessions, 5);
		assert.equal(
			parsePortfolio({ weights: { ttech: 1 }, riskStaleSessions: 0 }).riskStaleSessions,
			1,
			"N of 0 clamps to 1",
		);
		assert.equal(parsePortfolio({ weights: { ttech: 1 }, riskStaleSessions: "many" }).riskStaleSessions, 3);
	});
});

describe("fog depth follows evidence, not the claim", () => {
	it("caps a self-reported deep area at skimmed when its risks are only code-read", () => {
		assert.equal(knowledgeDepth({ depth: "deep" }), "skimmed", "a bare claim is not deep");
		assert.equal(knowledgeDepth({ depth: "deep", risks: [{ status: "open", evidence: "code-read" }] }), "skimmed");
		assert.equal(
			knowledgeDepth({ depth: "deep", risks: [{ status: "open", evidence: "unknown" }] }),
			"skimmed",
			"open risks that are all unknown depth out at skimmed",
		);
	});

	it("allows deep once one risk is proven", () => {
		assert.equal(
			knowledgeDepth({
				depth: "deep",
				risks: [
					{ status: "open", evidence: "code-read" },
					{ status: "open", evidence: "proven" },
				],
			}),
			"deep",
		);
	});

	it("lets an obstacle still block, whatever the evidence", () => {
		assert.equal(
			knowledgeDepth({ depth: "deep", obstacles: ["no staging"], risks: [{ evidence: "proven" }] }),
			"blocked",
		);
	});
});

describe("territory map stale risks", () => {
	it("counts the area's stale risks on its node", () => {
		const graph = buildTerritoryGraph({
			nowMs: 0,
			notes: [
				{
					id: "colours-lane-and-photo-library",
					project: "ttech",
					title: "Colours Lane & Photo Library",
					status: "risks-open",
					sessions: SESSIONS,
					story: { howIsTheTesting: { depth: "deep" } },
					openRisks: [
						{ risk: "Palette resets itself", status: "open", evidence: "code-read", lastCheckedRun: "run-1" },
						{ risk: "Photo sync loses EXIF", status: "open", evidence: "proven", lastCheckedRun: "run-5" },
						{
							risk: "Hero photo stale after edit",
							status: "resolved",
							evidence: "code-read",
							lastCheckedRun: "run-1",
						},
					],
				},
			],
		});
		const node = graph.projects[0].nodes[0];
		assert.equal(node.staleRisks, 1, "one unchecked risk, and a resolved one never counts");
		assert.equal(node.depth, "deep", "the proven risk keeps the area deep");
	});

	it("takes N from the graph input", () => {
		const graph = buildTerritoryGraph({
			nowMs: 0,
			riskStaleSessions: 6,
			notes: [
				{
					id: "n",
					project: "ttech",
					title: "Colours Lane",
					sessions: SESSIONS,
					openRisks: [{ risk: "Palette resets itself", status: "open", lastCheckedRun: "run-1" }],
				},
			],
		});
		assert.equal(graph.projects[0].nodes[0].staleRisks, 0, "four later sessions is short of six");
	});
});

describe("stale next to the grade", () => {
	it("renders 'stale' on the markdown risk line so a reader sees the drift", () => {
		const note = {
			id: "colours-lane",
			project: "ttech",
			title: "Colours Lane",
			updatedAt: "2026-12-15T10:00:00.000Z",
			lastTestedSha: "abc1234",
			status: "risks-open" as const,
			sfdpot: {
				Structure: [],
				Function: [],
				Data: [],
				Interfaces: [],
				Platform: [],
				Operations: [],
				Time: [],
			},
			qualityCriteria: {},
			openRisks: [risk({ lastCheckedRun: "run-1" })],
			sessions: SESSIONS,
			story: {
				howIsTheProduct: { summary: "s", working: [], openRisks: [], changedThisRun: [] },
				howIsTheTesting: {
					summary: "t",
					depth: "deep",
					sfdpotCovered: [],
					sfdpotDark: [],
					hiccupsCovered: [],
					hiccupsBlindSpots: [],
					obstacles: [],
					depthEvidence: [],
				},
				howDoWeKnow: { summary: "k", provenClaims: [], unverifiedClaims: [], evidenceRefs: [], priorSessions: [] },
			},
		} as unknown as Parameters<typeof renderProductElementMarkdown>[0];
		assert.match(renderProductElementMarkdown(note), /\[open · code-read · stale\]/);
		assert.match(renderProductElementMarkdown(note, 10), /\[open · code-read\]/, "a looser N keeps it fresh");
	});
});

import assert from "node:assert/strict";
import test from "node:test";
import {
	type BillingBucket,
	daysUntilReset,
	deriveFeedbackGoals,
	formatPaceBrief,
	type PaceGoal,
	planPace,
	selectActiveBucket,
} from "../../src/core/budget-pace.ts";

const NOW = Date.parse("2026-12-13T12:00:00Z");

const VIBE_SUB: BillingBucket = {
	id: "vibe-sub",
	label: "Mistral Vibe Subscription",
	backend: "vibe",
	billing: "subscription",
	allowanceEur: 255,
	spentEur: 2.31,
	resetsOn: "2027-01-01",
	dailyCapEur: 14,
};

const MISTRAL_API: BillingBucket = {
	id: "mistral-api",
	label: "Mistral Included API",
	backend: "pi",
	billing: "metered",
	allowanceEur: 25.5,
	spentEur: 16.36,
	resetsOn: "2027-01-01",
};

const GOALS: PaceGoal[] = [
	{
		id: "ttech-dental",
		title: "10 dental practices",
		project: "ttech",
		planRef: "docs/plans/dental.md",
		scope: "Dental funnel & prospect audits",
		weight: 10,
		activities: [
			{
				id: "dental-explore",
				size: "large",
				title: "Multi-persona dental RST swarm",
				estCostEur: 2.0,
				kind: "explore",
				frame: "realization",
				sphere: "surface",
				oracles: ["FEW HICCUPPS", "WCAG 2.1 AA"],
			},
			{
				id: "dental-audit",
				size: "small",
				title: "Prospect site visual & PECR audit",
				estCostEur: 0.5,
				kind: "audit",
				frame: "realization",
				sphere: "surface",
				repeatable: true,
			},
		],
	},
	{
		id: "ttech-portal",
		title: "ADR 0089 Unified Photo Library",
		project: "ttech",
		planRef: "docs/plans/2026-12-13-adr-0089-site-photo-library.md",
		weight: 9,
		activities: [
			{
				id: "adr0089-build",
				size: "big",
				title: "ADR 0089 Slice 4a/4b build",
				estCostEur: 2.4,
				kind: "build",
				frame: "discipline",
				sphere: "subterranean",
			},
			{
				id: "portal-platform",
				size: "large",
				title: "Platform leaky-abstraction probe",
				estCostEur: 1.5,
				kind: "explore",
				frame: "intention",
				sphere: "platform",
			},
		],
	},
	{
		id: "harness",
		title: "Resource-Aware Orchestrator",
		project: "harness",
		planRef: "Downloads/Resource-aware swarm orchestrator.md",
		weight: 7,
		activities: [
			{
				id: "harness-sub",
				size: "large",
				title: "Subterranean lease & clock exploration",
				estCostEur: 1.4,
				kind: "explore",
				frame: "testability",
				sphere: "subterranean",
			},
			{
				id: "harness-slice",
				size: "large",
				title: "Resource-Aware Orchestrator Slice 3",
				estCostEur: 1.5,
				kind: "build",
				frame: "discipline",
				sphere: "subterranean",
			},
			{
				id: "harness-polish",
				size: "small",
				title: "Adapter testability polish",
				estCostEur: 0.4,
				kind: "polish",
				frame: "testability",
				sphere: "subterranean",
				repeatable: true,
			},
		],
	},
];

test("selectActiveBucket: prefers subscription credits over metered API", () => {
	const active = selectActiveBucket([MISTRAL_API, VIBE_SUB], NOW);
	assert.equal(active?.bucket.id, "vibe-sub");
	assert.equal(active?.bucket.backend, "vibe");
	assert.equal(active?.remainingEur, 252.69);
});

test("selectActiveBucket: falls back to metered API when subscription is depleted or disabled", () => {
	const emptySub = { ...VIBE_SUB, spentEur: 255 };
	const active = selectActiveBucket([emptySub, MISTRAL_API], NOW);
	assert.equal(active?.bucket.id, "mistral-api");
	assert.equal(active?.remainingEur, 9.14);
});

test("daysUntilReset: returns at least 1 even on or after reset date", () => {
	assert.equal(daysUntilReset("2027-01-01", NOW), 19);
	assert.equal(daysUntilReset("2026-12-01", NOW), 1);
});

test("planPace: tilts toward Round-Earth exploration across spheres & frames paired with iterative builds and audits", () => {
	const plan = planPace({
		buckets: [MISTRAL_API, VIBE_SUB],
		goals: GOALS,
		nowMs: NOW,
		policy: { minExploreShare: 0.35, maxBigBuilds: 1 },
	});
	assert.equal(plan.activeBucket?.bucket.id, "vibe-sub");
	assert.ok(plan.dailyBudgetEur > 0 && plan.dailyBudgetEur <= 14);
	assert.ok(plan.plannedEur <= plan.dailyBudgetEur);
	// All three Round-Earth spheres covered by exploration
	assert.ok((plan.bySphere.surface ?? 0) > 0);
	assert.ok((plan.bySphere.subterranean ?? 0) > 0);
	assert.ok((plan.bySphere.platform ?? 0) > 0);
	// Cross-project mix + big build + prospect audits
	assert.ok((plan.byProject.ttech ?? 0) > 0);
	assert.ok((plan.byProject.harness ?? 0) > 0);
	assert.ok(plan.picked.some((p) => p.activity.kind === "build" && p.activity.size === "big"));
	assert.ok(plan.picked.some((p) => p.activity.kind === "audit" && p.count >= 1));
	assert.ok(plan.exploreShare >= 0.35);

	const brief = formatPaceBrief(plan);
	assert.match(brief, /Mistral Vibe Subscription/);
	assert.match(brief, /Round-Earth:/);
	assert.match(brief, /RST Frames:/);
	assert.match(brief, /Problem \/ Example \/ Oracle/);
});

test("planPace: handles no remaining allowance cleanly", () => {
	const plan = planPace({
		buckets: [{ ...MISTRAL_API, spentEur: 30 }],
		goals: GOALS,
		nowMs: NOW,
	});
	assert.equal(plan.activeBucket, null);
	assert.equal(plan.dailyBudgetEur, 0);
	assert.equal(plan.picked.length, 0);
	assert.equal(plan.exploreShare, 0);
	assert.match(formatPaceBrief(plan), /No enabled billing bucket/);
});

test("planPace: prioritises high-impact project open Vault risks over lower-weight projects", () => {
	const ttechRisks = Array.from({ length: 10 }, (_, i) => ({
		project: "ttech",
		subsystemId: "dental-funnel",
		subsystemTitle: "Dental Funnel",
		riskId: `risk-${i + 1}`,
		risk: `High-impact customer defect ${i + 1}`,
		oracle: "Claims",
	}));
	const jobfindRisks = Array.from({ length: 4 }, (_, i) => ({
		project: "jobfind",
		subsystemId: "pipeline",
		subsystemTitle: "Pipeline",
		riskId: `jf-risk-${i + 1}`,
		risk: `Scraper defect ${i + 1}`,
		oracle: "Data",
	}));
	const feedback = deriveFeedbackGoals({
		vaultRisks: [...ttechRisks, ...jobfindRisks],
		outlookCharters: [
			{
				project: "ttech",
				runId: "r1",
				title: "Probe booking form",
				charter: "Explore booking edge cases",
				sfdpotDimension: "Interfaces",
				hiccupsLens: "Claims",
			},
			{
				project: "jobfind",
				runId: "r2",
				title: "Probe RSS feed",
				charter: "Explore RSS edge cases",
				sfdpotDimension: "Data",
				hiccupsLens: "Claims",
			},
		],
	});
	const plan = planPace({
		buckets: [VIBE_SUB],
		goals: feedback,
		nowMs: NOW,
		policy: {
			minExploreShare: 0.35,
			maxRiskFixes: 5,
			projectWeights: { ttech: 3.0, jobfind: 0.5 },
		},
	});
	const ttechRiskFixes = plan.picked.filter(
		(p) => p.project === "ttech" && p.activity.kind === "build" && p.goalId === "vault-risks-ttech",
	);
	assert.equal(ttechRiskFixes.length, 5);
	assert.ok((plan.byProject.ttech ?? 0) > (plan.byProject.jobfind ?? 0) * 3);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildRoundEarthModel,
	canonicalAreas,
	computeDisciplineMixDonut,
	deduplicateCards,
	factorFromName,
	foldToCanonicalArea,
	inferFactor,
	SFDIPOT_FACTORS,
	stripBackticks,
	stripPaths,
	summarizeHeadline,
	translatePaceValue,
} from "../../src/core/cockpit-viewmodel.ts";

const SLUGS = [
	"wave-ttech-portal-outlook-20261214",
	"Explore [Data]: Portal photo library offline",
	"Explore [Time]: publish countdown stale",
	"Portal Editing, Roles & Act-As",
	"Testability #1: no offline fixture for hero photos",
	"wave-ttech-demos-outlook-3",
	"Dental demo mobile layout",
	"Church site donate button",
	"Outreach PECR consent",
	"Billing invoice rounding",
	"Lead funnel email copy",
	"Testability #2: DynamoDB seam",
	"wave-ttech-core-outlook-9",
	"CloudFront cache headers",
	"Astro build deploy",
	"Editor colour palette",
	"Hero claim copy",
	"Public sites locale",
	"Cognito auth limiter",
	"Explore [Interfaces]: screen-reader live-region",
	"Something unclassifiable",
];

test("fold: 21+ raw ttech slugs land in exactly the 4 canonical areas", () => {
	assert.ok(SLUGS.length >= 21);
	const areas = new Set(SLUGS.map((s) => foldToCanonicalArea("ttech", s)));
	assert.deepEqual(
		[...areas].sort(),
		["Core & Platform", "Outreach & Billing", "Portal & Editor", "Public Sites & Demos"],
		"no session sprawl becomes an area",
	);
	assert.equal(foldToCanonicalArea("ttech", "wave-ttech-portal-outlook-20261214"), "Portal & Editor");
	assert.equal(foldToCanonicalArea("ttech", "Outreach PECR consent"), "Outreach & Billing");
});

test("fold: cross-project leaks are dropped and unknown projects have no areas", () => {
	assert.equal(foldToCanonicalArea("jobfind", "Portal Editing, Roles & Act-As"), null);
	assert.equal(foldToCanonicalArea("harness", "Dental demo copy"), null);
	assert.equal(foldToCanonicalArea("nope", "anything"), null);
	assert.equal(foldToCanonicalArea("jobfind", "ATS sync pipeline"), "Pipeline & UI");
	assert.equal(foldToCanonicalArea("jobfind", "Scoring rank storage"), "Scoring & Storage");
});

test("fold: every project folds into 2-4 areas with the spec'd rings", () => {
	assert.deepEqual(
		canonicalAreas("harness").map((a) => a.title),
		["MCP & ShipPort", "Sandbox & Probes", "Swarm & Decision Loop"],
	);
	assert.equal(foldToCanonicalArea("harness", "bwrap sandbox probe"), "Sandbox & Probes");
	assert.equal(foldToCanonicalArea("house", "mqtt wire contract"), "Edge & MQTT");
	assert.equal(foldToCanonicalArea("house", "lambda openapi"), "Cloud & API");
	assert.equal(foldToCanonicalArea("house", "smoke script"), "CLI & Ops");
	for (const p of ["ttech", "harness", "house", "jobfind"]) {
		const n = canonicalAreas(p).length;
		assert.ok(n >= 2 && n <= 4, `${p} has ${n} areas`);
	}
});

test("headline: boilerplate stripped, <= 90 chars, no length suffix artefacts", () => {
	assert.equal(summarizeHeadline("Explore [Data]: Hero photo is stale"), "Hero photo is stale");
	assert.equal(summarizeHeadline("[Claims] copy overpromises"), "copy overpromises");
	const long =
		"The hero photo on the dental demo site shows an archived image after publish, which confuses visitors. ".repeat(
			4,
		);
	const out = summarizeHeadline(long);
	assert.ok(out.length <= 90, `got ${out.length}`);
	assert.ok(out.endsWith("…"));
	assert.ok(!/\(\d+\)/.test(out));
	assert.equal(summarizeHeadline("Short title...(440)"), "Short title");
	const words = summarizeHeadline(
		"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau",
		40,
	);
	assert.ok(words.length <= 40);
	assert.match(words, /[a-z]…$/);
	assert.ok(
		words
			.replace("…", "")
			.split(" ")
			.every((w) => /^[a-z]+$/.test(w)),
		"only whole words survive",
	);
	const clause = summarizeHeadline(
		"The portal saves drafts quietly, but the publish step loses the hero image on slow connections",
		60,
	);
	assert.equal(clause, "The portal saves drafts quietly…");
	const sentence = summarizeHeadline(
		"Publish loses the hero image. Everything else about the editor works fine for reviewers today.",
		50,
	);
	assert.equal(sentence, "Publish loses the hero image…");
	assert.ok(summarizeHeadline("x".repeat(300)).length <= 90, "an unbroken run is hard-cut");
});

test("petals: risk > wall > clear > fog, and every area exists even when quiet", () => {
	const nodes = buildRoundEarthModel({
		project: "ttech",
		signals: [
			{ area: "Portal photos", factor: "Dat", state: "clear" },
			{ area: "Portal photos", factor: "Dat", state: "wall", label: "no offline fixture" },
			{ area: "Portal photos", factor: "Dat", state: "risk" },
			{ area: "Portal photos", factor: "Tim", state: "wall", label: "no clock seam" },
			{ area: "Portal photos", factor: "Tim", state: "clear" },
			{ area: "Portal photos", factor: "Fun", state: "clear" },
			{ area: "Portal Editing, Roles & Act-As", factor: "Str", state: "risk" },
		],
		scouts: [{ area: "wave-ttech-portal-outlook-1", scout: { worker: "vibe-1", activity: "explore", elapsedMs: 5 } }],
	});
	assert.deepEqual(nodes.map((n) => n.title).sort(), [
		"Core & Platform",
		"Outreach & Billing",
		"Portal & Editor",
		"Public Sites & Demos",
	]);
	const portal = nodes.find((n) => n.id === "portal-and-editor")!;
	assert.equal(portal.petals.Dat, "risk");
	assert.equal(portal.petals.Tim, "wall");
	assert.equal(portal.petals.Fun, "clear");
	assert.equal(portal.petals.Pla, "fog");
	assert.deepEqual(Object.keys(portal.petals), [...SFDIPOT_FACTORS]);
	assert.equal(portal.riskCount, 2, "both Portal risks count (the act-as one folds to Portal too)");
	assert.equal(portal.wallCount, 2);
	assert.deepEqual(portal.wallLabels, ["no offline fixture", "no clock seam"]);
	assert.equal(portal.ring, "surface");
	assert.equal(portal.activeScouts[0]?.worker, "vibe-1");
	const core = nodes.find((n) => n.id === "core-and-platform")!;
	assert.equal(core.ring, "subterranean");
	assert.deepEqual(Object.values(core.petals), Array(7).fill("fog"));
});

test("petals: explicit upstream->downstream links, and no model for an unknown project", () => {
	const nodes = buildRoundEarthModel({ project: "ttech", signals: [] });
	const core = nodes.find((n) => n.id === "core-and-platform")!;
	assert.deepEqual(core.connectsTo, ["portal-and-editor", "public-sites-and-demos", "outreach-and-billing"]);
	assert.deepEqual(nodes.find((n) => n.id === "portal-and-editor")!.connectsTo, []);
	assert.deepEqual(buildRoundEarthModel({ project: "zzz", signals: [] }), []);
});

test("factors: names and free text map to SFDIPOT factors", () => {
	assert.equal(factorFromName("Structure"), "Str");
	assert.equal(factorFromName("Interfaces"), "Int");
	assert.equal(factorFromName("Tim"), "Tim");
	assert.equal(factorFromName("Banana"), null);
	assert.equal(inferFactor("publish countdown is stale"), "Tim");
	assert.equal(inferFactor("hero photo missing"), "Dat");
	assert.equal(inferFactor("button does nothing"), "Int");
	assert.equal(inferFactor("totally opaque"), "Fun");
});

test("pace value: no raw paths on the card surface; plan, scope and oracles ride in details", () => {
	const scope = "Retires dental mobile/PECR risk before Batch 1 outreach. See docs/plans/2026-12-15-x.md for more.";
	const view = translatePaceValue({
		project: "ttech",
		planRef: "/home/esp/Downloads/plan.md",
		scope,
		totalEur: 4,
		activity: {
			title: "Explore [Data]: dental demo mobile layout ahead of /home/esp/Downloads/plan.md",
			kind: "explore",
			oracles: ["Product Consistency", "Claims"],
		},
	});
	for (const surface of [view.headline, view.valueLine]) {
		assert.ok(!/\/home\//.test(surface), surface);
		assert.ok(!/docs\/plans/.test(surface), surface);
	}
	assert.ok(view.valueLine.length <= 120);
	assert.match(view.valueLine, /^Retires customer risk: retires dental mobile\/PECR risk before Batch 1 outreach/);
	assert.deepEqual(view.details, {
		planRef: "/home/esp/Downloads/plan.md",
		scope,
		oracles: ["Product Consistency", "Claims"],
	});
	const bare = translatePaceValue({ project: "harness", activity: { title: "Seam for ADR 0089", kind: "build" } });
	assert.equal(bare.valueLine, "Unlocks: seam for ADR 0089");
	assert.deepEqual(bare.details, { planRef: "", scope: "", oracles: [] });
	assert.equal(stripPaths("see /home/esp/x/y.md and docs/plans/a.md now"), "see and now");
	assert.equal(stripPaths("mobile/PECR stays"), "mobile/PECR stays");
});

test("backticks: markdown code ticks never reach a display title", () => {
	assert.equal(stripBackticks("`Hero` photo missing"), "Hero photo missing");
	assert.equal(stripBackticks("```wave-house-edge```"), "wave-house-edge");
	assert.equal(stripBackticks("no ticks here"), "no ticks here");
});

test("dedupe: the same finding across runs collapses to the newest card with its seen count", () => {
	const cards = deduplicateCards([
		{
			project: "ttech",
			areaId: "portal-and-editor",
			kind: "risk",
			problem: "Try A: Publish loses the hero image.",
			ts: "2026-12-15T10:00:00Z",
		},
		{
			project: "ttech",
			areaId: "portal-and-editor",
			kind: "risk",
			problem: "Try B: publish loses the hero image",
			ts: "2026-12-15T12:00:00Z",
		},
		{
			project: "ttech",
			areaId: "portal-and-editor",
			kind: "risk",
			problem: "publish LOSES the hero image!",
			ts: "2026-12-15T09:00:00Z",
		},
		{
			project: "ttech",
			areaId: "portal-and-editor",
			kind: "risk",
			problem: "Dental demo copy overpromises",
			ts: "2026-12-15T11:00:00Z",
		},
		{
			project: "harness",
			areaId: "sandbox-and-probes",
			kind: "risk",
			problem: "Publish loses the hero image.",
			ts: "2026-12-15T13:00:00Z",
		},
	]);
	assert.equal(cards.length, 3, "same (project, area, kind, headline) collapses; other keys stay");
	const dup = cards.find((c) => c.project === "ttech" && /hero image/.test(c.problem))!;
	assert.equal(dup.seenCount, 3);
	assert.equal(dup.ts, "2026-12-15T12:00:00Z", "newest card survives");
	assert.equal(cards.find((c) => c.problem.includes("Dental"))!.seenCount, 1);
	assert.equal(cards.find((c) => c.project === "harness")!.seenCount, 1);
	assert.equal(deduplicateCards([]).length, 0);
});

test("donut: slices sum to the total, percentages to exactly 100, arcs tile the circle", () => {
	const donut = computeDisciplineMixDonut({ byKind: { explore: 6.3, build: 4.2, audit: 2.1, polish: 1.4 } });
	assert.equal(donut.totalEur, 14);
	assert.deepEqual(
		donut.slices.map((s) => [s.kind, s.pct]),
		[
			["explore", 45],
			["build", 30],
			["audit", 15],
			["polish", 10],
		],
	);
	assert.deepEqual(
		donut.slices.map((s) => s.color),
		["#4f46e5", "#059669", "#d97706", "#e11d48"],
	);
	const lengths = donut.slices.map((s) => Number(s.dashArray.split(" ")[0]));
	assert.ok(Math.abs(lengths.reduce((a, b) => a + b, 0) - donut.circumference) < 0.01);
	assert.equal(donut.slices[0]!.dashOffset, 0);
	assert.ok(Math.abs(donut.slices[1]!.dashOffset + lengths[0]!) < 0.01);

	const thirds = computeDisciplineMixDonut({ byKind: { explore: 1, build: 1, audit: 1 } });
	assert.equal(
		thirds.slices.reduce((a, s) => a + s.pct, 0),
		100,
		"largest remainder keeps the total at 100",
	);

	const empty = computeDisciplineMixDonut({ byKind: {} });
	assert.equal(empty.totalEur, 0);
	assert.ok(empty.slices.every((s) => s.pct === 0 && s.eur === 0));
	assert.deepEqual(
		computeDisciplineMixDonut({ byKind: { explore: 6.3 } }),
		computeDisciplineMixDonut({ byKind: { explore: 6.3 } }),
		"deterministic",
	);
});

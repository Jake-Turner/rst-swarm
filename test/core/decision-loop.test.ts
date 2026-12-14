import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildTerritoryGraph,
	canonicalSubsystem,
	type DecisionRecord,
	formatCalibrationsBlock,
	isKnotAwake,
	type OracleCalibration,
	DEFAULT_SUBSYSTEM,
} from "../../src/core/decision-loop.ts";

const record = (over: Partial<DecisionRecord>): DecisionRecord => ({
	id: "d1",
	project: "ttech",
	subsystem: "Portal & Editor",
	frame: "realization",
	epistemic: "corroborated",
	act: "knot",
	title: "Save drops photos over 8 MB",
	ts: "2026-12-13T10:00:00.000Z",
	...over,
});

describe("canonicalSubsystem", () => {
	it("keeps a canonical area as written and folds per-run wave sprawl into it", () => {
		assert.equal(canonicalSubsystem("ttech", "Portal & Editor"), "Portal & Editor");
		assert.equal(canonicalSubsystem("ttech", "wave-ttech-outlook-dental"), "Outreach & Billing");
		assert.equal(canonicalSubsystem("ttech", "portal-editing-and-auth"), "Portal & Editor");
		assert.equal(canonicalSubsystem("ttech", "colours-lane-and-photo-library"), "Portal & Editor");
	});

	it("folds the real spec names into the three ttech areas", () => {
		assert.equal(canonicalSubsystem("ttech", "ttech-portal"), "Portal & Editor");
		assert.equal(canonicalSubsystem("ttech", "dental-funnel-and-demos"), "Outreach & Billing");
		assert.equal(canonicalSubsystem("ttech", "ark-cutover-and-tenants"), "Public Sites & Demos");
		assert.equal(canonicalSubsystem("ttech", "prospect-site-audits"), "Outreach & Billing");
	});

	it("folds harness and jobfind into their canonical areas", () => {
		assert.equal(canonicalSubsystem("harness", "harness-orchestrator-and-sandbox"), "Sandbox & Probes");
		assert.equal(canonicalSubsystem("harness", "wave-harness-bwrap-leaks"), "Sandbox & Probes");
		assert.equal(canonicalSubsystem("harness", "debrief-pace-waves"), "Pace & Vault");
		assert.equal(canonicalSubsystem("harness", "ship-lane-runway"), "ShipPort");
		assert.equal(canonicalSubsystem("jobfind", "jobfind-pipeline-and-scoring"), "Pipeline & UI");
	});

	it("is case-insensitive on the project and never invents an area for an unknown project", () => {
		assert.equal(canonicalSubsystem("TTech", "Portal & Editor"), "Portal & Editor");
		assert.equal(canonicalSubsystem("unknown-repo", "Portal & Editor"), DEFAULT_SUBSYSTEM);
		assert.equal(canonicalSubsystem("ttech", "something nobody modelled"), "something");
	});

	it("is stable: folding an area again returns the same area", () => {
		for (const area of ["Portal & Editor", "Public Sites & Demos", "Outreach & Billing"]) {
			assert.equal(canonicalSubsystem("ttech", canonicalSubsystem("ttech", area)), area);
		}
	});
});

describe("isKnotAwake", () => {
	const knotted = record({ wakeTrigger: { paths: ["src/portal/Editor.ts"] } });

	it("wakes on a changed path that touches, is inside, or sits under one of the trigger paths", () => {
		assert.equal(isKnotAwake(knotted, ["src/portal/Editor.ts"]), true);
		assert.equal(isKnotAwake(knotted, ["src/portal/Editor.ts", "README.md"]), true);
		assert.equal(isKnotAwake(knotted, ["src/portal/Editor.tsx"]), true);
	});

	it("wakes on a directory trigger for a file under it, whichever root the diff uses", () => {
		const dir = record({ wakeTrigger: { paths: ["src/core"] } });
		assert.equal(isKnotAwake(dir, ["src/core/board.ts"]), true);
		assert.equal(isKnotAwake(dir, ["core/board.ts"]), true);
	});

	it("wakes on a trigger written as a subsystem id", () => {
		const id = record({ wakeTrigger: { paths: ["portal-editor"] } });
		assert.equal(isKnotAwake(id, ["src/ttech/portal/Editor.tsx"]), true);
	});

	it("stays asleep when the diff does not touch the trigger", () => {
		assert.equal(isKnotAwake(knotted, ["src/billing/Stripe.ts"]), false);
		assert.equal(isKnotAwake(knotted, []), false);
	});

	it("wakes on the active milestone, case-insensitively, and only for that milestone", () => {
		const onBatch = record({ wakeTrigger: { milestone: "Outreach Batch 2" } });
		assert.equal(isKnotAwake(onBatch, [], "outreach batch 2"), true);
		assert.equal(isKnotAwake(onBatch, [], "Outreach Batch 3"), false);
		assert.equal(isKnotAwake(onBatch, [], undefined), false);
	});

	it("never wakes an acted or refuted finding, nor a knot without a trigger", () => {
		assert.equal(isKnotAwake({ ...knotted, act: "act" }, ["src/portal/Editor.ts"]), false);
		assert.equal(isKnotAwake({ ...knotted, act: "refute" }, ["src/portal/Editor.ts"]), false);
		assert.equal(isKnotAwake(record({ wakeTrigger: undefined }), ["src/portal/Editor.ts"]), false);
	});
});

describe("buildTerritoryGraph", () => {
	const calibrations: OracleCalibration[] = [
		{
			project: "ttech",
			subsystem: "portal-editing-and-auth",
			frame: "intention",
			note: "Not a bug: ADR 0091 allows the second click to close the dock.",
			oracle: "[Statutes] ADR 0091",
			ts: "2026-12-13T09:00:00.000Z",
		},
		{
			project: "ttech",
			subsystem: "Portal & Editor",
			frame: "discipline",
			note: "Superseded: the dock now remembers the open tab.",
			ts: "2026-12-12T09:00:00.000Z",
			active: false,
		},
	];

	const decisions: DecisionRecord[] = [
		record({ id: "d1", frame: "realization", act: "act", subsystem: "wave-ttech-outlook-ark" }),
		record({
			id: "d2",
			frame: "intention",
			act: "knot",
			subsystem: "portal-editing-and-auth",
			wakeTrigger: { paths: ["src/portal"] },
			ts: "2026-12-13T11:00:00.000Z",
		}),
		record({ id: "d3", frame: "intention", act: "refute", subsystem: "portal-editing-and-auth" }),
	];

	it("builds Project → canonical subsystems with depth, beacons, knots, calibrations and scouts", () => {
		const graph = buildTerritoryGraph({
			projects: ["ttech"],
			notes: [
				// per-run notes of the same real area, one of them a testability wall
				{ project: "ttech", id: "portal-editing-and-auth", status: "healthy", sessions: ["r1"] },
				{ project: "ttech", id: "colours-lane-and-photo-library", status: "blocked", sessions: ["r2"] },
				{ project: "ttech", id: "dental-funnel-and-demos", status: "risks-open", sessions: ["r3"] },
			],
			decisions,
			calibrations,
			scouts: [
				{
					id: "w1",
					activityId: "portal-platform",
					title: "Platform leaky-abstraction probe",
					kind: "explore",
					subsystem: "portal-editing-and-auth",
				},
			],
			runway: [{ branch: "loop/adr-0091", sha: "abc1234", title: "ADR 0091 slice 1", subsystem: "Portal & Editor" }],
		});

		const ttech = graph.projects.find((p) => p.project === "ttech");
		assert.ok(ttech, "ttech is on the map");
		const ids = ttech.subsystems.map((s) => s.id);
		assert.deepEqual(ids, ["Portal & Editor", "Public Sites & Demos", "Outreach & Billing"]);

		const portal = ttech.subsystems[0]!;
		// the blocked per-run note is a wall: the weaker depth wins over "healthy"
		assert.equal(portal.depth, "blocked");
		assert.deepEqual(
			portal.frameBeacons,
			[
				{ frame: "intention", count: 1 },
				{ frame: "realization", count: 0 },
			].filter((b) => b.count > 0),
		);
		assert.deepEqual(
			portal.knots.map((k) => k.id),
			["d2"],
		);
		// a superseded calibration is not a shield
		assert.deepEqual(
			portal.calibrations.map((c) => c.note),
			["Not a bug: ADR 0091 allows the second click to close the dock."],
		);
		assert.deepEqual(
			portal.scouts.map((s) => s.id),
			["w1"],
		);

		const publicSite = ttech.subsystems[1]!;
		assert.deepEqual(publicSite.frameBeacons, [{ frame: "realization", count: 1 }]);
		assert.equal(publicSite.depth, "untouched");
		assert.equal(ttech.subsystems[2]!.depth, "skimmed");

		assert.deepEqual(graph.runway, [
			{ branch: "loop/adr-0091", sha: "abc1234", title: "ADR 0091 slice 1", subsystem: "Portal & Editor" },
		]);
	});

	it("lists a project with its canonical areas even before anything is known about it", () => {
		const graph = buildTerritoryGraph({ projects: ["harness", "jobfind"] });
		assert.deepEqual(
			graph.projects.map((p) => [p.project, p.subsystems.map((s) => s.id)]),
			[
				["harness", ["Sandbox & Probes", "Pace & Vault", "ShipPort"]],
				["jobfind", ["Pipeline & UI"]],
			],
		);
		for (const project of graph.projects) {
			for (const subsystem of project.subsystems) {
				assert.equal(subsystem.depth, "untouched");
				assert.deepEqual(subsystem.frameBeacons, []);
			}
		}
	});

	it("is deterministic: the same inputs in any order draw the same map", () => {
		const input = {
			projects: ["ttech"],
			notes: decisions.map((d) => ({ project: d.project, id: d.subsystem, status: "healthy" })),
			decisions,
			calibrations,
		};
		const a = buildTerritoryGraph(input);
		const b = buildTerritoryGraph({
			...input,
			decisions: [...decisions].reverse(),
			notes: [...input.notes].reverse(),
			calibrations: [...calibrations].reverse(),
		});
		assert.deepEqual(a, b);
	});

	it("tolerates notes of an unknown shape instead of throwing", () => {
		const graph = buildTerritoryGraph({ projects: ["ttech"], notes: [null, 42, { id: "portal" }, "x"] });
		assert.equal(graph.projects[0]!.subsystems.length, 3);
	});
});

describe("formatCalibrationsBlock", () => {
	const calibration = (over: Partial<OracleCalibration>): OracleCalibration => ({
		project: "ttech",
		subsystem: "Portal & Editor",
		frame: "intention",
		note: "Not a bug: ADR 0091 allows Y.",
		ts: "2026-12-13T09:00:00.000Z",
		...over,
	});

	it("is empty when there is nothing calibrated, so prompts can append it blindly", () => {
		assert.equal(formatCalibrationsBlock([]), "");
		assert.equal(formatCalibrationsBlock([calibration({ active: false })]), "");
		assert.equal(formatCalibrationsBlock([calibration({ note: "   " })]), "");
	});

	it("formats one line per active calibration with frame, ground and oracle", () => {
		const block = formatCalibrationsBlock([calibration({ oracle: "[Statutes] ADR 0091" })]);
		assert.match(block, /CALIBRATED ORACLES/);
		assert.match(
			block,
			/- \[intention\] ttech\/Portal & Editor: Not a bug: ADR 0091 allows Y\. — apply oracle: \[Statutes\] ADR 0091/,
		);
		assert.equal(block.split("\n").length, 2);
	});

	it("keeps notes on one line and filters to the asked-for subsystem", () => {
		const block = formatCalibrationsBlock(
			[
				calibration({ note: "Not a bug:\n  the dock may\n\tclose" }),
				calibration({ subsystem: "dental-funnel-and-demos", note: "Not a bug: PECR allows this." }),
			],
			{ project: "ttech", subsystem: "portal-editing-and-auth" },
		);
		assert.match(block, /Not a bug: the dock may close/);
		assert.doesNotMatch(block, /PECR/);
	});

	it("keeps the newest calibrations only, so a long history cannot crowd out the charter", () => {
		const many = Array.from({ length: 20 }, (_, i) =>
			calibration({ note: `Not a bug: case ${i}`, ts: `2026-12-13T09:${String(i).padStart(2, "0")}:00.000Z` }),
		);
		const block = formatCalibrationsBlock(many);
		assert.doesNotMatch(block, /case 0\b/);
		assert.match(block, /case 19/);
	});
});

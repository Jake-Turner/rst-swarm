import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildGardenPrompt,
	clampEvidenceGrade,
	parseGardenResponse,
	renderProductElementMarkdown,
	type ProductElementNote,
} from "../../src/core/htsm-vault.ts";
import { computeSessionTelemetry, parseDebriefResponse, type DebriefReport } from "../../src/core/rst-debrief.ts";

const telemetry = computeSessionTelemetry({ wallMs: 60_000, ms: { T: 40000, B: 15000, S: 5000 } });

function debriefWith(verdicts: string[], sessionId = "run-1"): DebriefReport {
	return parseDebriefResponse(
		JSON.stringify({
			past: "Probed the colour lane.",
			challengedFindings: verdicts.map((verdict, i) => ({
				finding: `finding-${i}`,
				verdict,
				challenge: "Reviewed.",
			})),
		}),
		{ sessionId, tester: "tester", telemetry },
	);
}

function note(risks: Record<string, unknown>[]): ProductElementNote {
	return parseGardenResponse(JSON.stringify({ status: "risks-open", openRisks: risks }), {
		project: "ttech",
		subsystemId: "colours-lane-and-photo-library",
		subsystemTitle: "Colours Lane & Photo Library (ADR 0089)",
		runId: "run-0",
	});
}

function risk(id: string, evidence?: string): Record<string, unknown> {
	return {
		id,
		risk: `${id} risk`,
		oracle: "[Consistency]",
		status: "open",
		...(evidence ? { evidence } : {}),
	};
}

describe("vault evidence grades", () => {
	it("defaults a missing or unknown debrief verdict to code-read-only", () => {
		const report = parseDebriefResponse(
			JSON.stringify({
				challengedFindings: [{ finding: "no verdict" }, { finding: "odd verdict", verdict: "definitely-true" }],
			}),
			{ sessionId: "run-1", tester: "tester", telemetry },
		);
		assert.deepEqual(
			report.challengedFindings.map((f) => f.verdict),
			["code-read-only", "code-read-only"],
		);
	});

	it("clamps an LLM-claimed 'proven' risk to 'code-read' when no debrief finding is proven", () => {
		const existing = note([]);
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("palette-reset", "proven")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane & Photo Library (ADR 0089)",
			runId: "run-2",
			sha: "abc1234",
			nowIso: "2026-12-15T10:00:00.000Z",
			existing,
			debriefs: [debriefWith(["code-read-only", "weak-oracle"], "run-2")],
		});
		const r = after.openRisks.find((x) => x.id === "palette-reset");
		assert.equal(r?.evidence, "code-read");
		assert.equal(r?.lastCheckedRun, "run-2");
		assert.equal(r?.lastCheckedAt, "2026-12-15T10:00:00.000Z");
	});

	it("keeps 'proven' when the run's debrief contains a proven finding", () => {
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("consent", "proven")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-3",
			debriefs: [debriefWith(["code-read-only", "proven"], "run-3")],
		});
		assert.equal(after.openRisks.find((x) => x.id === "consent")?.evidence, "proven");
	});

	it("caps every risk at 'code-read' on a run with no debrief", () => {
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("a", "proven"), risk("b", "unknown")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-4",
		});
		assert.deepEqual(
			after.openRisks.map((x) => x.evidence),
			["code-read", "code-read"],
		);
		assert.equal(after.openRisks.find((x) => x.id === "a")?.lastCheckedRun, "run-4");
	});

	it("treats an invalid or missing evidence value as 'unknown'", () => {
		const existing = note([]);
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("a", "verified-ish"), risk("b")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-5",
			existing,
			debriefs: [debriefWith(["proven"], "run-5")],
		});
		assert.deepEqual(
			after.openRisks.map((x) => x.evidence),
			["unknown", "unknown"],
		);
	});

	it("'refuted' forces the risk resolved", () => {
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("ghost", "refuted")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-6",
			debriefs: [debriefWith(["proven"], "run-6")],
		});
		const r = after.openRisks.find((x) => x.id === "ghost");
		assert.equal(r?.status, "resolved");
		assert.equal(r?.evidence, "refuted");
	});

	it("an unmentioned risk keeps its previous evidence and lastChecked fields", () => {
		const existing = note([risk("old", "weak-oracle")]);
		const before = existing.openRisks.find((x) => x.id === "old");
		assert.ok(before);
		const after = parseGardenResponse(JSON.stringify({ openRisks: [risk("fresh", "code-read")] }), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-7",
			existing,
			debriefs: [debriefWith(["proven"], "run-7")],
		});
		assert.deepEqual(
			after.openRisks.find((x) => x.id === "old"),
			before,
		);
	});

	it("loads a note written before evidence grading with evidence 'unknown'", () => {
		const legacy = JSON.parse(
			JSON.stringify({
				id: "colours-lane-and-photo-library",
				project: "ttech",
				title: "Colours Lane",
				updatedAt: "2026-12-13T16-10-46.000Z",
				lastTestedSha: "5461c67b",
				status: "risks-open",
				sfdpot: {},
				qualityCriteria: {},
				openRisks: [
					{
						id: "palette-reset",
						risk: "Palette self-reset only code-read",
						oracle: "[Consistency]",
						status: "open",
						firstSeen: "run-0",
						lastSeen: "run-0",
					},
				],
				sessions: ["run-0"],
				story: { howIsTheProduct: { summary: "s", working: [], openRisks: [], changedThisRun: [] } },
			}),
		) as ProductElementNote;
		const after = parseGardenResponse(JSON.stringify({}), {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-8",
			existing: legacy,
		});
		const r = after.openRisks.find((x) => x.id === "palette-reset");
		assert.equal(r?.evidence, "unknown");
		assert.equal(r?.lastCheckedRun, "");
	});

	it("clampEvidenceGrade needs a debrief before anything is proven", () => {
		assert.equal(clampEvidenceGrade("proven", []), "code-read");
		assert.equal(clampEvidenceGrade("proven", [debriefWith(["proven"])]), "proven");
		assert.equal(clampEvidenceGrade("code-read", []), "code-read");
	});

	it("renders the grade on the markdown risk line", () => {
		const n = parseGardenResponse(
			JSON.stringify({ openRisks: [risk("palette-reset", "code-read"), risk("ghost", "refuted")] }),
			{
				project: "ttech",
				subsystemId: "colours-lane-and-photo-library",
				subsystemTitle: "Colours Lane",
				runId: "run-10",
				debriefs: [debriefWith(["proven"], "run-10")],
			},
		);
		const md = renderProductElementMarkdown(n);
		assert.match(md, /- \*\*\[open · code-read\] \`palette-reset\`:\*\*/);
		assert.match(md, /\[resolved · refuted\]/);
	});

	it("asks the gardener for an evidence grade and passes the run's debrief verdicts", () => {
		const prompt = buildGardenPrompt({
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane",
			runId: "run-9",
			runKind: "explore",
			debriefs: [debriefWith(["proven"], "run-9")],
		});
		assert.match(prompt, /"evidence": "proven\|code-read\|weak-oracle\|refuted\|unknown"/);
		assert.match(prompt, /DEBRIEF VERDICTS/);
		assert.match(prompt, /"verdict": "proven"/);
	});
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildGardenPrompt,
	inferSubsystem,
	parseGardenResponse,
	renderProductElementMarkdown,
	renderVaultIndexMarkdown,
} from "../../src/core/htsm-vault.ts";

describe("htsm-vault core", () => {
	it("maps specs and titles to canonical subsystem slugs", () => {
		assert.equal(inferSubsystem({ spec: "wave-ttech-adr0089-slice4b" }).id, "colours-lane-and-photo-library");
		assert.equal(inferSubsystem({ spec: "p0-dental-onboard-ark-fixes" }).id, "dental-funnel-and-demos");
		assert.equal(inferSubsystem({ spec: "ark-cutover-journeys" }).id, "ark-cutover-and-tenants");
		assert.equal(
			inferSubsystem({ spec: "jobfind-platform-leaks", project: "jobfind" }).id,
			"jobfind-pipeline-and-scoring",
		);
	});

	it("gardens an existing note: preserves history, merges SFDPOT facts, and resolves fixed risks", () => {
		const firstRaw = JSON.stringify({
			status: "risks-open",
			sfdpot: {
				Structure: ["DesignDock + ColoursLane islands"],
				Function: ["Extracts 3-colour palette from photo"],
				Data: ["Palette stored on choice.palette"],
				Interfaces: ["Client-side only; no upload on extract"],
				Platform: [],
				Operations: [],
				Time: [],
			},
			qualityCriteria: { Capability: "Token resolution works; decision layer leaks colourSet." },
			openRisks: [
				{
					id: "colourset-leak",
					risk: "certify still reads colourSet",
					oracle: "[Consistency] D1 vs D7",
					status: "open",
				},
				{
					id: "missing-consent",
					risk: "No UK GDPR consent tick on upload",
					oracle: "[Statutes] Art 5(2)",
					status: "open",
				},
			],
			story: {
				howIsTheProduct: {
					summary: "Tokens work, decision layer leaks.",
					working: ["resolveDesignTheme honours palette"],
					openRisks: ["certify still reads colourSet"],
					changedThisRun: ["Found 4 colourSet reader leaks"],
				},
				howIsTheTesting: {
					summary: "Strong core probes, no server persistence test.",
					depth: "moderate",
					sfdpotCovered: ["Structure", "Function", "Data"],
					obstacles: ["Portal API stub swallows writes"],
				},
				howDoWeKnow: {
					summary: "Backed by 384-colourSet Vitest probe.",
					provenClaims: ["False dark-canvas violation reproduced"],
					unverifiedClaims: ["Server publish body not observed"],
				},
			},
		});

		const note1 = parseGardenResponse(firstRaw, {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane & Photo Library (ADR 0089)",
			runId: "2026-12-13T16-10-46-explore",
			sha: "5461c67b",
			evidenceRefs: ["sheet.md"],
		});

		assert.equal(note1.openRisks.length, 2);
		assert.equal(note1.sessions.length, 1);
		assert.ok(note1.story.howIsTheTesting.sfdpotDark.includes("Time"));

		// Second run resolves missing-consent and adds a Platform fact
		const secondRaw = [
			"```json",
			JSON.stringify({
				status: "risks-open",
				sfdpot: { Platform: ["Playwright verified in headless Chromium"] },
				openRisks: [
					{
						id: "missing-consent",
						risk: "No UK GDPR consent tick on upload",
						oracle: "[Statutes] Art 5(2)",
						status: "resolved",
					},
				],
				story: {
					howIsTheProduct: {
						summary: "Consent tick shipped; colourSet leak still open.",
						working: ["Consent tick enforced on upload"],
						openRisks: ["certify still reads colourSet"],
						changedThisRun: ["Slice 4a added consent tick"],
					},
					howIsTheTesting: {
						summary: "Verified with 1,993 tests and 4 screenshots.",
						depth: "deep",
						sfdpotCovered: ["Function", "Platform", "Interfaces"],
						obstacles: [],
					},
					howDoWeKnow: {
						summary: "Unit, component, and Playwright visual checks.",
						provenClaims: ["Upload blocked without consent tick"],
						unverifiedClaims: [],
					},
				},
			}),
			"```",
		].join("\n");

		const note2 = parseGardenResponse(secondRaw, {
			project: "ttech",
			subsystemId: "colours-lane-and-photo-library",
			subsystemTitle: "Colours Lane & Photo Library (ADR 0089)",
			runId: "2026-12-13T16-25-57-build",
			sha: "97c1edf5",
			existing: note1,
		});

		assert.equal(note2.sessions.length, 2);
		assert.deepEqual(note2.story.howDoWeKnow.priorSessions, ["2026-12-13T16-10-46-explore"]);
		assert.equal(note2.sfdpot.Structure.length, 1); // preserved from note1!
		assert.equal(note2.sfdpot.Platform.length, 1); // added in note2!
		const consentRisk = note2.openRisks.find((r) => r.id === "missing-consent");
		assert.equal(consentRisk?.status, "resolved");
		assert.equal(consentRisk?.firstSeen, "2026-12-13T16-10-46-explore");
		assert.equal(consentRisk?.lastSeen, "2026-12-13T16-25-57-build");

		const md = renderProductElementMarkdown(note2);
		assert.match(md, /### 1\. How's the product\?/);
		assert.match(md, /### 2\. How's the testing\?/);
		assert.match(md, /### 3\. How do we know\?/);
		assert.match(md, /## HTSM Product Elements \(SFDPOT\)/);
		assert.match(md, /\[\[sessions\/2026-12-13T16-10-46-explore\|2026-12-13T16-10-46-explore\]\]/);

		const idx = renderVaultIndexMarkdown("ttech", [note2]);
		assert.match(idx, /HTSM Living Testing Vault — ttech/);
		assert.match(idx, /colours-lane-and-photo-library/);
	});

	it("includes existing vault context in garden prompt", () => {
		const prompt = buildGardenPrompt({
			project: "ttech",
			subsystemId: "dental-funnel-and-demos",
			subsystemTitle: "Dental Funnel",
			runId: "run-1",
			runKind: "explore",
			sheetMd: "Problem: /terms quotes £99 instead of £349.",
		});
		assert.match(prompt, /How's the product\?/);
		assert.match(prompt, /How's the testing\?/);
		assert.match(prompt, /How do we know\?/);
		assert.match(prompt, /\/terms quotes £99/);
	});
});

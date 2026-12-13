import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildDebriefPrompt,
	computeSessionTelemetry,
	parseDebriefResponse,
	renderDebriefMarkdown,
} from "../../src/core/rst-debrief.ts";

describe("rst-debrief core", () => {
	it("computes SBTM T/B/S percentages and flags setup drag, slow commands, and silence", () => {
		const t = computeSessionTelemetry({
			wallMs: 600_000,
			ms: { T: 240_000, B: 60_000, S: 270_000, unaccounted: 30_000 },
			tools: {
				bash: { n: 10, errors: 4, maxMs: 95_000 },
				write: { n: 2 },
				read: { n: 5 },
				rst_finding: { n: 3 },
				rst_not_covered: { n: 0 },
			},
		});
		assert.equal(t.tPct, 40);
		assert.equal(t.bPct, 10);
		assert.equal(t.sPct, 45);
		assert.equal(t.maxBashSec, 95);
		assert.ok(t.warnings.some((w) => w.includes("Setup drag")));
		assert.ok(t.warnings.some((w) => w.includes("High command error rate")));
		assert.ok(t.warnings.some((w) => w.includes("Slow probe/command")));
		assert.ok(t.warnings.some((w) => w.includes("Silence on coverage gaps")));
	});

	it("flags reading-only sessions with zero bash experiments", () => {
		const t = computeSessionTelemetry({
			wallMs: 60_000,
			ms: { T: 50_000, B: 0, S: 10_000 },
			tools: { read: { n: 8 }, rst_not_covered: { n: 2 } },
		});
		assert.ok(t.warnings.some((w) => w.includes("Reading-only session")));
	});

	it("builds a PROOF + coaching debrief prompt including blind spots and sheet content", () => {
		const telemetry = computeSessionTelemetry({ wallMs: 120_000, ms: { T: 100_000, B: 10_000, S: 10_000 } });
		const prompt = buildDebriefPrompt({
			sessionId: "2026-12-13-explore",
			tester: "tester-portal",
			charter: "Explore ADR 0089 Colours lane",
			sheetMd: "## Charter\nExplore Colours lane\nProblem: Dark hex bypassed repair.",
			telemetry,
			hiccups: {
				counts: { Claims: 1, Time: 0 },
				covered: ["Claims"],
				blindSpots: ["History", "World", "Statutes"],
				totalFindings: 1,
			},
		});
		assert.match(prompt, /PROOF Debrief & Coaching/);
		assert.match(prompt, /What did you learn\?/i);
		assert.match(prompt, /History, World, Statutes/);
		assert.match(prompt, /Dark hex bypassed repair/);
	});

	it("parses fenced JSON debrief output and renders coaching markdown", () => {
		const telemetry = computeSessionTelemetry({
			wallMs: 300_000,
			ms: { T: 210_000, B: 60_000, S: 30_000 },
			tools: {
				bash: { n: 12, errors: 1, maxMs: 15_000 },
				write: { n: 3 },
				rst_finding: { n: 2 },
				rst_not_covered: { n: 1 },
			},
		});
		const raw = [
			"Here is the debrief:",
			"```json",
			JSON.stringify({
				past: "Tester probed Colours lane and found 2 defects.",
				challengedFindings: [
					{ finding: "Dark hex bypass", verdict: "proven", challenge: "Triggered via unit probe; solid." },
					{
						finding: "Decoded img leak",
						verdict: "code-read-only",
						challenge: "Only inspected source; no memory/DOM proof.",
					},
				],
				obstacles: [
					{
						obstacle: "No stubbed portal preview server",
						kind: "testability",
						impact: "Spent 4 minutes writing custom stub.",
					},
				],
				toolRequests: [
					{
						tool: "npm run preview:portal-stub",
						why: "Eliminates per-session Playwright stubbing",
						payoff: "Unlocks deeper interactive visual probes",
					},
				],
				lessonsLearned: ["colourSet still overrides palette certification when a legacy deep theme is stored."],
				outlook: [
					{
						title: "Time & DST rollover on hours",
						sfdpotDimension: "Time",
						hiccupsLens: "World",
						charter: "Explore opening hours across UK BST/GMT transitions",
					},
				],
				coachingNote: "Great probe discipline. Next time push for live proof on memory claims.",
			}),
			"```",
		].join("\n");

		const parsed = parseDebriefResponse(raw, { sessionId: "run-1", tester: "tester-portal", telemetry });
		assert.equal(parsed.challengedFindings.length, 2);
		assert.equal(parsed.challengedFindings[1]?.verdict, "code-read-only");
		assert.equal(parsed.toolRequests[0]?.tool, "npm run preview:portal-stub");
		assert.equal(parsed.lessonsLearned.length, 1);

		const md = renderDebriefMarkdown(parsed);
		assert.match(md, /## What Did We Learn\?/);
		assert.match(md, /## Tools & Helpers That Would Have Helped/);
		assert.match(md, /npm run preview:portal-stub/);
		assert.match(md, /\[Time · World\]/);
	});
});

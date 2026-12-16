/**
 * The Testing Story panel (cs15) on the Command Center: /api/testing-story serves the rows the page
 * draws, and the page carries a Testing Story panel the tabs render into. The rows are the cs14
 * core report for the same Vault notes, the coverage and the ranked moves — one model, two
 * renderings — so the panel's status line and next move are checked against core/testing-story.ts
 * itself, not against a copy of its wording.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { areaCoverage } from "../../src/core/coverage.ts";
import type { ProductElementNote } from "../../src/core/htsm-vault.ts";
import { renderTestingStory, testingStory } from "../../src/core/testing-story.ts";
import { buildTerritoryGraph } from "../../src/core/territory-map.ts";
import { readWorkLedger } from "../../src/adapters/engine/read-work-ledger.ts";
import { readTestingStory, startUi } from "../../src/swarms/ui.ts";

const RUN = "2026-12-15T19-00-00-explore-portal";

/** A Vault note for one ttech area, with the fields the story reads. */
function note(over: Record<string, unknown>): Record<string, unknown> {
	return {
		project: "ttech",
		updatedAt: "2026-12-15T19:00:00.000Z",
		lastTestedSha: "abc1234",
		status: "risks-open",
		sfdpot: { Structure: ["editor"], Function: [], Data: [], Interfaces: [], Platform: [], Operations: [], Time: [] },
		qualityCriteria: {},
		openRisks: [],
		sessions: [RUN],
		story: {
			howIsTheProduct: { summary: "", working: [], openRisks: [], changedThisRun: [] },
			howIsTheTesting: {
				summary: "",
				depth: "moderate",
				sfdpotCovered: ["Structure"],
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

/** A runs dir with no runs and a vault/ beside it holding two ttech notes in different health. */
function fixture(): { root: string; vaultDir: string } {
	const root = mkdtempSync(join(tmpdir(), "ui-testing-story-"));
	const vaultDir = join(root, "vault");
	const elements = join(vaultDir, "ttech", "product-elements");
	mkdirSync(elements, { recursive: true });
	writeFileSync(
		join(elements, "portal.json"),
		JSON.stringify(
			note({
				id: "portal",
				title: "Portal & Editor",
				openRisks: [
					{
						id: "p",
						risk: "publish loses the hero photo",
						oracle: "[Consistency]",
						status: "open",
						evidence: "proven",
						lastCheckedRun: RUN,
						lastCheckedAt: "2026-12-15T19:00:00.000Z",
						firstSeen: RUN,
						lastSeen: RUN,
					},
					{
						id: "w",
						risk: "countdown reads stale",
						oracle: "[Time]",
						status: "watching",
						evidence: "weak-oracle",
						lastCheckedRun: RUN,
						lastCheckedAt: "2026-12-15T19:00:00.000Z",
						firstSeen: RUN,
						lastSeen: RUN,
					},
				],
			}),
		),
	);
	writeFileSync(
		join(elements, "billing.json"),
		JSON.stringify(
			note({
				id: "billing",
				title: "Outreach & Billing",
				sessions: [RUN, "run-2", "run-3", "run-4"],
				openRisks: [
					{
						id: "b",
						risk: "invoice rounding drifts",
						oracle: "[Claims]",
						status: "open",
						evidence: "code-read",
						lastCheckedRun: RUN,
						lastCheckedAt: "2026-12-15T19:00:00.000Z",
						firstSeen: RUN,
						lastSeen: RUN,
					},
				],
			}),
		),
	);
	return { root, vaultDir };
}

async function withUi(fn: (base: string, dirs: { root: string; vaultDir: string }) => Promise<void>): Promise<void> {
	const dirs = fixture();
	const previous = process.env.HARNESS_VAULT_DIR;
	process.env.HARNESS_VAULT_DIR = dirs.vaultDir;
	const { url, server } = await startUi(dirs.root, 0);
	try {
		await fn(url, dirs);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
		if (previous === undefined) delete process.env.HARNESS_VAULT_DIR;
		else process.env.HARNESS_VAULT_DIR = previous;
	}
}

const json = async (res: Response) => (await res.json()) as Record<string, any>;

test("ui: /api/testing-story rows are the core report for the same notes, coverage and moves", async () => {
	await withUi(async (base, { root, vaultDir }) => {
		const body = await json(await fetch(`${base}api/testing-story?project=ttech`));
		assert.ok(body.panel, JSON.stringify(body));
		// The same core call the MCP tool makes, over the same readers the panel route used.
		const notes = (await json(await fetch(`${base}api/vault`))).notes as ProductElementNote[];
		const graph = buildTerritoryGraph({ notes: [], nowMs: 0 });
		const coverage = areaCoverage({ graph, notes, ledger: readWorkLedger({ runsDir: root }) });
		const moves = (await json(await fetch(`${base}api/next-moves`))).moves;
		const report = testingStory({ notes, coverage, moves, project: "ttech" });
		const text = renderTestingStory(report);

		assert.ok(vaultDir.startsWith(root), "the fixture vault is the one the UI read");
		assert.equal(body.panel.areaCount, report.areas.length);
		assert.deepEqual(
			body.panel.rows.map((row: { areaId: string }) => row.areaId),
			report.areas.map((area) => area.areaId),
		);
		for (const area of report.areas) {
			const row = body.panel.rows.find((candidate: { areaId: string }) => candidate.areaId === area.areaId);
			assert.ok(row, "missing " + area.areaId);
			assert.deepEqual(
				row.grades,
				area.product.groups.map((group) => ({ evidence: group.evidence, count: group.risks.length })),
			);
			assert.equal(row.openRisks, area.product.openRisks);
			assert.equal(row.staleCount, area.product.stale);
			assert.equal(row.depth, area.testing.depth);
			assert.ok(text.includes(row.statusLine), "the row's status line is the report's own line");
			assert.ok(text.includes(row.testingLine), "the row's testing line is the report's own line");
		}
		const portal = body.panel.rows.find((row: { areaId: string }) => row.areaId === "portal-and-editor");
		assert.equal(portal.statusLine, "2 open risk(s) (proven 1, weak-oracle 1)");
		assert.deepEqual(
			portal.gradeTags.map((tag: { evidence: string; label: string; shape: string }) => [
				tag.evidence,
				tag.label,
				tag.shape,
			]),
			[
				["proven", "Proven", "square"],
				["weak-oracle", "Weak oracle", "triangle"],
			],
			"a grade is a word and a shape, never colour alone",
		);
		const billing = body.panel.rows.find((row: { areaId: string }) => row.areaId === "outreach-and-billing");
		assert.equal(billing.staleCount, 1, "a risk three sessions past its check reads stale");
	});
});

test("ui: /api/testing-story refuses a missing project and says when the Vault has no note", async () => {
	await withUi(async (base) => {
		const missing = await fetch(`${base}api/testing-story`);
		assert.equal(missing.status, 400);
		assert.match((await json(missing)).error, /project is required/);
		const unknown = await json(await fetch(`${base}api/testing-story?project=jobfind`));
		assert.equal(unknown.panel, undefined);
		assert.match(unknown.line, /no testing story: the Vault has no note for jobfind/);
	});
});

test("ui: readTestingStory is read-only and returns the core header line for an area filter", async () => {
	await withUi(async (base, { root }) => {
		const { panel, line } = await readTestingStory(root, "ttech", undefined, 0, "Portal & Editor");
		assert.match(line, /^testing story: ttech \| 1 area\(s\) \| area Portal & Editor$/);
		assert.deepEqual(
			panel?.rows.map((row) => row.areaId),
			["portal-and-editor"],
		);
	});
});

test("ui: the page carries the Testing Story panel and the guard watches it", async () => {
	const { url, server } = await startUi(mkdtempSync(join(tmpdir(), "ui-testing-story-page-")), 0);
	try {
		const page = await (await fetch(url)).text();
		assert.match(page, /<div id="testing-story"/, "the panel has a place on the Territory tab");
		assert.match(page, /function renderTestingStory\(\)/);
		assert.match(page, /fetchTestingStory\(\)/);
		assert.match(page, /\/api\/testing-story\?project=/, "the panel reads its own route, per project");
		assert.match(page, /#testing-story,\.tshd,\.tsrow,\.tsarea,\.tsgrades/, "the layout guard covers it");
		assert.match(page, /gradeShape/, "the shape, not only the colour, states the grade");
		assert.doesNotMatch(page, /data-act="ts-/, "the panel stays read-only: it offers no action");
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
	}
});

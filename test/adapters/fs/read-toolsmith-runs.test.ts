/**
 * read-toolsmith-runs: the adapter's half. One explore run written to a temp runs/ dir the way
 * swarms/explore.ts and swarms/debrief.ts write it, read back into the pure signals' inputs.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	notCoveredOf,
	readExploreRuns,
	readLedgerCommands,
	readToolsmithCards,
	testingStoryOf,
} from "../../../src/adapters/fs/read-toolsmith-runs.ts";

const LOGIN = "curl -X POST https://portal.test/login -d 'user=root'";

function tempRuns(): string {
	return mkdtempSync(join(tmpdir(), "toolsmith-"));
}

/** One finished explore run: outcome.json, rst/tester-<id>/ledger.jsonl, debrief.md and debrief.json. */
function writeRun(
	runsDir: string,
	runId: string,
	spec: string,
	opts: {
		title?: string;
		ledger?: Array<{ command: string; error?: boolean }>;
		notCovered?: string[];
		story?: string;
	},
) {
	const dir = join(runsDir, runId);
	mkdirSync(join(dir, "rst", `tester-${spec}`), { recursive: true });
	writeFileSync(
		join(dir, "outcome.json"),
		JSON.stringify({
			reason: "done",
			costUsd: 0.1,
			summary: [{ spec, title: opts.title ?? spec, explore: { status: "verified", findings: [] } }],
		}),
	);
	writeFileSync(
		join(dir, "rst", `tester-${spec}`, "ledger.jsonl"),
		(opts.ledger ?? [{ command: LOGIN }])
			.map((entry) =>
				JSON.stringify({
					kind: "tool",
					id: "t",
					name: "bash",
					args: { command: entry.command },
					error: !!entry.error,
				}),
			)
			.join("\n"),
	);
	writeFileSync(
		join(dir, "debrief.md"),
		[
			`# RST PROOF Debrief & Coaching — tester-${spec}`,
			"",
			"## Past",
			"",
			"## Obstacles (What Restricted Testing)",
			...(opts.notCovered ?? []).map((line) => `- **[${"testability"}] ${line}** — impact`),
			"",
			"## Coaching Takeaway",
			"",
			"### How good the testing was",
			...(opts.story === undefined ? [] : [opts.story]),
			"",
			"## Not covered",
			...(opts.notCovered ?? []).map((line) => `- ${line}`),
			"",
		].join("\n"),
	);
	writeFileSync(join(dir, "debrief.json"), JSON.stringify([{ tester: `tester-${spec}` }]));
}

test("read-toolsmith-runs: a ledger's bash calls come back in order, with their errors", () => {
	const runsDir = tempRuns();
	try {
		writeRun(runsDir, "explore-1", "portal", {
			ledger: [{ command: "npm ci", error: true }, { command: "node portal/probe.mjs" }],
		});
		const [run] = readExploreRuns(runsDir, "ttech");
		assert.ok(run);
		assert.equal(run.charterId, "portal");
		assert.equal(run.tester, "tester-portal");
		assert.deepEqual(run.ledger, [
			{ command: "npm ci", error: true },
			{ command: "node portal/probe.mjs", error: false },
		]);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("read-toolsmith-runs: 'Not covered' and the testing story come from the rendered debrief", () => {
	const markdown = [
		"## Obstacles (What Restricted Testing)",
		"- **[testability] needs a backend** — could not save",
		"",
		"## Not covered",
		"- needs a backend: the form posts to an API that is not running",
		"- negative numbers",
	].join("\n");
	assert.deepEqual(notCoveredOf(markdown), [
		"needs a backend: the form posts to an API that is not running",
		"negative numbers",
	]);
	assert.deepEqual(
		testingStoryOf(["### How good the testing was", "Shallow; the login needed a fixture.", ""].join("\n")),
		["Shallow; the login needed a fixture."],
	);
});

test("read-toolsmith-runs: a 'needs a backend' debrief line becomes a card for that charter", () => {
	const runsDir = tempRuns();
	try {
		writeRun(runsDir, "explore-1", "enquiries", {
			title: "Enquiry form",
			ledger: [{ command: "node enquiries/probe.mjs" }],
			notCovered: ["needs a backend: the form posts to an API that is not running"],
		});
		const cards = readToolsmithCards(runsDir, "ttech");
		assert.equal(cards.length, 1);
		assert.equal(cards[0]?.kind, "fixture");
		assert.deepEqual(cards[0]?.charterIds, ["enquiries"]);
		assert.match(cards[0]?.client ?? "", /Enquiry form/);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("read-toolsmith-runs: three runs sharing the login recipe yield one recipe card", () => {
	const runsDir = tempRuns();
	try {
		for (const [i, spec] of ["portal", "editor", "billing"].entries()) {
			writeRun(runsDir, `explore-${i}`, spec, { ledger: [{ command: LOGIN }] });
		}
		const cards = readToolsmithCards(runsDir, "ttech").filter((card) => card.source === "recipe");
		assert.equal(cards.length, 1);
		assert.equal(cards[0]?.count, 3);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("read-toolsmith-runs: a runs dir that does not exist, or holds no explore, yields no cards", () => {
	assert.deepEqual(readToolsmithCards(join(tmpdir(), "no-such-runs-dir-xyz"), "ttech"), []);
	const runsDir = tempRuns();
	try {
		mkdirSync(join(runsDir, "explore-0"), { recursive: true });
		writeFileSync(join(runsDir, "explore-0", "outcome.json"), "{ not json");
		assert.deepEqual(readToolsmithCards(runsDir, "ttech"), []);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("readLedgerCommands: a torn tail and a non-bash tool are skipped", () => {
	const runsDir = tempRuns();
	try {
		const path = join(runsDir, "ledger.jsonl");
		writeFileSync(
			path,
			[
				JSON.stringify({ kind: "tool", name: "bash", args: { command: "ls" } }),
				JSON.stringify({ kind: "tool", name: "write", args: { path: "x" } }),
				'{"kind": "tool", "name": "ba',
			].join("\n"),
		);
		assert.deepEqual(readLedgerCommands(path), [{ command: "ls", error: false }]);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

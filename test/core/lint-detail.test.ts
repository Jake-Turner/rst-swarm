import assert from "node:assert/strict";
import { test } from "node:test";
import { LINT_EXEMPTION, sheetProblemDetail } from "../../src/core/lint-detail.ts";
import { lintSheet, RULES } from "../../vendor/rst/sheet.ts";

/** The detail the verifier would show for one sheet. */
const detail = (sheet: string) => sheetProblemDetail(lintSheet(sheet).problems, RULES, sheet);

/** What a sheet really holds: a backtick, and a straight double quote. */
const tick = String.fromCharCode(96);
const quote = String.fromCharCode(34);

const SHEET = [
	"## Charter",
	"Probe the avg CLI.",
	"",
	"## Testing story",
	"Shallow; a few shell runs.",
	"",
	"### How good the testing was",
	"Shallow.",
	"",
	"## Findings",
	"- Problem: avg of no numbers prints NaN",
	"  Example: " + tick + "node calc.mjs avg" + tick,
	"  Oracle: user expectation",
	"",
	"## Not covered",
	"- negative numbers",
].join("\n");

const sheetWith = (...lines: string[]) => [SHEET, "", "## Notes", ...lines].join("\n");

/** The first problem's block in a detail whose last line is the exemption sentence. */
const block = (out: string) => out.split("\n").find((l) => l.startsWith("- ")) ?? "";

test("cs16 lint detail: a severity word is named with the rule's reason", () => {
	// The rule's first alternative is the word "severity"; the mask leaves the P2 after it intact.
	const sheet = sheetWith("The CLI has P2 behaviour for a teacher");
	const out = detail(sheet);
	assert.equal(
		block(out),
		"- severity-word (line " +
			sheet.split("\n").length +
			'): matched "P2" — tester assigns severity/priority; the client decides. Line: The CLI has P2 behaviour for a teacher',
	);
	assert.ok(out.endsWith(LINT_EXEMPTION), "the rejection ends with the sentence that exempts quoted UI text");
});

test("cs16 lint detail: a certainty word is named with the rule's reason", () => {
	assert.equal(
		block(detail(sheetWith("The average display works on my machine"))).replace(/\(line \d+\)/, "(line N)"),
		'- certainty-word (line N): matched "works" — certainty words; state what was observed and the oracle. Line: The average display works on my machine',
	);
});

test("cs16 lint detail: a clock time is named", () => {
	assert.equal(
		block(detail(sheetWith("I found it at 14:03 into the session"))).replace(/\(line \d+\)/, "(line N)"),
		'- clock-time (line N): matched "14:03" — the harness owns time; the model writes no clock times. Line: I found it at 14:03 into the session',
	);
});

test("cs16 lint detail: quoted product text still passes and names no word", () => {
	const sheet = sheetWith(
		"The button reads " + tick + "100%" + tick + " and the label says " + quote + "P0 critical" + quote,
	);
	assert.deepEqual(lintSheet(sheet), { ok: true, problems: [] });
	assert.equal(detail(sheet), LINT_EXEMPTION, "a clean sheet has only the exemption sentence");
});

test("cs16 lint detail: a whole-sheet problem keeps its text, and no word is named for it", () => {
	const sheet = ["## Charter", "Probe it.", "", "## Findings", "- Problem: avg prints NaN"].join("\n");
	assert.deepEqual(
		lintSheet(sheet).problems.map((p) => p.rule),
		["missing-oracle", "missing-not-covered", "missing-testing-quality"],
	);
	const out = detail(sheet);
	// The doc rule keeps the lint's own text, trim and all: it is what needs naming here.
	assert.ok(out.startsWith("- missing-oracle (line 5): - Problem: avg prints NaN\n"), out);
	assert.match(out, /^- missing-not-covered: missing section: Not covered$/m);
	assert.match(out, /^- missing-testing-quality: missing section: How good the testing was$/m);
	assert.doesNotMatch(out, /matched /, "a document rule has no matched word");
});

test("cs16 lint detail: the word named is the one the lint saw, not one a blanked quote hid", () => {
	// The mask pairs this backtick with the one after the quote: the lint runs past it, to the certainty word.
	const sheet = sheetWith("The screen says " + tick + "not " + quote + "ready" + tick + " then it works");
	assert.ok(
		lintSheet(sheet).problems.some((p) => p.rule === "certainty-word"),
		"the masked span ends inside the line, so the certainty word is linted",
	);
	assert.match(block(detail(sheet)), /matched "works"/);
});

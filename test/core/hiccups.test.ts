import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyOracles, HICCUPS_LENSES } from "../../src/core/hiccups.ts";

const NAMES = [
	"Familiarity",
	"Explainability",
	"World",
	"History",
	"Image",
	"Comparable",
	"Claims",
	"User Expectations",
	"Consistency",
	"Purpose",
	"Statutes",
];

test("hiccups: the eleven lenses are exported in the order the prompts list them", () => {
	assert.deepEqual(
		HICCUPS_LENSES.map((l) => l.name),
		NAMES,
	);
	for (const lens of HICCUPS_LENSES) {
		assert.equal(lens.pattern.flags, "i", `${lens.name} must be case-insensitive`);
		assert.ok(!lens.pattern.global, `${lens.name} must not be global: its lastIndex would skip matches`);
	}
});

test("hiccups: each lens matches its own oracle tag and its own description", () => {
	const descriptions: Record<string, string> = {
		Familiarity: "the layout is familiar from every other tool",
		Explainability: "the message does not explain what to do next",
		World: "in the real world the network drops mid-upload",
		History: "this regressed: an earlier version rejected the blank name",
		Image: "the brand would look careless if this page 500s",
		Comparable: "the comparable product warns before deleting",
		Claims: "the help text claims the export is lossless",
		"User Expectations": "a user expects the escape key to close the dialog",
		Consistency: "the same button says Save here and Store there: inconsistent wording",
		Purpose: "this defeats the purpose of the review step",
		Statutes: "the statute requires a refund within fourteen days",
	};
	for (const lens of HICCUPS_LENSES) {
		const fromTag = classifyOracles([{ oracle: `[${lens.name}]` }]);
		assert.deepEqual(fromTag.covered, [lens.name], `tag [${lens.name}] should match only its own lens`);
		const fromDescription = classifyOracles([{ problem: descriptions[lens.name]! }]);
		assert.ok(
			fromDescription.covered.includes(lens.name),
			`description "${descriptions[lens.name]}" should cover ${lens.name}`,
		);
	}
});

test("hiccups: empty findings put all eleven lenses in blindSpots", () => {
	const coverage = classifyOracles([]);
	assert.equal(coverage.totalFindings, 0);
	assert.deepEqual(coverage.covered, []);
	assert.deepEqual(coverage.blindSpots, NAMES);
	assert.deepEqual(
		Object.values(coverage.counts),
		NAMES.map(() => 0),
	);
	assert.deepEqual(Object.keys(coverage.counts), NAMES);
});

test("hiccups: a finding can cover more than one lens and both are counted", () => {
	const coverage = classifyOracles([
		{ oracle: "[Consistency] the price shown differs from the ADR the claim links to", problem: "p" },
		{ oracle: "[Familiarity] users know this pattern", problem: "q" },
	]);
	assert.equal(coverage.counts.Consistency, 1);
	assert.equal(coverage.counts.Claims, 1);
	assert.equal(coverage.counts.Statutes, 1);
	assert.equal(coverage.counts.Familiarity, 1);
	assert.equal(coverage.totalFindings, 2);
	assert.deepEqual(coverage.covered, ["Familiarity", "Claims", "Consistency", "Statutes"]);
	assert.equal(coverage.blindSpots.length, NAMES.length - 4);
	assert.ok(!coverage.blindSpots.includes("Consistency"));
});

test("hiccups: matching is case-insensitive on tag and description", () => {
	for (const oracle of ["[USER EXPECTATIONS] a surprising dialog", "[user expectations] a surprising dialog"]) {
		const coverage = classifyOracles([{ oracle }]);
		assert.equal(coverage.counts["User Expectations"], 1);
		assert.deepEqual(coverage.covered, ["User Expectations"]);
	}
	const lower = classifyOracles([{ problem: "THE BRAND WOULD SUFFER" }]);
	assert.deepEqual(lower.covered, ["Image"]);
});

test("hiccups: uncovered lenses stay blind spots while covered ones do not", () => {
	const coverage = classifyOracles([{ oracle: "[Purpose] the flow skips the approval step" }]);
	assert.deepEqual(coverage.covered, ["Purpose"]);
	assert.deepEqual(
		coverage.blindSpots,
		NAMES.filter((n) => n !== "Purpose"),
	);
});

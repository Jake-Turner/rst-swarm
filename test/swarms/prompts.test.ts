/**
 * Golden test for the one RST tester prompt: explore and build testers must carry the same shared rules, plus
 * their own role rules. The rules live only in src/swarms/prompts.ts, so the two swarms cannot drift apart.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SHARED_TESTER_RULES, testerPrompt } from "../../src/swarms/prompts.ts";

const exploreStyle = testerPrompt({
	opening: "You are an exploratory TESTER (Rapid Software Testing) on the repo.",
	rstDir: "/runs/r1/rst/tester-a",
	roleRules: ["Share leads with your teammates by message and read theirs."],
});

const buildStyle = testerPrompt({
	opening: 'You are the TESTER for task "add a thing". Your builder works in the same worktree (cwd).',
	rstDir: "/runs/r1/rst/tester-1",
	roleRules: [
		"While the builder works, message the builder early about any problem.",
		"When B is verified, probe edges.",
	],
});

for (const [role, out, rules] of [
	["explore", exploreStyle, ["Share leads with your teammates by message and read theirs."]],
	[
		"build",
		buildStyle,
		["While the builder works, message the builder early about any problem.", "When B is verified, probe edges."],
	],
] as const) {
	test(`${role} tester carries every shared rule`, () => {
		for (const rule of SHARED_TESTER_RULES) assert.ok(out.includes(rule), `missing shared rule: ${rule}`);
	});
	test(`${role} tester carries its role rules`, () => {
		for (const rule of rules) assert.ok(out.includes(rule), `missing role rule: ${rule}`);
	});
}

test("the prompt cites the session's sheet path and opens with the role's opening line", () => {
	assert.match(exploreStyle, /sheet path \/runs\/r1\/rst\/tester-a\/sheet\.md\./);
	assert.match(buildStyle, /sheet path \/runs\/r1\/rst\/tester-1\/sheet\.md\./);
	assert.ok(exploreStyle.startsWith("You are an exploratory TESTER"));
	assert.ok(buildStyle.startsWith('You are the TESTER for task "add a thing"'));
});

test("the oracle list is the union of both roles': image and statute are both there", () => {
	for (const out of [exploreStyle, buildStyle]) assert.match(out, /purpose, image, statute, history/);
});

test("explore.ts and build.ts share the template instead of keeping their own copy of the rules", () => {
	for (const file of ["explore", "build"]) {
		const src = readFileSync(new URL(`../../src/swarms/${file}.ts`, import.meta.url), "utf8");
		assert.match(src, /import \{ testerPrompt \} from "\.\/prompts\.ts";/);
		assert.ok(src.includes("testerPrompt({"), `${file}.ts calls testerPrompt`);
		assert.doesNotMatch(src, /rst_finding/, `${file}.ts must not keep its own copy of the rules`);
		assert.doesNotMatch(src, /rst_mode/, `${file}.ts must not keep its own copy of the rules`);
	}
});

test("a tester is handed the oracle calibrations on its ground, and only when there are some", () => {
	const bare = testerPrompt({ opening: "You are an exploratory TESTER.", rstDir: "/runs/r1/rst/t1", roleRules: [] });
	assert.doesNotMatch(bare, /CALIBRATED ORACLES/);
	assert.equal(
		testerPrompt({
			opening: "You are an exploratory TESTER.",
			rstDir: "/runs/r1/rst/t1",
			roleRules: [],
			calibrations: [],
		}),
		bare,
		"no calibrations, no block: the prompt is unchanged",
	);

	const calibrated = testerPrompt({
		opening: "You are an exploratory TESTER.",
		rstDir: "/runs/r1/rst/t1",
		roleRules: ["Share leads with your teammates."],
		calibrations: [
			{
				project: "ttech",
				subsystem: "portal-editing-and-auth",
				frame: "intention",
				note: "Not a bug: ADR 0091 allows the dock to close on a second click.",
				oracle: "[Statutes] ADR 0091",
				ts: "2026-12-13T09:00:00.000Z",
			},
		],
	});
	assert.match(calibrated, /CALIBRATED ORACLES/);
	assert.match(calibrated, /Not a bug: ADR 0091 allows the dock to close on a second click\./);
	assert.match(calibrated, /apply oracle: \[Statutes\] ADR 0091/);
	// the block comes after the closing rule, so it never breaks the rules list
	assert.ok(calibrated.indexOf("CALIBRATED ORACLES") > calibrated.indexOf("sheet.md"));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFinding, findingId, type RecordedFinding, visibleFindings } from "../../src/core/findings.ts";

const noLint = () => undefined;

test("checkFinding: every field must be present", () => {
	assert.deepEqual(checkFinding({ problem: "p", example: " ", oracle: "o" }, noLint), {
		ok: false,
		reason: "example must not be empty",
	});
	assert.deepEqual(checkFinding({ problem: "p", example: "e", oracle: "o" }, noLint), { ok: true });
});

test("checkFinding: a field the store's lint refuses is named with the rule", () => {
	const lint = (s: string) => (s.includes("forbidden") ? "R1 (why)" : undefined);
	assert.deepEqual(checkFinding({ problem: "p", example: "e", oracle: "a forbidden word" }, lint), {
		ok: false,
		reason: "oracle trips R1 (why)",
	});
});

test("findingId: the same text gives the same id, whitespace at the ends aside", () => {
	const a = findingId({ problem: "p", example: "e", oracle: "o" });
	assert.equal(a, findingId({ problem: " p ", example: "e\n", oracle: "o" }));
	assert.notEqual(a, findingId({ problem: "p2", example: "e", oracle: "o" }));
	assert.match(a, /^[0-9a-f]{16}$/);
});

test("visibleFindings: one per id, retracted ids hidden, order kept", () => {
	const f = (problem: string): RecordedFinding => {
		const draft = { problem, example: "e", oracle: "o" };
		return { id: findingId(draft), agent: "t", at: "2026-12-14T00:00:00.000Z", ...draft };
	};
	const shown = visibleFindings([f("a"), f("b"), f("a"), f("c")], [{ findingId: f("b").id, reason: "r", by: "x" }]);
	assert.deepEqual(
		shown.map((x) => x.problem),
		["a", "c"],
	);
});

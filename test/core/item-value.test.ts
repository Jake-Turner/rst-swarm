import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deriveFeedbackGoals } from "../../src/core/budget-pace.ts";
import { canonicalSubsystem } from "../../src/core/decision-loop.ts";
import { canonicalSubsystemId } from "../../src/core/territory-map.ts";
import {
	type InboxRow,
	type LedgerInput,
	foldWorkLedger,
	type ItemValue,
	parseItemValue,
	parseUnlocks,
} from "../../src/core/work-ledger.ts";

const base = (over: Partial<LedgerInput> = {}): LedgerInput => ({
	inbox: [],
	queue: {},
	decisions: [],
	runs: [],
	...over,
});

describe("parseItemValue", () => {
	it("keeps the known keys and trims the strings", () => {
		assert.deepEqual(parseItemValue({ missionStep: " outreach ", beneficiary: "founder", costOfDelay: " high " }), {
			missionStep: "outreach",
			beneficiary: "founder",
			costOfDelay: "high",
		});
	});

	it("keeps a partial value", () => {
		assert.deepEqual(parseItemValue({ costOfDelay: "low" }), { costOfDelay: "low" });
	});

	it("drops unknown keys", () => {
		assert.deepEqual(parseItemValue({ missionStep: "factory", raised: 12, owner: "me" }), { missionStep: "factory" });
	});

	it("drops a bad costOfDelay rather than guessing one", () => {
		assert.deepEqual(parseItemValue({ missionStep: "compliance", costOfDelay: "urgent" }), {
			missionStep: "compliance",
		});
	});

	it("returns undefined for input that carries nothing usable", () => {
		assert.equal(parseItemValue(undefined), undefined);
		assert.equal(parseItemValue(null), undefined);
		assert.equal(parseItemValue("missionStep: outreach"), undefined);
		assert.equal(parseItemValue([{ missionStep: "outreach" }]), undefined);
		assert.equal(parseItemValue({}), undefined);
		assert.equal(parseItemValue({ missionStep: "   ", costOfDelay: 3 }), undefined);
	});
});

describe("parseUnlocks", () => {
	it("keeps strings only, trimmed and deduped in order", () => {
		assert.deepEqual(parseUnlocks([" portal-and-editor ", "public-sites-and-demos", "portal-and-editor"]), [
			"portal-and-editor",
			"public-sites-and-demos",
		]);
	});

	it("drops non-strings and blanks", () => {
		assert.deepEqual(parseUnlocks([1, null, " ", {}, "outreach-and-billing"]), ["outreach-and-billing"]);
	});

	it("caps at 8 areas", () => {
		const many = Array.from({ length: 12 }, (_, i) => `area-${i}`);
		const parsed = parseUnlocks(many);
		assert.equal(parsed?.length, 8);
		assert.deepEqual(parsed, many.slice(0, 8));
	});

	it("returns undefined when nothing survives", () => {
		assert.equal(parseUnlocks(undefined), undefined);
		assert.equal(parseUnlocks("portal"), undefined);
		assert.equal(parseUnlocks([]), undefined);
		assert.equal(parseUnlocks([{}, ""]), undefined);
	});
});

describe("foldWorkLedger value and unlocks", () => {
	it("carries both fields through, parsed", () => {
		const inbox: InboxRow[] = [
			{
				id: "ttech-seam-portal",
				kind: "build",
				frame: "testability",
				title: "Build seam [portal-editing-and-auth]",
				value: { missionStep: "factory", beneficiary: "founder", costOfDelay: "med", raised: 1 } as ItemValue,
				unlocks: [" portal-and-editor ", "portal-and-editor", "public-sites-and-demos"],
			},
		];
		const item = foldWorkLedger(base({ inbox }))[0];
		assert.deepEqual(item?.value, { missionStep: "factory", beneficiary: "founder", costOfDelay: "med" });
		assert.deepEqual(item?.unlocks, ["portal-and-editor", "public-sites-and-demos"]);
	});

	it("leaves both fields off a row that has neither", () => {
		const inbox: InboxRow[] = [
			{
				id: "plain",
				kind: "build",
				value: { costOfDelay: "whenever" } as unknown as ItemValue,
				unlocks: [7] as unknown as string[],
			},
		];
		const item = foldWorkLedger(base({ inbox }))[0];
		assert.equal(item?.value, undefined);
		assert.equal(item?.unlocks, undefined);
		assert.equal("value" in (item ?? {}), false);
		assert.equal("unlocks" in (item ?? {}), false);
	});
});

describe("deriveFeedbackGoals unlocks", () => {
	const seamGoals = () =>
		deriveFeedbackGoals({
			vaultRisks: [
				{
					project: "ttech",
					subsystemId: "dental-funnel",
					subsystemTitle: "Dental Funnel",
					riskId: "risk-1",
					risk: "Booking form loses the slot",
					oracle: "Claims",
				},
			],
			testabilityObstacles: [
				{
					project: "ttech",
					subsystem: "portal-editing-and-auth",
					obstacle: "the preview iframe renders unstyled, so editor layout cannot be observed",
					seam: "styled preview harness",
				},
				{ project: "ttech", subsystem: "portal", obstacle: "no seeded role", seam: "role fixture" },
			],
			outlookCharters: [
				{
					project: "ttech",
					runId: "r1",
					title: "Public sites copy",
					charter: "Explore the dental funnel booking copy",
					sfdpotDimension: "Function",
					hiccupsLens: "Claims",
				},
			],
		});

	it("sets unlocks to the canonical area a testability seam makes observable", () => {
		const seam = seamGoals().find((g) => g.id === "testability-seams-ttech")?.activities ?? [];
		assert.equal(seam.length, 1);
		assert.equal(seam[0]?.frame, "testability");
		assert.deepEqual(seam[0]?.unlocks, [canonicalSubsystemId("ttech", "portal-editing-and-auth")]);
		assert.deepEqual(seam[0]?.unlocks, ["portal-and-editor"]);
	});

	it("folds a raw subsystem name to the area id the territory map uses", () => {
		const goals = deriveFeedbackGoals({
			vaultRisks: [],
			outlookCharters: [],
			testabilityObstacles: [
				{ project: "ttech", subsystem: "wave-ttech-dental-funnel", obstacle: "no offline fixture" },
			],
		});
		const seam = goals.find((g) => g.id === "testability-seams-ttech")?.activities[0];
		const expected = canonicalSubsystemId("ttech", canonicalSubsystem("ttech", "wave-ttech-dental-funnel"));
		assert.deepEqual(seam?.unlocks, [expected]);
	});

	it("leaves the other activities alone", () => {
		const others = seamGoals()
			.filter((g) => g.id !== "testability-seams-ttech")
			.flatMap((g) => g.activities);
		assert.ok(others.length >= 2);
		for (const activity of others) {
			assert.equal("unlocks" in activity, false, `${activity.id} must not claim an unlock`);
			assert.equal("value" in activity, false, `${activity.id} must not claim a value`);
		}
	});
});

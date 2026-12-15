// test/core/finding-store.contract.ts
/**
 * Contract every FindingStore adapter meets: it returns exactly what was recorded (whole, in order,
 * with the core's id), retractions are appended and never touch the record, runs are isolated, and
 * the core's retract/visible rules behave the same on top of it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type FindingDraft,
	type FindingStore,
	findingId,
	retractFinding,
	visibleFindings,
} from "../../src/core/findings.ts";

export interface FindingStoreRig {
	store: FindingStore;
	/** Record one finding the way the real recorder does (for fs: the rst tester's findings.md). */
	record(runId: string, agent: string, draft: FindingDraft, at: Date): void | Promise<void>;
}

const A: FindingDraft = {
	problem: "The total drops a line",
	example: "Add two items, see one",
	oracle: "[Claims] cart",
};
const B: FindingDraft = {
	problem: "First line\nsecond line of the same problem",
	example: "Open the page",
	oracle: "[History] earlier build",
};

export function findingStoreContract(label: string, make: () => FindingStoreRig) {
	test(`${label}: an unknown run has no findings and no retractions`, () => {
		const { store } = make();
		assert.deepEqual(store.recorded("no-such-run"), []);
		assert.deepEqual(store.retractions("no-such-run"), []);
	});

	test(`${label}: recorded findings come back whole, in order, with the core's id`, async () => {
		const r = make();
		await r.record("run-1", "tester-a", A, new Date("2026-12-14T20:00:00.000Z"));
		await r.record("run-1", "tester-b", B, new Date("2026-12-14T20:01:00.000Z"));
		const got = r.store.recorded("run-1");
		assert.deepEqual(
			got.map((f) => [f.id, f.agent, f.at, f.problem, f.example, f.oracle]),
			[
				[findingId(A), "tester-a", "2026-12-14T20:00:00.000Z", A.problem, A.example, A.oracle],
				[findingId(B), "tester-b", "2026-12-14T20:01:00.000Z", B.problem, B.example, B.oracle],
			],
		);
	});

	test(`${label}: a retraction is appended, never changes the record, and stays in its run`, async () => {
		const r = make();
		await r.record("run-1", "tester-a", A, new Date("2026-12-14T20:00:00.000Z"));
		await r.record("run-2", "tester-a", A, new Date("2026-12-14T20:00:00.000Z"));
		const before = r.store.recorded("run-1");
		r.store.appendRetraction("run-1", { findingId: findingId(A), reason: "a probe", by: "reviewer" });
		assert.deepEqual(r.store.recorded("run-1"), before);
		assert.deepEqual(r.store.retractions("run-1"), [{ findingId: findingId(A), reason: "a probe", by: "reviewer" }]);
		assert.deepEqual(r.store.retractions("run-2"), []);
	});

	test(`${label}: retractFinding hides one finding, refuses unknown ids, and is idempotent`, async () => {
		const r = make();
		await r.record("run-1", "tester-a", A, new Date("2026-12-14T20:00:00.000Z"));
		await r.record("run-1", "tester-a", B, new Date("2026-12-14T20:01:00.000Z"));
		const by = { reason: "not a finding", by: "reviewer" };
		assert.equal(retractFinding(r.store, "run-1", { findingId: "0000", ...by }).ok, false);
		assert.equal(retractFinding(r.store, "run-1", { findingId: findingId(A), reason: " ", by: "x" }).ok, false);
		assert.deepEqual(retractFinding(r.store, "run-1", { findingId: findingId(A), ...by }), { ok: true });
		assert.deepEqual(retractFinding(r.store, "run-1", { findingId: findingId(A), ...by }), { ok: true });
		assert.equal(r.store.retractions("run-1").length, 1, "a second retraction of the same id appends nothing");
		const visible = visibleFindings(r.store.recorded("run-1"), r.store.retractions("run-1"));
		assert.deepEqual(
			visible.map((f) => f.id),
			[findingId(B)],
		);
	});
}

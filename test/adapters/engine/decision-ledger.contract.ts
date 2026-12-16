/**
 * The contract every DecisionLedger adapter must meet: a verdict written through the port is read
 * back, and a verdict read is never lost to the other ledger. The queue reads both files as one, so an
 * item judged in either must come back decided; a torn trailing line must not blind the reader.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DecisionLedger } from "../../../src/core/decision-ledger-port.ts";
import type { Decision } from "../../../src/core/review-queue.ts";

export interface DecisionLedgerRig {
	ledger(): DecisionLedger;
	/** Seed a ledger file the port reads but this adapter did not write (the engine's own file). */
	seedEngine?(rows: Decision[]): void;
	/** Seed the runs ledger directly, bypassing the port. */
	seedRuns?(rows: Decision[]): void;
	/** Leave a torn row at the tail of the last ledger written, as a killed writer does. */
	damageTail?(): void;
}

export const verdict = (over: Partial<Decision> & Pick<Decision, "runId">): Decision => ({
	ts: "2026-12-16T10:00:00.000Z",
	spec: "s1",
	verdict: "accepted",
	...over,
});

export function decisionLedgerContract(label: string, make: () => DecisionLedgerRig): void {
	// A write reaches every ledger, so one row reads back once per ledger: the row's content is what the
	// queue needs; how many files carry it is the adapter's business.
	test(`${label}: a written verdict reads back with its fields, in every ledger`, () => {
		const rig = make();
		const row = verdict({ runId: "run-1", spec: "s1", verdict: "rejected", note: "blank screenshot" });
		rig.ledger().append(row);
		const rows = rig.ledger().read();
		assert.ok(rows.length >= 1);
		for (const read of rows) assert.deepEqual(read, row);
	});

	test(`${label}: both ledgers are read, so a verdict in either is not pending`, () => {
		const rig = make();
		rig.seedRuns?.([verdict({ runId: "run-runs", verdict: "rejected" })]);
		// A rig without a second ledger has nothing to seed there: both cases still read as one list.
		if (rig.seedEngine) rig.seedEngine([verdict({ runId: "run-engine", verdict: "accepted" })]);
		const ids = new Set(
			rig
				.ledger()
				.read()
				.map((row) => `${row.runId}:${row.spec ?? ""}:${row.verdict}`),
		);
		const expected = rig.seedEngine ? ["run-engine:s1:accepted", "run-runs:s1:rejected"] : ["run-runs:s1:rejected"];
		assert.deepEqual([...ids].sort(), expected);
	});

	test(`${label}: a missing ledger reads as nothing`, () => {
		assert.deepEqual(make().ledger().read(), []);
	});

	test(`${label}: a torn trailing line is skipped, never guessed`, () => {
		const rig = make();
		rig.ledger().append(verdict({ runId: "good" }));
		rig.damageTail?.();
		const ids = new Set(
			rig
				.ledger()
				.read()
				.map((row) => row.runId),
		);
		assert.deepEqual([...ids], ["good"], "the good row still reads, the half row does not");
	});
}

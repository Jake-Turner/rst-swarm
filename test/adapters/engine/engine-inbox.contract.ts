/**
 * The contract every EngineInbox adapter must meet: what is appended comes back, on the same file,
 * without losing what was already there, and a torn trailing line does not blind the reader. The
 * engine's queue-runner is the other consumer of this file, so a rewrite would be a lost row for it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineInbox, QueuedRow } from "../../../src/core/engine-inbox-port.ts";

export interface EngineInboxRig {
	inbox(): EngineInbox;
	/** Leave the tail as a writer killed mid-row would: half a row, no newline after it. */
	damageTail(): void;
	/** The raw file's text, when the adapter has a file to show. */
	raw?(): string;
}

export const queuedRow = (over: Partial<QueuedRow> & Pick<QueuedRow, "id">): QueuedRow => ({
	status: "open",
	source: "pace-wave",
	approvedBy: "founder",
	approvedAt: "2026-12-15T20:00:00.000Z",
	planRef: "next_moves",
	...over,
});

export function engineInboxContract(label: string, make: () => EngineInboxRig): void {
	test(`${label}: an appended row reads back, fields intact`, () => {
		const row = queuedRow({
			id: "wave-ttech-portal-1",
			project: "ttech",
			kind: "build",
			title: "Fix consent",
			estCostEur: 2,
			unlocks: [],
		});
		const rig = make();
		const inbox = rig.inbox();
		inbox.append(row);
		assert.deepEqual(rig.inbox().read(), [row]);
	});

	test(`${label}: append keeps the rows already in the inbox`, () => {
		const rig = make();
		const first = queuedRow({ id: "first" });
		const second = queuedRow({ id: "second", approvedBy: "cockpit reviewer" });
		const inbox = rig.inbox();
		inbox.append(first);
		inbox.append(second);
		assert.deepEqual(
			inbox.read().map((row) => row.id),
			["first", "second"],
		);
		assert.deepEqual(inbox.read(), [first, second]);
	});

	test(`${label}: a torn trailing line is tolerated and the good rows still read`, () => {
		const rig = make();
		const inbox = rig.inbox();
		inbox.append(queuedRow({ id: "good" }));
		rig.damageTail();
		assert.deepEqual(
			inbox.read().map((row) => row.id),
			["good"],
		);
	});

	test(`${label}: an append after a torn tail heals it, so the next row is not lost with it`, () => {
		const rig = make();
		const inbox = rig.inbox();
		inbox.append(queuedRow({ id: "good" }));
		rig.damageTail();
		// The adapter, not the caller, closes the torn line: a killed writer must not corrupt the next row.
		inbox.append(queuedRow({ id: "after-tear" }));
		assert.deepEqual(
			inbox.read().map((row) => row.id),
			["good", "after-tear"],
		);
		const raw = rig.raw?.();
		if (raw !== undefined) {
			assert.ok(raw.endsWith(JSON.stringify(queuedRow({ id: "after-tear" })) + "\n"), "the new row is whole");
			assert.ok(raw.includes('{"id":"half-written","status":"op\n'), "the torn line keeps its own line");
		}
	});

	test(`${label}: an empty or missing inbox reads as nothing`, () => {
		const rig = make();
		assert.deepEqual(rig.inbox().read(), []);
	});
}

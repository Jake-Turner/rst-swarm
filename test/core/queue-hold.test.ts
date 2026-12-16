/**
 * Holding and releasing engine work items (cs22): the pure rules that decide which items a hold or a
 * release answers, what its rows say, and what the queue reports. No fs, no engine: rows in, rows out.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	HELD_STATUS,
	HELD_STATUS_UNTIL_ENGINE_SKIPS_IT,
	type HoldableRow,
	heldLine,
	heldSummary,
	holdRefusalLine,
	holdRows,
	isHeld,
	MAX_APPROVER_LENGTH,
	planQueueHold,
	planQueueRelease,
	releaseRows,
	writtenLine,
} from "../../src/core/queue-hold.ts";

const HELD_AT = "2026-12-16T09:30:00.000Z";
const RELEASED_AT = "2026-12-16T11:00:00.000Z";

/** The inbox as the engine wrote it: ttech builds and explores, a harness explore, and a finished build. */
const inbox = (): HoldableRow[] => [
	{
		id: "wave-portal",
		project: "ttech",
		kind: "build",
		title: "Wave the portal",
		source: "pace-wave",
		status: "open",
	},
	{
		id: "wave-pricing",
		project: "ttech",
		kind: "build",
		title: "Price the pack",
		source: "pace-wave",
		status: "open",
	},
	{ id: "wave-outreach", project: "ttech", kind: "explore", title: "Explore outreach", status: "open" },
	{ id: "harness-ledger", project: "harness", kind: "build", title: "Fix the ledger", status: "open" },
	{
		id: "wave-done",
		project: "ttech",
		kind: "build",
		title: "Shipped already",
		source: "pace-wave",
		status: "closed",
	},
];

describe("queue-hold: holdRows", () => {
	it("holds every open ttech build the filter names, with who, why and when", () => {
		const rows = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "slots to exploration", HELD_AT);
		assert.deepEqual(
			rows.map((row) => row.id),
			["wave-portal", "wave-pricing"],
		);
		for (const row of rows) {
			assert.equal(row.heldBy, "founder");
			assert.equal(row.heldWhy, "slots to exploration");
			assert.equal(row.heldAt, HELD_AT);
			assert.equal(row.status, HELD_STATUS_UNTIL_ENGINE_SKIPS_IT, "closed today, because the engine skips it");
			assert.equal(row.project, "ttech", "a hold is a copy of the row, not a new one");
			assert.equal(row.kind, "build");
			assert.equal(row.title, row.id === "wave-portal" ? "Wave the portal" : "Price the pack");
		}
	});

	it("leaves what has started, finished or been held alone", () => {
		const rows = [
			...inbox(),
			{ id: "running", project: "ttech", kind: "build", status: "open" },
			{ id: "already-held", project: "ttech", kind: "build", status: "open", heldBy: "founder", heldAt: HELD_AT },
		];
		const held = holdRows(rows, { project: "ttech", kind: "build" }, "founder", "why", HELD_AT);
		assert.deepEqual(
			held.map((row) => row.id),
			["wave-portal", "wave-pricing", "running"],
			"only open, not-started items match",
		);
		const again = holdRows([...rows, ...held], { project: "ttech", kind: "build" }, "founder", "why", HELD_AT);
		assert.deepEqual(again, [], "a second hold does not re-hold what the first one held, nor a start");
	});

	it("answers ids, and only the ones the filters also allow", () => {
		const ids = holdRows(
			inbox(),
			{ project: "ttech", ids: ["wave-pricing", "wave-done", "nobody"] },
			"f",
			"why",
			HELD_AT,
		);
		assert.deepEqual(
			ids.map((row) => row.id),
			["wave-pricing"],
			"a named id that is closed or absent is not held",
		);
		const everything = holdRows(inbox(), { ids: [] }, "f", "why", HELD_AT);
		assert.equal(everything.length, 4, "an empty id list means every open item the project allows");
		assert.deepEqual(everything.map((row) => row.id).sort(), [
			"harness-ledger",
			"wave-outreach",
			"wave-portal",
			"wave-pricing",
		]);
	});

	it("writes status held when the engine skips it", () => {
		const [row] = holdRows(inbox(), { ids: ["wave-portal"] }, "founder", "why", HELD_AT, HELD_STATUS);
		assert.equal(row?.status, HELD_STATUS);
		assert.equal(isHeld(row as HoldableRow), true);
	});
});

describe("queue-hold: releaseRows", () => {
	it("restores a held item as an open, queued row stamped with who released it", () => {
		const held = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "slots to exploration", HELD_AT);
		const rows = [...inbox(), ...held];
		const released = releaseRows(rows, { project: "ttech", kind: "build" }, "founder", RELEASED_AT);
		assert.deepEqual(
			released.map((row) => row.id),
			["wave-portal", "wave-pricing"],
		);
		for (const row of released) {
			assert.equal(row.status, "open");
			assert.equal(row.source, "pace-wave");
			assert.equal(row.approvedBy, "founder");
			assert.equal(row.approvedAt, RELEASED_AT);
			assert.equal(row.planRef, "next_moves");
			assert.equal(row.releasedBy, "founder");
			assert.equal(row.releasedAt, RELEASED_AT);
			assert.equal(row.heldBy, undefined, "a released row carries no hold");
			assert.equal(row.heldAt, undefined);
			assert.equal((row as HoldableRow).heldWhy, undefined);
		}
	});

	it("releases a hold written as closed, so the engine may run it today", () => {
		const closed: HoldableRow[] = [
			{
				id: "wave-portal",
				project: "ttech",
				kind: "build",
				status: "closed",
				heldBy: "founder",
				heldWhy: "w",
				heldAt: HELD_AT,
			},
		];
		const [row] = releaseRows(closed, { project: "ttech" }, "founder", RELEASED_AT);
		assert.equal(row?.status, "open");
		assert.equal(row?.id, "wave-portal");
	});

	it("releases nothing that is not held, and honours the kind and ids filters", () => {
		assert.deepEqual(releaseRows(inbox(), { project: "ttech" }, "founder", RELEASED_AT), []);
		const held = holdRows(inbox(), {}, "founder", "why", HELD_AT);
		const rows = [...inbox(), ...held];
		assert.deepEqual(
			releaseRows(rows, { kind: "explore" }, "founder", RELEASED_AT).map((row) => row.id),
			["wave-outreach"],
		);
		assert.deepEqual(
			releaseRows(rows, { ids: ["harness-ledger", "wave-portal"] }, "founder", RELEASED_AT).map((row) => row.id),
			["wave-portal", "harness-ledger"],
		);
	});

	it("releases the last row's hold only: a released item stays released", () => {
		const held = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "why", HELD_AT);
		const released = releaseRows([...inbox(), ...held], { project: "ttech", kind: "build" }, "founder", RELEASED_AT);
		const rows = [...inbox(), ...held, ...released];
		assert.deepEqual(
			releaseRows(rows, { project: "ttech", kind: "build" }, "founder", RELEASED_AT),
			[],
			"the open row is what stands now",
		);
	});
});

describe("queue-hold: what the queue reports", () => {
	it("counts what is held now and why, and says nothing is held", () => {
		assert.deepEqual(heldSummary(inbox()), { held: 0, reasons: [] });
		assert.equal(heldLine(heldSummary(inbox())), "nothing held");
		const held = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "slots to exploration", HELD_AT);
		const more = holdRows(inbox(), { ids: ["harness-ledger"] }, "founder", "the ledger waits", HELD_AT);
		const summary = heldSummary([...inbox(), ...held, ...more]);
		assert.equal(summary.held, 3);
		assert.deepEqual(summary.reasons, [
			{ why: "slots to exploration", count: 2 },
			{ why: "the ledger waits", count: 1 },
		]);
		assert.equal(heldLine(summary), "3 items held (2: slots to exploration; 1: the ledger waits)");
	});

	it("drops a released item from the count, and a hold with no reason is still counted", () => {
		const held = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "why", HELD_AT);
		const released = releaseRows([...inbox(), ...held], { ids: ["wave-portal"] }, "founder", RELEASED_AT);
		assert.equal(heldSummary([...inbox(), ...held, ...released]).held, 1);
		const bare = [{ id: "x", status: "held", heldBy: "founder", heldAt: HELD_AT }];
		assert.deepEqual(heldSummary(bare).reasons, [{ why: "no reason given", count: 1 }]);
	});

	it("names the rows it wrote before the holds that stand", () => {
		const summary = heldSummary([...inbox(), ...holdRows(inbox(), { kind: "build" }, "f", "w", HELD_AT)]);
		assert.equal(writtenLine(2, summary), "2 rows written; 3 items held (3: w)");
		assert.equal(writtenLine(1, { held: 0, reasons: [] }), "1 row written; nothing held");
	});
});

describe("queue-hold: the hold and release decisions", () => {
	const hold = (over: Partial<Parameters<typeof planQueueHold>[0]> = {}) =>
		planQueueHold({
			rows: inbox(),
			filter: { project: "ttech", kind: "build" },
			by: "founder",
			why: "why",
			nowIso: HELD_AT,
			...over,
		});

	it("refuses a hold nobody signed, and one with no reason", () => {
		assert.deepEqual(hold({ by: "  " }), { ok: false, reason: "no-approver" });
		assert.deepEqual(hold({ why: "  " }), { ok: false, reason: "no-why" });
		assert.deepEqual(hold({ by: "x".repeat(MAX_APPROVER_LENGTH + 1) }), { ok: false, reason: "bad-approver" });
		const refusal = hold({ by: "" }) as { reason: string };
		assert.equal(holdRefusalLine(refusal.reason as never), "refused: no-approver");
	});

	it("refuses a hold that would hold nothing, so it never looks done", () => {
		assert.deepEqual(hold({ filter: { project: "jobfind" } }), { ok: false, reason: "nothing-to-hold" });
		assert.deepEqual(hold({ filter: { project: "ttech", ids: ["wave-done"] } }), {
			ok: false,
			reason: "nothing-to-hold",
		});
	});

	it("returns the rows to append, trimmed of the name and reason", () => {
		const result = hold({ by: " founder ", why: " slots go to exploration " });
		assert.equal(result.ok, true);
		const held = result.ok ? result.held : [];
		assert.equal(held.length, 2);
		assert.equal(held[0]?.heldBy, "founder");
		assert.equal(held[0]?.heldWhy, "slots go to exploration");
	});

	it("releases held work by name, and refuses a release nobody signed or with nothing held", () => {
		const held = holdRows(inbox(), { project: "ttech", kind: "build" }, "founder", "why", HELD_AT);
		const rows = [...inbox(), ...held];
		const released = planQueueRelease({ rows, filter: { project: "ttech" }, by: "founder", nowIso: RELEASED_AT });
		assert.equal(released.ok, true);
		assert.deepEqual(
			(released.ok ? (released.released ?? []) : []).map((row) => row.id),
			["wave-portal", "wave-pricing"],
		);
		assert.deepEqual(planQueueRelease({ rows, filter: {}, by: "", nowIso: RELEASED_AT }), {
			ok: false,
			reason: "no-approver",
		});
		assert.deepEqual(planQueueRelease({ rows: inbox(), filter: {}, by: "founder", nowIso: RELEASED_AT }), {
			ok: false,
			reason: "nothing-held",
		});
	});
});

/**
 * queue_work: the one write path. Pure, so every refusal and the exact row are checked without a file:
 * who may approve, what the caps refuse, what the engine already holds, and what a gap becomes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { NextMove } from "../../src/core/next-moves.ts";
import type { Portfolio } from "../../src/core/portfolio.ts";
import {
	MAX_APPROVER_LENGTH,
	parseGapMoveId,
	planQueueWork,
	queueRowId,
	queueWorkLine,
	refusalLine,
	type LedgerRow,
	type QueueWorkInput,
	type QueueWorkSpend,
} from "../../src/core/queue-work.ts";

const NOW = "2026-12-15T20:00:00.000Z";

/** ttech gets 70% of the €40 cap; "other" covers every unlisted project. */
const PORTFOLIO: Portfolio = {
	weights: { ttech: 3, jobfind: 0.3 },
	defaultWeight: 0.3,
	spendShare: { ttech: 0.7, other: 0.1 },
	mission: { title: "", steps: [] },
	riskStaleSessions: 3,
};

/** Room to spend, so the cap tests say what they mean: €28 of ttech's €28 share, nothing else. */
const ROOMY: QueueWorkSpend = { portfolio: PORTFOLIO, spentTodayByKey: { ttech: 0 }, dailyCapEur: 40 };

function move(over: Partial<NextMove> & Pick<NextMove, "id" | "project">): NextMove {
	return {
		source: "ledger",
		kind: "build",
		title: over.id,
		estCostEur: 2,
		score: { weight: 3, value: 1, risk: 1.5, unlock: 1, cost: 2, total: 2.25 },
		why: "ttech ×3 · untouched fog · €2",
		...over,
	};
}

function ledgerItem(over: Partial<LedgerRow> & Pick<LedgerRow, "id">): LedgerRow {
	return { state: "held", project: "ttech", kind: "build", title: over.id, estCostEur: 2, ...over };
}

const plan = (over: Partial<QueueWorkInput> & Pick<QueueWorkInput, "move">) =>
	planQueueWork({ approvedBy: "founder", ledger: [], spend: ROOMY, nowIso: NOW, ...over });

test("queue work: an approval without a name is refused, whatever the move", () => {
	const held = ledgerItem({ id: "wave-ttech-portal-1" });
	const m = move({ id: "wave-ttech-portal-1", project: "ttech" });
	assert.deepEqual(plan({ move: m, ledger: [held], approvedBy: "" }), { ok: false, reason: "no-approver" });
	assert.deepEqual(plan({ move: m, ledger: [held], approvedBy: "   " }), { ok: false, reason: "no-approver" });
	assert.deepEqual(plan({ move: { ...m, source: "gap", id: "gap:ttech:portal" }, approvedBy: "" }), {
		ok: false,
		reason: "no-approver",
	});
	assert.ok(plan({ move: m, ledger: [held], approvedBy: " founder " }).ok, "a trimmed name is accepted");
});

test("queue work: a blocked move is refused, and there is no override", () => {
	for (const blockedBy of ["share", "cap", "vetoed"] as const) {
		const m = move({ id: "wave-ttech-portal-1", project: "ttech", blockedBy });
		assert.deepEqual(plan({ move: m, ledger: [ledgerItem({ id: "wave-ttech-portal-1" })] }), {
			ok: false,
			reason: "blocked",
		});
		// A blocked move is refused even when nothing in the ledger holds it, and even for a gap.
		assert.deepEqual(plan({ move: { ...m, source: "gap" }, ledger: [] }), { ok: false, reason: "blocked" });
	}
});

test("queue work: a move that is already queued or running is refused as already-open", () => {
	for (const state of ["queued", "running"]) {
		const m = move({ id: "wave-ttech-portal-1", project: "ttech" });
		assert.deepEqual(plan({ move: m, ledger: [ledgerItem({ id: "wave-ttech-portal-1", state })] }), {
			ok: false,
			reason: "already-open",
		});
	}
});

test("queue work: a move that has already finished on the ledger is refused, not re-queued", () => {
	// Accepted, rejected, exited, failed, dismissed: the engine has had its turn either way.
	for (const state of ["exited", "failed", "dismissed", "accepted", "rejected"]) {
		const m = move({ id: "wave-ttech-portal-1", project: "ttech" });
		assert.deepEqual(plan({ move: m, ledger: [ledgerItem({ id: "wave-ttech-portal-1", state })] }), {
			ok: false,
			reason: "already-open",
		});
	}
});

test("queue work: a ledger move the ledger does not hold is refused as unknown-move", () => {
	// The ledger keeps one row per id, so an id it does not know cannot be named back to the engine.
	const m = move({ id: "wave-gone-1", project: "ttech" });
	assert.deepEqual(plan({ move: m, ledger: [] }), { ok: false, reason: "unknown-move" });
});

test("queue work: a held item is released as one paced row that keeps what the engine knew", () => {
	const held = ledgerItem({
		id: "wave-ttech-portal-1",
		project: "ttech",
		kind: "build",
		title: "Wave the portal",
		frame: "product",
		estCostEur: 2,
		value: { missionStep: "presentation", costOfDelay: "high" },
		unlocks: ["billing"],
	});
	const m = move({ id: "wave-ttech-portal-1", project: "ttech" });
	const result = plan({ move: m, ledger: [held], approvedBy: " cockpit reviewer " });
	assert.equal(result.ok, true);
	if (!result.ok) return;
	assert.deepEqual(result.row, {
		id: "wave-ttech-portal-1",
		project: "ttech",
		kind: "build",
		title: "Wave the portal",
		frame: "product",
		estCostEur: 2,
		value: { missionStep: "presentation", costOfDelay: "high" },
		unlocks: ["billing"],
		status: "open",
		source: "pace-wave",
		approvedBy: "cockpit reviewer",
		approvedAt: NOW,
		planRef: "next_moves",
	});
	assert.ok(!("state" in result.row), "the ledger's state is not an inbox field");
});

test("queue work: a gap becomes a new explore row for its area", () => {
	const m = move({
		id: "gap:ttech:portal-and-editor",
		source: "gap",
		project: "ttech",
		kind: "explore",
		title: "Explore Portal & Editor",
		estCostEur: 1.5,
	});
	const result = plan({ move: m, ledger: [] });
	assert.equal(result.ok, true);
	if (!result.ok) return;
	const expectedId = "nm-ttech-portal-and-editor-" + Date.parse(NOW).toString(36);
	assert.equal(queueRowId("ttech", "portal-and-editor", NOW), expectedId);
	assert.deepEqual(result.row, {
		id: expectedId,
		project: "ttech",
		kind: "explore",
		title: "Explore Portal & Editor",
		estCostEur: 1.5,
		unlocks: [],
		status: "open",
		source: "pace-wave",
		approvedBy: "founder",
		approvedAt: NOW,
		planRef: "next_moves",
	});
});

test("queue work: two approvals of the same gap are two rows, at different times", () => {
	const m = move({ id: "gap:ttech:portal-and-editor", source: "gap", project: "ttech", kind: "explore" });
	const first = plan({ move: m });
	const second = plan({ move: m, nowIso: "2026-12-15T20:05:00.000Z" });
	assert.ok(first.ok && second.ok);
	if (!first.ok || !second.ok) return;
	assert.notEqual(first.row.id, second.row.id);
	assert.match(second.row.id, /^nm-ttech-portal-and-editor-/);
});

test("queue work: a gap id parses to its project and area, and anything else does not", () => {
	assert.deepEqual(parseGapMoveId("gap:ttech:portal-and-editor"), { project: "ttech", areaId: "portal-and-editor" });
	assert.equal(parseGapMoveId("wave-ttech-portal"), undefined);
	assert.equal(parseGapMoveId("gap:ttech"), undefined);
	assert.equal(parseGapMoveId("gap::portal"), undefined);
	assert.equal(parseGapMoveId("gap:ttech:"), undefined);
});

test("queue work: the answer names the row, its cost and the project share left", () => {
	const m = move({ id: "wave-ttech-portal-1", project: "ttech", estCostEur: 2 });
	const result = plan({ move: m, ledger: [ledgerItem({ id: "wave-ttech-portal-1" })] });
	assert.ok(result.ok);
	if (!result.ok) return;
	assert.equal(queueWorkLine(result.row, 5.5), "queued wave-ttech-portal-1 (€2, ttech share left €5.50)");
	assert.equal(queueWorkLine(result.row, Number.NaN), "queued wave-ttech-portal-1 (€2, ttech share left €0.00)");
	assert.equal(refusalLine("blocked"), "refused: blocked");
	assert.equal(refusalLine("already-open"), "refused: already-open");
	assert.equal(refusalLine("no-approver"), "refused: no-approver");
	assert.equal(refusalLine("bad-approver"), "refused: bad-approver");
	assert.equal(refusalLine("unknown-move"), "refused: unknown-move");
});

test("queue work: a move over its project's share is refused at write time, whatever the ranking said", () => {
	// ttech's share is €40 × 0.7 = €28. The move was ranked before €27 of ttech spend landed, and its
	// €2 no longer fits in the €1 that is left.
	const m = move({ id: "wave-ttech-portal-1", project: "ttech", estCostEur: 2 });
	const held = ledgerItem({ id: "wave-ttech-portal-1" });
	const spend: QueueWorkSpend = { portfolio: PORTFOLIO, spentTodayByKey: { ttech: 27 }, dailyCapEur: 40 };
	assert.deepEqual(plan({ move: m, ledger: [held], spend }), { ok: false, reason: "blocked" });
	// €2 into exactly €2 left still fits: the refusal is the overspend, not a rounding wobble.
	assert.equal(plan({ move: m, ledger: [held], spend: { ...spend, spentTodayByKey: { ttech: 26 } } }).ok, true);
});

test("queue work: a move over the daily cap is refused at write time, whatever the ranking said", () => {
	// ttech's share is (€40 × 0.7) − €20 = €8, so the share allows it; the day's cap does not.
	const m = move({ id: "wave-ttech-portal-1", project: "ttech", estCostEur: 2 });
	const held = ledgerItem({ id: "wave-ttech-portal-1" });
	const spend: QueueWorkSpend = { portfolio: PORTFOLIO, spentTodayByKey: { ttech: 20, other: 19 }, dailyCapEur: 40 };
	assert.deepEqual(plan({ move: m, ledger: [held], spend }), { ok: false, reason: "blocked" });
	assert.equal(
		plan({ move: m, ledger: [held], spend: { ...spend, spentTodayByKey: { ttech: 20, other: 18 } } }).ok,
		true,
	);
});

test("queue work: a gap over its share is refused too, so no source skips the caps", () => {
	const m = move({ id: "gap:ttech:portal", source: "gap", project: "ttech", kind: "explore", estCostEur: 2 });
	const spend: QueueWorkSpend = { portfolio: PORTFOLIO, spentTodayByKey: { ttech: 27 }, dailyCapEur: 40 };
	assert.deepEqual(plan({ move: m, ledger: [], spend }), { ok: false, reason: "blocked" });
});

test("queue work: a released item is capped on its own estimate, not the move's", () => {
	// The ledger says the item costs €5 and the move was ranked at €2; €4 of ttech's €28 share is left.
	// The released row spends the ledger's €5, so it must be refused even though the move's €2 would fit.
	const held = ledgerItem({ id: "wave-ttech-portal-1", project: "ttech", estCostEur: 5 });
	const m = move({ id: "wave-ttech-portal-1", project: "ttech", estCostEur: 2 });
	const spend: QueueWorkSpend = { portfolio: PORTFOLIO, spentTodayByKey: { ttech: 24 }, dailyCapEur: 40 };
	assert.deepEqual(plan({ move: m, ledger: [held], spend }), { ok: false, reason: "blocked" });
});

test("queue work: an approver name longer than the cap is refused, and a name at the cap is kept", () => {
	const m = move({ id: "wave-ttech-portal-1", project: "ttech" });
	const held = ledgerItem({ id: "wave-ttech-portal-1" });
	const long = "a".repeat(MAX_APPROVER_LENGTH + 1);
	assert.deepEqual(plan({ move: m, ledger: [held], approvedBy: long }), { ok: false, reason: "bad-approver" });
	assert.deepEqual(plan({ move: m, ledger: [held], approvedBy: " " + long + " " }), {
		ok: false,
		reason: "bad-approver",
	});
	const at = plan({ move: m, ledger: [held], approvedBy: "b".repeat(MAX_APPROVER_LENGTH) });
	assert.equal(at.ok, true);
	if (!at.ok) return;
	assert.equal(at.row.approvedBy.length, MAX_APPROVER_LENGTH, "a name at the cap is stored trimmed, whole");
});

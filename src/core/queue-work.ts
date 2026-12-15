/**
 * queue_work: approve one ranked move into the engine's inbox, within the caps (plan: portfolio
 * control surface, Task 6).
 *
 * Pure. It decides whether an approval may become a row and what that row says; the caller does the
 * append through the EngineInbox port. The refusals are the point: a blocked move, a move the engine
 * already holds, and an approval that does not name a human all stop here, and none can be overridden.
 */
import type { QueuedRow } from "./engine-inbox-port.ts";
import type { NextMove } from "./next-moves.ts";
import { type Portfolio, spendHeadroomEur } from "./portfolio.ts";
import type { InboxRow } from "./work-ledger.ts";

export type QueueWorkRefusal = "no-approver" | "bad-approver" | "blocked" | "already-open" | "unknown-move";

export type QueueWorkResult = { ok: true; row: QueuedRow } | { ok: false; reason: QueueWorkRefusal };

/** The slice of a ledger item this decision needs. */
export type LedgerRow = Pick<InboxRow, "id"> &
	Partial<Pick<InboxRow, "project" | "kind" | "frame" | "title" | "estCostEur" | "value" | "unlocks" | "source">> & {
		state: string;
	};

/**
 * Today's spend and today's cap, as the ranking saw them. The rows this module writes are checked
 * against live figures again, so a stale approval cannot spend past a share or the cap.
 */
export interface QueueWorkSpend {
	portfolio: Portfolio;
	spentTodayByKey: Record<string, number>;
	dailyCapEur: number;
}

export interface QueueWorkInput {
	/** The move the caller approved, already ranked and capped. */
	move: NextMove;
	/** Who approves it. Required: nothing is queued anonymously. */
	approvedBy: string;
	/** The ledger the move's state is read from: what the engine already holds is not queued twice. */
	ledger: LedgerRow[];
	/** Today's spend per share key and the cap it counts against. */
	spend: QueueWorkSpend;
	nowIso: string;
}

/** The source every row this module writes carries: the engine dispatches it without asking again. */
const PACED_SOURCE = "pace-wave";
const GAP_PREFIX = "gap:";
/** The longest approver name a row carries: a name, not a paragraph pasted into the inbox. */
export const MAX_APPROVER_LENGTH = 120;

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A cost of nothing (or nonsense) spends nothing; anything else is what the row will cost. */
const costOf = (move: NextMove): number =>
	typeof move.estCostEur === "number" && Number.isFinite(move.estCostEur) ? Math.max(0, move.estCostEur) : 0;

/**
 * Why the caps refuse the row, or undefined when they allow it. Both are re-checked against the
 * figures passed in: the project's share first, then the day's cap over everything already spent.
 */
function capRefusal(spend: QueueWorkSpend, project: string, cost: number): "share" | "cap" | undefined {
	const headroom = spendHeadroomEur(spend.portfolio, project, spend.spentTodayByKey, spend.dailyCapEur);
	if (cost > headroom) return "share";
	const spentTotal = Object.values(spend.spentTodayByKey).reduce(
		(sum, spent) => sum + (typeof spent === "number" && Number.isFinite(spent) ? spent : 0),
		0,
	);
	const cap = Number.isFinite(spend.dailyCapEur) ? Math.max(0, spend.dailyCapEur) : 0;
	return spentTotal + cost > cap ? "cap" : undefined;
}

/**
 * The id a gap move becomes: `nm-<project>-<areaId>-<base36 time>`. Readable in the inbox, and unique
 * per approval, so two approvals of the same area stay two rows of history.
 */
export function queueRowId(project: string, areaId: string, nowIso: string): string {
	const ms = Date.parse(nowIso);
	const stamp = (Number.isFinite(ms) ? ms : 0).toString(36);
	return ["nm", project.trim(), areaId.trim(), stamp].filter((part) => part !== "").join("-");
}

/** A gap move's project and area, from `gap:<project>:<areaId>`; anything else is not a gap. */
export function parseGapMoveId(id: string): { project: string; areaId: string } | undefined {
	if (!id.startsWith(GAP_PREFIX)) return undefined;
	const rest = id.slice(GAP_PREFIX.length);
	const at = rest.indexOf(":");
	if (at <= 0 || at === rest.length - 1) return undefined;
	return { project: rest.slice(0, at), areaId: rest.slice(at + 1) };
}

const rowOf = (
	fields: Partial<InboxRow> & Pick<InboxRow, "id">,
	approvedBy: string,
	approvedAt: string,
): QueuedRow => ({
	...fields,
	status: "open",
	source: PACED_SOURCE,
	approvedBy,
	approvedAt,
	planRef: "next_moves",
});

/** A gap move's row: a fresh explore for the area the gap names, stamped with the approval. */
function gapRow(move: NextMove, approvedBy: string, approvedAt: string): QueuedRow {
	const gap = parseGapMoveId(move.id);
	const project = gap?.project ?? move.project;
	const areaId = gap?.areaId ?? move.title.replace(/^Explore /, "");
	return rowOf(
		{
			id: queueRowId(project, areaId, approvedAt),
			project,
			kind: move.kind,
			title: move.title,
			estCostEur: move.estCostEur,
			unlocks: [],
		},
		approvedBy,
		approvedAt,
	);
}

/** A held ledger item, released: its own row, now paced, stamped with the approval. */
function releasedRow(item: LedgerRow, move: NextMove, approvedBy: string, approvedAt: string): QueuedRow {
	const { state: _state, ...fields } = item;
	return rowOf(
		{
			...fields,
			id: item.id,
			project: item.project ?? move.project,
			kind: item.kind ?? move.kind,
			title: item.title ?? move.title,
			estCostEur: item.estCostEur ?? move.estCostEur,
		},
		approvedBy,
		approvedAt,
	);
}

/** One line a Commander reads instead of the row: `queued <id> (€x, <project> share left €y)`. */
export function queueWorkLine(row: QueuedRow, projectShareLeftEur: number): string {
	const left = Number.isFinite(projectShareLeftEur) ? Math.max(0, projectShareLeftEur) : 0;
	return `queued ${row.id} (€${row.estCostEur ?? 0}, ${row.project ?? "other"} share left €${left.toFixed(2)})`;
}

export function refusalLine(reason: QueueWorkRefusal): string {
	return "refused: " + reason;
}

/**
 * The decision: one row to append, or the single reason it cannot be. The order is the reason a caller
 * reads first: no approver (nothing is queued anonymously), an approver name too long to be one, a
 * blocked move (the caps are not negotiable), the caps re-checked against live spend, a move the
 * engine already holds, and only then a move that cannot be named at all.
 */
export function planQueueWork(input: QueueWorkInput): QueueWorkResult {
	const approvedBy = trimmed(input.approvedBy);
	if (approvedBy === "") return { ok: false, reason: "no-approver" };
	if (approvedBy.length > MAX_APPROVER_LENGTH) return { ok: false, reason: "bad-approver" };

	const move = input.move;
	if (move.blockedBy !== undefined) return { ok: false, reason: "blocked" };

	// The row is what spends, so the caps are checked on its cost here, not only where it was ranked:
	// no caller can append a row over its share or over the day's cap.
	if (capRefusal(input.spend, move.project, costOf(move)) !== undefined) return { ok: false, reason: "blocked" };

	const existing = input.ledger.find((item) => item.id === move.id);
	if (existing?.state === "held") {
		// The released row carries the ledger's own estimate, so that is the cost the caps see.
		const released = {
			...move,
			project: existing.project ?? move.project,
			estCostEur: existing.estCostEur ?? move.estCostEur,
		};
		if (capRefusal(input.spend, released.project, costOf(released)) !== undefined)
			return { ok: false, reason: "blocked" };
		return { ok: true, row: releasedRow(existing, move, approvedBy, input.nowIso) };
	}

	// A gap has no ledger row of its own: it is a fresh explore for an area nobody is looking at.
	if (move.source === "gap") return { ok: true, row: gapRow(move, approvedBy, input.nowIso) };

	// Every other move comes from the ledger, so one that is queued, running, paced or simply gone from
	// the ledger is work the engine already has: approving it again would run it twice.
	if (existing !== undefined) return { ok: false, reason: "already-open" };
	return { ok: false, reason: "unknown-move" };
}

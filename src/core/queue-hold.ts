/**
 * Holding and releasing engine work items (plan: control surface, cs22).
 *
 * The founder sometimes wants the engine to stop taking a kind of work (cs22: all TTech builds hold so
 * the slots go to exploration). The inbox is append-only and its last row for an id wins, so holding an
 * item is one appended row that says so, naming who held it and why, and releasing it is the row that
 * says open again. Neither touches what is already there, and both stay on record for a reader.
 *
 * The engine must skip any status other than "open" (it skips done and closed today, and may or may not
 * know "held" yet). A hold can therefore be written two ways: status "held", which needs the engine to
 * skip it, or status "closed" with the held fields, which the engine already refuses to run. The fields
 * are what the ledger and the queue panel read, so both work today.
 */
import type { EngineInbox, QueuedRow } from "./engine-inbox-port.ts";
import type { InboxRow } from "./work-ledger.ts";

/** The status a held row carries once the engine skips it. */
export const HELD_STATUS = "held";

/** What a hold writes when the engine does not skip "held" yet: the status it already skips. */
export const HELD_STATUS_UNTIL_ENGINE_SKIPS_IT = "closed";

/** The held fields, on InboxRow but not on QueuedRow's status literals, so both row shapes may carry them. */
export interface HeldFields {
	/** Who held the item. Required: nothing is held anonymously (P8). */
	heldBy?: string;
	/** Why it is held, in the holder's words. */
	heldWhy?: string;
	/** When it was held. */
	heldAt?: string;
	/** Who released it, and when; the row that did is a queued row the engine runs. */
	releasedBy?: string;
	releasedAt?: string;
}

/** One inbox row as a hold sees it: the append-only file's own row, with whatever status it carries. */
export type HoldableRow = InboxRow & HeldFields & { status?: string };

/** A row that says its item is held: either hold status, with the hold's fields. */
export type HeldRow = InboxRow & HeldFields & { status: string; heldBy: string };

/** What a hold or release appends: an inbox row stamped with who did it. */
export type HoldAppendRow = InboxRow & HeldFields & { status: string };

export interface HoldFilter {
	/** Only items of this kind, as the inbox spells its kinds (build, explore, ...). */
	kind?: string;
	/** Only these ids, instead of every id the other filters match. */
	ids?: readonly string[];
	/** Only items of this project. */
	project?: string;
}

/** The longest name and reason a row carries: a name, not a paragraph pasted into the inbox. */
export const MAX_APPROVER_LENGTH = 120;
export const MAX_WHY_LENGTH = 280;

export type QueueHoldRefusal = "no-approver" | "bad-approver" | "no-why" | "nothing-to-hold" | "nothing-held";

export type QueueHoldResult = { ok: true; held: HeldRow[] } | { ok: false; reason: QueueHoldRefusal };

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const lower = (value: unknown): string => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** Held means held by its fields; an engine status guess is not a hold. */
export function isHeld(row: HoldableRow): boolean {
	return trimmed(row.heldBy) !== "" && trimmed(row.heldAt) !== "";
}

/** True when the filter asks for this row: kind and project compare as the inbox spells them. */
function matches(row: HoldableRow, filter: HoldFilter): boolean {
	const ids = filter.ids;
	if (ids !== undefined && ids.length > 0 && !ids.includes(row.id)) return false;
	if (trimmed(filter.kind) !== "" && lower(row.kind) !== lower(filter.kind)) return false;
	if (trimmed(filter.project) !== "" && lower(row.project) !== lower(filter.project)) return false;
	return true;
}

/** The status a hold writes: "held" when asked for, else the one the engine already skips. */
function holdStatus(heldStatus: string | undefined): string {
	return heldStatus === HELD_STATUS ? HELD_STATUS : HELD_STATUS_UNTIL_ENGINE_SKIPS_IT;
}

/** The rows already in the inbox, newest last: a later row for one id is what stands. */
function latestById(rows: readonly HoldableRow[]): Map<string, HoldableRow> {
	const latest = new Map<string, HoldableRow>();
	for (const row of rows) if (typeof row.id === "string" && row.id !== "") latest.set(row.id, row);
	return latest;
}

/**
 * The rows to append to hold work: a copy of every open, not-started item the filter names, carrying
 * the hold's who, why and when. An item already held, started or finished matches nothing, and an id
 * the inbox does not hold is not invented: a hold only ever answers work that is queued.
 */
export function holdRows(
	rows: readonly HoldableRow[],
	filter: HoldFilter,
	by: string,
	why: string,
	heldAt: string,
	heldStatus?: string,
): HeldRow[] {
	const out: HeldRow[] = [];
	for (const row of latestById(rows).values()) {
		if (row.status !== "open" || isHeld(row)) continue;
		if (!matches(row, filter)) continue;
		const { status: _status, ...fields } = row;
		out.push({
			...fields,
			status: holdStatus(heldStatus),
			heldBy: by.trim(),
			heldWhy: why.trim(),
			heldAt,
		});
	}
	return out;
}

/**
 * The rows to append to release held work: a copy of every held item the filter names, open again and
 * stamped with who released it and when. Releasing is approval, so the row is a queued row the engine
 * dispatches: the hold's fields are gone from it and the release is on record instead.
 */
export function releaseRows(
	rows: readonly HoldableRow[],
	filter: HoldFilter,
	by: string,
	releasedAt: string,
): QueuedRow[] {
	const out: QueuedRow[] = [];
	for (const row of latestById(rows).values()) {
		if (!isHeld(row) || !matches(row, filter)) continue;
		const { status: _status, heldBy: _heldBy, heldWhy: _heldWhy, heldAt: _heldAt, ...fields } = row;
		out.push({
			...fields,
			status: "open",
			source: "pace-wave",
			approvedBy: by.trim(),
			approvedAt: releasedAt,
			planRef: "next_moves",
			releasedBy: by.trim(),
			releasedAt,
		} as QueuedRow);
	}
	return out;
}

export interface HeldSummary {
	/** How many items the inbox holds right now. */
	held: number;
	/** Each hold's reason and how many items it covers, largest first. */
	reasons: { why: string; count: number }[];
}

/** What the queue says about its holds, for the MCP line and the Cockpit's queue panel. */
export function heldSummary(rows: readonly HoldableRow[]): HeldSummary {
	const reasons = new Map<string, number>();
	for (const row of latestById(rows).values()) {
		if (!isHeld(row)) continue;
		const why = trimmed(row.heldWhy) || "no reason given";
		reasons.set(why, (reasons.get(why) ?? 0) + 1);
	}
	return {
		held: [...reasons.values()].reduce((sum, n) => sum + n, 0),
		reasons: [...reasons.entries()]
			.map(([why, count]) => ({ why, count }))
			.sort((a, b) => b.count - a.count || a.why.localeCompare(b.why)),
	};
}

/** One line a reader reads instead of the rows: `12 items held (9: <why>; 3: <why>)`. */
export function heldLine(summary: HeldSummary): string {
	if (summary.held === 0) return "nothing held";
	const reasons = summary.reasons.map((reason) => reason.count + ": " + reason.why).join("; ");
	return `${summary.held} ${summary.held === 1 ? "item" : "items"} held (${reasons})`;
}

/** What a hold or release did, as one line: the rows written, then the holds that stand. */
export function writtenLine(written: number, summary: HeldSummary): string {
	return `${written} ${written === 1 ? "row" : "rows"} written; ${heldLine(summary)}`;
}

/**
 * The whole queue_hold decision, pure: a name and a reason are required (P8), the items are picked from
 * what the inbox actually holds, and only the rows to append come back. A filter that names nothing to
 * hold refuses, so a hold that would do nothing never looks done.
 */
export function planQueueHold(input: {
	rows: readonly HoldableRow[];
	filter: HoldFilter;
	by: string;
	why: string;
	nowIso: string;
	heldStatus?: string;
}): QueueHoldResult {
	const by = trimmed(input.by);
	if (by === "") return { ok: false, reason: "no-approver" };
	if (by.length > MAX_APPROVER_LENGTH) return { ok: false, reason: "bad-approver" };
	const why = trimmed(input.why);
	if (why === "") return { ok: false, reason: "no-why" };
	if (why.length > MAX_WHY_LENGTH) return { ok: false, reason: "bad-approver" };
	const held = holdRows(input.rows, input.filter, by, why, input.nowIso, input.heldStatus);
	if (held.length === 0) return { ok: false, reason: "nothing-to-hold" };
	return { ok: true, held };
}

/** The whole queue_release decision, pure: a name is required, and only held work is released. */
export function planQueueRelease(input: {
	rows: readonly HoldableRow[];
	filter: HoldFilter;
	by: string;
	nowIso: string;
}): QueueHoldResult & { released?: QueuedRow[] } {
	const by = trimmed(input.by);
	if (by === "") return { ok: false, reason: "no-approver" };
	if (by.length > MAX_APPROVER_LENGTH) return { ok: false, reason: "bad-approver" };
	const released = releaseRows(input.rows, input.filter, by, input.nowIso);
	if (released.length === 0) return { ok: false, reason: "nothing-held" };
	return { ok: true, held: [], released };
}

/** Append rows through the port, in order. A hold and a release are both only ever an append. */
export function appendRows(inbox: Pick<EngineInbox, "append">, rows: readonly QueuedRow[]): void {
	for (const row of rows) inbox.append(row);
}

export function holdRefusalLine(reason: QueueHoldRefusal): string {
	return "refused: " + reason;
}

/**
 * Review lanes for the Command Center (docs/design.md §3.5; review-queue.ts holds the queue itself).
 *
 * A reviewer's day has four kinds of judgement in it, and they cost different things to make: a
 * testability decision is a reading of evidence, a claims decision is a check against an oracle, a
 * look decision needs a screenshot squinted at, and a cross-project decision needs the terms of the
 * project that asked. This module sorts the pending items of the queue into those lanes, says how big
 * each change was, how long it has waited and why it sits where it does, oldest first in each lane.
 *
 * Pure: no fs, http or process code. Lanes are decided from the item alone, except "other projects",
 * which needs the project that asked for the review (the caller knows it).
 */
import type { ReviewItem } from "./review-queue.ts";

export type Lane = "testability" | "claims" | "look" | "other-projects";

/** Testability wording in a title or frame: a fixture, a harness, a probe, the word itself. */
const TESTABILITY = /testab|fixture|harness|\bprobe/i;

/** A no-false-claims oracle, or a title that says the work is about claims. */
const CLAIMS = /no-false-claim|false.claim|\bclaim/i;

/** A look at money, compliance, auth or patient data needs eyes, whatever the diff size. */
const LOOK = /money|compliance|auth|patient/i;

/** A change over this many files is too wide to judge from the diff alone. */
export const LOOK_FILE_LIMIT = 10;

/** The change size a self-gate verdict recorded for an item, when the run's outcome.json has it. */
export interface SelfGateSize {
	/** Files the staged diff touched. */
	files?: number;
	/** Lines the staged diff added. */
	added?: number;
	/** Lines the staged diff deleted. */
	deleted?: number;
}

/** One pending item placed in a lane, with the facts a reviewer triages it by. */
export interface LaneItem {
	id: string;
	item: ReviewItem;
	lane: Lane;
	/** The self-gate's size of the change, when the run recorded one. */
	size?: SelfGateSize;
	/** Whole hours since the item appeared, never negative. */
	ageHours: number;
	/** One line saying why this item is in this lane. */
	reason: string;
}

/**
 * Every size a verdict might carry, by the names the gates use: the self-gate's staged diff
 * (`files`/`added`/`deleted`) and a changed-files list. Unknown fields are ignored.
 */
export function selfGateSizeOf(verdict: unknown): SelfGateSize | undefined {
	if (!verdict || typeof verdict !== "object" || Array.isArray(verdict)) return undefined;
	const row = verdict as Record<string, unknown>;
	const count = (v: unknown): number | undefined =>
		typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
	const size: SelfGateSize = {};
	const files = count(row.files) ?? (Array.isArray(row.filesChanged) ? row.filesChanged.length : undefined);
	if (files !== undefined) size.files = files;
	const added = count(row.added) ?? count(row.insertions);
	if (added !== undefined) size.added = added;
	const deleted = count(row.deleted) ?? count(row.deletions);
	if (deleted !== undefined) size.deleted = deleted;
	return Object.keys(size).length > 0 ? size : undefined;
}

/** The lane an item belongs to, and the reason line that says so. */
export function classifyItem(item: ReviewItem, project?: string, size?: SelfGateSize): { lane: Lane; reason: string } {
	if (item.project !== undefined && project !== undefined && item.project.toLowerCase() !== project.toLowerCase())
		return {
			lane: "other-projects",
			reason: `project ${item.project} is not ${project}: needs the terms of the project that asked`,
		};
	const title = item.title;
	const frame = item.frame ?? "";
	const text = `${title} ${frame}`;
	if (TESTABILITY.test(text))
		return {
			lane: "testability",
			reason: `testability wording in "${(TESTABILITY.exec(text) ?? [""])[0]}": judge the evidence, not the build`,
		};
	if (CLAIMS.test(text))
		return {
			lane: "claims",
			reason: `claims oracle in "${(CLAIMS.exec(text) ?? [""])[0]}": the claim is the thing to check`,
		};
	const hit = LOOK.exec(text);
	if (hit) return { lane: "look", reason: `"${hit[0]}" in the title: needs a look, not a diff read` };
	if (size?.files !== undefined && size.files > LOOK_FILE_LIMIT)
		return { lane: "look", reason: `${size.files} files changed: too wide to judge from the diff` };
	return { lane: "look", reason: "no testability, claims or cross-project signal: judge it by looking" };
}

/** Whole hours between two instants, floored at zero so a clock skew never reads as a debt. */
function hoursBetween(fromIso: string, now: Date): number {
	const from = Date.parse(fromIso);
	if (Number.isNaN(from)) return 0;
	return Math.max(0, Math.floor((now.getTime() - from) / 3_600_000));
}

/**
 * Group the pending items of a review queue into lanes: only undecided items are a reviewer's work,
 * oldest first within a lane, and the lanes keep the order testability, claims, look, other-projects
 * (a testability decision is the cheapest and the one that unblocks the most).
 */
export function buildReviewLanes(
	items: readonly ReviewItem[],
	now: Date = new Date(),
	opts: { project?: string; sizes?: Readonly<Record<string, SelfGateSize | undefined>> } = {},
): LaneItem[] {
	const lanes: LaneItem[] = [];
	for (const item of items) {
		if (item.state !== "pending") continue;
		const size = opts.sizes?.[item.id];
		const { lane, reason } = classifyItem(item, opts.project, size);
		const ageHours = hoursBetween(item.createdAt, now);
		lanes.push({ id: item.id, item, lane, ...(size ? { size } : {}), ageHours, reason });
	}
	const order: Record<Lane, number> = { testability: 0, claims: 1, look: 2, "other-projects": 3 };
	return lanes.sort(
		(a, b) =>
			order[a.lane] - order[b.lane] ||
			Date.parse(a.item.createdAt) - Date.parse(b.item.createdAt) ||
			a.id.localeCompare(b.id),
	);
}

/**
 * The two decision-loop writes the Notice Board offers (docs/decision-loop.md §3): `Knot / Defer`
 * and `Refute oracle`. Both are append-only JSONL rows in the project's Vault. Pure: the UI adapter
 * appends, this module decides the row shape, the id and what makes a row invalid.
 */

export const NOTE_LIMIT = 4000;

export type NoteKind = "knot" | "refute";

export interface KnotNote {
	id: string;
	ts: string;
	project: string;
	subsystem: string;
	findingTitle: string;
	rationale: string;
	wakeTrigger: string;
}

export interface RefuteNote {
	id: string;
	ts: string;
	project: string;
	subsystem: string;
	refutedClaim: string;
	correction: string;
}

/** Every field a note requires, per kind. A knot without a wake-up trigger would never resurface. */
const REQUIRED: Record<NoteKind, string[]> = {
	knot: ["project", "subsystem", "findingTitle", "rationale", "wakeTrigger"],
	refute: ["project", "subsystem", "refutedClaim", "correction"],
};

/** The fields that are echoed into the row, in the order a human reads them. */
const FIELDS: Record<NoteKind, string[]> = {
	knot: ["project", "subsystem", "findingTitle", "rationale", "wakeTrigger"],
	refute: ["project", "subsystem", "refutedClaim", "correction"],
};

export function validateNote(kind: NoteKind, input: Record<string, unknown>): string[] {
	return REQUIRED[kind].filter((field) => !str(input[field])).map((field) => `${field} is required`);
}

/**
 * Build one note row. The id is `<kind>-<epoch ms>`; a row written in the same millisecond as one
 * already in `taken` gets a `-2`, `-3` suffix, so ids stay unique without a clock dependency.
 */
export function buildNote<T extends KnotNote | RefuteNote>(
	kind: NoteKind,
	input: Record<string, unknown>,
	ts: string,
	taken: Set<string> = new Set(),
): T {
	const prefix = kind === "knot" ? "knot" : "cal";
	const base = `${prefix}-${Date.parse(ts)}`;
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
	const row: Record<string, string> = { id, ts };
	for (const field of FIELDS[kind]) row[field] = str(input[field]).slice(0, NOTE_LIMIT);
	row.project = row.project!.toLowerCase();
	return row as unknown as T;
}

function str(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

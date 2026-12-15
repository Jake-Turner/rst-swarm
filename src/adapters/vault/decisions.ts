/**
 * Vault persistence for the Notice Board (docs/decision-loop.md §3.1–§3.2).
 *
 * The founder's acts leave the front page but never leave the Vault: each act is one append-only JSONL
 * row under `vault/<project>/decisions.jsonl`, each refuted oracle one row under
 * `vault/<project>/calibrations.jsonl`. Reads tolerate a torn tail (a writer died mid-line) the same
 * way the run readers do, so a crash costs at most the row being written.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	activeDecisions,
	annotateDecisions,
	type AnnotatedDecision,
	canonicalSubsystem,
	type DecisionRecord,
	type DecisionUndoRecord,
	type FounderAct,
	type Frame,
	type OracleCalibration,
} from "../../core/decision-loop.ts";

export const DECISIONS_FILE = "decisions.jsonl";
export const CALIBRATIONS_FILE = "calibrations.jsonl";

/** Every path segment is plain: no traversal, no hidden files, no absolute or empty segments. */
function safeSegment(segment: string): boolean {
	return segment !== "" && segment !== "." && segment !== ".." && !segment.startsWith(".") && !/[\\/]/.test(segment);
}

export function decisionsPath(vaultDir: string, project: string): string {
	return join(vaultDir, project, DECISIONS_FILE);
}

export function calibrationsPath(vaultDir: string, project: string): string {
	return join(vaultDir, project, CALIBRATIONS_FILE);
}

/** The rows of one JSONL file; a missing file is empty and an unparsable line is skipped. */
export function readJsonlRows<T>(path: string): T[] {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	const rows: T[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			rows.push(JSON.parse(line) as T);
		} catch {
			// torn tail: a writer died mid-line
		}
	}
	return rows;
}

function appendRow(path: string, row: unknown): string {
	mkdirSync(dirname(path), { recursive: true });
	appendFileSync(path, `${JSON.stringify(row)}\n`);
	return path;
}

/** The Vault's project directories, sorted; empty when the Vault does not exist yet. */
export function vaultProjects(vaultDir: string): string[] {
	if (!existsSync(vaultDir)) return [];
	try {
		return readdirSync(vaultDir)
			.filter((entry) => safeSegment(entry) && statSync(join(vaultDir, entry)).isDirectory())
			.sort();
	} catch {
		return [];
	}
}

const FRAMES: readonly string[] = ["intention", "discipline", "testability", "realization"];
const ACTS: readonly string[] = ["act", "knot", "refute"];
const EPISTEMIC: readonly string[] = ["corroborated", "intermittent", "hunch", "blind-spot"];

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

/** One stored row, or null when it cannot be read back as a decision (a hand-edited or older row). */
function asDecision(row: unknown, project: string): DecisionRecord | null {
	if (!row || typeof row !== "object") return null;
	const raw = row as Record<string, unknown>;
	if (raw.kind === "undo") return null;
	const id = str(raw.id).trim();
	if (!id) return null;
	const owner = str(raw.project) || project;
	const frame = FRAMES.includes(str(raw.frame)) ? (str(raw.frame) as Frame) : "discipline";
	const act = ACTS.includes(str(raw.act)) ? (str(raw.act) as FounderAct) : "act";
	const epistemic = EPISTEMIC.includes(str(raw.epistemic))
		? (str(raw.epistemic) as DecisionRecord["epistemic"])
		: "hunch";
	const trigger =
		raw.wakeTrigger && typeof raw.wakeTrigger === "object" ? (raw.wakeTrigger as Record<string, unknown>) : {};
	const paths = Array.isArray(trigger.paths) ? trigger.paths.filter((p): p is string => typeof p === "string") : [];
	const milestone = str(trigger.milestone).trim();
	const wakeTrigger =
		act === "knot" && (paths.length > 0 || milestone)
			? { ...(paths.length > 0 ? { paths } : {}), ...(milestone ? { milestone } : {}) }
			: undefined;
	const by = str(raw.by).trim();
	return {
		id,
		project: owner,
		subsystem: canonicalSubsystem(owner, str(raw.subsystem)),
		frame,
		epistemic,
		act,
		title: str(raw.title),
		...(str(raw.rationale).trim() ? { rationale: str(raw.rationale) } : {}),
		...(wakeTrigger ? { wakeTrigger } : {}),
		...(by ? { by } : {}),
		ts: str(raw.ts),
	};
}

function asUndo(row: unknown, project: string): DecisionUndoRecord | null {
	if (!row || typeof row !== "object") return null;
	const raw = row as Record<string, unknown>;
	if (raw.kind !== "undo") return null;
	const targetId = str(raw.targetId).trim();
	if (!targetId) return null;
	const reason = str(raw.reason).trim();
	return {
		kind: "undo",
		targetId,
		project: str(raw.project) || project,
		by: str(raw.by).trim() || "pm",
		...(reason ? { reason } : {}),
		ts: str(raw.ts),
	};
}

/** Every undo event recorded for a project, oldest first. */
export function readDecisionUndos(vaultDir: string, project: string): DecisionUndoRecord[] {
	if (!safeSegment(project)) return [];
	return readJsonlRows<unknown>(decisionsPath(vaultDir, project))
		.map((row) => asUndo(row, project))
		.filter((u): u is DecisionUndoRecord => u !== null);
}

/** Every active (non-undone) decision recorded for a project, oldest first. */
export function readDecisions(vaultDir: string, project: string): DecisionRecord[] {
	if (!safeSegment(project)) return [];
	const rows = readJsonlRows<unknown>(decisionsPath(vaultDir, project));
	const all = rows.map((row) => asDecision(row, project)).filter((d): d is DecisionRecord => d !== null);
	const undos = rows.map((row) => asUndo(row, project)).filter((u): u is DecisionUndoRecord => u !== null);
	return activeDecisions(all, undos);
}

/** Full decision history (active + undone) for the PM Async Review / Undo Log. */
export function readDecisionHistory(vaultDir: string, project: string): AnnotatedDecision[] {
	if (!safeSegment(project)) return [];
	const rows = readJsonlRows<unknown>(decisionsPath(vaultDir, project));
	const all = rows.map((row) => asDecision(row, project)).filter((d): d is DecisionRecord => d !== null);
	const undos = rows.map((row) => asUndo(row, project)).filter((u): u is DecisionUndoRecord => u !== null);
	return annotateDecisions(all, undos);
}

/** Appends an undo event for an existing decision id without mutating history. */
export function appendDecisionUndo(vaultDir: string, undo: Omit<DecisionUndoRecord, "kind">): string {
	if (!safeSegment(undo.project)) throw new Error(`unsafe project name: ${undo.project}`);
	if (!undo.targetId.trim()) throw new Error("targetId is required to undo a decision");
	return appendRow(decisionsPath(vaultDir, undo.project), {
		kind: "undo",
		targetId: undo.targetId.trim(),
		project: undo.project,
		by: undo.by.trim() || "pm",
		...(undo.reason?.trim() ? { reason: undo.reason.trim() } : {}),
		ts: undo.ts,
	});
}

/**
 * Appends one founder act to the Vault and returns the file it went to. A knot without a wake trigger
 * would never come back, so it is refused rather than silently parked forever.
 */
export function appendDecision(vaultDir: string, record: DecisionRecord): string {
	if (!safeSegment(record.project)) throw new Error(`unsafe project name: ${record.project}`);
	if (record.act === "knot" && !record.wakeTrigger)
		throw new Error("a knot needs a wake trigger (paths or milestone)");
	return appendRow(decisionsPath(vaultDir, record.project), {
		...record,
		subsystem: canonicalSubsystem(record.project, record.subsystem),
	});
}

function asCalibration(row: unknown, project: string): OracleCalibration | null {
	if (!row || typeof row !== "object") return null;
	const raw = row as Record<string, unknown>;
	const note = str(raw.note).trim();
	if (!note) return null;
	const owner = str(raw.project) || project;
	const frame = FRAMES.includes(str(raw.frame)) ? (str(raw.frame) as Frame) : "discipline";
	return {
		project: owner,
		subsystem: canonicalSubsystem(owner, str(raw.subsystem)),
		frame,
		note,
		...(str(raw.oracle).trim() ? { oracle: str(raw.oracle) } : {}),
		ts: str(raw.ts),
		active: raw.active !== false,
	};
}

/** Every calibration recorded for a project, oldest first, superseded ones included. */
export function readCalibrations(vaultDir: string, project: string): OracleCalibration[] {
	if (!safeSegment(project)) return [];
	const rows = readJsonlRows<unknown>(calibrationsPath(vaultDir, project));
	return rows.map((row) => asCalibration(row, project)).filter((c): c is OracleCalibration => c !== null);
}

/** Appends one refuted oracle (Refute × HTSM Vault) and returns the file it went to. */
export function appendCalibration(vaultDir: string, calibration: OracleCalibration): string {
	if (!safeSegment(calibration.project)) throw new Error(`unsafe project name: ${calibration.project}`);
	if (!calibration.note.trim()) throw new Error("a calibration needs the 1-line note");
	return appendRow(calibrationsPath(vaultDir, calibration.project), {
		...calibration,
		subsystem: canonicalSubsystem(calibration.project, calibration.subsystem),
	});
}

/** Every active calibration in the Vault, all projects, oldest first. */
export function readAllCalibrations(vaultDir: string): OracleCalibration[] {
	const all: OracleCalibration[] = [];
	for (const project of vaultProjects(vaultDir)) all.push(...readCalibrations(vaultDir, project));
	return all
		.filter((c) => c.active !== false)
		.sort((a, b) => a.ts.localeCompare(b.ts) || a.project.localeCompare(b.project));
}

/**
 * The active calibrations held for one subsystem, whichever name (per-run id or canonical area) asked
 * for it and whichever project recorded it: the point of the loop is that the next explore run on that
 * ground carries the correction.
 */
export function loadCalibrationsForSubsystem(vaultDir: string, subsystem: string): OracleCalibration[] {
	const asked = subsystem.trim();
	if (!asked) return [];
	return readAllCalibrations(vaultDir).filter(
		(c) =>
			c.subsystem === asked || canonicalSubsystem(c.project, c.subsystem) === canonicalSubsystem(c.project, asked),
	);
}

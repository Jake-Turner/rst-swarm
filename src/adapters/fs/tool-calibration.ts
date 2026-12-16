/**
 * Measuring a stacked explore against the run before it (core/tool-calibration.ts; cs25b).
 *
 * Reads what the runs already wrote — this run's ledger, outcome and board reports, and the previous
 * run of the same charter under the same runs directory — so the comparison is the recorded facts,
 * not a model's memory of them. Forgiving like the other run readers: a run it cannot read is skipped
 * rather than crashing the explore, because a missing measure must never fail a finished run.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inferProjectFromText } from "../../core/htsm-vault.ts";
import type { ExploreMeasure, ToolCalibration } from "../../core/tool-calibration.ts";
import { compareToolRun, previousRun } from "../../core/tool-calibration.ts";
import { areaWordsOf, touchesArea } from "../../core/toolsmith-signals.ts";
import { readLedgerCommands } from "./read-toolsmith-runs.ts";

/** One charter row of an outcome.json, as the ledger and the board wrote it. */
interface OutcomeRow {
	spec?: string;
	title?: string;
	stack?: { commits?: string[]; picked?: string[] };
	explore?: { status?: string; findings?: unknown[] };
}

interface Outcome {
	reason?: string;
	durationMs?: number;
	root?: string;
	summary?: OutcomeRow[];
}

const readJson = <T>(path: string): T | undefined => {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return undefined;
	}
};

/** The project a target root belongs to: what the Vault and its calibration rows are filed under. */
export function projectOf(root: string): string {
	return inferProjectFromText(root, root);
}

/** The Vault the harness writes: HARNESS_VAULT_DIR, else the vault beside the repo. */
export function vaultDirOf(): string {
	return resolve(process.env.HARNESS_VAULT_DIR ?? join(import.meta.dirname, "..", "..", "..", "vault"));
}

/**
 * One run's measure of one charter. Undefined when the run recorded no ledger for it: a run that ran
 * no command says nothing about what a tool changed.
 */
export function readExploreMeasure(
	runDir: string,
	row: OutcomeRow,
	outcome: Outcome,
	/** The run was spawned and stopped without issuing a command: it says nothing about a tool. */
	spawnedWithoutCommands = false,
): ExploreMeasure | undefined {
	const runId = runDir.slice(runDir.lastIndexOf("/") + 1);
	const ledgerPath = (spec: string) => join(runDir, "rst", `tester-${spec}`, "ledger.jsonl");
	// The ledger is named after the charter's id; an older run may only hold the run's first tester.
	const ledger =
		row.spec !== undefined && existsSync(ledgerPath(row.spec))
			? readLedgerCommands(ledgerPath(row.spec))
			: readLedgerCommands(ledgerPath(outcome.summary?.[0]?.spec ?? ""));
	// A young run's ledger may be written yet, so only a run that already ended empty is no measure.
	if (ledger.length === 0 && (spawnedWithoutCommands || !existsSync(join(runDir, "outcome.json")))) return undefined;
	const words = areaWordsOf({
		runId,
		project: "",
		charterId: row.spec ?? runId,
		charterTitle: row.title ?? row.spec ?? runId,
		ledger,
		notCovered: [],
		testingStory: [],
	});
	const reached = new Set<string>();
	for (const entry of ledger) for (const word of words) if (touchesArea(entry.command, [word])) reached.add(word);
	const setupCommands = ledger.findIndex((entry) => touchesArea(entry.command, words));
	return {
		runId,
		startedAt: startedAtOf(runDir),
		commands: ledger.length,
		setupCommands: setupCommands === -1 ? ledger.length : setupCommands,
		areasReached: reached.size,
		areasExpected: words.length,
		findings: row.explore?.findings?.length ?? 0,
		hitDeadline: outcome.reason === "deadline",
	};
}

/**
 * A run directory's name starts with its timestamp, written with ":" and "." replaced by "-"
 * (swarms/common.ts runDir); a directory that does not name one sorts first, so the comparison never
 * depends on how a directory happened to be named.
 */
function startedAtOf(runDir: string): string {
	const stamp = new RegExp(String.raw`(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})`).exec(
		runDir.slice(runDir.lastIndexOf("/") + 1),
	);
	return stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}` : "";
}

/** The run's own row for a charter, by its spec. */
const rowOf = (outcome: Outcome, charterId: string): OutcomeRow | undefined =>
	outcome.summary?.find((row) => row.spec === charterId && row.explore !== undefined);

/**
 * The measure of one charter against the previous run of the same charter under `runsDir`: the
 * calibration the Vault is given, or undefined when this is the charter's first run (a baseline is
 * not a result) or when either side recorded nothing to compare.
 */
export function measureToolRun(input: {
	runsDir: string;
	project: string;
	charterId: string;
	runDir: string;
	stack: string[];
}): ToolCalibration | undefined {
	const after = readJson<Outcome>(join(input.runDir, "outcome.json"));
	const afterRow = after === undefined ? undefined : rowOf(after, input.charterId);
	if (after === undefined || afterRow === undefined) return undefined;
	const afterMeasure = readExploreMeasure(input.runDir, afterRow, after);
	if (afterMeasure === undefined) return undefined;
	const earlier: ExploreMeasure[] = [];
	let names: string[] = [];
	try {
		names = readdirSync(input.runsDir).sort();
	} catch {
		return undefined;
	}
	for (const name of names) {
		const dir = join(input.runsDir, name);
		if (resolve(dir) === resolve(input.runDir)) continue;
		const outcome = readJson<Outcome>(join(dir, "outcome.json"));
		const row = outcome === undefined ? undefined : rowOf(outcome, input.charterId);
		if (outcome === undefined || row === undefined) continue;
		// A run that ended without a command issued nothing to compare, whatever its reason: skip it.
		const measure = readExploreMeasure(dir, row, outcome, true);
		if (measure !== undefined) earlier.push(measure);
	}
	const before = previousRun(earlier, afterMeasure);
	return compareToolRun({
		project: input.project,
		charterId: input.charterId,
		stack: input.stack,
		before,
		after: afterMeasure,
	});
}

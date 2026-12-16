/**
 * Does a tool pay? The before/after measure the toolsmith's loop closes on (plan: power-up testing,
 * "How toolsmithing fits", step 5; cs25b).
 *
 * One explore of a charter that stood on a verified tool commit is compared with the previous run of
 * the same charter, which stood on main alone. The four facts the plan names are counted on both
 * sides — setup commands, charter areas reached, findings, the deadline — and the difference is
 * appended to the project's Vault as a calibration. Pure: the caller passes in what the runs recorded,
 * and whether the tool paid stays the founder's judgement (P8); this module only says what moved.
 */

/** What one explore recorded, as the comparison needs it. */
export interface ExploreMeasure {
	runId: string;
	/** ISO timestamp: the later run is the re-run. */
	startedAt: string;
	/** Commands the tester issued. */
	commands: number;
	/** Commands before the first one that touched the charter's named area (core/toolsmith-signals.ts). */
	setupCommands: number;
	/** Distinct area words the ledger's commands reached, of the words the caller expects for the charter. */
	areasReached: number;
	/** Area words this charter names: the reachable total. */
	areasExpected: number;
	/** Problems the run reported. */
	findings: number;
	/** The run stopped on its deadline rather than finishing its charter. */
	hitDeadline: boolean;
}

/** One side of the comparison, in the terms the plan names. */
export interface MeasureSide {
	runId: string;
	/** Setup as a share of the ledger, 0..1. */
	setupShare: number;
	setupCommands: number;
	areasReached: number;
	findings: number;
	hitDeadline: boolean;
}

/** What moved between the two runs of the charter. A negative delta is the re-run doing less of it. */
export interface MeasureDelta {
	setupShare: number;
	areasReached: number;
	findings: number;
	/** Only a truth value: a re-run that still hits its deadline is a hit, whatever the other side did. */
	deadline: "cleared" | "new" | "still hit" | "still clear";
}

/** The comparison of two explores of the same charter: the before, the after and what moved. */
export interface ToolCalibration {
	project: string;
	charterId: string;
	/** The tool commits the re-run stood on, from the run's recorded stack. */
	stack: string[];
	before: MeasureSide;
	after: MeasureSide;
	delta: MeasureDelta;
	/** The comparison in one line, for the Vault row and the founder's reading of it. */
	verdict: string;
}

const share = (setupCommands: number, commands: number): number =>
	commands <= 0 ? 0 : Math.round((setupCommands / commands) * 100) / 100;

const side = (m: ExploreMeasure): MeasureSide => ({
	runId: m.runId,
	setupShare: share(m.setupCommands, m.commands),
	setupCommands: m.setupCommands,
	areasReached: m.areasReached,
	findings: m.findings,
	hitDeadline: m.hitDeadline,
});

function deadlineOf(before: boolean, after: boolean): MeasureDelta["deadline"] {
	if (before && after) return "still hit";
	if (before) return "cleared";
	if (after) return "new";
	return "still clear";
}

/**
 * Compares the re-run of a charter, a run that stood on a verified tool commit, with the last run of
 * the same charter before it. Undefined when the tool run has no earlier run to be measured against:
 * a first run of a charter is its baseline, not a result.
 */
export function compareToolRun(input: {
	project: string;
	charterId: string;
	stack: readonly string[];
	before?: ExploreMeasure;
	after: ExploreMeasure;
}): ToolCalibration | undefined {
	const before = input.before;
	if (before === undefined) return undefined;
	const b = side(before);
	const a = side(input.after);
	const setupShareDelta = Math.round((a.setupShare - b.setupShare) * 100) / 100;
	const delta: MeasureDelta = {
		setupShare: setupShareDelta,
		areasReached: a.areasReached - b.areasReached,
		findings: a.findings - b.findings,
		deadline: deadlineOf(b.hitDeadline, a.hitDeadline),
	};
	const point = (n: number): string => (n > 0 ? "up" : n < 0 ? "down" : "level");
	const verdict =
		`setup ${point(setupShareDelta)} (${b.setupShare} → ${a.setupShare}), ` +
		`areas reached ${point(delta.areasReached)} (${b.areasReached} → ${a.areasReached}), ` +
		`findings ${point(delta.findings)} (${b.findings} → ${a.findings}), ` +
		`deadline ${delta.deadline}`;
	return {
		project: input.project,
		charterId: input.charterId,
		stack: [...input.stack],
		before: b,
		after: a,
		delta,
		verdict,
	};
}

/** The earlier run of the same charter: the most recent one that started before the re-run did. */
export function previousRun(runs: readonly ExploreMeasure[], after: ExploreMeasure): ExploreMeasure | undefined {
	return runs
		.filter((run) => run.runId !== after.runId && run.startedAt < after.startedAt)
		.sort((x, y) => y.startedAt.localeCompare(x.startedAt))[0];
}

/** The one-line note the Vault row carries: what the tool did, and what still has to be judged. */
export function calibrationNote(c: ToolCalibration): string {
	return (
		`Tool stack on ${c.project}/${c.charterId} (${c.stack.map((sha) => sha.slice(0, 12)).join(", ")}): ` +
		`${c.verdict}. Whether the tool paid is the founder's call.`
	);
}

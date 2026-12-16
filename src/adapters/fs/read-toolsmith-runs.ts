/**
 * The toolsmith's inputs, read off runs/: every finished explore's rst ledger (its bash calls, in
 * order, with whether each errored), its debrief (the "Not covered" lines and the testing story) and
 * its outcome (why it stopped, and its refusals). The signals and the cards themselves are pure
 * (core/toolsmith-signals.ts); this file only knows the shapes on disk.
 *
 * Read-only, and forgiving: a run that is half-written, has no debrief, or has no rst folder is
 * skipped rather than crashing the ranking.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ToolRequestCard } from "../../core/next-moves.ts";
import { type ExploreRun, toolRequestCards, toolsmithSignals } from "../../core/toolsmith-signals.ts";

/** One row of rst's ledger.jsonl: only the fields the signals read. */
interface LedgerEvent {
	kind?: string;
	name?: string;
	args?: { command?: unknown };
	error?: boolean;
}

/** One debrief report, as swarms/debrief.ts writes it into debrief.json. */
interface DebriefRow {
	tester?: string;
	obstacles?: Array<{ obstacle?: string }>;
	lessonsLearned?: string[];
}

interface Outcome {
	reason?: string;
	summary?: Array<{ spec?: string; title?: string; explore?: { status?: string } }>;
	errors?: string[];
}

const readJson = <T>(path: string): T | undefined => {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return undefined;
	}
};

const lines = (path: string): string[] => {
	if (!existsSync(path)) return [];
	try {
		return readFileSync(path, "utf8").split("\n");
	} catch {
		return [];
	}
};

/** The bash calls in one rst ledger, in the order the tester made them. */
export function readLedgerCommands(path: string): Array<{ command: string; error: boolean }> {
	const out: Array<{ command: string; error: boolean }> = [];
	for (const line of lines(path)) {
		if (!line.trim()) continue;
		let event: LedgerEvent;
		try {
			event = JSON.parse(line) as LedgerEvent;
		} catch {
			continue; // a torn tail is not a command
		}
		if (event.kind !== "tool" || event.name !== "bash") continue;
		const command = event.args?.command;
		if (typeof command !== "string" || command.trim() === "") continue;
		out.push({ command, error: event.error === true });
	}
	return out;
}

/** The "Not covered" items of a rendered debrief, one line each, with the bullets stripped. */
export function notCoveredOf(markdown: string): string[] {
	const body: string[] = [];
	let inside = false;
	for (const line of markdown.split("\n")) {
		if (/^\s{0,3}#{1,6}\s/.test(line)) {
			inside = /^\s{0,3}#{1,6}\s*not covered/i.test(line);
			continue;
		}
		if (inside && line.trim() !== "") body.push(line.replace(/^\s*[-*+]\s*/, ""));
	}
	return body;
}

/** The "How good the testing was" paragraphs of a rendered debrief, one line each. */
export function testingStoryOf(markdown: string): string[] {
	const body: string[] = [];
	let inside = false;
	for (const line of markdown.split("\n")) {
		if (/^\s{0,3}#{1,6}\s/.test(line)) {
			inside = /^\s{0,3}#{1,6}\s*how good the testing was/i.test(line);
			continue;
		}
		if (inside && line.trim() !== "") body.push(line.trim());
	}
	return body;
}

/** One finished explore as the signals read it, or undefined when the run is not an explore. */
export function readExploreRun(runId: string, runDir: string, project: string): ExploreRun | undefined {
	const outcome = readJson<Outcome>(join(runDir, "outcome.json"));
	if (!outcome || !Array.isArray(outcome.summary)) return undefined;
	const summary = outcome.summary;
	if (summary.every((row) => row.explore === undefined)) return undefined;
	const debriefPath = join(runDir, "debrief.md");
	const debriefMd = existsSync(debriefPath) ? readFileSync(debriefPath, "utf8") : "";
	const reports = readJson<DebriefRow[]>(join(runDir, "debrief.json")) ?? [];
	// A run may hold several charters (several testers); each is its own explore for the signals.
	const charters = summary.filter((row) => row.explore !== undefined);
	const tester = reports.length === 1 ? reports[0]?.tester : undefined;
	const first = charters[0];
	if (first === undefined) return undefined;
	const ledger = readLedgerCommands(join(runDir, "rst", `tester-${first.spec ?? "?"}`, "ledger.jsonl"));
	return {
		runId,
		project,
		charterId: first.spec ?? runId,
		charterTitle: first.title ?? first.spec ?? runId,
		...(tester === undefined ? {} : { tester }),
		ledger,
		notCovered: notCoveredOf(debriefMd),
		testingStory: testingStoryOf(debriefMd),
		...(outcome.reason === undefined ? {} : { stopReason: outcome.reason }),
		...(outcome.errors === undefined
			? {}
			: { refusals: outcome.errors.map((detail) => ({ class: /^\s*(\w+)/.exec(detail)?.[1] ?? "error", detail })) }),
	};
}

/** Every finished explore under runsDir, oldest first (run ids sort by their timestamp). */
export function readExploreRuns(runsDir: string, project: string): ExploreRun[] {
	let names: string[];
	try {
		names = readdirSync(runsDir).sort();
	} catch {
		return [];
	}
	const runs: ExploreRun[] = [];
	for (const runId of names) {
		const dir = join(runsDir, runId);
		try {
			if (!statSync(dir).isDirectory()) continue;
		} catch {
			continue;
		}
		const run = readExploreRun(runId, dir, project);
		if (run) runs.push(run);
	}
	return runs;
}

/** The tool request cards the finished explores under runsDir justify. Never throws on a bad run. */
export function readToolsmithCards(runsDir: string, project: string): ToolRequestCard[] {
	try {
		return toolRequestCards(toolsmithSignals(readExploreRuns(runsDir, project)));
	} catch {
		return [];
	}
}

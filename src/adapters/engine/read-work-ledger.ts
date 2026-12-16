/**
 * Reads the work ledger's inputs for core/work-ledger.ts: the engine's append-only inbox.jsonl, its
 * queue-state.json and the Cockpit's decisions.jsonl, plus one RunRow per runs/<id>/ directory.
 * Read-only. A missing file is empty and a torn line is skipped, so a writer caught mid-line never
 * fails the read.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	type DecisionRow,
	foldWorkLedger,
	type InboxRow,
	type LedgerItem,
	parseItemValue,
	parseUnlocks,
	type QueueItemState,
	type RunRow,
} from "../../core/work-ledger.ts";

const RUN_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/;

/** A run directory's start from its name (UTC, as in read-live-work.ts). */
function nameMs(runId: string): number | undefined {
	const m = RUN_NAME.exec(runId);
	return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : undefined;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function readText(file: string): string {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return "";
	}
}

/** Parsed rows of a JSONL file, skipping blank and torn lines. */
function readJsonLines(file: string): Record<string, unknown>[] {
	const rows: Record<string, unknown>[] = [];
	for (const line of readText(file).split("\n")) {
		if (!line.trim()) continue;
		let row: unknown;
		try {
			row = JSON.parse(line);
		} catch {
			continue; // torn tail: the writer is mid-line or died there
		}
		if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row as Record<string, unknown>);
	}
	return rows;
}

function readInbox(file: string): InboxRow[] {
	const rows: InboxRow[] = [];
	for (const raw of readJsonLines(file)) {
		const id = str(raw.id);
		if (id === undefined) continue;
		const project = str(raw.project);
		const kind = str(raw.kind);
		const frame = str(raw.frame);
		const title = str(raw.title);
		const source = str(raw.source);
		const planRef = str(raw.planRef);
		const estCostEur = num(raw.estCostEur);
		const priority = num(raw.priority);
		const value = parseItemValue(raw.value);
		const unlocks = parseUnlocks(raw.unlocks);
		const status = str(raw.status);
		const heldBy = str(raw.heldBy);
		const heldWhy = str(raw.heldWhy);
		const heldAt = str(raw.heldAt);
		const releasedBy = str(raw.releasedBy);
		const releasedAt = str(raw.releasedAt);
		rows.push({
			id,
			...(status === undefined ? {} : { status }),
			...(heldBy === undefined ? {} : { heldBy }),
			...(heldWhy === undefined ? {} : { heldWhy }),
			...(heldAt === undefined ? {} : { heldAt }),
			...(releasedBy === undefined ? {} : { releasedBy }),
			...(releasedAt === undefined ? {} : { releasedAt }),
			...(project === undefined ? {} : { project }),
			...(kind === undefined ? {} : { kind }),
			...(frame === undefined ? {} : { frame }),
			...(title === undefined ? {} : { title }),
			...(estCostEur === undefined ? {} : { estCostEur }),
			...(priority === undefined ? {} : { priority }),
			...(source === undefined ? {} : { source }),
			...(planRef === undefined ? {} : { planRef }),
			...(value === undefined ? {} : { value }),
			...(unlocks === undefined ? {} : { unlocks }),
		});
	}
	return rows;
}

const STATUSES = new Set(["running", "done", "failed", "dismissed"]);

function readQueue(file: string): Record<string, QueueItemState> {
	let raw: unknown;
	try {
		raw = JSON.parse(readText(file));
	} catch {
		return {};
	}
	const table = raw && typeof raw === "object" ? (raw as Record<string, unknown>).items : undefined;
	if (!table || typeof table !== "object") return {};
	const queue: Record<string, QueueItemState> = {};
	for (const [id, item] of Object.entries(table as Record<string, unknown>)) {
		if (!item || typeof item !== "object") continue;
		const entry = item as Record<string, unknown>;
		const status = str(entry.status);
		if (status === undefined || !STATUSES.has(status)) continue;
		const startedAt = str(entry.startedAt);
		const finishedAt = str(entry.finishedAt);
		const runId = str(entry.runId);
		queue[id] = {
			status: status as QueueItemState["status"],
			...(startedAt === undefined ? {} : { startedAt }),
			...(finishedAt === undefined ? {} : { finishedAt }),
			...(runId === undefined ? {} : { runId }),
		};
	}
	return queue;
}

function readDecisions(file: string): DecisionRow[] {
	const rows: DecisionRow[] = [];
	for (const raw of readJsonLines(file)) {
		const ts = str(raw.ts);
		const verdict = str(raw.verdict);
		if (ts === undefined || (verdict !== "accepted" && verdict !== "rejected")) continue;
		const runId = str(raw.runId);
		const spec = str(raw.spec);
		rows.push({ ts, verdict, ...(runId === undefined ? {} : { runId }), ...(spec === undefined ? {} : { spec }) });
	}
	return rows;
}

/** The work item ids a run's payload names, when it names them. */
function readSpecs(runDir: string): readonly string[] | undefined {
	for (const name of ["payload.json", "outcome.json"]) {
		const file = join(runDir, name);
		if (!existsSync(file)) continue;
		try {
			const raw = (JSON.parse(readText(file)) as Record<string, unknown>).specs;
			if (!Array.isArray(raw)) continue;
			const specs = raw.filter((spec): spec is string => typeof spec === "string" && spec !== "");
			if (specs.length > 0) return specs;
		} catch {
			continue; // torn or absent: the stamp and the outcome stay the best evidence
		}
	}
	return undefined;
}

/** One row per runs/<id>/ directory named like a run; cost from its outcome.json. */
export function readRunRows(runsDir: string): RunRow[] {
	let names: string[];
	try {
		names = readdirSync(runsDir);
	} catch {
		return [];
	}
	const rows: RunRow[] = [];
	for (const runId of names.sort()) {
		const startedMs = nameMs(runId);
		if (startedMs === undefined) continue;
		const outcomeFile = join(runsDir, runId, "outcome.json");
		if (!existsSync(join(runsDir, runId))) continue;
		let costUsd: number | undefined;
		if (existsSync(outcomeFile)) {
			try {
				costUsd = num((JSON.parse(readText(outcomeFile)) as Record<string, unknown>).costUsd);
			} catch {
				costUsd = undefined;
			}
		}
		const specs = readSpecs(join(runsDir, runId));
		rows.push({
			runId,
			startedMs,
			...(costUsd === undefined ? {} : { costUsd }),
			...(specs === undefined ? {} : { specs }),
		});
	}
	return rows;
}

export function defaultEngineDir(env: Record<string, string | undefined> = process.env): string {
	return env.ENGINE_DIR ?? join(homedir(), "dev", "TTech-project", "engine");
}

export interface WorkLedgerDeps {
	runsDir: string;
	engineDir?: string;
	env?: Record<string, string | undefined>;
}

export function readWorkLedger(deps: WorkLedgerDeps): LedgerItem[] {
	const env = deps.env ?? process.env;
	const engineDir = deps.engineDir ?? defaultEngineDir(env);

	return foldWorkLedger({
		inbox: readInbox(env.ENGINE_INBOX_FILE ?? join(engineDir, "inbox.jsonl")),
		queue: readQueue(env.ENGINE_QUEUE_STATE_FILE ?? join(engineDir, "queue-state.json")),
		decisions: readDecisions(env.ENGINE_DECISIONS_FILE ?? join(engineDir, "decisions.jsonl")),
		runs: readRunRows(deps.runsDir),
	});
}

/** The engine dispatcher's own count of today's spend in USD, or undefined when it is not readable. */
export function readEngineTodaySpendUsd(env: Record<string, string | undefined> = process.env): number | undefined {
	const file = env.ENGINE_QUEUE_STATE_FILE ?? join(defaultEngineDir(env), "queue-state.json");
	try {
		const v = (JSON.parse(readFileSync(file, "utf8")) as { todaySpendUsd?: unknown }).todaySpendUsd;
		return typeof v === "number" && Number.isFinite(v) ? v : undefined;
	} catch {
		return undefined;
	}
}

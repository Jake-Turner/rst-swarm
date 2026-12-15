/**
 * Reads live work for core/live-work.ts: the dispatcher's queue-state.json (the TTech engine's
 * queue-runner writes it) and the last day of runs/<id>/trace.jsonl. Read-only; anything missing or
 * torn contributes nothing rather than throwing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	type DispatcherInput,
	type EngineItemInput,
	LIVE_WORK_THRESHOLDS,
	type LiveWork,
	type RunInput,
	summariseLiveWork,
} from "../../core/live-work.ts";

/** The engine's queue state, unless ENGINE_QUEUE_STATE_FILE names another. */
export function defaultEngineStateFile(env: Record<string, string | undefined> = process.env): string {
	return env.ENGINE_QUEUE_STATE_FILE ?? join(homedir(), "dev", "TTech-project", "engine", "queue-state.json");
}

/** Linux: a pid is alive while /proc has it. */
export const procPidAlive = (pid: number): boolean => existsSync(`/proc/${pid}`);

const RUN_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/;

/** A run directory's start from its name (UTC), or undefined for anything that is not a run. */
function nameMs(runId: string): number | undefined {
	const m = RUN_NAME.exec(runId);
	return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : undefined;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const iso = (v: unknown): number | undefined => {
	const ms = typeof v === "string" ? Date.parse(v) : Number.NaN;
	return Number.isNaN(ms) ? undefined : ms;
};

function readRun(runsDir: string, runId: string, nowMs: number): RunInput | undefined {
	let text: string;
	try {
		text = readFileSync(join(runsDir, runId, "trace.jsonl"), "utf8");
	} catch {
		return undefined;
	}
	let startedMs: number | undefined;
	let lastEventMs: number | undefined;
	let lostToSuspendMs = 0;
	let title: string | undefined;
	let budgetUsd: number | undefined;
	let deadlineMs: number | undefined;
	let ended = false;
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		let e: Record<string, unknown>;
		try {
			e = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue; // torn tail: the writer is mid-line or died there
		}
		const t = num(e.t);
		if (t === undefined) continue;
		startedMs ??= t;
		lastEventMs = t;
		if (e.kind === "task_created" && title === undefined && typeof e.title === "string") title = e.title;
		if (e.kind === "swarm_start") {
			budgetUsd ??= num(e.budgetUsd);
			deadlineMs ??= num(e.deadlineMs);
		}
		if (e.kind === "swarm_end" || e.kind === "sweep_end") ended = true;
		if (e.kind === "clock_jump") lostToSuspendMs += Math.max(0, (num(e.jumpedMs) ?? 0) - (num(e.creditedMs) ?? 0));
	}
	if (startedMs === undefined || lastEventMs === undefined) return undefined;
	// A sweep is one synchronous command; one written before sweep_end existed is over once quiet.
	const quietSweep = /-sweep-/.test(runId) && nowMs - lastEventMs >= LIVE_WORK_THRESHOLDS.quietAfterMs;
	return {
		runId,
		startedMs,
		lastEventMs,
		finished: ended || quietSweep || existsSync(join(runsDir, runId, "outcome.json")),
		lostToSuspendMs,
		...(title === undefined ? {} : { title }),
		...(budgetUsd === undefined ? {} : { budgetUsd }),
		...(deadlineMs === undefined ? {} : { deadlineMs }),
	};
}

/** Every run directory named within the live window (plus an hour of slack), read from its trace. */
export function readRunInputs(runsDir: string, nowMs: number): RunInput[] {
	let names: string[];
	try {
		names = readdirSync(runsDir);
	} catch {
		return [];
	}
	const horizon = nowMs - LIVE_WORK_THRESHOLDS.windowMs - 60 * 60_000;
	const runs: RunInput[] = [];
	for (const runId of names.sort()) {
		const ms = nameMs(runId);
		if (ms === undefined || ms < horizon) continue;
		const run = readRun(runsDir, runId, nowMs);
		if (run) runs.push(run);
	}
	return runs;
}

function readEngine(
	file: string,
	pidAlive: (pid: number) => boolean,
): { dispatcher: DispatcherInput | null; items: EngineItemInput[] } {
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
	} catch {
		return { dispatcher: null, items: [] };
	}
	const pid = num(raw.pid);
	const heartbeatMs = iso(raw.heartbeatAt);
	const todaySpendUsd = num(raw.todaySpendUsd);
	const dailyCapEur = num(raw.dailyCapEur);
	const maxConcurrent = num(raw.maxConcurrent);
	const dispatcher: DispatcherInput = {
		pidAlive: pid !== undefined && pidAlive(pid),
		paused: raw.paused === true,
		...(pid === undefined ? {} : { pid }),
		...(heartbeatMs === undefined ? {} : { heartbeatMs }),
		...(todaySpendUsd === undefined ? {} : { todaySpendUsd }),
		...(dailyCapEur === undefined ? {} : { dailyCapEur }),
		...(maxConcurrent === undefined ? {} : { maxConcurrent }),
	};
	const items: EngineItemInput[] = [];
	const table =
		raw.items && typeof raw.items === "object" ? (raw.items as Record<string, Record<string, unknown>>) : {};
	for (const [id, item] of Object.entries(table)) {
		if (!item || typeof item !== "object") continue;
		const itemPid = num(item.pid);
		const startedMs = iso(item.startedAt);
		items.push({
			id,
			status: typeof item.status === "string" ? item.status : "",
			...(startedMs === undefined ? {} : { startedMs }),
			...(itemPid === undefined ? {} : { pid: itemPid, pidAlive: pidAlive(itemPid) }),
		});
	}
	return { dispatcher, items };
}

export interface LiveWorkDeps {
	runsDir: string;
	engineStateFile?: string;
	nowMs?: number;
	pidAlive?: (pid: number) => boolean;
}

export function readLiveWork(deps: LiveWorkDeps): LiveWork {
	const nowMs = deps.nowMs ?? Date.now();
	const pidAlive = deps.pidAlive ?? procPidAlive;
	const engine = readEngine(deps.engineStateFile ?? defaultEngineStateFile(), pidAlive);
	return summariseLiveWork({
		dispatcher: engine.dispatcher,
		engineItems: engine.items,
		runs: readRunInputs(deps.runsDir, nowMs),
		nowMs,
	});
}

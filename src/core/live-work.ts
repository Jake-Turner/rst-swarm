/**
 * Live work: what is running right now, read from the dispatcher's state and the runs' own traces.
 *
 * Pure. The adapter reads the engine's queue-state.json and runs/ and hands plain facts in. A run is
 * in flight while it has no outcome; its active time leaves out the suspends its trace recorded as
 * clock_jump, so a laptop that slept for hours does not read as hours of work.
 */

/** The dispatcher daemon as its state file describes it. */
export interface DispatcherInput {
	pid?: number;
	pidAlive: boolean;
	heartbeatMs?: number;
	paused?: boolean;
	todaySpendUsd?: number;
	dailyCapEur?: number;
	maxConcurrent?: number;
}

/** One item on the dispatcher's queue. */
export interface EngineItemInput {
	id: string;
	status: string;
	startedMs?: number;
	pid?: number;
	pidAlive?: boolean;
}

/** One run directory, as far as liveness needs it. */
export interface RunInput {
	runId: string;
	/** The first trace event. */
	startedMs: number;
	/** The last trace event. */
	lastEventMs: number;
	finished: boolean;
	/** Sum of (jumpedMs - creditedMs) over the trace's clock_jump events. */
	lostToSuspendMs: number;
	title?: string;
	budgetUsd?: number;
	deadlineMs?: number;
}

export interface LiveWorkInput {
	dispatcher: DispatcherInput | null;
	engineItems: EngineItemInput[];
	runs: RunInput[];
	nowMs: number;
}

export type InFlightState = "active" | "quiet" | "abandoned";
export type DispatcherState = "running" | "paused" | "stale" | "absent";

export interface InFlight {
	/** The engine item id when one matched, else the run id. */
	id: string;
	runId?: string;
	title: string;
	state: InFlightState;
	wallMin: number;
	activeMin: number;
	/** Minutes since the last trace event; null before the run has written one. */
	lastEventMin: number | null;
	budgetUsd?: number;
	deadlineMin?: number;
	pid?: number;
}

export interface LiveWork {
	dispatcher: {
		state: DispatcherState;
		heartbeatAgeS: number | null;
		todaySpendUsd?: number;
		dailyCapEur?: number;
		maxConcurrent?: number;
	};
	inFlight: InFlight[];
	/** One line for a header pill: "Idle", "2 running", "1 running · 1 quiet". */
	headline: string;
}

export const LIVE_WORK_THRESHOLDS = {
	quietAfterMs: 10 * 60_000,
	abandonedAfterMs: 60 * 60_000,
	windowMs: 24 * 60 * 60_000,
	matchWithinMs: 15_000,
	heartbeatStaleMs: 60_000,
} as const;

const minutes = (ms: number): number => Math.round(Math.max(0, ms) / 6_000) / 10;

const ORDER: Record<InFlightState, number> = { active: 0, quiet: 1, abandoned: 2 };

function gradeByEvent(sinceLastMs: number): InFlightState {
	if (sinceLastMs >= LIVE_WORK_THRESHOLDS.abandonedAfterMs) return "abandoned";
	if (sinceLastMs >= LIVE_WORK_THRESHOLDS.quietAfterMs) return "quiet";
	return "active";
}

function dispatcherOf(input: DispatcherInput | null, nowMs: number): LiveWork["dispatcher"] {
	if (!input) return { state: "absent", heartbeatAgeS: null };
	const ageMs = input.heartbeatMs === undefined ? null : nowMs - input.heartbeatMs;
	const stale = !input.pidAlive || ageMs === null || ageMs > LIVE_WORK_THRESHOLDS.heartbeatStaleMs;
	return {
		state: stale ? "stale" : input.paused ? "paused" : "running",
		heartbeatAgeS: ageMs === null ? null : Math.round(ageMs / 1000),
		...(input.todaySpendUsd === undefined ? {} : { todaySpendUsd: input.todaySpendUsd }),
		...(input.dailyCapEur === undefined ? {} : { dailyCapEur: input.dailyCapEur }),
		...(input.maxConcurrent === undefined ? {} : { maxConcurrent: input.maxConcurrent }),
	};
}

export function summariseLiveWork(input: LiveWorkInput): LiveWork {
	const { nowMs } = input;
	const open = input.runs.filter((r) => !r.finished && nowMs - r.startedMs <= LIVE_WORK_THRESHOLDS.windowMs);
	const claimed = new Set<string>();
	const inFlight: (InFlight & { startedMs: number })[] = [];

	for (const item of input.engineItems.filter((i) => i.status === "running")) {
		const started = item.startedMs;
		const match =
			started === undefined
				? undefined
				: open
						.filter((r) => !claimed.has(r.runId))
						.filter((r) => Math.abs(r.startedMs - started) <= LIVE_WORK_THRESHOLDS.matchWithinMs)
						.sort((a, b) => Math.abs(a.startedMs - started) - Math.abs(b.startedMs - started))[0];
		if (match) claimed.add(match.runId);
		const dead = item.pidAlive === false;
		if (match) {
			const entry = fromRun(match, nowMs);
			inFlight.push({
				...entry,
				id: item.id,
				state: dead ? "abandoned" : entry.state,
				...(item.pid === undefined ? {} : { pid: item.pid }),
			});
		} else {
			const startedMs = started ?? nowMs;
			inFlight.push({
				id: item.id,
				title: item.id,
				state: dead ? "abandoned" : "active",
				wallMin: minutes(nowMs - startedMs),
				activeMin: minutes(nowMs - startedMs),
				lastEventMin: null,
				startedMs,
				...(item.pid === undefined ? {} : { pid: item.pid }),
			});
		}
	}
	for (const r of open) if (!claimed.has(r.runId)) inFlight.push(fromRun(r, nowMs));

	inFlight.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.startedMs - a.startedMs);
	const count = (s: InFlightState) => inFlight.filter((i) => i.state === s).length;
	const parts = [
		count("active") ? count("active") + " running" : "",
		count("quiet") ? count("quiet") + " quiet" : "",
		count("abandoned") ? count("abandoned") + " abandoned" : "",
	].filter(Boolean);
	return {
		dispatcher: dispatcherOf(input.dispatcher, nowMs),
		inFlight: inFlight.map(({ startedMs: _, ...rest }) => rest),
		headline: parts.length ? parts.join(" · ") : "Idle",
	};
}

function fromRun(r: RunInput, nowMs: number): InFlight & { startedMs: number } {
	return {
		id: r.runId,
		runId: r.runId,
		title: r.title ?? r.runId,
		state: gradeByEvent(nowMs - r.lastEventMs),
		wallMin: minutes(nowMs - r.startedMs),
		activeMin: minutes(r.lastEventMs - r.startedMs - r.lostToSuspendMs),
		lastEventMin: minutes(nowMs - r.lastEventMs),
		startedMs: r.startedMs,
		...(r.budgetUsd === undefined ? {} : { budgetUsd: r.budgetUsd }),
		...(r.deadlineMs === undefined ? {} : { deadlineMin: minutes(r.deadlineMs) }),
	};
}

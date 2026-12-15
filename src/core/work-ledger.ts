/**
 * Work ledger: one true state per engine work item.
 *
 * Pure. The engine's inbox.jsonl is append-only and says "open" on every row, so the real state lives
 * in queue-state.json (running, done, failed, dismissed) and in the Cockpit's decisions.jsonl
 * (accepted, rejected). This folds the three, plus the runs a queue entry started, into one list where
 * each id appears once with the state that actually holds.
 */
import { LIVE_WORK_THRESHOLDS } from "./live-work.ts";

export type LedgerState = "held" | "queued" | "running" | "exited" | "failed" | "dismissed" | "accepted" | "rejected";

/** Value of a work item. The parsers land in a later task; the ledger only carries it through. */
export interface ItemValue {
	missionStep?: string;
	beneficiary?: string;
	costOfDelay?: "low" | "med" | "high";
}

/** One row of the engine's append-only inbox.jsonl. */
export interface InboxRow {
	id: string;
	project?: string;
	kind?: string;
	frame?: string;
	title?: string;
	estCostEur?: number;
	priority?: number;
	source?: string;
	value?: ItemValue;
	unlocks?: string[];
}

/** One entry of the engine's queue-state.json items table. */
export interface QueueItemState {
	status: "running" | "done" | "failed" | "dismissed";
	startedAt?: string;
	finishedAt?: string;
}

/** One Cockpit verdict from decisions.jsonl. */
export interface DecisionRow {
	ts: string;
	runId?: string;
	spec?: string;
	verdict: "accepted" | "rejected";
}

/** One run directory, as far as the ledger needs it. */
export interface RunRow {
	runId: string;
	startedMs: number;
	costUsd?: number;
}

export interface LedgerItem {
	id: string;
	project: string;
	kind: string;
	frame?: string;
	title: string;
	estCostEur?: number;
	state: LedgerState;
	runId?: string;
	costUsd?: number;
	verdictAt?: string;
	value?: ItemValue;
	unlocks?: string[];
}

export interface LedgerInput {
	inbox: InboxRow[];
	queue: Record<string, QueueItemState>;
	decisions: DecisionRow[];
	runs: RunRow[];
}

export interface LedgerTotals {
	byProjectState: Record<string, Record<LedgerState, number>>;
	acceptRate: Record<string, { accepted: number; rejected: number }>;
}

const STATES: LedgerState[] = ["held", "queued", "running", "exited", "failed", "dismissed", "accepted", "rejected"];

/** The queue-runner's safeId: what a decision's spec is keyed by. */
export function engineSafeId(id: string): string {
	return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

/** The engine's project inference: the id names the project, otherwise it is TTech. */
function inferProject(row: InboxRow): string {
	if (typeof row.project === "string" && row.project.trim() !== "") return row.project;
	const id = row.id.toLowerCase();
	if (id.includes("house")) return "house";
	if (id.includes("jobfind")) return "jobfind";
	if (id.includes("harness")) return "harness";
	return "ttech";
}

/** The queue-runner dispatches these without approval. */
function autoDispatches(row: InboxRow): boolean {
	return row.source === "pace-wave" || row.source === "explore-findings" || row.priority === 0;
}

function emptyStates(): Record<LedgerState, number> {
	const counts = {} as Record<LedgerState, number>;
	for (const state of STATES) counts[state] = 0;
	return counts;
}

const byTs = (a: DecisionRow, b: DecisionRow): number => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0);

export function foldWorkLedger(input: LedgerInput): LedgerItem[] {
	// Duplicate inbox ids: the last row wins.
	const rows = new Map<string, InboxRow>();
	for (const row of input.inbox) rows.set(row.id, row);

	const items: LedgerItem[] = [];
	const claimedRuns = new Set<string>();

	for (const [id, row] of rows) {
		const project = inferProject(row);
		const kind = row.kind ?? "-";
		const item: LedgerItem = {
			id,
			project,
			kind,
			title: row.title ?? id,
			state: "held",
			...(row.frame === undefined ? {} : { frame: row.frame }),
			...(row.estCostEur === undefined ? {} : { estCostEur: row.estCostEur }),
			...(row.value === undefined ? {} : { value: row.value }),
			...(row.unlocks === undefined ? {} : { unlocks: row.unlocks }),
		};
		const entry = input.queue[id];
		if (!entry) item.state = autoDispatches(row) ? "queued" : "held";

		if (entry) {
			const startedMs = entry.startedAt === undefined ? undefined : Date.parse(entry.startedAt);
			if (startedMs !== undefined && Number.isFinite(startedMs)) {
				const rival: { runId: string; distance: number; costUsd?: number }[] = [];
				for (const run of input.runs) {
					if (claimedRuns.has(run.runId)) continue;
					const distance = Math.abs(run.startedMs - startedMs);
					if (distance <= LIVE_WORK_THRESHOLDS.matchWithinMs)
						rival.push({ runId: run.runId, distance, costUsd: run.costUsd });
				}
				rival.sort((a, b) => a.distance - b.distance);
				const nearest = rival[0];
				if (nearest) {
					claimedRuns.add(nearest.runId);
					item.runId = nearest.runId;
					if (nearest.costUsd !== undefined) item.costUsd = nearest.costUsd;
				}
			}

			switch (entry.status) {
				case "running":
					item.state = "running";
					break;
				case "failed":
					item.state = "failed";
					break;
				case "dismissed":
					item.state = "dismissed";
					break;
				case "done": {
					item.state = "exited";
					const spec = engineSafeId(id);
					const matching = input.decisions
						.filter((d) => d.spec === spec || (item.runId !== undefined && d.runId === item.runId))
						.sort(byTs);
					const latest = matching[matching.length - 1];
					if (latest) {
						item.state = latest.verdict;
						item.verdictAt = latest.ts;
					}
					break;
				}
			}
		}
		items.push(item);
	}
	return items;
}

export function ledgerTotals(items: LedgerItem[]): LedgerTotals {
	const byProjectState: Record<string, Record<LedgerState, number>> = {};
	const acceptRate: Record<string, { accepted: number; rejected: number }> = {};
	for (const item of items) {
		byProjectState[item.project] ??= emptyStates();
		byProjectState[item.project][item.state] += 1;
		const key = `${item.project}/${item.kind}/${item.frame ?? "-"}`;
		acceptRate[key] ??= { accepted: 0, rejected: 0 };
		if (item.state === "accepted") acceptRate[key].accepted += 1;
		if (item.state === "rejected") acceptRate[key].rejected += 1;
	}
	return { byProjectState, acceptRate };
}

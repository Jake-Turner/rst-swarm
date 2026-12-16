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

/** Value of a work item: which mission step it serves, who benefits, and what waiting costs. */
export interface ItemValue {
	missionStep?: string;
	beneficiary?: string;
	costOfDelay?: "low" | "med" | "high";
}

/** One row of the engine's append-only inbox.jsonl. */
export interface InboxRow {
	id: string;
	/**
	 * The row's own status, when it carries one: every queued row says "open", and a hold or a close
	 * says otherwise. Absent on rows written before the inbox carried a status.
	 */
	status?: string;
	/** Who held the item, with when and why (core/queue-hold.ts). A held row is never queued. */
	heldBy?: string;
	heldWhy?: string;
	heldAt?: string;
	/** Who released a held item, and when: the row that says open again. */
	releasedBy?: string;
	releasedAt?: string;
	project?: string;
	kind?: string;
	frame?: string;
	title?: string;
	estCostEur?: number;
	priority?: number;
	source?: string;
	/** The plan or vault note the row says it serves (queue_work writes this). */
	planRef?: string;
	value?: ItemValue;
	unlocks?: string[];
}

/** One entry of the engine's queue-state.json items table. */
export interface QueueItemState {
	status: "running" | "done" | "failed" | "dismissed";
	startedAt?: string;
	finishedAt?: string;
	/** The run the queue entry says it started, when queue-state.json records it. */
	runId?: string;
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
	/** The work item ids the run says it carried, when its record names them. */
	specs?: readonly string[];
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
	/**
	 * The item's share of its run's cost. When one run carried several items the run's cost is split
	 * evenly between them, so the ledger counts every dollar exactly once.
	 */
	costUsd?: number;
	/** The run's whole cost, set when the run was split across several items. */
	runCostUsd?: number;
	/** Set when the run's cost was split across the ledger items it carried. */
	runShared?: boolean;
	verdictAt?: string;
	/** When the queue marked the item done, failed or dismissed (queue-state.json). */
	finishedAt?: string;
	value?: ItemValue;
	unlocks?: string[];
	/** Who held it, when a person did (core/queue-hold.ts): a recorded hold, not a wait for approval. */
	heldBy?: string;
	heldWhy?: string;
	heldAt?: string;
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

const COSTS_OF_DELAY = new Set<ItemValue["costOfDelay"]>(["low", "med", "high"]);
const MAX_UNLOCKS = 8;

const trimmedText = (v: unknown): string | undefined => {
	if (typeof v !== "string") return undefined;
	const text = v.trim();
	return text === "" ? undefined : text;
};

/**
 * A work item's declared value, from whatever the inbox row carried. Unknown keys and a bad
 * costOfDelay are dropped rather than guessed, so a typo lowers the score instead of inventing one.
 */
export function parseItemValue(raw: unknown): ItemValue | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const row = raw as Record<string, unknown>;
	const value: ItemValue = {};
	const missionStep = trimmedText(row.missionStep);
	if (missionStep !== undefined) value.missionStep = missionStep;
	const beneficiary = trimmedText(row.beneficiary);
	if (beneficiary !== undefined) value.beneficiary = beneficiary;
	const costOfDelay = trimmedText(row.costOfDelay)?.toLowerCase();
	if (costOfDelay !== undefined && COSTS_OF_DELAY.has(costOfDelay as ItemValue["costOfDelay"]))
		value.costOfDelay = costOfDelay as ItemValue["costOfDelay"];
	return Object.keys(value).length === 0 ? undefined : value;
}

/** The areas a work item would unblock: trimmed, non-empty strings, deduped, at most 8. */
export function parseUnlocks(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const seen = new Set<string>();
	for (const entry of raw) {
		const area = trimmedText(entry);
		if (area === undefined) continue;
		seen.add(area);
		if (seen.size === MAX_UNLOCKS) break;
	}
	return seen.size === 0 ? undefined : [...seen];
}

/** The queue-runner's safeId: what a decision's spec is keyed by. */
export function engineSafeId(id: string): string {
	return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

/** The projects a row's plan reference or title can name; keep in step with the vault's folders. */
const KNOWN_PROJECTS = ["harness", "house", "jobfind", "ttech"] as const;

/** The project a text word names, if it names one. */
function projectWord(text: string): string | undefined {
	return KNOWN_PROJECTS.find((project) => text.includes(project));
}

/**
 * The engine's project inference: the row's own project, else the project its plan reference or title
 * names, else a project the id names, else "unknown". A row nobody attributed is not TTech by default:
 * naming it would hand it TTech's weight and spend share, and guessing is worse than saying "unknown".
 */
function inferProject(row: InboxRow): string {
	if (typeof row.project === "string" && row.project.trim() !== "") return row.project;
	const plan = typeof row.planRef === "string" ? row.planRef.toLowerCase() : "";
	const planProject = plan === "" ? undefined : projectWord(plan);
	if (planProject !== undefined) return planProject;
	const title = typeof row.title === "string" ? row.title.toLowerCase() : "";
	const titleProject = title === "" ? undefined : projectWord(title);
	if (titleProject !== undefined) return titleProject;
	const id = row.id.toLowerCase();
	return projectWord(id) ?? "unknown";
}

/** The queue-runner dispatches these without approval. */
function autoDispatches(row: InboxRow): boolean {
	return row.source === "pace-wave" || row.source === "explore-findings" || row.priority === 0;
}

/**
 * The last row for an id closed or held it: the engine dispatches nothing but "open" (core/queue-hold.ts
 * writes a hold), so such a row is held whatever its source or priority would have done.
 */
function heldByItsRow(row: InboxRow): boolean {
	if (typeof row.heldBy === "string" && row.heldBy.trim() !== "") return true;
	return typeof row.status === "string" && row.status !== "open";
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

	// A safeId two ids share cannot name either: a decision that carries it would settle both.
	const idsBySpec = new Map<string, Set<string>>();
	for (const id of rows.keys()) {
		const spec = engineSafeId(id);
		const ids = idsBySpec.get(spec) ?? new Set<string>();
		ids.add(id);
		idsBySpec.set(spec, ids);
	}
	const ambiguousSpecs = new Set<string>();
	for (const [spec, ids] of idsBySpec) if (ids.size > 1) ambiguousSpecs.add(spec);

	const items: LedgerItem[] = [];
	const claimedStampRuns = new Set<string>();
	const itemsByRun = new Map<string, LedgerItem[]>();

	for (const [id, row] of rows) {
		const spec = engineSafeId(id);
		const project = inferProject(row);
		const kind = row.kind ?? "-";
		const value = parseItemValue(row.value);
		const unlocks = parseUnlocks(row.unlocks);
		const item: LedgerItem = {
			id,
			project,
			kind,
			title: row.title ?? id,
			state: "held",
			...(row.frame === undefined ? {} : { frame: row.frame }),
			...(row.estCostEur === undefined ? {} : { estCostEur: row.estCostEur }),
			...(value === undefined ? {} : { value }),
			...(unlocks === undefined ? {} : { unlocks }),
			...(trimmedText(row.heldBy) === undefined ? {} : { heldBy: trimmedText(row.heldBy) as string }),
			...(trimmedText(row.heldWhy) === undefined ? {} : { heldWhy: trimmedText(row.heldWhy) }),
			...(trimmedText(row.heldAt) === undefined ? {} : { heldAt: trimmedText(row.heldAt) }),
		};
		const entry = input.queue[id];
		if (!entry) item.state = !heldByItsRow(row) && autoDispatches(row) ? "queued" : "held";

		// A run that names this item carried it, whatever the stamps say: several specs in one run start
		// together, so stamps alone cannot tell which item a run belongs to. The queue's own runId is the
		// same fact written by the dispatcher, read as it is written and as the queue's safeId of it.
		const carrying = input.runs.find((run) => run.specs?.includes(id) === true || run.specs?.includes(spec) === true);
		const renamed =
			entry?.runId === undefined
				? undefined
				: input.runs.find((run) => run.runId === entry.runId || engineSafeId(run.runId) === entry.runId);
		const namedRun = carrying ?? renamed;
		if (namedRun !== undefined) {
			item.runId = namedRun.runId;
			if (namedRun.costUsd !== undefined) item.costUsd = namedRun.costUsd;
		}

		if (entry) {
			const startedMs = entry.startedAt === undefined ? undefined : Date.parse(entry.startedAt);
			if (item.runId === undefined && startedMs !== undefined && Number.isFinite(startedMs)) {
				// A run that names the items it carried belongs to them, not to whichever stamp is nearest.
				const orphaned = (run: RunRow) => (run.specs ?? []).every((spec) => !rows.has(spec));
				const rival: { runId: string; distance: number; costUsd?: number }[] = [];
				for (const run of input.runs) {
					if (claimedStampRuns.has(run.runId) || !orphaned(run)) continue;
					const distance = Math.abs(run.startedMs - startedMs);
					if (distance <= LIVE_WORK_THRESHOLDS.matchWithinMs)
						rival.push({ runId: run.runId, distance, costUsd: run.costUsd });
				}
				rival.sort((a, b) => a.distance - b.distance);
				const nearest = rival[0];
				if (nearest) {
					claimedStampRuns.add(nearest.runId);
					item.runId = nearest.runId;
					if (nearest.costUsd !== undefined) item.costUsd = nearest.costUsd;
				}
			}

			if (entry.finishedAt !== undefined) item.finishedAt = entry.finishedAt;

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
					const ambiguous = ambiguousSpecs.has(spec);
					// A decision that names a spec settles only that item: one run can carry several specs, so
					// runId alone must never settle a spec-named decision. A spec-less (legacy) row still does.
					// A spec two items share settles neither: it would leak a verdict across items.
					const matching = input.decisions
						.filter((d) =>
							d.spec === undefined
								? item.runId !== undefined && d.runId === item.runId
								: !ambiguous && d.spec === spec,
						)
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
		if (item.runId !== undefined) {
			const carried = itemsByRun.get(item.runId) ?? [];
			carried.push(item);
			itemsByRun.set(item.runId, carried);
		}
	}

	// A run that carried several specs cost what it cost however many items it holds: its cost is split
	// evenly between them, so no sibling reads as free and the ledger counts each dollar once.
	for (const [runId, carried] of itemsByRun) {
		if (carried.length < 2) continue;
		const run = input.runs.find((r) => r.runId === runId);
		const cost = run?.costUsd;
		if (cost === undefined || !(cost > 0)) continue;
		const share = Math.round((cost / carried.length) * 1e6) / 1e6;
		for (const item of carried) {
			item.costUsd = share;
			item.runCostUsd = cost;
			item.runShared = true;
		}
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

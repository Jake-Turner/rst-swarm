/**
 * P13: Objective Process Health classifier (pure core, zero I/O).
 *
 * Informational in this slice (surfaces in Cockpit top bar and swarm_pulse MCP; does not auto-halt
 * dispatch until P12 backpressure explicitly consumes `overall`).
 *
 * Oracles:
 * - ship: rejected ticket not superseded by a newer ticket on the same (project, branch) and not
 *   founder-acknowledged (P8) -> critical.
 * - lab: latest `lab_preflight` trace event for a repo failed (P11) -> critical.
 * - worktree: dirty & uncaptured or failed capture check (P9 `worktree_disposition`) -> warn
 *   (critical if >= 3); captured-and-verified worktrees are NOT anomalies. Total backlog is tracked
 *   as a daily trend (growth >= maxDailyWorktreeGrowth -> warn), never a fixed ceiling.
 */
import type { Clock } from "./clock.ts";

export type HealthSeverity = "critical" | "warn";
export type HealthCategory = "ship" | "lab" | "worktree";
export type HealthOverall = "healthy" | "degraded" | "blocked";

export interface ShipHealthInput {
	id: string;
	project: string;
	branch: string;
	state: string;
	updatedAt: string;
	detail?: string;
}

export interface LabHealthInput {
	project: string;
	ok: boolean;
	checkedAt: string;
	failures: Array<{ name: string; detail: string }>;
}

export interface WorktreeHealthInput {
	project: string;
	total: number;
	yesterdayTotal: number | null;
	/** Worktrees kept because --prune was off, whose capture passed its check (not an anomaly). */
	capturedKept: number;
	/** Worktrees whose P9 capture check failed. */
	captureFailed: number;
	/** Dirty worktrees with no verified P9 capture yet. */
	dirtyUncaptured: number;
}

export interface ProcessHealthInput {
	ships: ShipHealthInput[];
	labs: LabHealthInput[];
	worktrees: WorktreeHealthInput[];
	acknowledgedShipIds: string[];
}

export interface ProcessHealthThresholds {
	/** Daily net growth in worktree count that triggers a warn trend anomaly. */
	maxDailyWorktreeGrowth: number;
	/** Uncaptured/failed-capture worktrees at or above this count escalate from warn to critical. */
	criticalWorktreeLossRisk: number;
}

export const DEFAULT_HEALTH_THRESHOLDS: ProcessHealthThresholds = {
	maxDailyWorktreeGrowth: 10,
	criticalWorktreeLossRisk: 3,
};

export interface HealthAnomaly {
	id: string;
	severity: HealthSeverity;
	category: HealthCategory;
	project: string;
	headline: string;
	detail: string;
	actionHint: string;
	/** Present for ship anomalies so the UI can offer a P8 Acknowledge button. */
	ackId?: string;
}

export interface ProcessHealthReport {
	overall: HealthOverall;
	advisory: true;
	checkedAt: string;
	anomalies: HealthAnomaly[];
	summaryLine: string;
	backlog: Array<{ project: string; total: number; delta24h: number | null; capturedKept: number }>;
}

const SEV_ORDER: Record<HealthSeverity, number> = { critical: 0, warn: 1 };
const CAT_ORDER: Record<HealthCategory, number> = { ship: 0, lab: 1, worktree: 2 };

/** `ship.mjs list` carries no timestamps, so a newer ticket is the higher SHIP-nnnn; updatedAt breaks ties for other ids. */
function isNewer(other: ShipHealthInput, ticket: ShipHealthInput): boolean {
	const a = Number(/(\d+)$/.exec(other.id)?.[1]);
	const b = Number(/(\d+)$/.exec(ticket.id)?.[1]);
	if (Number.isFinite(a) && Number.isFinite(b)) return a > b;
	return other.updatedAt > ticket.updatedAt;
}

function isSuperseded(ticket: ShipHealthInput, all: ShipHealthInput[]): boolean {
	return all.some(
		(other) =>
			other.id !== ticket.id &&
			other.project === ticket.project &&
			other.branch === ticket.branch &&
			isNewer(other, ticket),
	);
}

export function evaluateProcessHealth(
	input: ProcessHealthInput,
	clock: Clock,
	thresholds: ProcessHealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
): ProcessHealthReport {
	const checkedAt = new Date(clock.now()).toISOString();
	const acks = new Set(input.acknowledgedShipIds);
	const anomalies: HealthAnomaly[] = [];

	for (const s of input.ships) {
		if (s.state !== "rejected") continue;
		if (acks.has(s.id) || isSuperseded(s, input.ships)) continue;
		anomalies.push({
			id: `ship:${s.project}:${s.id}`,
			severity: "critical",
			category: "ship",
			project: s.project,
			headline: `${s.id} rejected on ${s.branch}`.slice(0, 90),
			detail: s.detail ?? `Ticket ${s.id} (${s.project}) is rejected and not yet superseded.`,
			actionHint: `Inspect ${s.id} failure, push fix, or acknowledge in Cockpit`,
			ackId: s.id,
		});
	}

	for (const l of input.labs) {
		if (l.ok) continue;
		const names = l.failures.map((f) => f.name).join(", ") || "preflight";
		anomalies.push({
			id: `lab:${l.project}`,
			severity: "critical",
			category: "lab",
			project: l.project,
			headline: `${l.project} lab preflight failed (${names})`.slice(0, 90),
			detail: l.failures.map((f) => `${f.name}: ${f.detail}`).join("; ") || "Lab preflight failed.",
			actionHint: `Run: node src/swarms/lab-check.ts labs/${l.project}.json --record`,
		});
	}

	const backlog: ProcessHealthReport["backlog"] = [];
	for (const w of input.worktrees) {
		const delta24h = w.yesterdayTotal === null ? null : w.total - w.yesterdayTotal;
		backlog.push({ project: w.project, total: w.total, delta24h, capturedKept: w.capturedKept });

		const atRisk = w.captureFailed + w.dirtyUncaptured;
		if (atRisk > 0) {
			const severity: HealthSeverity = atRisk >= thresholds.criticalWorktreeLossRisk ? "critical" : "warn";
			anomalies.push({
				id: `worktree:risk:${w.project}`,
				severity,
				category: "worktree",
				project: w.project,
				headline: `${w.project}: ${atRisk} worktree(s) with uncaptured or failed-capture diff`.slice(0, 90),
				detail: `${w.captureFailed} failed capture check, ${w.dirtyUncaptured} dirty uncaptured (${w.capturedKept} safely captured).`,
				actionHint: `Run sweep on ${w.project} to capture uncommitted diffs before pruning`,
			});
		}

		if (delta24h !== null && delta24h >= thresholds.maxDailyWorktreeGrowth) {
			anomalies.push({
				id: `worktree:trend:${w.project}`,
				severity: "warn",
				category: "worktree",
				project: w.project,
				headline: `${w.project}: worktrees grew +${delta24h} in 24h (total ${w.total})`.slice(0, 90),
				detail: `Worktree count rose from ${w.yesterdayTotal} to ${w.total}.`,
				actionHint: `Run sweep --prune on ${w.project} once captures are verified`,
			});
		}
	}

	anomalies.sort(
		(a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || CAT_ORDER[a.category] - CAT_ORDER[b.category],
	);

	const criticals = anomalies.filter((a) => a.severity === "critical").length;
	const warns = anomalies.filter((a) => a.severity === "warn").length;
	const overall: HealthOverall = criticals > 0 ? "blocked" : warns > 0 ? "degraded" : "healthy";
	const summaryLine =
		overall === "healthy"
			? "Process health: healthy (0 anomalies)"
			: `Process health: ${overall} (${criticals} critical, ${warns} warn) — ${anomalies[0]!.headline}`;

	return { overall, advisory: true, checkedAt, anomalies, summaryLine, backlog };
}

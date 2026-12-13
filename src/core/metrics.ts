import type { Backend } from "./worker-port.ts";

/**
 * Per-condition comparison (design §5). Pure: takes the facts of finished runs and produces
 * one row per condition plus a markdown table. Nothing here reads files or spawns runs.
 */

export interface RunFacts {
	condition: string;
	runDir: string;
	/** The worker backend that produced the run ("pi" or "vibe"). */
	backend: Backend;
	costUsd: number;
	durationMs: number;
	reason: string;
	tasks: {
		id: string;
		kind: "build" | "explore";
		status: string;
		attempts: number;
	}[];
	messages: number;
	reports: number;
	rejectedReports: number;
	refusedClaims: number;
}

export interface ConditionSummary {
	condition: string;
	n: number;
	buildTasks: number;
	buildVerified: number;
	/** buildVerified / buildTasks. */
	successRate: number;
	costUsd: number;
	/** Total cost / buildVerified, or null when nothing was verified. */
	costPerVerifiedBuild: number | null;
	medianMinutes: number;
	/** rejectedReports / reports, or null when there were no reports. */
	rejectedReportRate: number | null;
	refusedClaims: number;
	messagesPerTask: number;
}

/**
 * Best-of-N winner (design §5): the task id whose gate passed first, or null when none did.
 * Only ids in `ids` count, so another task's pass cannot name the winner.
 */
export function pickWinner(events: { kind: string; id?: string; t: number }[], ids: string[]): string | null {
	let best: { id: string; t: number } | undefined;
	for (const e of events) {
		if (e.kind !== "gate_pass" || e.id === undefined || !ids.includes(e.id)) continue;
		if (!best || e.t < best.t) best = { id: e.id, t: e.t };
	}
	return best?.id ?? null;
}

function median(values: number[]): number {
	const s = [...values].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** One row per condition, in order of first appearance. */
export function summarise(runs: RunFacts[]): ConditionSummary[] {
	const byCondition = new Map<string, RunFacts[]>();
	for (const r of runs) byCondition.set(r.condition, [...(byCondition.get(r.condition) ?? []), r]);
	return [...byCondition].map(([condition, group]) => {
		const buildTasks = group.flatMap((r) => r.tasks.filter((t) => t.kind === "build")).length;
		const buildVerified = group.flatMap((r) =>
			r.tasks.filter((t) => t.kind === "build" && t.status === "verified"),
		).length;
		const allTasks = group.reduce((n, r) => n + r.tasks.length, 0);
		const costUsd = group.reduce((c, r) => c + r.costUsd, 0);
		const messages = group.reduce((n, r) => n + r.messages, 0);
		const reports = group.reduce((n, r) => n + r.reports, 0);
		const rejectedReports = group.reduce((n, r) => n + r.rejectedReports, 0);
		return {
			condition,
			n: group.length,
			buildTasks,
			buildVerified,
			successRate: buildTasks ? buildVerified / buildTasks : 0,
			costUsd,
			costPerVerifiedBuild: buildVerified ? costUsd / buildVerified : null,
			medianMinutes: median(group.map((r) => r.durationMs)) / 60_000,
			rejectedReportRate: reports ? rejectedReports / reports : null,
			refusedClaims: group.reduce((n, r) => n + r.refusedClaims, 0),
			messagesPerTask: allTasks ? messages / allTasks : 0,
		};
	});
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
const money = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));
const num = (x: number) => x.toFixed(1);

export function toMarkdown(rows: ConditionSummary[]): string {
	const head = [
		"Condition",
		"n",
		"Build tasks",
		"Verified",
		"Success",
		"Cost $",
		"$ per verified",
		"Median min",
		"Rejected reports",
		"Refused claims",
		"Msgs per task",
	];
	const body = rows.map((r) => [
		r.condition,
		String(r.n),
		String(r.buildTasks),
		String(r.buildVerified),
		pct(r.successRate),
		money(r.costUsd),
		money(r.costPerVerifiedBuild),
		num(r.medianMinutes),
		pct(r.rejectedReportRate),
		String(r.refusedClaims),
		num(r.messagesPerTask),
	]);
	const table = [
		`| ${head.join(" | ")} |`,
		`| ${head.map(() => "---").join(" | ")} |`,
		...body.map((cells) => `| ${cells.join(" | ")} |`),
	];
	const thin = rows.filter((r) => r.n < 5).map((r) => r.condition);
	if (thin.length) table.push("", `n < 5 for: ${thin.join(", ")}`);
	return `${table.join("\n")}\n`;
}

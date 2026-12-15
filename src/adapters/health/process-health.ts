import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Clock, systemClock } from "../../core/clock.ts";
import {
	evaluateProcessHealth,
	type LabHealthInput,
	type ProcessHealthReport,
	type ShipHealthInput,
	type WorktreeHealthInput,
} from "../../core/process-health.ts";
import { TTechShipAdapter } from "../ship/ttech-ship.ts";

export interface WorktreeCountInput {
	project: string;
	total: number;
	yesterdayTotal: number | null;
	dirtyUncaptured: number;
}

export interface ProcessHealthCollectorDeps {
	runsDir: string;
	clock?: Clock;
	readShips?: () => Promise<ShipHealthInput[]>;
	readWorktreeCounts?: () => WorktreeCountInput[];
	pathExists?: (path: string) => boolean;
}

function iterTraceEvents(runsDir: string): Array<Record<string, unknown>> {
	if (!existsSync(runsDir)) return [];
	const out: Array<Record<string, unknown>> = [];
	const entries = readdirSync(runsDir, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort();
	for (const name of entries) {
		const tracePath = join(runsDir, name, "trace.jsonl");
		if (!existsSync(tracePath)) continue;
		const lines = readFileSync(tracePath, "utf8").split("\n");
		for (const line of lines) {
			if (!line.trim()) continue;
			try {
				out.push(JSON.parse(line) as Record<string, unknown>);
			} catch {
				// ignore malformed tail line
			}
		}
	}
	return out;
}

export function readLatestLabPreflights(runsDir: string): LabHealthInput[] {
	const latest = new Map<string, { t: number; entry: LabHealthInput }>();
	for (const ev of iterTraceEvents(runsDir)) {
		if (ev.kind !== "lab_preflight" || typeof ev.project !== "string") continue;
		const t = typeof ev.t === "number" ? ev.t : 0;
		const prev = latest.get(ev.project);
		if (prev && prev.t > t) continue;
		const failures = Array.isArray(ev.failures)
			? ev.failures.map((f: Record<string, unknown>) => ({
					name: String(f.name ?? "?"),
					detail: String(f.detail ?? ""),
				}))
			: [];
		latest.set(ev.project, {
			t,
			entry: {
				project: ev.project,
				ok: Boolean(ev.ok),
				checkedAt: t > 0 ? new Date(t).toISOString() : "",
				failures,
			},
		});
	}
	return [...latest.values()].map((v) => v.entry);
}

function projectFromWorktreePath(p: string): string {
	const lower = p.toLowerCase();
	if (lower.includes("/ttech/")) return "ttech";
	if (lower.includes("/jobfind/")) return "jobfind";
	if (lower.includes("/house/")) return "house";
	return "harness";
}

/** A kept worktree whose path is gone (swept by hand, a temp dir) holds nothing at risk, so it is not counted. */
export function readWorktreeDispositions(
	runsDir: string,
	pathExists: (path: string) => boolean = existsSync,
): Map<string, { capturedKept: number; captureFailed: number }> {
	const byPath = new Map<string, { project: string; action: string; reason: string }>();
	for (const ev of iterTraceEvents(runsDir)) {
		if (ev.kind !== "worktree_disposition" || typeof ev.path !== "string") continue;
		byPath.set(ev.path, {
			project: projectFromWorktreePath(ev.path),
			action: String(ev.action ?? ""),
			reason: String(ev.reason ?? ""),
		});
	}
	const summary = new Map<string, { capturedKept: number; captureFailed: number }>();
	for (const [path, d] of byPath) {
		if (d.action !== "kept" || !pathExists(path)) continue;
		const cur = summary.get(d.project) ?? { capturedKept: 0, captureFailed: 0 };
		if (/not requested|--prune/i.test(d.reason)) cur.capturedKept += 1;
		else cur.captureFailed += 1;
		summary.set(d.project, cur);
	}
	return summary;
}

export function readHealthAcks(runsDir: string): string[] {
	const p = join(runsDir, "health-acks.jsonl");
	if (!existsSync(p)) return [];
	const ids: string[] = [];
	for (const line of readFileSync(p, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as { id?: unknown };
			if (typeof row.id === "string" && row.id) ids.push(row.id);
		} catch {
			// ignore malformed line
		}
	}
	return ids;
}

export function appendHealthAck(runsDir: string, id: string, by: string, clock: Clock = systemClock): void {
	if (!id.trim()) throw new Error("ack id is required");
	mkdirSync(runsDir, { recursive: true });
	const row = { id: id.trim(), by: by.trim() || "founder", ts: new Date(clock.now()).toISOString() };
	appendFileSync(join(runsDir, "health-acks.jsonl"), `${JSON.stringify(row)}\n`, "utf8");
}

async function defaultReadShips(): Promise<ShipHealthInput[]> {
	const repoRoot = process.env.TTECH_REPO_ROOT ?? join(homedir(), "dev", "TTech-project");
	if (!existsSync(repoRoot)) return [];
	try {
		const adapter = new TTechShipAdapter({ repoRoot });
		const tickets = await adapter.list();
		return tickets.map((t) => ({
			id: t.id,
			project: t.project ?? "ttech",
			branch: t.branch,
			state: t.state,
			updatedAt: t.updatedAt ?? "",
			detail: t.detail,
		}));
	} catch {
		return [];
	}
}

export async function collectProcessHealth(deps: ProcessHealthCollectorDeps): Promise<ProcessHealthReport> {
	const clock = deps.clock ?? systemClock;
	const [ships, labs, dispositions, acks] = await Promise.all([
		(deps.readShips ?? defaultReadShips)(),
		Promise.resolve(readLatestLabPreflights(deps.runsDir)),
		Promise.resolve(readWorktreeDispositions(deps.runsDir, deps.pathExists)),
		Promise.resolve(readHealthAcks(deps.runsDir)),
	]);

	const rawCounts = deps.readWorktreeCounts ? deps.readWorktreeCounts() : [];
	const seenProjects = new Set(rawCounts.map((c) => c.project));
	const worktrees: WorktreeHealthInput[] = rawCounts.map((c) => {
		const d = dispositions.get(c.project) ?? { capturedKept: 0, captureFailed: 0 };
		return { ...c, ...d };
	});
	for (const [project, d] of dispositions.entries()) {
		if (seenProjects.has(project)) continue;
		worktrees.push({
			project,
			total: d.capturedKept + d.captureFailed,
			yesterdayTotal: null,
			dirtyUncaptured: 0,
			...d,
		});
	}

	return evaluateProcessHealth({ ships, labs, worktrees, acknowledgedShipIds: acks }, clock);
}

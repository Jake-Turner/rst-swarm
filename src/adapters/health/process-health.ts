import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Clock, systemClock } from "../../core/clock.ts";
import {
	evaluateProcessHealth,
	type LabHealthInput,
	type ProcessHealthReport,
	type ShipHealthInput,
	type WorktreeHealthInput,
} from "../../core/process-health.ts";
import { capturedWorktreePaths, type ListedWorktree, type WorktreeArchive } from "../../core/worktree-disposition.ts";
import { gitWorktreeArchive, listWorktrees } from "../git/worktree-archive.ts";
import { TTechShipAdapter } from "../ship/ttech-ship.ts";

export interface WorktreeCountInput {
	project: string;
	total: number;
	yesterdayTotal: number | null;
	dirtyUncaptured: number;
}

/** One repo whose linked worktrees are counted; `repoRoot` is the main checkout. */
export interface WorktreeRoot {
	project: string;
	repoRoot: string;
}

export interface ProcessHealthCollectorDeps {
	runsDir: string;
	clock?: Clock;
	readShips?: () => Promise<ShipHealthInput[]>;
	readWorktreeCounts?: () => WorktreeCountInput[];
	pathExists?: (path: string) => boolean;
	/** Where linked worktrees are counted; defaults to the hosts' repos (see `defaultWorktreeRoots`). */
	worktreeRoots?: WorktreeRoot[];
	/** Linked worktrees of one repo, without spawning git when injected. */
	listWorktrees?: (repoRoot: string) => ListedWorktree[];
	/** P9 facts about one worktree path, without spawning git when injected. */
	worktreeArchive?: Pick<WorktreeArchive, "inspect">;
}

/** Twenty hours, so a snapshot taken this morning still speaks for "yesterday". */
const DAY_AGO_MS = 20 * 3_600_000;

export function defaultWorktreeRoots(runsDir: string): WorktreeRoot[] {
	return [
		{ project: "ttech", repoRoot: join(runsDir, "ttech", "clone") },
		{ project: "harness", repoRoot: process.env.HARNESS_REPO_ROOT ?? join(homedir(), "projects", "harness") },
		{ project: "house", repoRoot: process.env.HOUSE_REPO_ROOT ?? join(homedir(), "dev", "house") },
		{ project: "jobfind", repoRoot: process.env.JOBFIND_REPO_ROOT ?? join(homedir(), "projects", "jobfind") },
	];
}

/**
 * Live worktree counts per project: linked worktrees on disk now, the total in the newest snapshot
 * from >= 20h ago (null without one), and linked worktrees at risk of silent loss. Only the day's
 * first snapshot per (project, day) is written, so growth is measurable.
 */
export function defaultReadWorktreeCounts(
	runsDir: string,
	clock: Clock = systemClock,
	deps: Pick<ProcessHealthCollectorDeps, "worktreeRoots" | "listWorktrees" | "worktreeArchive" | "pathExists"> = {},
): WorktreeCountInput[] {
	const pathExists = deps.pathExists ?? existsSync;
	const list = deps.listWorktrees ?? listWorktrees;
	const archive = deps.worktreeArchive ?? gitWorktreeArchive();
	const events = iterTraceEvents(runsDir);
	const captured = capturedWorktreePaths(events);
	const uncaptured = uncapturedKeptWorktrees(events, pathExists);
	const day = new Date(clock.now()).toISOString().slice(0, 10);
	const snapshotsPath = join(runsDir, "worktree-snapshots.jsonl");
	const history = readWorktreeSnapshots(runsDir);
	const counts: WorktreeCountInput[] = [];
	for (const { project, repoRoot } of deps.worktreeRoots ?? defaultWorktreeRoots(runsDir)) {
		if (!pathExists(repoRoot)) continue;
		let linked: ListedWorktree[];
		try {
			linked = list(repoRoot).filter((w) => !w.main);
		} catch {
			continue;
		}
		// One count of distinct paths: dirty with no verified capture now, plus the ones a sweep
		// already recorded as uncaptured (a repo root this scan cannot see still shows them).
		const atRisk = new Set([...uncaptured].filter((path) => projectFromWorktreePath(path) === project));
		for (const w of linked) {
			if (captured.has(w.path)) continue;
			try {
				if (archive.inspect(w.path).dirtyFiles.length > 0) atRisk.add(w.path);
			} catch {
				// a worktree removed mid-scan holds nothing at risk
			}
		}
		if (!history.some((s) => s.project === project && s.day === day)) {
			mkdirSync(dirname(snapshotsPath), { recursive: true });
			appendFileSync(
				snapshotsPath,
				`${JSON.stringify({ project, day, total: linked.length, ts: new Date(clock.now()).toISOString() })}\n`,
				"utf8",
			);
		}
		counts.push({
			project,
			total: linked.length,
			yesterdayTotal: baselineTotal(history, project, clock),
			dirtyUncaptured: atRisk.size,
		});
	}
	return counts;
}

/**
 * Yesterday's total for a project: the newest snapshot from an earlier day, but only when that day
 * is within two days (20h windows) of now. So a day boundary does not blank the trend, an older row
 * cannot outrank the nearest day, and a stale week-old row never passes for a 24h figure. Today's
 * own row never counts.
 */
function baselineTotal(
	history: ReadonlyArray<{ project: string; day: string; total: number; ts: number }>,
	project: string,
	clock: Clock,
): number | null {
	const now = clock.now();
	const day = new Date(now).toISOString().slice(0, 10);
	const past = history.filter((s) => s.project === project && s.day !== day).sort((a, b) => b.ts - a.ts);
	const newestDay = past[0];
	return newestDay && newestDay.ts >= now - 2 * DAY_AGO_MS ? newestDay.total : null;
}

function readWorktreeSnapshots(runsDir: string): Array<{ project: string; day: string; total: number; ts: number }> {
	const p = join(runsDir, "worktree-snapshots.jsonl");
	if (!existsSync(p)) return [];
	const out: Array<{ project: string; day: string; total: number; ts: number }> = [];
	for (const line of readFileSync(p, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as { project?: unknown; day?: unknown; total?: unknown; ts?: unknown };
			const ts = Date.parse(String(row.ts ?? ""));
			if (typeof row.project !== "string" || typeof row.total !== "number" || !Number.isFinite(ts)) continue;
			out.push({ project: row.project, day: String(row.day ?? ""), total: row.total, ts });
		} catch {
			// ignore malformed line
		}
	}
	return out;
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

export function projectFromWorktreePath(p: string): string {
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
	events: ReadonlyArray<Record<string, unknown>> = iterTraceEvents(runsDir),
): Map<string, { capturedKept: number; captureFailed: number }> {
	const byPath = new Map<string, { project: string; action: string; reason: string }>();
	for (const ev of events) {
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

/**
 * Kept worktrees the run trace records as uncaptured. A worktree a sweep recorded as captured is not
 * at risk; one whose capture check failed, or that was kept for any other reason, is. A worktree the
 * trace never saw (created since the last sweep) is judged by the live scan instead.
 */
function uncapturedKeptWorktrees(
	events: ReadonlyArray<Record<string, unknown>>,
	pathExists: (path: string) => boolean,
): Set<string> {
	const captured = capturedWorktreePaths(events);
	const paths = new Set<string>();
	for (const ev of events) {
		if (ev.kind !== "worktree_disposition" || typeof ev.path !== "string") continue;
		if (captured.has(ev.path) || !pathExists(ev.path)) continue;
		paths.add(ev.path);
	}
	return paths;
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
	const [ships, acks] = await Promise.all([
		(deps.readShips ?? defaultReadShips)(),
		Promise.resolve(readHealthAcks(deps.runsDir)),
	]);
	const labs = readLatestLabPreflights(deps.runsDir);
	const events = iterTraceEvents(deps.runsDir);
	const dispositions = readWorktreeDispositions(deps.runsDir, deps.pathExists, events);
	// The live count owns dirtyUncaptured; an injected count is taken as given.
	const rawCounts = deps.readWorktreeCounts
		? deps.readWorktreeCounts()
		: defaultReadWorktreeCounts(deps.runsDir, clock, deps);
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

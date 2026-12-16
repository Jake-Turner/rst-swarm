/**
 * The harness build queue (plan: control surface, cs23). Pure.
 *
 * The PM used to drive harness builds with ad-hoc shell scripts, and they broke in two ways that
 * this module exists to rule out: a script read a log line as a branch name (so it built nothing and
 * said it had), and a script stopped the whole chain on the first build it could not verify. So:
 *
 * - Specs run in the order given; an entry is only a spec file plus an optional budget.
 * - A harness-task's last output line is the only thing that says what was built. If it is not the
 *   JSON the build prints, the result is an error: its `branch` is never taken from arbitrary text.
 * - A build that is not verified is recorded and the queue moves on. A merge whose checks fail is
 *   reverted, recorded, and the queue moves on as well.
 * - A merge that failed because no commit signer was available is retried, every 60 s, up to 60
 *   times; a merge that failed for any other reason is not retried. `git merge --no-ff` is atomic,
 *   so a failed merge left nothing to revert.
 * - The summary carries the cost the build reported (P6), never an estimate.
 */

/**
 * The one place a decision comes from text: a result line is a JSON object naming a branch and a
 * status. Anything else — a warning, a traceback, an empty tail — is an error with no branch, so the
 * queue can never merge something a log line only looks like.
 */
export function classifyLine(line: string): { status: string; branch?: string; costUsd: number; detail?: string } {
	const parsed = parseBuildResult(line);
	if (parsed.kind === "error") return { status: "error", costUsd: 0, detail: parsed.detail };
	return { status: parsed.result.status, branch: parsed.result.branch, costUsd: parsed.result.costUsd };
}

/** A harness-task result line: what the build printed last. */
export interface BuildResult {
	branch: string;
	status: string;
	costUsd: number;
}

export type BuildLine = { kind: "result"; result: BuildResult } | { kind: "error"; detail: string };

/** A cost as the build printed it: a number, or the fixed-point string `toFixed` produces. */
const num = (v: unknown): number => {
	const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
	return Number.isFinite(n) ? n : 0;
};

/**
 * Classify a harness-task's last output line. Only a JSON object with a non-empty branch and status
 * is a result; a log line (a warning, a traceback, an empty tail) is an error and names no branch.
 */
export function parseBuildResult(line: string): BuildLine {
	const text = line.trim();
	if (!text) return { kind: "error", detail: "no output: the build printed nothing" };
	if (!text.startsWith("{")) return { kind: "error", detail: `not a JSON result line: ${text.slice(0, 200)}` };
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { kind: "error", detail: `unparseable JSON result line: ${text.slice(0, 200)}` };
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw))
		return { kind: "error", detail: `result line is not an object: ${text.slice(0, 200)}` };
	const o = raw as Record<string, unknown>;
	if (typeof o.branch !== "string" || !o.branch.trim())
		return { kind: "error", detail: `result line names no branch: ${text.slice(0, 200)}` };
	if (typeof o.status !== "string" || !o.status.trim())
		return { kind: "error", detail: `result line names no status: ${text.slice(0, 200)}` };
	return {
		kind: "result",
		result: { branch: o.branch.trim(), status: o.status.trim(), costUsd: num(o.costUsd) },
	};
}

export interface SpecEntry {
	/** The spec file, as given on the command line. */
	file: string;
	/** `file:budgetUsd`; absent, the queue's default budget applies. */
	budgetUsd?: number;
}

/**
 * `<spec.json[:budgetUsd]>...` in order. A budget is the part after the last colon only when it
 * parses as a number, so a path with a colon in it stays one entry.
 */
export function parseQueueSpecs(argv: string[], defaultBudgetUsd = 0.5): SpecEntry[] {
	return argv.map((arg) => {
		const at = arg.lastIndexOf(":");
		const tail = at > 0 ? arg.slice(at + 1) : "";
		const budget = Number(tail);
		return Number.isFinite(budget) && tail.trim() !== "" && /^[0-9.]+$/.test(tail)
			? { file: arg.slice(0, at), budgetUsd: budget }
			: { file: arg, budgetUsd: defaultBudgetUsd };
	});
}

/** Every step the queue takes is one of these (P5): each is a trace event of the same name. */
export type QueueEvent =
	| { kind: "build_start"; index: number; file: string; base: string; budgetUsd: number }
	| { kind: "build_end"; index: number; file: string; branch?: string; status: string; costUsd: number }
	| { kind: "merge_retry"; index: number; branch: string; error: string; attempt: number; waitMs: number }
	| { kind: "merge_end"; index: number; branch: string; ok: boolean; reverted: boolean; detail: string }
	| { kind: "push_blocked"; branch: string; why: string }
	| { kind: "push_end"; branch: string; ok: boolean; detail: string }
	| { kind: "queue_end"; verdicts: Record<string, number>; costUsd: number; stop?: string };

export type BuildKind = "verified" | "unverified" | "error";
export type MergeKind = "merged" | "reverted" | "not-merged";

export interface QueueRecord {
	index: number;
	file: string;
	budgetUsd: number;
	build: BuildKind;
	/** The branch this build reported. Set only when its result line was JSON (never from a log line). */
	branch?: string;
	buildStatus: string;
	/** The build's own reported cost (P6): the queue charges what the build charged. */
	costUsd: number;
	merge?: { kind: MergeKind; detail: string; attempts: number };
	checks?: { ok: boolean; detail: string };
	/** Errors the queue itself hit (spec unreadable, git failing): recorded, and the queue continues. */
	note?: string;
}

export interface QueueSummary {
	into: string;
	startedAt: string;
	finishedAt: string;
	records: QueueRecord[];
	/** How many specs ended verified-and-merged, unverified, errored, and reverted. */
	verdicts: Record<string, number>;
	costUsd: number;
	/** Set when the queue stopped early: a budget cap, a Ctrl-C, or an error that is not one spec's. */
	stop?: string;
	/** The push that was asked for, and what it did. Absent when --push was not given. */
	push?: { branch: string; ok: boolean; detail: string };
}

/** True when that spec's work is on `--into`: the only outcome a later spec may build on. */
export const isLanded = (r: QueueRecord): boolean => r.merge?.kind === "merged";

/** The tally the summary opens with, so a run reads at a glance. */
export function tally(records: QueueRecord[]): Record<string, number> {
	const out: Record<string, number> = { merged: 0, unverified: 0, error: 0, reverted: 0, "not-merged": 0 };
	for (const r of records) {
		if (r.build === "error") out.error++;
		if (r.build === "unverified") out.unverified++;
		if (r.merge) out[r.merge.kind]++;
	}
	return out;
}

const cell = (s: string | undefined): string => (s ?? "-").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 160);

/** The facts, as the queue writes them. */
export function summarise(o: {
	into: string;
	startedAt: string;
	finishedAt: string;
	records: QueueRecord[];
	stop?: string;
	push?: { branch: string; ok: boolean; detail: string };
}): QueueSummary {
	const s: QueueSummary = {
		into: o.into,
		startedAt: o.startedAt,
		finishedAt: o.finishedAt,
		records: o.records,
		verdicts: tally(o.records),
		costUsd: Math.round(o.records.reduce((sum, r) => sum + r.costUsd, 0) * 1000) / 1000,
	};
	if (o.stop) s.stop = o.stop;
	if (o.push) s.push = o.push;
	return s;
}

/** The same facts for a person: what ran, what landed, what did not, and why. */
export function renderSummary(s: QueueSummary): string {
	const lines = [
		`# Harness build queue into \`${s.into}\``,
		"",
		`${s.startedAt} → ${s.finishedAt}; cost \$${s.costUsd.toFixed(3)} (from the builds' own reports).`,
	];
	if (s.stop) lines.push("", `**Stopped early:** ${s.stop}`);
	lines.push(
		"",
		Object.entries(s.verdicts)
			.map(([k, n]) => `${k}: ${n}`)
			.join(" · "),
		"",
		"| # | spec | build | merged | why |",
		"|---|---|---|---|---|",
	);
	for (const r of s.records) {
		const why = r.merge && r.merge.kind !== "merged" ? r.merge.detail : (r.note ?? r.buildStatus);
		lines.push(`| ${r.index} | ${cell(r.file)} | ${r.build} | ${r.merge?.kind ?? "-"} | ${cell(why)} |`);
	}
	if (s.push) lines.push("", `**Push \`${s.push.branch}\`:** ${s.push.ok ? "ok" : "failed"}: ${s.push.detail}`);
	return `${lines.join("\n")}\n`;
}

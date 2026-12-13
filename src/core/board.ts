/**
 * Task board (§3.3). Claims are atomic; a claim is refused while the claimant has unread
 * mail. A "done" report is a hypothesis (P3): the Verifier port decides, not the worker.
 */
import type { TraceSink } from "./trace.ts";

export type TaskStatus = "open" | "claimed" | "verified" | "failed";

export interface Report {
	by: string;
	status: "done" | "blocked";
	summary: string;
	evidence: string;
	at: number;
	verdict?: Verdict;
	fingerprint?: string;
}

/** retryable: refused on a precondition the worker can fix (nothing was checked yet); uses no attempt. */
export type Verdict = { ok: boolean; detail: string; retryable?: boolean };

export interface Task {
	id: string;
	kind: string;
	title: string;
	spec: string;
	status: TaskStatus;
	/** Only these agents may claim it (empty = anyone). */
	eligible: string[];
	/** Task ids that must be verified before this one can be claimed. */
	after: string[];
	owner?: string;
	reports: Report[];
	maxAttempts: number;
	meta: Record<string, unknown>;
}

export interface Verifier {
	verify(task: Task, report: Report): Promise<Verdict>;
	/** What the verdict depends on. A refused report re-sent with the same fingerprint is not re-verified. */
	fingerprint?(task: Task, report: Report): string;
}

export class Board {
	private readonly tasks = new Map<string, Task>();
	private readonly listeners = new Set<() => void>();
	private readonly trace: TraceSink;
	private readonly verifiers: Record<string, Verifier>;
	private readonly unreadOf: (agent: string) => number;
	/** Clock for report timestamps; a test passes a fake so a report's `at` is not real time. */
	private readonly now: () => number;

	constructor(
		trace: TraceSink,
		verifiers: Record<string, Verifier>,
		unreadOf: (agent: string) => number,
		now: () => number = () => Date.now(),
	) {
		this.trace = trace;
		this.verifiers = verifiers;
		this.unreadOf = unreadOf;
		this.now = now;
	}

	onChange(listener: () => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
	private changed() {
		for (const l of this.listeners) l();
	}

	create(t: Partial<Task> & Pick<Task, "id" | "kind" | "title" | "spec">): Task {
		if (this.tasks.has(t.id)) throw new Error(`task ${t.id} exists`);
		const task: Task = {
			status: "open",
			eligible: [],
			after: [],
			reports: [],
			maxAttempts: 3,
			meta: {},
			...t,
		};
		this.tasks.set(task.id, task);
		this.trace.write({
			kind: "task_created",
			id: task.id,
			taskKind: task.kind,
			title: task.title,
		});
		this.changed();
		return task;
	}

	get(id: string) {
		return this.tasks.get(id);
	}
	list(): Task[] {
		return [...this.tasks.values()];
	}

	claimable(agent: string): Task[] {
		return this.list().filter(
			(t) =>
				t.status === "open" &&
				(t.eligible.length === 0 || t.eligible.includes(agent)) &&
				t.after.every((id) => this.tasks.get(id)?.status === "verified"),
		);
	}

	claim(id: string, agent: string): Task {
		const t = this.tasks.get(id);
		if (!t) throw new Error(`no task ${id}`);
		if (this.unreadOf(agent) > 0)
			throw new Error(`you have ${this.unreadOf(agent)} unread messages; read them before claiming`);
		if (t.status === "failed") throw new Error(this.failedWhy(t));
		if (!this.claimable(agent).includes(t))
			throw new Error(`task ${id} is not claimable by you (status ${t.status})`);
		t.status = "claimed";
		t.owner = agent;
		this.trace.write({ kind: "claim", id, by: agent });
		this.changed();
		return t;
	}

	async report(id: string, agent: string, r: Omit<Report, "by" | "at" | "verdict">): Promise<Report> {
		const t = this.tasks.get(id);
		if (!t) throw new Error(`no task ${id}`);
		// H-fix-1b: the owner of a verified task may report a follow-up fix; the verifier re-runs, the task stays verified.
		const followUp = t.status === "verified" && t.owner === agent && r.status === "done";
		if (t.owner === agent && t.status === "failed") throw new Error(this.failedWhy(t));
		if (t.owner !== agent || (t.status !== "claimed" && !followUp))
			throw new Error(`task ${id} is not claimed by you`);
		const report: Report = { ...r, by: agent, at: this.now() };
		const v = this.verifiers[t.kind];
		report.fingerprint = r.status === "done" ? v?.fingerprint?.(t, report) : undefined;
		// A refused report re-sent with nothing changed would get the same verdict and burn an attempt
		// (self-test run 11-47-30: three in 6s ended a task).
		const lastRefusal = t.reports.findLast((p) => p.verdict && !p.verdict.ok && !p.verdict.retryable);
		t.reports.push(report);
		if (r.status === "blocked") {
			report.verdict = { ok: false, detail: "reported blocked" };
		} else if (report.fingerprint !== undefined && report.fingerprint === lastRefusal?.fingerprint) {
			report.verdict = {
				ok: false,
				retryable: true,
				detail: `unchanged since your last refused report (same report, nothing new run): fix the cause first. Last verdict: ${lastRefusal.verdict!.detail.slice(0, 400)}`,
			};
		} else {
			report.verdict = v
				? await v.verify(t, report)
				: { ok: false, detail: `no verifier for kind ${t.kind}: UNSUPPORTED` };
		}
		const attempts = this.attempts(t);
		// A follow-up never changes status: a failed one leaves the verified commit standing.
		if (!followUp && report.verdict.ok) t.status = "verified";
		else if (!followUp && (r.status === "blocked" || attempts >= t.maxAttempts)) t.status = "failed";
		this.trace.write({
			kind: "report",
			id,
			by: agent,
			status: r.status,
			summary: r.summary,
			evidence: r.evidence,
			verdict: report.verdict,
			taskStatus: t.status,
		});
		this.changed();
		return report;
	}

	private attempts(t: Task): number {
		return t.reports.filter((r) => !r.verdict?.retryable).length;
	}

	private failedWhy(t: Task): string {
		return `task ${t.id} failed after ${this.attempts(t)} attempts; last verdict: ${t.reports.at(-1)?.verdict?.detail.slice(0, 400) ?? "none"}. It is closed to further claims and reports.`;
	}

	allSettled(): boolean {
		return this.list().every(
			(t) =>
				t.status === "verified" ||
				t.status === "failed" ||
				(t.status === "open" && t.after.some((id) => this.tasks.get(id)?.status === "failed")),
		);
	}
}

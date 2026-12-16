/**
 * Integrating a lane of verified builds onto one branch. Pure: the plan decides the landing order
 * and what a set of outcomes means; the git side lives behind IntegrationPort
 * (adapters/git/integration.ts), whose contract is test/core/integration.contract.ts.
 *
 * Landing order keeps a lane's items together and lands the oldest run first inside a lane, so a
 * report reads in the order a reviewer would check it.
 */

/** One accepted build: a verified commit to cherry-pick onto the integration branch. */
export interface AcceptedItem {
	runId: string;
	/** What the build was for; the report's label for this item. */
	spec: string;
	/** Commit to land: full or short SHA, resolved by the port. */
	sha: string;
	lane: string;
	/** ISO timestamp of the run, used for the run-first ordering inside a lane. */
	ranAt: string;
	/** Repo the commit is fetched from; the target repo itself when absent (it shares objects). */
	sourceRepo?: string;
}

/** What happened to one item. `missing` means the commit could not be resolved from any source. */
export type PickOutcome = "landed" | "conflicted" | "missing";

export interface ItemOutcome {
	item: AcceptedItem;
	outcome: PickOutcome;
	/** Short note for the report: the commit landed as, or why it did not. */
	detail: string;
}

export interface IntegrationSummary {
	landed: number;
	conflicted: number;
	missing: number;
}

/** Landing order: lane in the order given, then oldest run first, then as given. */
export function orderForLanding(items: readonly AcceptedItem[]): AcceptedItem[] {
	// A lane's rank is the position of its first item, so lanes keep the order they arrive in.
	const laneOrder = new Map<string, number>();
	for (const item of items) if (!laneOrder.has(item.lane)) laneOrder.set(item.lane, laneOrder.size);
	const rows = items.map((item, i) => ({ item, i }));
	rows.sort((a, b) => {
		const lane = (laneOrder.get(a.item.lane) ?? 0) - (laneOrder.get(b.item.lane) ?? 0);
		if (lane !== 0) return lane;
		const at = Date.parse(a.item.ranAt);
		const bt = Date.parse(b.item.ranAt);
		// An unparsable time sorts after every real one, by input order.
		const ar = Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
		const br = Number.isNaN(bt) ? Number.POSITIVE_INFINITY : bt;
		return ar === br ? a.i - b.i : ar - br;
	});
	return rows.map(({ item }) => item);
}

export function summarize(outcomes: readonly ItemOutcome[]): IntegrationSummary {
	const count = (o: PickOutcome) => outcomes.filter((x) => x.outcome === o).length;
	return { landed: count("landed"), conflicted: count("conflicted"), missing: count("missing") };
}

/** A branch name reduced to one path segment: `land/many-1` becomes `land-many-1`. */
export const branchSlug = (branch: string) =>
	branch
		.trim()
		.replace(/[^\w.-]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** The fix a conflicted item needs, in one line. */
export const conflictHint = (item: AcceptedItem) =>
	`re-pick ${item.sha} by hand on the integration branch, then re-run the checks`;

export function integrationReport(input: {
	branch: string;
	repo: string;
	worktree: string;
	outcomes: readonly ItemOutcome[];
	/** Checks run once on the integrated branch; absent when they were skipped. */
	checks?: readonly CheckResult[];
}): string {
	const summary = summarize(input.outcomes);
	const lines: string[] = [];
	lines.push(`# Integration report: ${input.branch}`);
	lines.push("");
	lines.push(`Repo: ${input.repo}`);
	lines.push(`Worktree: ${input.worktree}`);
	lines.push("");
	lines.push(
		`Landed ${summary.landed}, conflicted ${summary.conflicted}, missing ${summary.missing} of ${input.outcomes.length}.`,
	);
	lines.push("");
	lines.push("| run | spec | lane | sha | outcome | detail |");
	lines.push("|---|---|---|---|---|---|");
	for (const o of input.outcomes) {
		const cells = [o.item.runId, o.item.spec, o.item.lane, o.item.sha, o.outcome, o.detail];
		lines.push(`| ${cells.map((c) => String(c).replace(/\|/g, "\|").replace(/\n/g, " ")).join(" | ")} |`);
	}
	for (const o of input.outcomes) {
		if (o.outcome !== "conflicted") continue;
		lines.push("");
		lines.push(`Next step for ${o.item.runId}: ${conflictHint(o.item)}.`);
		break;
	}
	if (input.checks) {
		lines.push("");
		lines.push("## Checks");
		lines.push("");
		if (input.checks.length === 0) lines.push("No checks declared by the repo.");
		for (const c of input.checks) {
			lines.push(`- ${c.name}: ${c.status} (${formatMs(c.durationMs)})${c.logPath ? `, log ${c.logPath}` : ""}`);
			if (c.reason) lines.push(`  - ${c.reason}`);
		}
	}
	lines.push("");
	return lines.join("\n");
}

const formatMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

/**
 * A check is only a failure when the repo says so. A log naming a tool the machine lacks, or a
 * network error such as EAI_AGAIN, means the check did not run: the integration is neither
 * proven nor disproven, and reporting FAIL would blame the change for the machine.
 */
export type CheckStatus = "pass" | "FAIL" | "not run";

export interface CheckResult {
	name: string;
	status: CheckStatus;
	durationMs: number;
	/** Where the check's output was written, when it was. */
	logPath?: string;
	/** Why it is not a plain pass: the missing tool or network error, or the failure. */
	reason?: string;
}

export const CHECK_STATUSES: ReadonlyArray<CheckStatus> = ["pass", "FAIL", "not run"];

/** Tools whose absence in a log means the check never ran. */
const MISSING_TOOLS = [
	"command not found",
	"not found in \$PATH",
	"ENOENT",
	"no such file or directory",
	"command not found: ",
	"tools are installed but",
];

/** Network and offline failures: something outside the repo stopped the check. */
const NETWORK = [
	"EAI_AGAIN",
	"ENOTFOUND",
	"ETIMEDOUT",
	"ECONNREFUSED",
	"ECONNRESET",
	"socket hang up",
	"Temporary failure in name resolution",
	"network is unreachable",
	"getaddrinfo",
	"registry.npmjs.org",
	"Could not resolve host",
	"offline mode",
];

/** The reason a failed check did not really run, or undefined when the failure is its own. */
export function notRunReason(exitCode: number, log: string): string | undefined {
	if (exitCode === 0) return undefined;
	if (exitCode === 126 || exitCode === 127) return `could not run: the shell exited ${exitCode}`;
	for (const marker of NETWORK) {
		if (log.includes(marker)) return `not run: network unavailable (${marker})`;
	}
	const lower = log.toLowerCase();
	for (const tool of MISSING_TOOLS) {
		if (log.includes(tool) || lower.includes(tool.toLowerCase()))
			return `not run: a tool is missing (${tool.trim()})`;
	}
	return undefined;
}

/** The verdict for one finished check: pass, not run (with the reason), or FAIL. */
export function checkVerdict(name: string, exitCode: number, log: string): { status: CheckStatus; reason?: string } {
	if (exitCode === 0) return { status: "pass" };
	const why = notRunReason(exitCode, log);
	if (why) return { status: "not run", reason: why };
	const tail = log.trim().split("\n").slice(-3).join(" / ");
	return { status: "FAIL", reason: tail || `exit ${exitCode}` };
}

/** A repo's full check list: what to run on the integrated branch, once. */
export interface CheckRunner {
	/** The check names, in the order the repo declares them. */
	list(worktree: string): string[];
	/** Run one check, writing its log under `logDir`; the shell's exit code and log text. */
	run(worktree: string, name: string, logDir: string): { exitCode: number; log: string };
	/**
	 * Make a fresh worktree runnable (install or link its dependencies) before any check. When it
	 * fails, no check ran: each is reported 'not run' with this detail, never as a defect.
	 */
	prepare?(worktree: string): { ok: boolean; detail: string };
}

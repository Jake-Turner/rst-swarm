/**
 * The trace event one integration leaves behind (design P5: one append-only trace, never a side log).
 *
 * Integrating a lane is a thing that changed a branch in a project's repo, so its outcome is read
 * back later from the trace alone: what landed, which item conflicted, and how each check the repo
 * declares came out. Pure: the adapter writes it, this builds it.
 */
import type { IntegrateResult, LandReport } from "./integration-port.ts";
import type { CheckStatus } from "./integration-plan.ts";

/** One check of an integration, as the trace records it. */
export interface IntegrationCheckEvent {
	name: string;
	status: CheckStatus;
	reason?: string;
}

/** The `integration_landed` event: one per integrate_accepted call, whatever the outcome. */
export interface IntegrationLandedEvent {
	/** Every trace field, so the event is one Omit<TraceEvent, "t"> (core/trace.ts). */
	[key: string]: unknown;
	kind: "integration_landed";
	project: string;
	branch: string;
	/** Who asked for this integration. Required: nothing lands anonymously. */
	by: string;
	repo: string;
	base: string;
	/** Where the lander's report was written. */
	reportPath: string;
	landed: number;
	conflicted: number;
	missing: number;
	/** The accepted items that did not land cleanly, with why: the first is what a human fixes first. */
	failed: { runId: string; spec: string; sha: string; outcome: "conflicted" | "missing"; detail: string }[];
	/** Each check the repo declares: pass, FAIL, or not run (with the reason it never ran). */
	checks: IntegrationCheckEvent[];
	/** Set only when the lander died before writing a report. */
	failure?: string;
	/** True when no check failed: the branch is not proven, but nothing the repo checks is broken. */
	checksGreen: boolean;
}

/**
 * The event for one integration. Every check the repo declares is one line, in the repo's order, so a
 * check that never ran is visible as "not run" rather than missing from a list someone reads as green.
 */
export function integrationLandedEvent(input: {
	project: string;
	branch: string;
	by: string;
	base: string;
	result: IntegrateResult;
}): IntegrationLandedEvent {
	const report: LandReport = input.result.report;
	const count = (outcome: "landed" | "conflicted" | "missing") =>
		report.outcomes.filter((o) => o.outcome === outcome).length;
	const checks = (report.checks ?? []).map((c) => ({
		name: c.name,
		status: c.status,
		...(c.reason ? { reason: c.reason } : {}),
	}));
	return {
		kind: "integration_landed",
		project: input.project,
		branch: input.branch,
		by: input.by,
		repo: report.repo,
		base: input.base,
		reportPath: input.result.reportPath,
		landed: count("landed"),
		conflicted: count("conflicted"),
		missing: count("missing"),
		failed: report.outcomes
			.filter((o) => o.outcome !== "landed")
			.map((o) => ({
				runId: o.item.runId,
				spec: o.item.spec,
				sha: o.item.sha,
				outcome: o.outcome as "conflicted" | "missing",
				detail: o.detail,
			})),
		checks,
		...(report.failure ? { failure: report.failure } : {}),
		checksGreen: checks.every((c) => c.status !== "FAIL"),
	};
}

/** One line a Commander reads instead of the event. */
export function integrationLandedLine(event: IntegrationLandedEvent): string {
	const verdict = event.checksGreen ? "checks green" : "checks red";
	const failed = event.failed.length
		? " | " + event.failed.map((f) => `${f.outcome} ${f.runId}:${f.spec}`).join(", ")
		: "";
	const checks = event.checks.map((c) => `${c.name} ${c.status}`).join(", ");
	return (
		`integrated ${event.branch} from ${event.base}: landed ${event.landed}, conflicted ${event.conflicted}, missing ${event.missing} | ` +
		verdict +
		(checks ? " (" + checks + ")" : " (no checks declared)") +
		failed +
		(event.failure ? " | lander failed: " + event.failure : "") +
		" | " +
		event.reportPath
	);
}

/**
 * Landing a lane of accepted builds: the whole sequence, given the port and a clock. Kept out of
 * land.ts so the CLI is argument parsing and file writing, and a test can drive the same path.
 */
import type { IntegrationPort } from "./integration-port.ts";
import {
	type AcceptedItem,
	branchSlug,
	type CheckResult,
	type IntegrationSummary,
	type ItemOutcome,
	orderForLanding,
	summarize,
} from "./integration-plan.ts";

export interface IntegrationInput {
	repo: string;
	branch: string;
	/** Branch or commit the integration branch starts from. */
	base: string;
	items: readonly AcceptedItem[];
	/** Where to write check logs; checks are skipped when absent. */
	checksDir?: string;
}

export interface IntegrationRun {
	branch: string;
	worktree: string;
	summary: IntegrationSummary;
	outcomes: ItemOutcome[];
	checks?: CheckResult[];
}

/**
 * Create one worktree, land every item in order, then (when `checksDir` is set) run the repo's
 * check list once. A missing commit is reported and skipped; it never stops the rest.
 */
export function runIntegration(port: IntegrationPort, input: IntegrationInput): IntegrationRun {
	const worktree = port.createWorktree(input.repo, input.branch, input.base);
	const outcomes: ItemOutcome[] = [];
	for (const item of orderForLanding(input.items)) {
		let sha: string;
		try {
			sha = port.fetchCommit(input.repo, item.sourceRepo ?? input.repo, item.sha);
		} catch (e) {
			outcomes.push({ item, outcome: "missing", detail: e instanceof Error ? e.message : String(e) });
			continue;
		}
		const picked = port.pick(worktree, sha);
		outcomes.push({ item, outcome: picked.outcome, detail: picked.detail });
	}
	const checks = input.checksDir === undefined ? undefined : port.runChecks(worktree, input.checksDir);
	return { branch: input.branch, worktree, summary: summarize(outcomes), outcomes, checks };
}

/** The slug of an integration branch: its report directory name. */
export const reportDirFor = (branch: string) => `runs/integrations/${branchSlug(branch)}`;

/**
 * The policy behind src/swarms/harness-queue.ts, as a small state machine (plan: control surface, cs23).
 *
 * The queue used to be shell scripts, and they broke exactly where a state machine does not: a log
 * line became a branch name, and the first unverified build ended the chain. So the machine's inputs
 * are events that a caller can only emit from real facts, and its rules are:
 *
 * - specs run in the order given, each built from the current tip of `into`;
 * - a build that is not verified, or whose result line is not JSON, is recorded and the next spec runs;
 * - a verified build is merged --no-ff; the merge's own checks decide whether it stays;
 * - a merge whose failure names the commit signer is retried every `RETRY_AFTER_MS` up to
 *   `MAX_SIGNER_RETRIES`; any other merge failure is final for that spec;
 * - checks that fail revert that one merge, and the next spec runs;
 * - a spec whose build would spend past the cap is not started, and the queue stops.
 *
 * It never touches git, a process or a model with anything but the QueueGitPort it is given, and
 * every step it takes is one trace event (P5) with the cost the build reported (P6).
 */
import { isSignerError, type MergeOutcome } from "./build-queue-port.ts";
import { type QueueEvent, type QueueRecord, tally } from "./build-queue.ts";

export const RETRY_AFTER_MS = 60_000;
export const MAX_SIGNER_RETRIES = 60;

/** What the machine acts through. Its methods are the effects; they return nothing the machine reads. */
export interface QueueGitPort {
	/** Build spec `i` from the current tip of `into`; may spend up to `budgetUsd`. */
	build(i: number, base: string, budgetUsd: number): Promise<void>;
	/** What happened to spec `i`; a branch is set only when the build printed a JSON result line. */
	outcome(i: number): Promise<{ status: string; branch?: string; costUsd: number }>;
	/** `git merge --no-ff` the build's branch into `into`. */
	merge(i: number): Promise<MergeOutcome>;
	/** Typecheck and the full check suite on `into`. */
	check(): Promise<MergeOutcome>;
	/** Undo the merge spec `i` made. */
	revert(i: number): Promise<MergeOutcome>;
	push(): Promise<MergeOutcome>;
	/** Where a spec's file is, for the trace and the summary. */
	file(i: number): string;
	trace(event: QueueEvent): void;
}

export interface RunQueueOptions {
	into: string;
	/** One budget per spec, in the order the specs run. */
	budgets: number[];
	/** Dollars the whole queue may spend: a build that would cross it is not started. 0 is no cap. */
	capUsd?: number;
	push?: boolean;
	/** The tip of `into`, read before each spec: a merge moves it, so the next build starts on top. */
	base(): string;
	retryMs?: number;
}

export interface QueueRunResult {
	records: QueueRecord[];
	/** The cost the builds reported, summed. */
	costUsd: number;
	/** Set when the queue stopped before its last spec ran. */
	stop?: string;
	push?: { branch: string; ok: boolean; detail: string };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runQueue(port: QueueGitPort, o: RunQueueOptions): Promise<QueueRunResult> {
	const retryMs = o.retryMs ?? RETRY_AFTER_MS;
	const capUsd = o.capUsd ?? 0;
	const records: QueueRecord[] = [];
	const costs: number[] = o.budgets.map(() => 0);
	const spent = () => costs.reduce((a, b) => a + b, 0);
	let stop: string | undefined;

	const write = (r: QueueRecord) => {
		const i = records.findIndex((x) => x.index === r.index);
		if (i >= 0) records[i] = r;
		else records.push(r);
	};

	for (let i = 0; i < o.budgets.length; i++) {
		const budgetUsd = o.budgets[i]!;
		if (capUsd > 0 && spent() + budgetUsd > capUsd) {
			stop = `budget: ${spent().toFixed(3)} spent of ${capUsd}, and spec ${i} (${port.file(i)}) may spend ${budgetUsd}`;
			port.trace({ kind: "queue_end", verdicts: tally(records), costUsd: spent(), stop });
			break;
		}
		const base = o.base();
		port.trace({ kind: "build_start", index: i, file: port.file(i), base, budgetUsd });
		await port.build(i, base, budgetUsd);
		const out = await port.outcome(i);
		// A branch exists only for a JSON result line: the caller never derives one from other text.
		const branch = out.branch;
		costs[i] = out.costUsd;
		const costUsd = out.costUsd;
		port.trace({
			kind: "build_end",
			index: i,
			file: port.file(i),
			...(branch ? { branch } : {}),
			status: out.status,
			costUsd,
		});
		const record: QueueRecord = {
			index: i,
			file: port.file(i),
			budgetUsd,
			build: branch ? "verified" : out.status === "error" ? "error" : "unverified",
			...(branch ? { branch } : {}),
			buildStatus: out.status,
			costUsd,
		};
		if (!branch) {
			write({
				...record,
				merge: { kind: "not-merged", detail: undetermined(out.status), attempts: 0 },
			});
			continue;
		}

		let attempts = 1;
		let merged: MergeOutcome = await port.merge(i);
		while (!merged.ok && isSignerError(merged.detail) && attempts <= MAX_SIGNER_RETRIES) {
			port.trace({
				kind: "merge_retry",
				index: i,
				branch,
				error: merged.detail.slice(0, 400),
				attempt: attempts,
				waitMs: retryMs,
			});
			await sleep(retryMs);
			attempts++;
			merged = await port.merge(i);
		}
		port.trace({
			kind: "merge_end",
			index: i,
			branch,
			ok: merged.ok,
			reverted: false,
			detail: merged.detail.slice(0, 400),
		});
		if (!merged.ok) {
			write({ ...record, merge: { kind: "not-merged", detail: merged.detail, attempts } });
			continue;
		}
		write({ ...record, merge: { kind: "merged", detail: merged.detail, attempts } });

		const checks = await port.check();
		const done = { ...record, merge: { kind: "merged" as const, detail: merged.detail, attempts }, checks };
		if (checks.ok) {
			write(done);
			continue;
		}
		// The merge moved into; undo that one merge so the next spec builds on what was there.
		const reverted = await port.revert(i);
		port.trace({
			kind: "merge_end",
			index: i,
			branch,
			ok: false,
			reverted: reverted.ok,
			detail: `checks failed: ${checks.detail.slice(0, 300)}`,
		});
		write({
			...record,
			merge: {
				kind: "reverted",
				detail: `${checks.detail}${reverted.ok ? "" : ` (revert failed: ${reverted.detail})`}`,
				attempts,
			},
			checks,
		});
	}

	let pushed: QueueRunResult["push"];
	if (o.push && !stop) {
		const r = await port.push();
		pushed = { branch: o.into, ok: r.ok, detail: r.detail };
		port.trace({ kind: "push_end", branch: o.into, ok: r.ok, detail: r.detail.slice(0, 400) });
	}
	const result: QueueRunResult = { records, costUsd: spent() };
	if (stop) result.stop = stop;
	if (pushed) result.push = pushed;
	return result;
}

/** Why a build that reported no branch was not merged, in the words that fit what it said. */
export function undetermined(status: string): string {
	return status === "error"
		? "the build's result line was not JSON: no branch to merge, never taken from log text"
		: `the build ended ${status}: nothing to merge`;
}

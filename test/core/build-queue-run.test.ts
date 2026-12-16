/**
 * The queue's rules, driven through a fake QueueGitPort: the three things the PM's scripts got wrong
 * (a log line read as a branch, a chain that stopped at the first unverified build, a merge left in
 * after its checks failed) are the three things this file pins down.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MergeOutcome } from "../../src/core/build-queue-port.ts";
import type { QueueEvent } from "../../src/core/build-queue.ts";
import { MAX_SIGNER_RETRIES, type QueueGitPort, runQueue } from "../../src/core/build-queue-run.ts";

const SIGNER = "error: gpg failed to sign the data\nfatal: failed to write commit object";

interface Script {
	/** What each build reports: a branch means verified; `error` means its result line was no JSON. */
	builds: Array<{ status: string; branch?: string; costUsd: number }>;
	/** Merge outcomes, in order, across the whole run; the last one repeats. */
	merges?: MergeOutcome[];
	/** What the checks say, per call, in order; the last one repeats. */
	checks?: MergeOutcome[];
}

function rig(script: Script) {
	const calls: string[] = [];
	const trace: QueueEvent[] = [];
	let builds = 0;
	let merges = 0;
	let checks = 0;
	const port: QueueGitPort = {
		file: (i) => `spec-${i}.json`,
		build: async (i) => {
			calls.push(`build ${i}`);
			assert.equal(i, builds, "specs run in the order given");
			builds++;
		},
		outcome: async (i) => script.builds[i] ?? { status: "error", costUsd: 0 },
		merge: async (i) => {
			calls.push(`merge ${i}`);
			const list = script.merges ?? [{ ok: true, detail: "merged" }];
			const r = list[Math.min(merges, list.length - 1)]!;
			merges++;
			return r;
		},
		check: async () => {
			calls.push("check");
			const list = script.checks ?? [{ ok: true, detail: "ok" }];
			return list[Math.min(checks++, list.length - 1)]!;
		},
		revert: async (i) => {
			calls.push(`revert ${i}`);
			return { ok: true, detail: "reverted" };
		},
		push: async () => {
			calls.push("push");
			return { ok: true, detail: "pushed" };
		},
		trace: (e) => trace.push(e),
	};
	return { port, calls, trace };
}

test("an unverified build is recorded and the next spec still runs", async () => {
	const r = rig({
		builds: [
			{ status: "failed", costUsd: 0.2 },
			{ status: "error", costUsd: 0 },
			{ status: "verified", branch: "loop/b", costUsd: 0.3 },
		],
	});
	const out = await runQueue(r.port, { into: "loop/q", budgets: [0.5, 0.5, 0.5], base: () => "tip" });
	assert.deepEqual(r.calls, ["build 0", "build 1", "build 2", "merge 2", "check"]);
	assert.deepEqual(
		out.records.map((x) => [x.index, x.build, x.merge?.kind]),
		[
			[0, "unverified", "not-merged"],
			[1, "error", "not-merged"],
			[2, "verified", "merged"],
		],
	);
	assert.equal(out.records[1]!.branch, undefined, "an error record carries no branch");
	assert.equal(out.costUsd, 0.5);
	assert.equal(out.stop, undefined);
});

test("a check failure after a merge reverts that merge only, and the next spec runs", async () => {
	const r = rig({
		builds: [
			{ status: "verified", branch: "loop/a", costUsd: 0.1 },
			{ status: "verified", branch: "loop/b", costUsd: 0.1 },
		],
		// The first merge's checks fail; the second's pass.
		checks: [
			{ ok: false, detail: "1 failing" },
			{ ok: true, detail: "ok" },
		],
	});
	const out = await runQueue(r.port, { into: "loop/q", budgets: [0.5, 0.5], base: () => "tip" });
	assert.deepEqual(r.calls, ["build 0", "merge 0", "check", "revert 0", "build 1", "merge 1", "check"]);
	assert.equal(out.records[0]!.merge?.kind, "reverted");
	assert.match(out.records[0]!.merge!.detail, /1 failing/);
	assert.equal(out.records[1]!.merge?.kind, "merged", "the next spec is not affected");
});

test("a signer error triggers a retry; any other merge error does not", async () => {
	const r = rig({
		builds: [
			{ status: "verified", branch: "loop/a", costUsd: 0.1 },
			{ status: "verified", branch: "loop/b", costUsd: 0.1 },
		],
		merges: [
			{ ok: false, detail: SIGNER },
			{ ok: true, detail: "merged on the retry" },
			{ ok: false, detail: "CONFLICT (content): Merge conflict in src/a.ts" },
		],
	});
	const out = await runQueue(r.port, { into: "loop/q", budgets: [0.5, 0.5], base: () => "tip", retryMs: 1 });
	assert.deepEqual(r.calls, ["build 0", "merge 0", "merge 0", "check", "build 1", "merge 1"]);
	assert.equal(out.records[0]!.merge?.kind, "merged");
	assert.equal(out.records[0]!.merge?.attempts, 2);
	assert.equal(out.records[1]!.merge?.kind, "not-merged");
	assert.match(out.records[1]!.merge!.detail, /CONFLICT/);
	assert.equal(r.trace.filter((e) => e.kind === "merge_retry").length, 1);
});

test("the signer retry is bounded", async () => {
	const r = rig({
		builds: [{ status: "verified", branch: "loop/a", costUsd: 0.1 }],
		merges: [{ ok: false, detail: SIGNER }],
	});
	const out = await runQueue(r.port, { into: "loop/q", budgets: [0.5], base: () => "tip", retryMs: 0 });
	assert.equal(r.calls.filter((c) => c === "merge 0").length, MAX_SIGNER_RETRIES + 1);
	assert.equal(out.records[0]!.merge?.kind, "not-merged");
});

test("a spec whose budget would cross the cap is not started and the queue stops", async () => {
	const r = rig({
		builds: [
			{ status: "verified", branch: "loop/a", costUsd: 0.4 },
			{ status: "verified", branch: "loop/b", costUsd: 0.4 },
		],
	});
	const out = await runQueue(r.port, { into: "loop/q", budgets: [0.5, 0.5], base: () => "tip", capUsd: 0.8 });
	assert.deepEqual(r.calls, ["build 0", "merge 0", "check"]);
	assert.match(out.stop ?? "", /budget/);
	assert.equal(r.calls.includes("push"), false);
});

test("push happens only when asked, with the branch it was asked for", async () => {
	const once = () => rig({ builds: [{ status: "verified", branch: "loop/a", costUsd: 0.1 }] });
	const quiet = once();
	await runQueue(quiet.port, { into: "loop/q", budgets: [0.5], base: () => "tip" });
	assert.equal(quiet.calls.includes("push"), false);
	const r = once();
	const p = await runQueue(r.port, { into: "loop/q", budgets: [0.5], base: () => "tip", push: true });
	assert.equal(r.calls.includes("push"), true);
	assert.deepEqual(p.push, { branch: "loop/q", ok: true, detail: "pushed" });
});

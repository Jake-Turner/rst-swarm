import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	engineSafeId,
	type InboxRow,
	type LedgerInput,
	ledgerTotals,
	foldWorkLedger,
	type QueueItemState,
	type RunRow,
} from "../../src/core/work-ledger.ts";

const T0 = Date.parse("2026-12-15T19:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const row = (over: Partial<InboxRow> & { id: string }): InboxRow => ({ ...over });
const done = (startedMs: number): QueueItemState => ({ status: "done", startedAt: iso(startedMs) });
const base = (over: Partial<LedgerInput> = {}): LedgerInput => ({
	inbox: [],
	queue: {},
	decisions: [],
	runs: [],
	...over,
});

describe("engineSafeId", () => {
	it("replaces anything outside [a-zA-Z0-9_-] and caps the length", () => {
		assert.equal(engineSafeId("pace/a.b:c"), "pace_a_b_c");
		assert.equal(engineSafeId("x".repeat(80)).length, 64);
	});
});

describe("foldWorkLedger states", () => {
	it("marks a row with no queue entry held, unless it would auto-dispatch", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "a", kind: "build", title: "A" }),
					row({ id: "b", source: "pace-wave" }),
					row({ id: "c", source: "explore-findings" }),
					row({ id: "d", priority: 0 }),
				],
			}),
		);
		const state = (id: string) => items.find((i) => i.id === id)?.state;
		assert.equal(state("a"), "held");
		assert.equal(state("b"), "queued");
		assert.equal(state("c"), "queued");
		assert.equal(state("d"), "queued");
	});

	it("carries the queue's running, failed and dismissed state straight through", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "r" }), row({ id: "f" }), row({ id: "x" }), row({ id: "dn" })],
				queue: {
					r: { status: "running", startedAt: iso(T0) },
					f: { status: "failed" },
					x: { status: "dismissed" },
					dn: { status: "done" },
				},
			}),
		);
		const state = (id: string) => items.find((i) => i.id === id)?.state;
		assert.equal(state("r"), "running");
		assert.equal(state("f"), "failed");
		assert.equal(state("x"), "dismissed");
		assert.equal(state("dn"), "exited");
	});

	it("reads done with a verdict as accepted or rejected", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "acc" }), row({ id: "rej" })],
				queue: { acc: done(T0), rej: done(T0) },
				decisions: [
					{ ts: iso(T0 + 60_000), spec: engineSafeId("acc"), verdict: "accepted" },
					{ ts: iso(T0 + 60_000), spec: engineSafeId("rej"), verdict: "rejected" },
				],
			}),
		);
		const acc = items.find((i) => i.id === "acc");
		const rej = items.find((i) => i.id === "rej");
		assert.equal(acc?.state, "accepted");
		assert.equal(acc?.verdictAt, iso(T0 + 60_000));
		assert.equal(rej?.state, "rejected");
	});
});

describe("foldWorkLedger verdicts and runs", () => {
	it("matches a verdict by spec or by runId", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "by-spec" }), row({ id: "by-run" })],
				queue: { "by-spec": done(T0), "by-run": done(T0 + 60_000) },
				runs: [{ runId: "run-b", startedMs: T0 + 60_000 + 3000 }],
				decisions: [
					{ ts: iso(T0 + 120_000), spec: "by-spec", verdict: "accepted" },
					{ ts: iso(T0 + 120_000), runId: "run-b", verdict: "rejected" },
				],
			}),
		);
		assert.equal(items.find((i) => i.id === "by-spec")?.state, "accepted");
		const byRun = items.find((i) => i.id === "by-run");
		assert.equal(byRun?.runId, "run-b");
		assert.equal(byRun?.state, "rejected");
	});

	it("lets the latest verdict win", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "i" })],
				queue: { i: done(T0) },
				decisions: [
					{ ts: iso(T0 + 60_000), spec: "i", verdict: "rejected" },
					{ ts: iso(T0 + 120_000), spec: "i", verdict: "accepted" },
					{ ts: iso(T0 + 90_000), spec: "i", verdict: "rejected" },
				],
			}),
		);
		const item = items[0];
		assert.equal(item?.state, "accepted");
		assert.equal(item?.verdictAt, iso(T0 + 120_000));
	});

	it("keeps the last row for a duplicate inbox id", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "dup", title: "first", kind: "build" }),
					row({ id: "dup", title: "second", kind: "fix" }),
				],
			}),
		);
		assert.equal(items.length, 1);
		assert.equal(items[0]?.title, "second");
		assert.equal(items[0]?.kind, "fix");
	});

	it("infers the project from row.project, else its plan or title word, else the id, else unknown", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "x1", project: "house" }),
					row({ id: "harness-ledger" }),
					row({ id: "jobfind-polish" }),
					row({ id: "house-2" }),
					row({ id: "ttech-payments" }),
					row({ id: "nm-ttech-dental-m7abc", planRef: "vault/ttech/INDEX.md", title: "Explore Dental" }),
					row({ id: "seam-1", title: "Fix [Portal] for house" }),
				],
			}),
		);
		const project = (id: string) => items.find((i) => i.id === id)?.project;
		assert.equal(project("x1"), "house");
		assert.equal(project("harness-ledger"), "harness");
		assert.equal(project("jobfind-polish"), "jobfind");
		assert.equal(project("house-2"), "house");
		assert.equal(project("ttech-payments"), "ttech");
		assert.equal(project("nm-ttech-dental-m7abc"), "ttech", "the planRef names the project first");
		assert.equal(project("seam-1"), "house", "a title word beats the absence of an id word");
	});

	it("leaves a row nobody attributed to unknown, not to ttech", () => {
		const items = foldWorkLedger(base({ inbox: [row({ id: "wave-7f3a", title: "Polish the release notes" })] }));
		assert.equal(items[0]?.project, "unknown");
	});

	it("matches the nearest run within 15 s and ignores one 20 s away, each run once", () => {
		const runs: RunRow[] = [
			{ runId: "far", startedMs: T0 + 20_000 },
			{ runId: "near", startedMs: T0 + 2000, costUsd: 1.5 },
			{ runId: "nearer", startedMs: T0 - 1000 },
		];
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" }), row({ id: "b" })],
				queue: { a: done(T0), b: done(T0) },
				runs,
			}),
		);
		const a = items.find((i) => i.id === "a");
		const b = items.find((i) => i.id === "b");
		assert.equal(a?.runId, "nearer");
		assert.equal(b?.runId, "near");
		assert.equal(a?.costUsd, undefined);
		assert.equal(b?.costUsd, 1.5);
	});
});

describe("foldWorkLedger verdict precision", () => {
	it("settles only the item a spec-named decision names when two items share a run", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" }), row({ id: "b" })],
				queue: { a: done(T0), b: done(T0) },
				runs: [
					{ runId: "run-a", startedMs: T0 },
					{ runId: "run-b", startedMs: T0 },
				],
				decisions: [{ ts: iso(T0 + 60_000), spec: engineSafeId("a"), runId: "run-b", verdict: "rejected" }],
			}),
		);
		const a = items.find((i) => i.id === "a");
		const b = items.find((i) => i.id === "b");
		assert.equal(a?.runId, "run-a");
		assert.equal(b?.runId, "run-b");
		assert.equal(a?.state, "rejected");
		assert.equal(a?.verdictAt, iso(T0 + 60_000));
		assert.equal(b?.state, "exited");
		assert.equal(b?.verdictAt, undefined);
	});

	it("settles by runId when the decision names no spec", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" }), row({ id: "b" })],
				queue: { a: done(T0), b: done(T0) },
				runs: [
					{ runId: "run-a", startedMs: T0 },
					{ runId: "run-b", startedMs: T0 },
				],
				decisions: [{ ts: iso(T0 + 60_000), runId: "run-b", verdict: "accepted" }],
			}),
		);
		assert.equal(items.find((i) => i.id === "a")?.state, "exited");
		assert.equal(items.find((i) => i.id === "b")?.state, "accepted");
	});

	it("lets the latest of several decisions for the named spec win", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" }), row({ id: "b" })],
				queue: { a: done(T0), b: done(T0) },
				runs: [
					{ runId: "run-a", startedMs: T0 },
					{ runId: "run-b", startedMs: T0 },
				],
				decisions: [
					{ ts: iso(T0 + 60_000), spec: engineSafeId("a"), runId: "run-b", verdict: "rejected" },
					{ ts: iso(T0 + 90_000), spec: engineSafeId("b"), runId: "run-a", verdict: "rejected" },
					{ ts: iso(T0 + 120_000), spec: engineSafeId("a"), runId: "run-b", verdict: "accepted" },
				],
			}),
		);
		const a = items.find((i) => i.id === "a");
		const b = items.find((i) => i.id === "b");
		assert.equal(a?.state, "accepted");
		assert.equal(a?.verdictAt, iso(T0 + 120_000));
		assert.equal(b?.state, "rejected");
		assert.equal(b?.verdictAt, iso(T0 + 90_000));
	});
});

describe("foldWorkLedger run cost", () => {
	it("splits a run's cost evenly among the items it carried and marks each runShared", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" }), row({ id: "b" })],
				queue: { a: done(T0), b: done(T0) },
				runs: [{ runId: "run-ab", startedMs: T0, costUsd: 3, specs: ["a", "b"] }],
			}),
		);
		const a = items.find((i) => i.id === "a");
		const b = items.find((i) => i.id === "b");
		assert.equal(a?.runId, "run-ab");
		assert.equal(b?.runId, "run-ab");
		assert.equal(a?.costUsd, 1.5);
		assert.equal(b?.costUsd, 1.5);
		assert.equal(a?.runShared, true);
		assert.equal(b?.runShared, true);
		assert.equal(a?.runCostUsd, 3);
		const counted = items.reduce((sum, item) => sum + (item.costUsd ?? 0), 0);
		assert.equal(Math.round(counted * 1000) / 1000, 3, "the split counts the run's cost exactly once");
	});

	it("credits the whole cost to the only item a run carried, unshared", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" })],
				queue: { a: done(T0) },
				runs: [{ runId: "run-a", startedMs: T0, costUsd: 2 }],
			}),
		);
		assert.equal(items[0]?.costUsd, 2);
		assert.equal(items[0]?.runShared, undefined);
	});

	it("attaches a run the queue names, even when the queue recorded no start", () => {
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: "a" })],
				queue: { a: { status: "done", runId: "run-a" } },
				runs: [{ runId: "run-a", startedMs: T0, costUsd: 1.25 }],
			}),
		);
		assert.equal(items[0]?.runId, "run-a");
		assert.equal(items[0]?.costUsd, 1.25);
	});
});

describe("foldWorkLedger item identity", () => {
	it("refuses a spec two ids fold to, so a verdict settles neither by spec", () => {
		const first = `a${"/".repeat(80)}b`;
		const second = `a${":".repeat(80)}b`;
		assert.equal(engineSafeId(first), engineSafeId(second), "the truncation folds these two ids");
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: first }), row({ id: second }), row({ id: "other" })],
				queue: { [first]: done(T0), [second]: done(T0), other: done(T0) },
				decisions: [{ ts: iso(T0 + 60_000), spec: engineSafeId(first), verdict: "accepted" }],
			}),
		);
		assert.equal(items.find((i) => i.id === first)?.state, "exited");
		assert.equal(items.find((i) => i.id === second)?.state, "exited");
		assert.equal(items.find((i) => i.id === first)?.verdictAt, undefined);
	});

	it("still settles an ambiguous item by runId, as a legacy decision does", () => {
		const first = "x".repeat(70) + "/one";
		const second = "x".repeat(70) + "/two";
		assert.equal(engineSafeId(first), engineSafeId(second));
		const items = foldWorkLedger(
			base({
				inbox: [row({ id: first }), row({ id: second })],
				queue: {
					[first]: done(T0),
					// A legacy row names its run rather than being matched by a stamp.
					[second]: { status: "done", startedAt: iso(T0), runId: "run-second" },
				},
				runs: [{ runId: "run-second", startedMs: T0 + 600_000 }],
				decisions: [{ ts: iso(T0 + 900_000), runId: "run-second", verdict: "rejected" }],
			}),
		);
		assert.equal(items.find((i) => i.id === second)?.runId, "run-second");
		assert.equal(items.find((i) => i.id === second)?.state, "rejected");
		assert.equal(items.find((i) => i.id === first)?.state, "exited");
	});
});

describe("ledgerTotals", () => {
	it("counts per project and state, and the accept rate per project/kind/frame", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "t1", kind: "build", frame: "product", project: "ttech" }),
					row({ id: "t2", kind: "build", frame: "product", project: "ttech" }),
					row({ id: "h1", kind: "explore", project: "harness" }),
				],
				queue: { t1: done(T0), t2: done(T0), h1: done(T0) },
				decisions: [
					{ ts: iso(T0 + 60_000), spec: "t1", verdict: "accepted" },
					{ ts: iso(T0 + 60_000), spec: "t2", verdict: "rejected" },
				],
			}),
		);
		const totals = ledgerTotals(items);
		assert.equal(totals.byProjectState.ttech?.accepted, 1);
		assert.equal(totals.byProjectState.ttech?.rejected, 1);
		assert.equal(totals.byProjectState.ttech?.running, 0);
		assert.equal(totals.byProjectState.harness?.exited, 1);
		assert.deepEqual(totals.acceptRate["ttech/build/product"], { accepted: 1, rejected: 1 });
		assert.deepEqual(totals.acceptRate["harness/explore/-"], { accepted: 0, rejected: 0 });
	});
});

describe("a held row", () => {
	it("reads as held even when its source would have auto-dispatched it", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "paced", source: "pace-wave", kind: "build", project: "ttech" }),
					row({ id: "priority", priority: 0, kind: "build", project: "ttech" }),
					row({
						id: "held",
						source: "pace-wave",
						kind: "build",
						project: "ttech",
						status: "closed",
						heldBy: "founder",
						heldWhy: "slots go to exploration",
						heldAt: iso(T0),
					}),
				],
			}),
		);
		const state = (id: string) => items.find((i) => i.id === id)?.state;
		assert.equal(state("paced"), "queued");
		assert.equal(state("priority"), "queued");
		assert.equal(state("held"), "held", "the row that holds it is the row that stands");
	});

	it("carries the hold's who, why and when, so the ranking can name it", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({
						id: "held",
						project: "ttech",
						kind: "build",
						status: "closed",
						heldBy: "founder",
						heldWhy: "slots go to exploration",
						heldAt: iso(T0),
					}),
				],
			}),
		);
		assert.equal(items[0]?.heldBy, "founder");
		assert.equal(items[0]?.heldWhy, "slots go to exploration");
		assert.equal(items[0]?.heldAt, iso(T0));
	});

	it("is held whatever status the engine was told, and a released row is queued again", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "a", source: "pace-wave", status: "held", heldBy: "founder", heldAt: iso(T0) }),
					row({ id: "b", source: "pace-wave" }),
					row({ id: "b", source: "pace-wave", status: "open", releasedBy: "founder", releasedAt: iso(T0 + 1) }),
				],
			}),
		);
		assert.equal(items.find((i) => i.id === "a")?.state, "held");
		assert.equal(items.find((i) => i.id === "b")?.state, "queued", "the release is the last row, so it stands");
	});
});

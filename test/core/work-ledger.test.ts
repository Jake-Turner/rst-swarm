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

	it("infers the project from row.project, else the id, else ttech", () => {
		const items = foldWorkLedger(
			base({
				inbox: [
					row({ id: "x1", project: "house" }),
					row({ id: "harness-ledger" }),
					row({ id: "jobfind-polish" }),
					row({ id: "house-2" }),
					row({ id: "ttech-payments" }),
				],
			}),
		);
		const project = (id: string) => items.find((i) => i.id === id)?.project;
		assert.equal(project("x1"), "house");
		assert.equal(project("harness-ledger"), "harness");
		assert.equal(project("jobfind-polish"), "jobfind");
		assert.equal(project("house-2"), "house");
		assert.equal(project("ttech-payments"), "ttech");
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

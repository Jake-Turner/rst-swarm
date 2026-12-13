import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { outcomeBackend, readRunFacts } from "../../../src/adapters/fs/run-reader.ts";

function runDir(outcome: unknown, events: unknown[]): string {
	const dir = mkdtempSync(join(tmpdir(), "runfacts-"));
	writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome, null, 2));
	writeFileSync(
		join(dir, "trace.jsonl"),
		events.map((e) => JSON.stringify({ t: 1, ...(e as object) })).join("\n") + "\n",
	);
	return dir;
}

const outcome = {
	reason: "done",
	costUsd: 0.338,
	durationMs: 604057,
	mode: "swarm",
	summary: [
		{
			spec: "B1spec",
			build: { status: "verified", attempts: 1, verdicts: [{ ok: true }] },
			explore: {
				status: "failed",
				findings: [{ summary: "s" }, { summary: "s" }],
			},
		},
		{ spec: "B2spec", build: { status: "failed", attempts: 3 } },
	],
};

test("run-reader: backend is the CLI name, and old outcome files that say vibe-acp map to vibe", () => {
	assert.equal(readRunFacts(runDir({ ...outcome, backend: "vibe" }, []), "swarm").backend, "vibe");
	assert.equal(readRunFacts(runDir({ ...outcome, backend: "vibe-acp" }, []), "swarm").backend, "vibe");
	assert.equal(readRunFacts(runDir({ ...outcome, backend: "pi" }, []), "swarm").backend, "pi");
	assert.equal(outcomeBackend(undefined), "pi", "outcomes written before backend was recorded ran pi");
});

test("run-reader: tasks come from outcome.summary, explore attempts are findings", () => {
	const facts = readRunFacts(runDir(outcome, []), "swarm");
	assert.equal(facts.condition, "swarm");
	assert.equal(facts.costUsd, 0.338);
	assert.equal(facts.durationMs, 604057);
	assert.equal(facts.reason, "done");
	assert.deepEqual(facts.tasks, [
		{ id: "B1spec", kind: "build", status: "verified", attempts: 1 },
		{ id: "B1spec", kind: "explore", status: "failed", attempts: 2 },
		{ id: "B2spec", kind: "build", status: "failed", attempts: 3 },
	]);
});

test("run-reader: counts messages, reports and refused claims from the trace", () => {
	const events = [
		{ kind: "swarm_start" },
		{ kind: "message", from: "a", to: "b", text: "hi" },
		{ kind: "message", from: "b", to: "a", text: "hi" },
		{ kind: "report", id: "B1", by: "a", verdict: { ok: true } },
		{ kind: "report", id: "B2", by: "b", verdict: { ok: false } },
		{
			kind: "tool_result",
			agent: "a",
			tool: "claim",
			out: "ERROR: you have 2 unread messages; read them before claiming",
		},
		{
			kind: "tool_result",
			agent: "a",
			tool: "claim",
			out: "claimed B1\n\nSPEC: ...",
		},
		{
			kind: "tool_result",
			agent: "b",
			tool: "report",
			out: "ERROR: task B2 is not claimed by you",
		},
		{
			kind: "tool_result",
			agent: "b",
			tool: "claim",
			out: "task B1 is not open",
		},
	];
	const facts = readRunFacts(runDir(outcome, events), "swarm");
	assert.equal(facts.messages, 2);
	assert.equal(facts.reports, 2);
	assert.equal(facts.refusedClaims, 1, "only claim tool_results that say ERROR or refused");
});

test("run-reader: rejected reports are the reports beyond the verified tasks", () => {
	const events = [{ kind: "report" }, { kind: "report" }, { kind: "report" }, { kind: "report" }];
	const facts = readRunFacts(runDir(outcome, events), "swarm");
	assert.equal(facts.reports, 4);
	assert.equal(facts.rejectedReports, 3, "one build task was verified, so three reports were not the accepted one");
});

test("run-reader: a solo run with one verified build has no rejected reports", () => {
	const solo = {
		reason: "done",
		costUsd: 0.0133,
		durationMs: 241926,
		summary: [{ spec: "C2", build: { status: "verified", attempts: 1 } }],
	};
	const facts = readRunFacts(
		runDir(solo, [{ kind: "report" }, { kind: "tool_result", tool: "claim", out: "claimed B1" }]),
		"solo",
	);
	assert.equal(facts.tasks.length, 1);
	assert.equal(facts.rejectedReports, 0);
	assert.equal(facts.refusedClaims, 0);
});

test("run-reader: a bestof run with a winner is one verified build task with N attempts", () => {
	const bestof = {
		reason: "done",
		costUsd: 0.42,
		durationMs: 300000,
		mode: "bestof",
		winner: "B2",
		summary: [
			{ spec: "H4", build: { status: "verified", attempts: 1 } },
			{ spec: "H4", build: { status: "verified", attempts: 1 } },
			{ spec: "H4", build: { status: "failed", attempts: 2 } },
		],
	};
	const facts = readRunFacts(runDir(bestof, []), "bestof");
	assert.deepEqual(facts.tasks, [{ id: "H4", kind: "build", status: "verified", attempts: 3 }]);
	assert.equal(facts.costUsd, 0.42, "the cost is the whole run's, not one attempt's");
	assert.equal(facts.messages, 0);
});

test("run-reader: a bestof run without a winner is one failed build task", () => {
	const bestof = {
		reason: "done",
		costUsd: 0.27,
		durationMs: 280000,
		mode: "bestof",
		winner: null,
		summary: [
			{ spec: "H4", build: { status: "failed", attempts: 1 } },
			{ spec: "H4", build: { status: "failed", attempts: 3 } },
		],
	};
	const facts = readRunFacts(runDir(bestof, []), "bestof");
	assert.deepEqual(facts.tasks, [{ id: "H4", kind: "build", status: "failed", attempts: 2 }]);
});

test("run-reader: tolerates a torn tail line in the trace", () => {
	const dir = runDir(outcome, [{ kind: "message" }]);
	writeFileSync(join(dir, "trace.jsonl"), '{"kind":"message"}\n{"kind":"mess', "utf8");
	assert.equal(readRunFacts(dir, "swarm").messages, 1);
});

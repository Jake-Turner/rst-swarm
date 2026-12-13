import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "../../src/core/board.ts";
import { Board } from "../../src/core/board.ts";
import type { Clock } from "../../src/core/clock.ts";
import { Mailbox } from "../../src/core/mailbox.ts";
import { runSwarm } from "../../src/core/swarm.ts";
import { MemoryTrace } from "./memory-trace.ts";
import { FakeAgent } from "./fake-agent.ts";

/** A fake agent driven by a script: on each wake it can act on the mailbox/board. */
class ScriptedAgent extends FakeAgent {
	act: (text: string) => Promise<void> | void = () => {};
	cost = 0;
	override async wake(text: string) {
		const r = await super.wake(text);
		if (r === "ran") await this.act(text);
		return r;
	}
	override usage() {
		return { ...super.usage(), costUsd: this.cost };
	}
}

function rig(names: string[]) {
	const trace = new MemoryTrace();
	const mailbox = new Mailbox(names, trace);
	const verdicts: boolean[] = [];
	const board = new Board(
		trace,
		{
			build: {
				verify: async () => ({ ok: verdicts.shift() ?? true, detail: "gate" }),
			},
		},
		(n) => mailbox.unread(n),
	);
	const agents = names.map((n) => new ScriptedAgent(n));
	return { trace, mailbox, board, agents, verdicts };
}

/** A clock driven by hand: advance(ms) fires every due tick, in time order, and moves now() with it. */
class FakeClock implements Clock {
	t = 0;
	ticks = new Set<{ at: number; every: number; fn: () => void }>();
	now() {
		return this.t;
	}
	every(ms: number, fn: () => void) {
		const tick = { at: this.t + ms, every: ms, fn };
		this.ticks.add(tick);
		return () => void this.ticks.delete(tick);
	}
	advance(ms: number) {
		const end = this.t + ms;
		for (;;) {
			const due = [...this.ticks].filter((k) => k.at <= end).sort((a, b) => a.at - b.at)[0];
			if (!due) break;
			this.t = due.at;
			due.at += due.every;
			due.fn();
		}
		this.t = end;
	}
}

test("swarm: the deadline comes from the injected clock, so 15 minutes pass in no real time", async () => {
	const clock = new FakeClock();
	const { board, mailbox, trace, agents } = rig(["slow"]);
	const [slow] = agents;
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	slow.act = () => {
		board.claim("T", "slow");
		// claims it and never reports: the run can only end on the deadline
	};
	const hold = slow.holdNextRun();
	const realStart = performance.now();
	const run = runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 15 * 60_000,
		tickMs: 1000,
		quietMs: 60_000,
		clock,
	});
	await hold.started;
	clock.advance(15 * 60_000);
	const out = await run;
	assert.equal(out.reason, "deadline", JSON.stringify(out));
	assert.equal(out.durationMs, 15 * 60_000, "durationMs is the fake elapsed time, not real time");
	assert.ok(performance.now() - realStart < 100, `run took ${performance.now() - realStart}ms of real time`);
	assert.equal(clock.now(), 15 * 60_000);
});

test("board and mailbox stamp reports and messages with the injected clock", async () => {
	const clock = new FakeClock();
	const trace = new MemoryTrace();
	const mailbox = new Mailbox(["w"], trace, () => clock.now());
	const board = new Board(
		trace,
		{ build: { verify: async () => ({ ok: true, detail: "gate" }) } },
		(n) => mailbox.unread(n),
		() => clock.now(),
	);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	board.claim("T", "w");
	clock.advance(42);
	assert.equal(mailbox.send("w", "w", "x")[0].at, 42);
	const report = await board.report("T", "w", {
		status: "done",
		summary: "s",
		evidence: "e",
	});
	assert.equal(report.at, 42);
});

test("mailbox: unread counts are pushed, contents pulled, at most 16 per read", () => {
	const t = new MemoryTrace();
	const m = new Mailbox(["a", "b", "c"], t);
	for (let i = 0; i < 20; i++) m.send("a", "b", `m${i}`);
	m.send("a", "all", "hi");
	assert.equal(m.unread("b"), 21);
	assert.equal(m.read("b").length, 16);
	assert.equal(m.unread("b"), 5);
	assert.equal(m.unread("c"), 1);
	assert.throws(() => m.send("a", "zed", "x"), /unknown recipient/);
});

test("board: claim is refused with unread mail, atomic, and a done report is only a hypothesis", async () => {
	const { board, mailbox, verdicts } = rig(["w1", "w2"]);
	board.create({ id: "T1", kind: "build", title: "t", spec: "s" });
	mailbox.send("w2", "w1", "hello");
	assert.throws(() => board.claim("T1", "w1"), /unread/);
	mailbox.read("w1");
	board.claim("T1", "w1");
	assert.throws(() => board.claim("T1", "w2"), /not claimable/);
	verdicts.push(false);
	const r1 = await board.report("T1", "w1", {
		status: "done",
		summary: "did it",
		evidence: "trust me",
	});
	assert.equal(r1.verdict?.ok, false);
	assert.equal(board.get("T1")!.status, "claimed", "a failed verdict keeps the task with its owner");
	await board.report("T1", "w1", {
		status: "done",
		summary: "fixed",
		evidence: "tests",
	});
	assert.equal(board.get("T1")!.status, "verified");
});

test("board: a kind with no verifier is UNSUPPORTED, and dependencies gate claims", async () => {
	const { board } = rig(["w1"]);
	board.create({
		id: "A",
		kind: "mystery",
		title: "a",
		spec: "s",
		maxAttempts: 1,
	});
	board.create({ id: "B", kind: "build", title: "b", spec: "s", after: ["A"] });
	assert.deepEqual(
		board.claimable("w1").map((t: Task) => t.id),
		["A"],
	);
	board.claim("A", "w1");
	const r = await board.report("A", "w1", {
		status: "done",
		summary: "",
		evidence: "",
	});
	assert.match(r.verdict!.detail, /UNSUPPORTED/);
	assert.equal(board.get("A")!.status, "failed");
	assert.ok(board.allSettled(), "B can never run, so the board is settled");
});

test("swarm: builder claims and reports, tester is woken by mail, run ends done", async () => {
	const { board, mailbox, trace, agents } = rig(["builder", "tester"]);
	const [builder, tester] = agents;
	board.create({
		id: "T1",
		kind: "build",
		title: "x",
		spec: "s",
		eligible: ["builder"],
	});
	builder.act = async () => {
		if (mailbox.unread("builder")) mailbox.read("builder");
		const t = board.get("T1")!;
		if (t.status === "open") {
			board.claim("T1", "builder");
			mailbox.send("builder", "tester", "please test T1");
		}
	};
	tester.act = async () => {
		if (!mailbox.unread("tester")) return;
		mailbox.read("tester");
		mailbox.send("tester", "builder", "found nothing");
		await tick();
	};
	let reported = false;
	builder.act = ((orig) => async (text: string) => {
		await orig(text);
		if (!reported && trace.events.some((e) => e.kind === "message" && e.from === "tester")) {
			reported = true;
			await board.report("T1", "builder", {
				status: "done",
				summary: "ok",
				evidence: "gate",
			});
		}
	})(builder.act);
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 20,
		quietMs: 100,
	});
	assert.equal(out.reason, "done", JSON.stringify(out));
	assert.equal(board.get("T1")!.status, "verified");
});

test("swarm: stops on budget", async () => {
	const { board, mailbox, trace, agents } = rig(["a", "b"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	for (const a of agents)
		a.act = () => {
			a.cost += 0.3;
			mailbox.send(a.name, "all", "ping");
		};
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
	});
	assert.equal(out.reason, "budget");
});

test("swarm: goes quiescent instead of nudging forever", async () => {
	const { board, mailbox, trace, agents } = rig(["lazy"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
		quietMs: 30,
		maxNudges: 3,
	});
	assert.equal(out.reason, "quiescent");
	assert.ok(trace.events.filter((e) => e.kind === "wake").length <= 5);
});

test("swarm: a nudge says a claimed task is not reported yet and names the call (vibe testers took rst_end for it)", async () => {
	const { board, mailbox, trace, agents } = rig(["idle"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	board.claim("T", "idle");
	await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
		quietMs: 30,
		maxNudges: 1,
	});
	const nudge = trace.events.find((e) => e.kind === "wake" && String(e.text).includes("Your claimed tasks"));
	assert.match(String(nudge?.text), /T \(NOT REPORTED: call report with status done or blocked\)/);
});

test("swarm: a retryable verdict reads REFUSED (no attempt used), not FAILED", async () => {
	const trace = new MemoryTrace();
	const mailbox = new Mailbox(["w"], trace);
	const board = new Board(
		trace,
		{
			build: {
				verify: async () => ({
					ok: false,
					retryable: true,
					detail: "no closed session",
				}),
			},
		},
		(n) => mailbox.unread(n),
	);
	const agent = new ScriptedAgent("w");
	agent.act = async () => {
		if (board.get("T")!.status !== "open") return;
		board.claim("T", "w");
		await board.report("T", "w", {
			status: "done",
			summary: "ok",
			evidence: "gate",
		});
	};
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	await runSwarm({
		agents: [agent],
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
		quietMs: 30,
		maxNudges: 1,
	});
	const notice = trace.events.find((e) => e.kind === "wake" && String(e.text).includes("Your claimed tasks"));
	assert.match(String(notice?.text), /\(last verdict: REFUSED \(no attempt used\): no closed session\)/);
	assert.doesNotMatch(String(notice?.text), /FAILED/);
});

test("swarm: settling between ticks ends the run on budget (tickMs 60s never fires)", async () => {
	const { board, mailbox, trace, agents } = rig(["spend"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	const [spend] = agents;
	spend.act = () => {
		spend.cost = 2;
	};
	const t0 = Date.now();
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 60_000,
		tickMs: 60_000,
		quietMs: 30,
	});
	assert.equal(out.reason, "budget", JSON.stringify(out));
	assert.ok(Date.now() - t0 < 1000, "the budget was spent between ticks; the settle has to notice");
});

test("swarm: settling after a verified report ends the run done between ticks (tickMs 60s never fires)", async () => {
	const { board, mailbox, trace, agents } = rig(["w"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	const [w] = agents;
	w.act = async () => {
		if (board.get("T")!.status !== "open") return;
		board.claim("T", "w");
		await board.report("T", "w", {
			status: "done",
			summary: "ok",
			evidence: "gate",
		});
	};
	const t0 = Date.now();
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 60_000,
		tickMs: 60_000,
		quietMs: 30,
	});
	assert.equal(out.reason, "done", JSON.stringify(out));
	assert.equal(board.get("T")!.status, "verified");
	assert.ok(Date.now() - t0 < 1000, "the board settled between ticks; the settle has to notice");
});

const tick = () => new Promise((r) => setTimeout(r, 5));

test("swarm: outcome names a task left unattempted behind a failed dependency", async () => {
	const { board, mailbox, trace, agents, verdicts } = rig(["w"]);
	const [w] = agents;
	board.create({
		id: "A",
		kind: "build",
		title: "a",
		spec: "s",
		maxAttempts: 1,
	});
	board.create({ id: "B", kind: "build", title: "b", spec: "s", after: ["A"] });
	verdicts.push(false);
	w.act = async () => {
		if (board.get("A")!.status !== "open") return;
		board.claim("A", "w");
		await board.report("A", "w", {
			status: "done",
			summary: "tried",
			evidence: "gate",
		});
	};
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
		quietMs: 30,
		maxNudges: 1,
	});
	assert.equal(out.reason, "done", JSON.stringify(out));
	assert.equal(board.get("A")!.status, "failed");
	assert.deepEqual(out.unattempted, ["B"], "B never ran, so the outcome has to say so");
	assert.deepEqual(out.unreported, []);
});

test("swarm: outcome names a task claimed but never reported", async () => {
	const { board, mailbox, trace, agents } = rig(["idle"]);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	board.claim("T", "idle");
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 10,
		quietMs: 30,
		maxNudges: 1,
	});
	assert.equal(out.reason, "quiescent", JSON.stringify(out));
	assert.deepEqual(out.unreported, ["T"], "the claim is visible in the outcome");
	assert.deepEqual(out.unattempted, []);
});

test("swarm: 'done' waits for an agent still mid-turn (H-fix-1: a post-verify fix was lost)", async () => {
	const { board, mailbox, trace, agents } = rig(["builder", "tester"]);
	const [builder, tester] = agents;
	board.create({
		id: "T1",
		kind: "build",
		title: "x",
		spec: "s",
		eligible: ["builder"],
	});
	let fixCommitted = false;
	builder.act = async () => {
		if (board.get("T1")!.status === "open") {
			board.claim("T1", "builder");
			await board.report("T1", "builder", {
				status: "done",
				summary: "ok",
				evidence: "gate",
			});
			mailbox.send("builder", "tester", "T1 verified, please test");
			return;
		}
		if (!mailbox.unread("builder")) return;
		mailbox.read("builder");
		await new Promise((r) => setTimeout(r, 300)); // fixing the tester's finding, then committing
		fixCommitted = true;
	};
	tester.act = async () => {
		if (!mailbox.unread("tester")) return;
		mailbox.read("tester");
		mailbox.send("tester", "builder", "defect: dotted kid breaks verify");
	};
	const out = await runSwarm({
		agents,
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs: 5000,
		tickMs: 20,
		quietMs: 1000,
	});
	assert.equal(out.reason, "done", JSON.stringify(out));
	assert.ok(fixCommitted, "run ended while the builder was still applying the tester's fix");
});

test("board: the owner of a verified task can report a follow-up fix; it is re-verified and the task stays verified (H-fix-1b)", async () => {
	const { board, verdicts } = rig(["builder", "other"]);
	board.create({
		id: "T1",
		kind: "build",
		title: "x",
		spec: "s",
		eligible: ["builder"],
	});
	board.claim("T1", "builder");
	await board.report("T1", "builder", {
		status: "done",
		summary: "first",
		evidence: "gate",
	});
	assert.equal(board.get("T1")!.status, "verified");
	verdicts.push(true);
	const ok = await board.report("T1", "builder", {
		status: "done",
		summary: "tester's fix",
		evidence: "gate",
	});
	assert.equal(ok.verdict!.ok, true);
	verdicts.push(false, false, false);
	for (let i = 0; i < 3; i++)
		await board.report("T1", "builder", {
			status: "done",
			summary: "bad fix",
			evidence: "gate",
		});
	assert.equal(board.get("T1")!.status, "verified", "failed follow-ups never unverify or fail the task");
	await assert.rejects(
		board.report("T1", "other", {
			status: "done",
			summary: "x",
			evidence: "y",
		}),
		/not claimed by you/,
	);
});

test("board: a retryable verdict (precondition) uses no attempt; a failed task's refusal says why", async () => {
	const trace = new MemoryTrace();
	const verdicts: Array<{ ok: boolean; detail: string; retryable?: boolean }> = [];
	const board = new Board(trace, { explore: { verify: async () => verdicts.shift()! } }, () => 0);
	board.create({
		id: "X",
		kind: "explore",
		title: "x",
		spec: "s",
		maxAttempts: 2,
	});
	board.claim("X", "w1");
	const report = () => board.report("X", "w1", { status: "done", summary: "s", evidence: "e" });
	verdicts.push({ ok: false, detail: "no closed session", retryable: true });
	verdicts.push({ ok: false, detail: "no cited commands", retryable: true });
	verdicts.push({ ok: false, detail: "replay A differed" });
	verdicts.push({ ok: false, detail: "replay B differed" });
	for (let i = 0; i < 3; i++) await report();
	assert.equal(board.get("X")!.status, "claimed", "two preconditions and one real refusal: one attempt left");
	await report();
	assert.equal(board.get("X")!.status, "failed");
	await assert.rejects(report(), /X failed after 2 attempts; last verdict: replay B differed/);
	assert.throws(() => board.claim("X", "w1"), /X failed after 2 attempts; last verdict: replay B differed/);
});

test("board: re-sending a refused report unchanged (same fingerprint) is refused without verifying or using an attempt", async () => {
	const trace = new MemoryTrace();
	let state = "s0";
	let verified = 0;
	const board = new Board(
		trace,
		{
			explore: {
				verify: async () => (verified++, { ok: state === "fixed", detail: `replay in ${state}` }),
				fingerprint: (_t, r) => `${state}|${r.summary}`,
			},
		},
		() => 0,
	);
	board.create({
		id: "X",
		kind: "explore",
		title: "x",
		spec: "s",
		maxAttempts: 2,
	});
	board.claim("X", "w1");
	const report = () => board.report("X", "w1", { status: "done", summary: "same", evidence: "e" });
	await report();
	const again = await report();
	assert.equal(again.verdict?.retryable, true);
	assert.match(again.verdict!.detail, /unchanged since your last refused report[\s\S]*replay in s0/);
	await report();
	assert.equal(verified, 1, "an unchanged report is not re-verified");
	assert.equal(board.get("X")!.status, "claimed", "and uses no attempt");
	state = "fixed";
	await report();
	assert.equal(board.get("X")!.status, "verified");
});

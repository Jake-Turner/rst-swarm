import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../src/core/board.ts";
import type { Clock } from "../../src/core/clock.ts";
import { activeTime } from "../../src/core/clock.ts";
import { Mailbox } from "../../src/core/mailbox.ts";
import { runSwarm, type SwarmOutcome } from "../../src/core/swarm.ts";
import { FakeAgent } from "./fake-agent.ts";
import { MemoryTrace } from "./memory-trace.ts";

/**
 * HB-4: a suspended laptop makes the wall clock jump hours while no timer fires. The run loop
 * must track *active* time (clamped across the jump) instead of `now() - start`, or the whole
 * deadline is burned by the suspend and the run aborts early.
 */
class FakeClock implements Clock {
	t = 0;
	private ticks = new Set<{ at: number; every: number; fn: () => void }>();
	now() {
		return this.t;
	}
	every(ms: number, fn: () => void) {
		const tick = { at: this.t + ms, every: ms, fn };
		this.ticks.add(tick);
		return () => void this.ticks.delete(tick);
	}
	/** Every due tick fires in time order and now() moves with them: work, not sleep. */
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
	/** Laptop suspend: the wall clock jumps, but no timer fires until the lid opens. */
	suspend(ms: number) {
		this.t += ms;
	}
	/** Resume: each interval fires once, and its next due time is one interval from now. */
	wake() {
		for (const tick of [...this.ticks]) {
			tick.at = this.t + tick.every;
			tick.fn();
		}
	}
}

const MIN = 60_000;

function rig(clock: Clock) {
	const trace = new MemoryTrace();
	const mailbox = new Mailbox(["w"], trace, () => clock.now());
	const board = new Board(
		trace,
		{ build: { verify: async () => ({ ok: true, detail: "gate" }) } },
		(n) => mailbox.unread(n),
		() => clock.now(),
	);
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	const agent = new FakeAgent("w");
	return { trace, mailbox, board, agent };
}

const settle = () => new Promise((r) => setTimeout(r, 5));

/** Wait for the interrupted run to finish: real event-loop turns plus fake time. */
async function until(done: () => boolean, pump: () => void) {
	for (let i = 0; i < 200 && !done(); i++) {
		pump();
		await settle();
	}
	assert.ok(done(), "the run never reached the expected state");
}

test("swarm: a 2-hour suspend mid-run does not burn a 10-minute deadline; it is traced as clock_jump (HB-4)", async () => {
	const clock = new FakeClock();
	const { trace, mailbox, board, agent } = rig(clock);
	const deadlineMs = 10 * MIN;
	const out: { value?: SwarmOutcome } = {};
	const hold = agent.holdNextRun();
	void runSwarm({
		agents: [agent],
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs,
		tickMs: 1000,
		quietMs: 60 * MIN,
		clock,
	}).then((o) => (out.value = o));
	await hold.started;
	clock.advance(30_000);
	await settle();
	assert.equal(out.value, undefined, "30s of a 10-minute deadline: the run is still going");

	clock.suspend(2 * 60 * MIN); // the lid closes for two hours
	clock.wake(); // no timer fired while asleep; one fires on resume
	await settle();

	const jumps = trace.events.filter((e) => e.kind === "clock_jump");
	assert.equal(jumps.length, 1, "the suspend has to be visible in the trace");
	assert.equal(jumps[0].jumpedMs, 2 * 60 * MIN, "jumpedMs names the real wall-clock gap");
	assert.equal(jumps[0].creditedMs, 1000, "a jump is credited at most one tick of active time");
	assert.equal(out.value, undefined, "a 2-hour suspend must not abort the run on a 10-minute deadline");

	// The run carries on: the worker reports and the swarm ends done, not deadline.
	hold.release();
	board.claim("T", "w");
	await board.report("T", "w", { status: "done", summary: "s", evidence: "e" });
	await until(
		() => out.value !== undefined,
		() => clock.advance(1000),
	);
	const result = out.value!;
	assert.equal(result.reason, "done", JSON.stringify(result));
	assert.ok(result.durationMs < deadlineMs, `durationMs ${result.durationMs} is active time, not the 2h wall clock`);
	assert.ok(
		result.durationMs >= 30_000,
		`durationMs ${result.durationMs} still counts the work done before the suspend`,
	);
});

test("swarm: normal ticks past deadlineMs still stop with reason deadline, and no clock_jump is invented", async () => {
	const clock = new FakeClock();
	const { trace, mailbox, board, agent } = rig(clock);
	const deadlineMs = 10 * MIN;
	board.claim("T", "w"); // claimed and never reported: only the deadline or quiescence can end it
	const run = runSwarm({
		agents: [agent],
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs,
		tickMs: 1000,
		quietMs: 60 * MIN,
		clock,
	});
	await settle();
	clock.advance(deadlineMs);
	const out = await run;
	assert.equal(out.reason, "deadline", JSON.stringify(out));
	assert.equal(out.durationMs, deadlineMs, "active time equals wall time when nothing is suspended");
	assert.deepEqual(
		trace.events.filter((e) => e.kind === "clock_jump"),
		[],
		"ordinary ticks are not jumps",
	);
});

test("swarm: maxTickJumpMs is configurable, so a shorter stall is still clamped to one tick (HB-4)", async () => {
	const clock = new FakeClock();
	const { trace, mailbox, board, agent } = rig(clock);
	const deadlineMs = 10_000;
	const out: { value?: SwarmOutcome } = {};
	void runSwarm({
		agents: [agent],
		mailbox,
		board,
		trace,
		briefs: {},
		budgetUsd: 1,
		deadlineMs,
		tickMs: 1000,
		maxTickJumpMs: 5000,
		quietMs: 60 * MIN,
		clock,
	}).then((o) => (out.value = o));
	await settle();
	clock.advance(5000); // 5s of work, under the jump threshold
	clock.suspend(20_000); // a 20s stall: over the threshold, so not work
	clock.wake();
	await settle();
	const jumps = trace.events.filter((e) => e.kind === "clock_jump");
	assert.equal(jumps.length, 1, "the 20s stall is a jump under maxTickJumpMs 5000");
	assert.equal(jumps[0].jumpedMs, 20_000);
	assert.equal(out.value, undefined, "6s of active time is still short of the 10s deadline");

	board.claim("T", "w");
	await board.report("T", "w", { status: "done", summary: "s", evidence: "e" });
	await until(
		() => out.value !== undefined,
		() => clock.advance(1000),
	);
	assert.equal(out.value!.reason, "done", JSON.stringify(out.value));
});

test("activeTime: after a backwards jump, re-reaching the high-water mark is not credited twice", () => {
	let t = 0;
	const clock: Clock = { now: () => t, every: () => () => {} };
	const jumps: Array<{ jumpedMs: number; creditedMs: number }> = [];
	const active = activeTime(clock, {
		tickMs: 1000,
		maxTickJumpMs: 5000,
		onJump: (jumpedMs, creditedMs) => jumps.push({ jumpedMs, creditedMs }),
	});
	t = 2000;
	assert.equal(active.sample(), 2000);
	t = 1000; // a backwards jump of 1s: credits nothing...
	assert.equal(active.sample(), 2000);
	t = 2000; // ...and re-reaching the mark credits nothing either
	assert.equal(active.sample(), 2000, "the 1000-2000 stretch is not credited a second time");
	t = 3000; // only time past the mark is new
	assert.equal(active.sample(), 3000);
	assert.equal(active.elapsed(), 3000);
	assert.deepEqual(jumps, [], "a backwards jump is not a suspend jump");

	// A jump is still clamped once, however many backwards samples came before it.
	t = 2_000; // below the mark: still nothing
	active.sample();
	t = 100_000;
	assert.equal(active.sample(), 4000, "credited one tick on top of 3000");
	assert.deepEqual(jumps, [{ jumpedMs: 97_000, creditedMs: 1000 }]);
});

test("activeTime: small deltas accumulate, a jump is capped at one tick, a backwards clock credits nothing", () => {
	let t = 0;
	const clock: Clock = { now: () => t, every: () => () => {} };
	const jumps: Array<{ jumpedMs: number; creditedMs: number }> = [];
	const active = activeTime(clock, {
		tickMs: 1000,
		maxTickJumpMs: 5000,
		onJump: (jumpedMs, creditedMs) => jumps.push({ jumpedMs, creditedMs }),
	});
	t = 2000;
	assert.equal(active.sample(), 2000);
	t = 4000;
	assert.equal(active.sample(), 4000, "normal deltas accumulate");
	t = 40_000;
	assert.equal(active.sample(), 5000, "a jump credits one tick at most");
	assert.deepEqual(jumps, [{ jumpedMs: 36_000, creditedMs: 1000 }]);
	t = 39_000;
	assert.equal(active.sample(), 5000, "a clock that goes backwards credits nothing");
	assert.equal(active.elapsed(), 5000);
});

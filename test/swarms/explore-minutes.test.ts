// A charter's minutes reach the run's deadline (cs26b), and the cap holds. No model, no spend: a fake
// agent holds the run open and a fake clock says when the deadline passed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../src/core/board.ts";
import type { Clock } from "../../src/core/clock.ts";
import { exploreMinutes, exploreRunMinutes, MAX_EXPLORE_MINUTES } from "../../src/core/explore-minutes.ts";
import { Mailbox } from "../../src/core/mailbox.ts";
import { runSwarm } from "../../src/core/swarm.ts";
import { MemoryTrace } from "../core/memory-trace.ts";
import { FakeAgent } from "../core/fake-agent.ts";

class ScriptedAgent extends FakeAgent {
	act: () => void = () => {};
	override async wake(text: string) {
		const r = await super.wake(text);
		if (r === "ran") this.act();
		return r;
	}
}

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

/** One explore run whose single tester claims its charter and never reports: only the deadline can end it. */
async function runTo(deadlineMs: number) {
	const clock = new FakeClock();
	const trace = new MemoryTrace();
	const mailbox = new Mailbox(["tester-c1"], trace);
	const board = new Board(trace, {}, (n) => mailbox.unread(n));
	board.create({ id: "X-c1", kind: "explore", title: "t", spec: "s" });
	const tester = new ScriptedAgent("tester-c1");
	tester.act = () => {
		if (board.get("X-c1")!.status === "open") board.claim("X-c1", "tester-c1");
	};
	const hold = tester.holdNextRun();
	const run = runSwarm({
		agents: [tester],
		mailbox,
		board,
		trace,
		briefs: { "tester-c1": "Claim your explore task and start your charter." },
		budgetUsd: 1,
		deadlineMs,
		tickMs: 1000,
		quietMs: 60_000,
		clock,
	});
	await hold.started;
	clock.advance(deadlineMs);
	const out = await run;
	return { out, trace };
}

test("explore minutes: a charter asking for 30 ends the run on the deadline at 30 minutes, not 15", async () => {
	const minutes = exploreRunMinutes([{ minutes: 30 }], 15);
	const { out, trace } = await runTo(minutes.minutes * 60_000);
	assert.equal(out.reason, "deadline", JSON.stringify(out));
	assert.equal(out.durationMs, 30 * 60_000, "the charter's minutes, not the old hard-coded 15");
	const start = trace.events.find((e) => e.kind === "swarm_start")!;
	assert.equal(start.deadlineMs, 30 * 60_000, "the deadline the swarm was given is the charter's");
});

test("explore minutes: a charter with no minutes runs the CLI's 15 (the run's argument), not the old constant 30", async () => {
	const minutes = exploreRunMinutes([{}], 15);
	assert.equal(minutes.minutes, 15);
	const { out, trace } = await runTo(minutes.minutes * 60_000);
	assert.equal(out.durationMs, 15 * 60_000);
	assert.equal(trace.events.find((e) => e.kind === "swarm_start")!.deadlineMs, 15 * 60_000);
});

test("explore minutes: the cap holds at the deadline too (a charter asking 120 runs 45)", async () => {
	const minutes = exploreRunMinutes([{ minutes: 120 }], 15);
	assert.equal(minutes.minutes, MAX_EXPLORE_MINUTES);
	const { out, trace } = await runTo(minutes.minutes * 60_000);
	assert.equal(out.durationMs, 45 * 60_000);
	assert.equal(trace.events.find((e) => e.kind === "swarm_start")!.deadlineMs, 45 * 60_000);
	// The charter itself is told, so a tester plans against the limit it really has.
	assert.match(String(exploreMinutes({ minutes: 120 }, 15).note), /120 minutes; capped at 45/);
});

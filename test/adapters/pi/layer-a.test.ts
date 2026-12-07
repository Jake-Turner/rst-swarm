/**
 * Layer A (design §6): checks of the pi semantics the design relies on, run against
 * pi's faux provider. No network, no spend. Expected results come from research/06.
 * A failing check means the design's assumption is wrong: change the design before M1.
 */
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { createFauxAgent, type FauxAgent } from "../../../src/adapters/pi/hermetic-session.ts";
import { PiAgent } from "../../../src/adapters/pi/pi-agent.ts";
import { gated, recording, tick, waitFor } from "./faux-steps.ts";

async function withAgents(n: number, fn: (agents: FauxAgent[]) => Promise<void>) {
	const agents = await Promise.all(Array.from({ length: n }, (_, i) => createFauxAgent({ name: `a${i}` })));
	try {
		await fn(agents);
	} finally {
		for (const a of agents) a.dispose();
	}
}

test("R1: steer on an idle session queues without starting a run; the next prompt delivers it", async () => {
	await withAgents(1, async ([a]) => {
		const seen: string[][] = [];
		a.script([recording("ok", seen), recording("ok", seen)]);
		await a.session.steer("queued-while-idle");
		await tick(50);
		assert.equal(a.calls(), 0, "no model call should happen on an idle steer");
		assert.equal(a.session.pendingMessageCount, 1);
		assert.ok(a.session.isIdle);
		await a.session.prompt("start");
		const all = seen.flat();
		assert.ok(all.includes("queued-while-idle"), `queued text not delivered; model saw ${JSON.stringify(seen)}`);
		assert.equal(a.session.pendingMessageCount, 0);
		console.log("R1 observed contexts:", JSON.stringify(seen));
	});
});

test("R2: two identical steer strings queued mid-run are both delivered and the queue drains", async () => {
	await withAgents(1, async ([a]) => {
		const seen: string[][] = [];
		const g = gated("first", seen);
		a.script([g.step, recording("second", seen), recording("third", seen)]);
		const queueSizes: number[] = [];
		a.session.subscribe((e) => {
			if (e.type === "queue_update") queueSizes.push(e.steering.length + e.followUp.length);
		});
		const run = a.session.prompt("go");
		await g.started;
		await a.session.steer("dup");
		await a.session.steer("dup");
		assert.equal(a.session.pendingMessageCount, 2);
		g.release();
		await run;
		await waitFor(() => a.session.isIdle);
		const dupCount = seen.at(-1)!.filter((t) => t === "dup").length;
		assert.equal(dupCount, 2, `expected both dups delivered; last context ${JSON.stringify(seen.at(-1))}`);
		assert.equal(a.session.pendingMessageCount, 0, "queue should drain");
		assert.equal(queueSizes.at(-1), 0, `last queue_update should report empty; saw ${JSON.stringify(queueSizes)}`);
	});
});

test("R3a: abort() leaves queued messages in place, and they reach the next run (stale delivery)", async () => {
	await withAgents(1, async ([a]) => {
		const seen: string[][] = [];
		const g = gated("never", seen);
		a.script([g.step, recording("after", seen), recording("extra", seen)]);
		const run = a.session.prompt("go");
		await g.started;
		await a.session.followUp("stale");
		await a.session.abort();
		await run.catch(() => {});
		assert.equal(a.session.pendingMessageCount, 1, "abort should NOT clear the queue (R3)");
		await a.session.prompt("next");
		assert.ok(seen.flat().includes("stale"), "the stale message should be delivered on the next run");
	});
});

test("R3b: clearQueue() then abort() prevents stale delivery", async () => {
	await withAgents(1, async ([a]) => {
		const seen: string[][] = [];
		const g = gated("never", seen);
		a.script([g.step, recording("after", seen)]);
		const run = a.session.prompt("go");
		await g.started;
		await a.session.followUp("stale");
		const cleared = a.session.clearQueue();
		await a.session.abort();
		await run.catch(() => {});
		assert.deepEqual(cleared.followUp, ["stale"]);
		assert.equal(a.session.pendingMessageCount, 0);
		await a.session.prompt("next");
		assert.ok(!seen.flat().includes("stale"), `stale leaked: ${JSON.stringify(seen)}`);
	});
});

test("R6: separate runtimes; disposing one agent leaves another working", async () => {
	const a = await createFauxAgent({ name: "r6a" });
	const b = await createFauxAgent({ name: "r6b" });
	try {
		a.script([fauxAssistantMessage("a1")]);
		b.script([fauxAssistantMessage("b1"), fauxAssistantMessage("b2")]);
		await Promise.all([a.session.prompt("x"), b.session.prompt("y")]);
		a.dispose();
		await b.session.prompt("z");
		assert.equal(b.calls(), 2);
		assert.notEqual(a.runtime, b.runtime);
	} finally {
		b.dispose();
	}
});

function nearestPackage(fromDir: string, pkg: string): string {
	for (let d = fromDir; d !== dirname(d); d = dirname(d)) {
		const candidate = join(d, "node_modules", pkg);
		if (existsSync(candidate)) return realpathSync(candidate);
	}
	throw new Error(`${pkg} not found from ${fromDir}`);
}

test("single copy: harness and pi-coding-agent resolve the same pi-ai and pi-agent-core", () => {
	const here = dirname(fileURLToPath(import.meta.url));
	const caDir = realpathSync(join(here, "..", "..", "..", "node_modules", "@earendil-works", "pi-coding-agent"));
	for (const pkg of ["@earendil-works/pi-ai", "@earendil-works/pi-agent-core"]) {
		assert.equal(nearestPackage(here, pkg), nearestPackage(caDir, pkg), `${pkg} resolves to two copies`);
	}
});

test("R4: prompt() during a manual compaction throws, and the adapter's wake() retries until it lands", async () => {
	const a = await createFauxAgent({ name: "r4", settings: { compaction: { keepRecentTokens: 1 } } });
	try {
		const seen: string[][] = [];
		a.script([fauxAssistantMessage("one"), fauxAssistantMessage("two")]);
		await a.session.prompt("first message with some history");
		await a.session.prompt("second message with some history");
		const summary = gated("summary of the conversation");
		// Compaction makes two model calls here: history summary, then turn-prefix summary.
		a.script([summary.step, fauxAssistantMessage("prefix summary"), recording("after compaction", seen)]);
		const compaction = a.session.compact().catch((e: Error) => e);
		await summary.started;
		assert.ok(a.session.isCompacting, "should be compacting");
		await assert.rejects(a.session.prompt("too early"), /compaction/i);
		const retries: number[] = [];
		const delivered = new PiAgent("r4", a.session, { onRetry: (n) => retries.push(n) }).wake("wake");
		await tick(80);
		summary.release();
		const result = await compaction;
		assert.ok(!(result instanceof Error), `compaction failed: ${result}`);
		assert.equal(await delivered, "ran");
		assert.ok(retries.length > 0, "deliver should have retried at least once");
		assert.ok(seen.flat().includes("wake"));
	} finally {
		a.dispose();
	}
});

test("R5: two agents settling at once and messaging each other lose nothing and stop at the hop cap", async () => {
	await withAgents(2, async ([a, b]) => {
		const HOPS = 6;
		const sent: string[] = [];
		const received: string[] = [];
		const peer = new Map([
			[a, b],
			[b, a],
		]);
		for (const agent of [a, b]) {
			agent.script(Array.from({ length: HOPS + 2 }, (_, i) => fauxAssistantMessage(`${agent.name}-reply-${i}`)));
			let hop = 0;
			agent.session.subscribe((e) => {
				if (e.type === "message_start" && e.message.role === "user") {
					const c = e.message.content;
					const t = typeof c === "string" ? c : c.map((x) => ("text" in x ? x.text : "")).join("");
					if (t.startsWith("msg:")) received.push(t);
				}
				if (e.type !== "agent_settled") return;
				if (hop >= HOPS) return;
				hop++;
				const text = `msg:${agent.name}->${peer.get(agent)!.name}#${hop}`;
				sent.push(text);
				// Fire-and-forget from inside the settled handler: pi defers prompt() here (R5).
				void peer.get(agent)!.port.wake(text);
			});
		}
		await Promise.all([a.session.prompt("start-a"), b.session.prompt("start-b")]);
		await waitFor(() => sent.length >= 2 * HOPS && a.session.isIdle && b.session.isIdle && received.length >= sent.length, 5000).catch(() => {});
		await tick(100);
		assert.equal(sent.length, 2 * HOPS, `sent ${sent.length}`);
		assert.deepEqual([...received].sort(), [...sent].sort(), "every sent message must be received exactly once");
		assert.ok(a.session.isIdle && b.session.isIdle, "both agents settle (no livelock)");
	});
});

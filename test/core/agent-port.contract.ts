/**
 * Contract every AgentPort adapter must meet. The core is tested against a fake; this
 * contract is what makes the fake a fair stand-in for the real (pi) adapter.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentPort } from "../../src/core/agent-port.ts";

export interface ContractRig {
	agent: AgentPort;
	/** Make the next run block until release() is called. */
	holdNextRun(): { started: Promise<void>; release: () => void };
	/** Every input text the agent's model has been shown, in order. */
	seen(): string[];
	dispose(): void;
}

const waitUntil = async (cond: () => boolean, ms = 2000) => {
	const end = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((r) => setTimeout(r, 5));
	}
};

export function agentPortContract(label: string, makeRig: () => Promise<ContractRig>) {
	const withRig = async (fn: (rig: ContractRig) => Promise<void>) => {
		const rig = await makeRig();
		try {
			await fn(rig);
		} finally {
			rig.dispose();
		}
	};

	test(`${label}: idle wake runs, resolves "ran", and settles once`, () =>
		withRig(async ({ agent, seen }) => {
			let settled = 0;
			agent.onSettled(() => settled++);
			assert.equal(await agent.wake("hello"), "ran");
			await waitUntil(() => settled === 1);
			assert.ok(seen().includes("hello"));
			assert.equal(agent.isBusy(), false);
		}));

	test(`${label}: busy wake queues, and the text is delivered after the run, not lost`, () =>
		withRig(async ({ agent, holdNextRun, seen }) => {
			const hold = holdNextRun();
			const first = agent.wake("first");
			await hold.started;
			assert.equal(agent.isBusy(), true);
			assert.equal(await agent.wake("second"), "queued");
			hold.release();
			await first;
			await waitUntil(() => !agent.isBusy() && seen().includes("second"));
		}));

	test(`${label}: a wake() during a run returns "queued", runs no second run, and its text arrives after`, () =>
		withRig(async ({ agent, holdNextRun, seen }) => {
			let settled = 0;
			agent.onSettled(() => settled++);
			const hold = holdNextRun();
			const first = agent.wake("first");
			await hold.started;
			assert.equal(agent.isBusy(), true);
			assert.equal(await agent.wake("queued-mail"), "queued");
			// Queued means: no second concurrent run while the first is held.
			await new Promise((r) => setTimeout(r, 25));
			assert.ok(!seen().includes("queued-mail"), `queued text ran concurrently: ${JSON.stringify(seen())}`);
			assert.equal(settled, 0, "settled while the held run was still in flight");
			hold.release();
			assert.equal(await first, "ran");
			await waitUntil(() => seen().includes("queued-mail"));
			await waitUntil(() => !agent.isBusy());
		}));

	test(`${label}: stop() on a busy agent returns only once the agent is idle, and settles with aborted`, () =>
		withRig(async ({ agent, holdNextRun }) => {
			const settled: boolean[] = [];
			agent.onSettled((i) => settled.push(i.aborted));
			const hold = holdNextRun();
			const first = agent.wake("first");
			await hold.started;
			assert.equal(agent.isBusy(), true);
			await agent.stop();
			assert.equal(agent.isBusy(), false, "stop() resolved while the agent was still busy");
			assert.deepEqual(settled, [true], "onSettled did not report the aborted run before stop() resolved");
			await first.catch(() => {});
		}));

	test(`${label}: stop() while busy discards queued text; nothing stale reaches the next run`, () =>
		withRig(async ({ agent, holdNextRun, seen }) => {
			const hold = holdNextRun();
			const first = agent.wake("first");
			await hold.started;
			await agent.wake("stale");
			const { discarded } = await agent.stop();
			await first.catch(() => {});
			assert.deepEqual(discarded, ["stale"]);
			await agent.wake("next");
			assert.ok(!seen().includes("stale"), `stale leaked: ${JSON.stringify(seen())}`);
		}));

	test(`${label}: usage never decreases across runs`, () =>
		withRig(async ({ agent }) => {
			const before = agent.usage();
			await agent.wake("one");
			const after = agent.usage();
			assert.ok(after.inputTokens >= before.inputTokens && after.costUsd >= before.costUsd);
		}));
}

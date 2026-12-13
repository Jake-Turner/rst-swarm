import assert from "node:assert/strict";
import { test } from "node:test";
import { agentPortContract } from "./agent-port.contract.ts";
import { FakeAgent } from "./fake-agent.ts";

agentPortContract("FakeAgent", async () => {
	const agent = new FakeAgent("fake");
	return {
		agent,
		holdNextRun: () => agent.holdNextRun(),
		seen: () => agent.seen,
		dispose: () => agent.dispose(),
	};
});

// The contract states this for every adapter; this pins FakeAgent's own header, whose stop() once
// returned while a held run was still in flight (the run settles a tick after the abort is signalled).
test("FakeAgent: stop() on a held run resolves only once the run has settled", async () => {
	const agent = new FakeAgent("fake");
	try {
		const settled: boolean[] = [];
		agent.onSettled((i) => settled.push(i.aborted));
		const hold = agent.holdNextRun();
		const running = agent.wake("first");
		await hold.started;
		assert.equal(agent.isBusy(), true);
		await agent.stop();
		assert.equal(agent.isBusy(), false, "stop() resolved while the agent was still busy");
		assert.deepEqual(settled, [true]);
		await running.catch(() => {});
	} finally {
		agent.dispose();
	}
});

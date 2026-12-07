import { agentPortContract } from "./agent-port.contract.ts";
import { FakeAgent } from "./fake-agent.ts";

agentPortContract("FakeAgent", async () => {
	const agent = new FakeAgent("fake");
	return { agent, holdNextRun: () => agent.holdNextRun(), seen: () => agent.seen, dispose: () => agent.dispose() };
});

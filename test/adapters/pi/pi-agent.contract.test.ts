import { createFauxAgent } from "../../../src/adapters/pi/hermetic-session.ts";
import { agentPortContract } from "../../core/agent-port.contract.ts";
import { gated, recording } from "./faux-steps.ts";

agentPortContract("PiAgent (faux model)", async () => {
	const a = await createFauxAgent({ name: "contract" });
	const contexts: string[][] = [];
	// Default: every run answers immediately and records what the model saw.
	const fill = () => a.script(Array.from({ length: 10 }, () => recording("ok", contexts)));
	fill();
	return {
		agent: a.port,
		holdNextRun() {
			const g = gated("held", contexts);
			// Put the gated step in front of the queued defaults.
			a.resetScript([g.step]);
			fill();
			return { started: g.started, release: g.release };
		},
		seen: () => contexts.flat(),
		dispose: () => a.dispose(),
	};
});

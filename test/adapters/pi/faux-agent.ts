/**
 * Test double: a hermetic pi agent backed by pi's own faux provider.
 * No network, no spend. Lives in test/ because only tests use it (design §3.1).
 */
import { createFauxCore, InMemoryCredentialStore, type FauxResponseStep, type Model } from "@earendil-works/pi-ai";
import { ModelRuntime, type AgentSession } from "@earendil-works/pi-coding-agent";
import { PiAgent } from "../../../src/adapters/pi/pi-agent.ts";
import { createHermeticSession, type HermeticAgentOptions } from "../../../src/adapters/pi/hermetic-session.ts";
import { closeSession, closeSessionSoon } from "../../../src/adapters/pi/session-lifecycle.ts";

export interface FauxAgent {
	name: string;
	session: AgentSession;
	/** The same agent seen through the core's AgentPort. */
	port: PiAgent;
	runtime: ModelRuntime;
	model: Model<string>;
	/** Queue scripted model responses. */
	script(steps: FauxResponseStep[]): void;
	/** Replace all queued responses. */
	resetScript(steps: FauxResponseStep[]): void;
	pending(): number;
	calls(): number;
	/** Emit session_shutdown, then dispose (extensions write their summaries here). */
	close(): Promise<void>;
	dispose(): void;
}

export interface FauxRuntime {
	runtime: ModelRuntime;
	model: Model<string>;
	/** Queue scripted model responses. */
	script(steps: FauxResponseStep[]): void;
	/** Replace all queued responses. */
	resetScript(steps: FauxResponseStep[]): void;
	pending(): number;
	calls(): number;
}

/** A hermetic faux runtime and model, for tests that build their own agent around it. */
export async function createFauxRuntime(name: string): Promise<FauxRuntime> {
	const provider = `faux-${name}`;
	const core = createFauxCore({ provider, api: `faux-api-${name}` });
	const runtime = await ModelRuntime.create({
		credentials: new InMemoryCredentialStore(),
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
	runtime.registerProvider(provider, {
		api: core.api,
		baseUrl: "http://localhost:0",
		apiKey: "faux-key",
		streamSimple: core.streamSimple,
		models: core.models.map((m) => ({
			id: m.id,
			name: m.name,
			api: core.api,
			reasoning: m.reasoning,
			input: m.input,
			cost: m.cost,
			contextWindow: m.contextWindow,
			maxTokens: m.maxTokens,
		})),
	});
	const model = runtime.getModel(provider, core.models[0].id);
	if (!model) throw new Error(`faux model not registered for ${name}`);
	return {
		runtime,
		model,
		script: (steps) => core.appendResponses(steps),
		resetScript: (steps) => core.setResponses(steps),
		pending: () => core.getPendingResponseCount(),
		calls: () => core.state.callCount,
	};
}

/** A hermetic agent backed by pi's own faux provider: no network, no spend. */
export async function createFauxAgent(opts: HermeticAgentOptions): Promise<FauxAgent> {
	const { runtime, model, script, resetScript, pending, calls } = await createFauxRuntime(opts.name);
	const session = await createHermeticSession(opts, runtime, model);
	return {
		name: opts.name,
		session,
		port: new PiAgent(opts.name, session),
		runtime,
		model,
		script,
		resetScript,
		pending,
		calls,
		close: () => closeSession(session),
		dispose: () => closeSessionSoon(session),
	};
}

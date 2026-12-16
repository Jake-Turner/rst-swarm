/**
 * A live pi worker: DeepSeek via the user's pi credentials (read from ~/.pi/agent/auth.json by
 * pi itself, never by the harness), hermetic otherwise. Shell commands run in the bwrap sandbox;
 * file tools are confined by a lane policy; every tool call goes to the trace.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { createBashTool, ModelRuntime, type ExtensionAPI, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Model } from "@earendil-works/pi-ai";
import type { TraceSink } from "../../core/trace.ts";
import type { WorkerFactory, WorkerTool } from "../../core/worker-port.ts";
import { createRstTester, RST_TOOLS } from "./rst-extension.ts";
import type { SandboxSpec } from "../sandbox/bwrap.ts";
import { fileToolNames, laneDenial, mailNotice, resultText, sandboxHook, summarize } from "../tools/worker-tools.ts";
import { createHermeticSession } from "./hermetic-session.ts";
import { PiAgent } from "./pi-agent.ts";
import { WORKER_MODEL } from "../pricing.ts";

export interface LiveAgentSpec {
	name: string;
	systemPrompt: string;
	cwd: string;
	/** "read": read/grep/find/ls + read-only shell. "build": adds edit/write and a writable shell. */
	profile: "read" | "build";
	sandbox: SandboxSpec;
	/** File tools may read only under these roots. */
	readRoots: string[];
	/** edit/write only under these roots. */
	writeRoots: string[];
	swarmTools: ToolDefinition[];
	/** Extra inline extensions, loaded after the lane policy (e.g. the RST tester). */
	extensions?: ((pi: ExtensionAPI) => void)[];
	/** Extra tool names added to the allowlist (e.g. an extension's own tools). */
	extraTools?: string[];
	trace: TraceSink;
	thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
	/** The role's model pin (cs26a); today's worker model when the swarm names none. */
	model?: { provider: string; id: string };
}

/** One runtime per agent (R6). */
async function liveRuntime(): Promise<ModelRuntime> {
	return ModelRuntime.create({
		authPath: join(homedir(), ".pi", "agent", "auth.json"),
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
}

export interface LiveAgentDeps {
	/** Runtime to use instead of the user's pi install (tests inject a faux model). */
	runtime?: ModelRuntime;
	/** Model to bind; defaults to the worker model on the runtime. */
	model?: Model<string>;
}

export async function createLiveAgent(spec: LiveAgentSpec, deps: LiveAgentDeps = {}): Promise<PiAgent> {
	const runtime = deps.runtime ?? (await liveRuntime());
	const pinned = spec.model ?? WORKER_MODEL;
	const model = deps.model ?? runtime.getModel(pinned.provider, pinned.id);
	if (!model) throw new Error(`model ${pinned.provider}/${pinned.id} not available`);
	const fileTools = fileToolNames(spec.profile);
	const lane = (pi: ExtensionAPI) => {
		const bash = createBashTool(spec.cwd, {
			spawnHook: sandboxHook(spec.sandbox),
		});
		pi.registerTool({
			...bash,
			execute: (id, params, signal, onUpdate) => bash.execute(id, params, signal, onUpdate),
		});
		pi.on("tool_execution_end", (event) => {
			spec.trace.write({
				kind: "tool_result",
				agent: spec.name,
				toolCallId: event.toolCallId,
				tool: event.toolName,
				isError: event.isError,
				out: resultText(event.result).slice(0, 2000),
			});
		});
		pi.on("tool_call", async (event) => {
			const input = event.input as Record<string, unknown>;
			spec.trace.write({
				kind: "tool",
				agent: spec.name,
				tool: event.toolName,
				input: summarize(input),
			});
			const deny = fileTools.includes(event.toolName) ? laneDenial(spec, event.toolName, input) : undefined;
			return deny ? { block: true, reason: deny } : undefined;
		});
	};
	const session = await createHermeticSession(
		{
			name: spec.name,
			cwd: spec.cwd,
			systemPrompt: spec.systemPrompt,
			customTools: spec.swarmTools,
			tools: [...fileTools, "bash", ...(spec.extraTools ?? [])],
			extensionFactories: [lane, ...(spec.extensions ?? [])],
			thinkingLevel: spec.thinkingLevel ?? "low",
			settings: { compaction: { enabled: true } },
		},
		runtime,
		model,
	);
	session.subscribe((e) => {
		if (e.type === "message_end" && e.message.role === "assistant") {
			const text = e.message.content
				.filter((b) => b.type === "text")
				.map((b) => (b as { text: string }).text)
				.join("")
				.slice(0, 2000);
			if (text) spec.trace.write({ kind: "say", agent: spec.name, text });
			if (e.message.stopReason === "error")
				spec.trace.write({
					kind: "model_error",
					agent: spec.name,
					error: e.message.errorMessage,
				});
		}
	});
	return new PiAgent(spec.name, session);
}

const toPiTool = (t: WorkerTool): ToolDefinition =>
	({
		name: t.name,
		label: t.label ?? t.name,
		description: t.description,
		parameters: t.parameters,
		execute: async (_id: string, p: Record<string, unknown>, signal?: AbortSignal) => ({
			content: [{ type: "text", text: await t.execute(p, signal) }],
			details: {},
		}),
	}) as unknown as ToolDefinition;

/** The pi backend of the worker port: createLiveAgent, unchanged, billed to the metered API key. */
export const createPiWorkerFactory = (deps: LiveAgentDeps = {}): WorkerFactory => ({
	backend: "pi",
	billing: "metered-api",
	create: (spec) => {
		// Same mid-turn push as vibe: the unread count rides on the next tool result when it changes.
		const tools = spec.unread ? mailNotice(() => spec.swarmTools, spec.unread)() : spec.swarmTools;
		return createLiveAgent(
			{
				...spec,
				swarmTools: tools.map(toPiTool),
				extensions: spec.rst ? [createRstTester(spec.rst)] : [],
				extraTools: spec.rst ? [...RST_TOOLS] : [],
			},
			deps,
		);
	},
});

export const piWorkerFactory: WorkerFactory = createPiWorkerFactory();

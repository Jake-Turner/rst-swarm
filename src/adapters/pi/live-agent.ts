/**
 * A live pi worker: DeepSeek via the user's pi credentials (read from ~/.pi/agent/auth.json by
 * pi itself, never by the harness), hermetic otherwise. Shell commands run in the bwrap sandbox;
 * file tools are confined by a lane policy; every tool call goes to the trace.
 */
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { createBashTool, ModelRuntime, type ExtensionAPI, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TraceSink } from "../../core/trace.ts";
import { sandboxCommand, type SandboxSpec } from "../sandbox/bwrap.ts";
import { createHermeticSession } from "./hermetic-session.ts";
import { PiAgent } from "./pi-agent.ts";

export const WORKER_MODEL = { provider: "mistral", id: "deepseek-v4-1-flash-1017" };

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
}

const inside = (p: string, roots: string[]) =>
	roots.some((r) => {
		const rel = relative(r, p);
		return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
	});

/** One runtime per agent (R6). */
async function liveRuntime(): Promise<ModelRuntime> {
	return ModelRuntime.create({
		authPath: join(homedir(), ".pi", "agent", "auth.json"),
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
}

export async function createLiveAgent(spec: LiveAgentSpec): Promise<PiAgent> {
	const runtime = await liveRuntime();
	const model = runtime.getModel(WORKER_MODEL.provider, WORKER_MODEL.id);
	if (!model) throw new Error(`model ${WORKER_MODEL.provider}/${WORKER_MODEL.id} not available`);
	const fileTools =
		spec.profile === "build" ? ["read", "grep", "find", "ls", "edit", "write"] : ["read", "grep", "find", "ls"];
	const lane = (pi: ExtensionAPI) => {
		const bash = createBashTool(spec.cwd, {
			spawnHook: (ctx) => ({ ...ctx, command: sandboxCommand({ ...spec.sandbox, cwd: ctx.cwd }, ctx.command) }),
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
			spec.trace.write({ kind: "tool", agent: spec.name, tool: event.toolName, input: summarize(input) });
			if (!fileTools.includes(event.toolName)) return undefined;
			const raw =
				typeof input.path === "string" ? input.path : typeof input.file_path === "string" ? input.file_path : ".";
			const abs = resolve(spec.cwd, raw.replace(/^~(?=\/|$)/, homedir()));
			const writing = event.toolName === "edit" || event.toolName === "write";
			const roots = writing ? spec.writeRoots : spec.readRoots;
			const deny = !inside(abs, roots)
				? `path outside your lane (${writing ? "write" : "read"} roots: ${roots.join(", ")})`
				: /^\.env/.test(basename(abs))
					? "secrets files are off-limits"
					: undefined;
			if (deny) {
				spec.trace.write({ kind: "blocked", agent: spec.name, tool: event.toolName, path: abs, reason: deny });
				return { block: true, reason: deny };
			}
			return undefined;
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
				spec.trace.write({ kind: "model_error", agent: spec.name, error: e.message.errorMessage });
		}
	});
	return new PiAgent(spec.name, session);
}

function resultText(result: unknown): string {
	const content = (result as { content?: unknown } | undefined)?.content;
	if (Array.isArray(content)) {
		return content
			.filter(
				(b): b is { type: string; text?: string } =>
					!!b && typeof b === "object" && (b as { type?: unknown }).type === "text",
			)
			.map((b) => b.text ?? "")
			.join("");
	}
	return typeof result === "string" ? result : JSON.stringify(result ?? "");
}

function summarize(input: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(input))
		out[k] = typeof v === "string" && v.length > 300 ? `${v.slice(0, 300)}…(${v.length})` : v;
	return out;
}

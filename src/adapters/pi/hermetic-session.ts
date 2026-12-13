/**
 * Hermetic pi agents. Each agent gets its own ModelRuntime, in-memory credentials,
 * in-memory session and settings, and a resource loader with no user extensions,
 * skills, prompt templates, themes or context files (design §3.1).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Model } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type AgentSession,
	type InlineExtension,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { bindSessionExtensions } from "./session-lifecycle.ts";

export interface HermeticAgentOptions {
	name: string;
	systemPrompt?: string;
	customTools?: ToolDefinition[];
	/** Working directory for file tools. Defaults to a fresh temp dir. */
	cwd?: string;
	/** Extra pi settings (merged over the hermetic defaults). */ settings?: Record<string, unknown>;
	/** Built-in tool allowlist (e.g. read, grep). Default: none. */
	tools?: string[];
	/** Inline extensions (lane policy, trace hooks, custom tools). User extensions stay off. */
	extensionFactories?: InlineExtension[];
	thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

export async function createHermeticSession(
	opts: HermeticAgentOptions,
	runtime: ModelRuntime,
	model: Model<string>,
): Promise<AgentSession> {
	const cwd = opts.cwd ?? mkdtempSync(join(tmpdir(), `swarm-${opts.name}-`));
	const agentDir = mkdtempSync(join(tmpdir(), `swarm-agentdir-${opts.name}-`));
	const settingsManager = SettingsManager.inMemory({
		cacheWarming: "off",
		...opts.settings,
	} as never);
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
		extensionFactories: opts.extensionFactories ?? [],
		systemPrompt: opts.systemPrompt ?? "You are a worker agent in a test harness.",
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		modelRuntime: runtime,
		model,
		thinkingLevel: opts.thinkingLevel ?? "off",
		sessionManager: SessionManager.inMemory(),
		settingsManager,
		resourceLoader,
		...(opts.tools
			? {
					tools: [...opts.tools, ...(opts.customTools ?? []).map((t) => t.name)],
				}
			: { noTools: "builtin" as const }),
		customTools: opts.customTools ?? [],
	});
	// session_start (and every extension's record keeping) needs the host to bind extensions.
	await bindSessionExtensions(session);
	return session;
}

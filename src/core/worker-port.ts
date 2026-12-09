/**
 * Port for building a sandboxed worker on any runtime (pi SDK, Mistral Vibe ACP).
 * Pure TypeScript: no node, pi or adapter imports. Tools are plain JSON-Schema functions
 * so every backend serves the same lane, board and RST tools.
 */
import type { CloseableAgentPort } from "./agent-port.ts";
import type { TraceSink } from "./trace.ts";

export const DEEPSEEK_FLASH_MODEL = "deepseek-v4-1-flash-1017" as const;

/** Shadow list price for DeepSeek V4.1 Flash ($0.30/M input, a tenth for cache hits, $1.20/M output). */
export function estimateDeepSeekFlashUsd(inputTokens: number, outputTokens: number, cachedTokens = 0): number {
	return ((inputTokens - cachedTokens) * 0.3 + cachedTokens * 0.03 + outputTokens * 1.2) / 1_000_000;
}

export interface WorkerTool {
	name: string;
	label?: string;
	description: string;
	/** JSON Schema for the arguments object. */
	parameters: Record<string, unknown>;
	/** Returns the text the model sees. Throwing marks the call as an error. */
	execute(args: Record<string, unknown>, signal?: AbortSignal): Promise<string> | string;
}

export interface WorkerSandbox {
	rw: string[];
	ro?: string[];
	cwd: string;
}

export interface WorkerSpec {
	name: string;
	cwd: string;
	systemPrompt: string;
	/** "read": read/grep/find/ls + read-only shell. "build": adds edit/write. */
	profile: "read" | "build";
	sandbox: WorkerSandbox;
	readRoots: string[];
	writeRoots: string[];
	/** Board and mailbox tools. */
	swarmTools: WorkerTool[];
	/** Unread mail count, announced in tool results when it changes (pushed mid-turn, contents pulled). */
	unread?: () => number;
	/** When set, the worker is an RST tester recording to this dir. */
	rst?: { dir: string; toolbox?: string };
	trace: TraceSink;
	thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

export interface WorkerFactory {
	readonly backend: "pi" | "vibe-acp";
	readonly billing: "metered-api" | "vibe-subscription";
	create(spec: WorkerSpec): Promise<CloseableAgentPort>;
}

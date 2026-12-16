/**
 * Port for building a sandboxed worker on any runtime (pi SDK, Mistral Vibe ACP).
 * Pure TypeScript: no node, pi or adapter imports. Tools are plain JSON-Schema functions
 * so every backend serves the same lane, board and RST tools.
 */
import type { CloseableAgentPort } from "./agent-port.ts";
import type { TraceSink } from "./trace.ts";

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
	evidenceDir?: string;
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
	/** The role's model pin (cs26a); the backend's default model when the swarm names none. */
	model?: { provider: string; id: string };
}

/** The backend a worker runs on, named as the CLI flag `--backend pi|vibe` names it. */
export type Backend = "pi" | "vibe";

export interface WorkerFactory {
	readonly backend: Backend;
	readonly billing: "metered-api" | "vibe-subscription";
	create(spec: WorkerSpec): Promise<CloseableAgentPort>;
}

/** Picks the worker backend for a swarm run: `--backend pi|vibe` (anywhere in argv) or HARNESS_BACKEND. */
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Backend, WorkerFactory, WorkerTool } from "../core/worker-port.ts";
import { fromPiTool } from "../adapters/tools/worker-tools.ts";
import { resolveConfiguredBackend } from "../adapters/fs/billing-config.ts";
import { TTECH_ROOT } from "../adapters/ttech/gate.ts";

export function parseBackend(argv: string[], env: Record<string, string | undefined> = process.env) {
	const args: string[] = [];
	let backend = env.HARNESS_BACKEND || (env === process.env ? resolveConfiguredBackend(env) : "pi");
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--backend") backend = argv[++i] ?? "";
		else if (a.startsWith("--backend=")) backend = a.slice("--backend=".length);
		else args.push(a);
	}
	if (backend !== "pi" && backend !== "vibe") throw new Error(`unknown backend "${backend}" (use pi or vibe)`);
	return { backend: backend as Backend, args };
}

/**
 * The build swarm's flags: `--backend pi|vibe`, `--root <path>` (the target repo, default TTech) and
 * `--gate <cmd>` (run that command in the worktree instead of TTech's gate) and `--prune` (remove worktrees after a checked capture) and `--lab <file>` (a Lab Contract: preflight, then gate with its runner). Everything else stays positional.
 */
export function parseSwarmArgs(argv: string[], env: Record<string, string | undefined> = process.env) {
	const rest: string[] = [];
	let root = TTECH_ROOT;
	let gate: string | undefined;
	let prune = false;
	let lab: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--root") root = argv[++i] ?? "";
		else if (a.startsWith("--root=")) root = a.slice("--root=".length);
		else if (a === "--gate") gate = argv[++i] ?? "";
		else if (a.startsWith("--gate=")) gate = a.slice("--gate=".length);
		else if (a === "--lab") lab = argv[++i] ?? "";
		else if (a.startsWith("--lab=")) lab = a.slice("--lab=".length);
		else if (a === "--prune") prune = true;
		else rest.push(a);
	}
	if (!root) throw new Error("--root needs a path");
	if (gate !== undefined && !gate.trim()) throw new Error("--gate needs a command");
	if (lab !== undefined && !lab.trim()) throw new Error("--lab needs a file");
	if (lab !== undefined && gate !== undefined) throw new Error("use --lab or --gate, not both");
	return { ...parseBackend(rest, env), root, gate, prune, lab };
}

/** Loads only the chosen backend adapter, so importing this module never pulls in both. */
export async function workerFactory(backend: Backend, runDir: string): Promise<WorkerFactory> {
	if (backend === "vibe") {
		const { createVibeWorkerFactory } = await import("../adapters/vibe/vibe-agent.ts");
		return createVibeWorkerFactory({ root: join(runDir, "vibe") });
	}
	const { piWorkerFactory } = await import("../adapters/pi/live-agent.ts");
	return piWorkerFactory;
}

/** The swarm's board and mail tools as WorkerTools. */
export const asWorkerTools = (tools: ToolDefinition[]): WorkerTool[] => tools.map((t) => fromPiTool(t as never));

/** Picks the worker backend for a swarm run: `--backend pi|vibe` (anywhere in argv) or HARNESS_BACKEND. */
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WorkerFactory, WorkerTool } from "../core/worker-port.ts";
import { piWorkerFactory } from "../adapters/pi/live-agent.ts";
import { fromPiTool } from "../adapters/tools/worker-tools.ts";
import { createVibeWorkerFactory } from "../adapters/vibe/vibe-agent.ts";

export type Backend = "pi" | "vibe";

export function parseBackend(argv: string[], env: Record<string, string | undefined> = process.env) {
	const args: string[] = [];
	let backend = env.HARNESS_BACKEND || "pi";
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--backend") backend = argv[++i] ?? "";
		else if (a.startsWith("--backend=")) backend = a.slice("--backend=".length);
		else args.push(a);
	}
	if (backend !== "pi" && backend !== "vibe") throw new Error(`unknown backend "${backend}" (use pi or vibe)`);
	return { backend: backend as Backend, args };
}

export const workerFactory = (backend: Backend, runDir: string): WorkerFactory =>
	backend === "vibe" ? createVibeWorkerFactory({ root: join(runDir, "vibe") }) : piWorkerFactory;

/** The swarm's board and mail tools as WorkerTools. */
export const asWorkerTools = (tools: ToolDefinition[]): WorkerTool[] => tools.map((t) => fromPiTool(t as never));

/** Picks the worker backend for a swarm run: `--backend pi|vibe` (anywhere in argv) or HARNESS_BACKEND. */
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WorkerFactory, WorkerTool } from "../core/worker-port.ts";
import { fromPiTool } from "../adapters/tools/worker-tools.ts";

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

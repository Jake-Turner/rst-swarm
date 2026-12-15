/**
 * Runs collectProcessHealth on a worker thread. The worktree scan shells out to git synchronously
 * (tens of seconds across ~270 worktrees); on the main thread that froze the MCP server and the UI
 * for the whole scan. The report is plain JSON, so it crosses the thread boundary as is.
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { ProcessHealthReport } from "../../core/process-health.ts";
import { collectProcessHealth, type WorktreeRoot } from "./process-health.ts";

export interface HealthWorkerInput {
	runsDir: string;
	/** Defaults to the hosts' repos (defaultWorktreeRoots). */
	worktreeRoots?: WorktreeRoot[];
}

export function collectProcessHealthOffThread(input: HealthWorkerInput): Promise<ProcessHealthReport> {
	return new Promise((ok, fail) => {
		const worker = new Worker(new URL(import.meta.url), { workerData: { healthWorker: input } });
		worker.once("message", (report: ProcessHealthReport) => ok(report));
		worker.once("error", fail);
		worker.once("exit", (code) => {
			if (code !== 0) fail(new Error("health worker exited with code " + code));
		});
	});
}

const job = (workerData as { healthWorker?: HealthWorkerInput } | null)?.healthWorker;
if (!isMainThread && job) {
	collectProcessHealth(job).then(
		(report) => parentPort?.postMessage(report),
		(e: Error) => {
			throw e;
		},
	);
}

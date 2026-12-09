/**
 * The core's view of an agent. The core (broker, pump, board, budget, trace) depends
 * on this port only; pi lives behind an adapter (src/adapters/pi).
 */
export interface AgentUsage {
	inputTokens: number;
	outputTokens: number;
	costUsd: number;
}

export interface AgentPort {
	readonly name: string;
	/** True while a run is in flight. */
	isBusy(): boolean;
	/**
	 * Hand the agent text. Idle: starts a run and resolves when it ends ("ran").
	 * Busy: queues it for after the current run ("queued"). Never silently drops.
	 */
	wake(text: string): Promise<"ran" | "queued">;
	/** Stop the current run. Queued input is discarded first, so nothing stale runs later. */
	stop(): Promise<{ discarded: string[] }>;
	/** Called each time the agent finishes a run and is idle. Returns an unsubscribe. */
	onSettled(listener: (info: { aborted: boolean }) => void): () => void;
	usage(): AgentUsage;
	dispose(): void;
}

export interface CloseableAgentPort extends AgentPort {
	/** Flush session records (e.g. the RST summary.json) and release resources. Await before reading them. */
	close(): Promise<void>;
}

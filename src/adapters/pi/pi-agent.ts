/**
 * pi adapter for AgentPort. Encodes the pi semantics pinned by Layer A:
 *  - R1: idle steer/followUp does not start a run, so an idle wake uses prompt().
 *  - R3: abort() keeps the queue, so stop() clears it first.
 *  - R4: prompt() throws during manual compaction, so wake() retries.
 */
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { AgentPort, AgentUsage } from "../../core/agent-port.ts";
import { closeSession, closeSessionSoon } from "./session-lifecycle.ts";

const COMPACTION_REFUSAL = /compaction|branch summar/i;

export interface PiAgentOptions {
	retryEveryMs?: number;
	retryTimeoutMs?: number;
	onRetry?: (attempt: number, error: Error) => void;
	onDispose?: () => void;
}

export class PiAgent implements AgentPort {
	readonly name: string;
	readonly session: AgentSession;
	private readonly opts: PiAgentOptions;

	constructor(name: string, session: AgentSession, opts: PiAgentOptions = {}) {
		this.name = name;
		this.session = session;
		this.opts = opts;
	}

	isBusy(): boolean {
		return this.session.isStreaming || this.session.isCompacting;
	}

	async wake(text: string): Promise<"ran" | "queued"> {
		const retryEveryMs = this.opts.retryEveryMs ?? 25;
		const deadline = Date.now() + (this.opts.retryTimeoutMs ?? 30_000);
		for (let attempt = 1; ; attempt++) {
			if (this.session.isStreaming) {
				await this.session.followUp(text);
				return "queued";
			}
			try {
				await this.session.prompt(text);
				return "ran";
			} catch (error) {
				const err = error as Error;
				if (!COMPACTION_REFUSAL.test(err.message) || Date.now() > deadline) throw err;
				this.opts.onRetry?.(attempt, err);
				await new Promise((r) => setTimeout(r, retryEveryMs));
			}
		}
	}

	async stop(): Promise<{ discarded: string[] }> {
		const { steering, followUp } = this.session.clearQueue();
		await this.session.abort();
		return { discarded: [...steering, ...followUp] };
	}

	onSettled(listener: (info: { aborted: boolean }) => void): () => void {
		return this.session.subscribe((e) => {
			if (e.type === "agent_settled") listener({ aborted: e.aborted });
		});
	}

	usage(): AgentUsage {
		const s = this.session.getSessionStats();
		return {
			inputTokens: s.tokens.input,
			outputTokens: s.tokens.output,
			costUsd: s.cost,
		};
	}

	/** Emit session_shutdown, then dispose. Await this when an extension must write its summary. */
	async close(): Promise<void> {
		await closeSession(this.session);
		this.opts.onDispose?.();
	}

	dispose(): void {
		closeSessionSoon(this.session);
		this.opts.onDispose?.();
	}
}

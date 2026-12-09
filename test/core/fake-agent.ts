/** In-memory AgentPort for core tests. Must pass the AgentPort contract. */
import type { AgentPort, AgentUsage } from "../../src/core/agent-port.ts";

export class FakeAgent implements AgentPort {
	readonly seen: string[] = [];
	private busy = false;
	private queue: string[] = [];
	private listeners = new Set<(i: { aborted: boolean }) => void>();
	private hold?: { gate: Promise<void>; entered: () => void };
	private abortRun?: () => void;
	private running?: Promise<void>;
	protected tokens = 0;

	readonly name: string;

	constructor(name: string) {
		this.name = name;
	}

	holdNextRun() {
		let release!: () => void;
		let entered!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const started = new Promise<void>((r) => (entered = r));
		this.hold = { gate, entered };
		return { started, release };
	}

	isBusy() {
		return this.busy;
	}

	async wake(text: string): Promise<"ran" | "queued"> {
		if (this.busy) {
			this.queue.push(text);
			return "queued";
		}
		this.running = this.run([text]);
		await this.running;
		return "ran";
	}

	private async run(inputs: string[]) {
		this.busy = true;
		let aborted = false;
		this.seen.push(...inputs);
		this.tokens += inputs.join(" ").length;
		const hold = this.hold;
		this.hold = undefined;
		if (hold) {
			hold.entered();
			await Promise.race([hold.gate, new Promise<void>((r) => (this.abortRun = () => ((aborted = true), r())))]);
		}
		while (!aborted && this.queue.length) {
			const next = this.queue.splice(0);
			this.seen.push(...next);
			this.tokens += next.join(" ").length;
		}
		this.busy = false;
		for (const l of this.listeners) l({ aborted });
	}

	async stop() {
		const discarded = this.queue.splice(0);
		this.abortRun?.();
		// The contract: stop() resolves only once the run has settled (idle, listeners notified).
		await this.running;
		return { discarded };
	}

	onSettled(listener: (i: { aborted: boolean }) => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	usage(): AgentUsage {
		return { inputTokens: this.tokens, outputTokens: 0, costUsd: 0 };
	}

	dispose() {
		this.listeners.clear();
	}
}

/** Agent Client Protocol client: newline-delimited JSON-RPC 2.0 over a child process's stdio. */
import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

// biome-ignore lint/suspicious/noExplicitAny: JSON-RPC payloads are untyped at this boundary.
export type Params = Record<string, any>;
export interface AcpHandler {
	notify(method: string, params: Params): void;
	/** Answer an agent->client request; throwing sends a JSON-RPC error. */
	request(method: string, params: Params): Promise<unknown>;
}

export class AcpClient {
	private nextId = 1;
	private readonly pending = new Map<number, { ok: (r: Params) => void; fail: (e: Error) => void }>();
	private readonly child: ChildProcess;
	private readonly handler: AcpHandler;

	constructor(child: ChildProcess, handler: AcpHandler) {
		this.child = child;
		this.handler = handler;
		child.stdin!.on("error", () => {});
		createInterface({ input: child.stdout! }).on("line", (line) => void this.receive(line));
		child.on("exit", (code) => {
			for (const p of this.pending.values()) p.fail(new Error(`vibe-acp exited (${code})`));
			this.pending.clear();
		});
	}

	request(method: string, params: Params): Promise<Params> {
		const id = this.nextId++;
		return new Promise((ok, fail) => {
			this.pending.set(id, { ok, fail });
			this.send({ id, method, params });
		});
	}

	notify(method: string, params: Params): void {
		this.send({ method, params });
	}

	private send(m: object) {
		this.child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
	}

	private async receive(line: string) {
		let m: Params;
		try {
			m = JSON.parse(line);
		} catch {
			return;
		}
		if (m.method === undefined) {
			const p = this.pending.get(m.id);
			this.pending.delete(m.id);
			return m.error ? p?.fail(new Error(m.error.message)) : p?.ok(m.result ?? {});
		}
		if (m.id === undefined) return this.handler.notify(m.method, m.params ?? {});
		try {
			this.send({
				id: m.id,
				result: await this.handler.request(m.method, m.params ?? {}),
			});
		} catch (e) {
			this.send({
				id: m.id,
				error: { code: -32601, message: (e as Error).message },
			});
		}
	}
}

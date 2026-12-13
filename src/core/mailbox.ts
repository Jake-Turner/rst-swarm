/** Pull mailbox (s3 protocol, P2): unread counts are pushed, contents are pulled. */
import type { TraceSink } from "./trace.ts";

export interface Message {
	id: number;
	from: string;
	to: string;
	text: string;
	re?: number;
	at: number;
}

export class Mailbox {
	private readonly inbox = new Map<string, Message[]>();
	private nextId = 1;
	private readonly listeners = new Set<(to: string) => void>();
	private readonly names: string[];
	private readonly trace: TraceSink;
	/** Clock for message timestamps; a test passes a fake so a message's `at` is not real time. */
	private readonly now: () => number;

	constructor(names: string[], trace: TraceSink, now: () => number = () => Date.now()) {
		this.names = names;
		this.trace = trace;
		this.now = now;
		for (const n of names) this.inbox.set(n, []);
	}

	/** Called with the recipient name whenever mail arrives. */
	onDelivered(listener: (to: string) => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	send(from: string, to: string, text: string, re?: number): Message[] {
		const targets = to === "all" ? this.names.filter((n) => n !== from) : [to];
		for (const t of targets)
			if (!this.inbox.has(t)) throw new Error(`unknown recipient "${t}". Known: ${this.names.join(", ")}, all`);
		const sent = targets.map((t) => {
			const m: Message = {
				id: this.nextId++,
				from,
				to: t,
				text,
				re,
				at: this.now(),
			};
			this.inbox.get(t)!.push(m);
			this.trace.write({ kind: "message", id: m.id, from, to: t, re, text });
			return m;
		});
		for (const m of sent) for (const l of this.listeners) l(m.to);
		return sent;
	}

	unread(name: string): number {
		return this.inbox.get(name)?.length ?? 0;
	}

	read(name: string, max = 16): Message[] {
		const box = this.inbox.get(name) ?? [];
		const taken = box.splice(0, max);
		this.trace.write({
			kind: "read",
			by: name,
			ids: taken.map((m) => m.id),
			left: box.length,
		});
		return taken;
	}

	totalUnread(): number {
		let n = 0;
		for (const box of this.inbox.values()) n += box.length;
		return n;
	}
}

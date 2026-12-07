/** Append-only event log (P5). Adapters: JSONL file, in-memory. */
export interface TraceEvent {
	t: number;
	kind: string;
	[key: string]: unknown;
}
export interface TraceSink {
	write(event: Omit<TraceEvent, "t">): void;
}
export class MemoryTrace implements TraceSink {
	readonly events: TraceEvent[] = [];
	write(event: Omit<TraceEvent, "t">) {
		this.events.push({ t: Date.now(), ...event } as TraceEvent);
	}
}

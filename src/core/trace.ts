/** Append-only event log (P5). Adapters: JSONL file, in-memory. */
export interface TraceEvent {
	t: number;
	kind: string;
	[key: string]: unknown;
}
export interface TraceSink {
	write(event: Omit<TraceEvent, "t">): void;
}

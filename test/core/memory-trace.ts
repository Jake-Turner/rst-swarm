/** In-memory TraceSink for tests (design §3: trace sink is a file, or in-memory for tests). */
import type { TraceEvent, TraceSink } from "../../src/core/trace.ts";

export class MemoryTrace implements TraceSink {
	readonly events: TraceEvent[] = [];
	write(event: Omit<TraceEvent, "t">) {
		this.events.push({ t: Date.now(), ...event } as TraceEvent);
	}
}

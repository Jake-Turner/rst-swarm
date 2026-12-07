import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { TraceEvent, TraceSink } from "../../core/trace.ts";

export class JsonlTrace implements TraceSink {
	readonly path: string;
	constructor(path: string) {
		this.path = path;
		mkdirSync(dirname(path), { recursive: true });
	}
	write(event: Omit<TraceEvent, "t">) {
		appendFileSync(this.path, `${JSON.stringify({ t: Date.now(), ...event })}\n`);
	}
}

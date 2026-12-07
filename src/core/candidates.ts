/** Candidate tasks proposed by scouts and judged by a critic (scout swarm). */
import type { TraceSink } from "./trace.ts";

export interface Candidate {
	id: string;
	by: string;
	title: string;
	sources: string[];
	spec: string;
	acceptance: string;
	estLines: number;
	critiques: Array<{ by: string; keep: boolean; score: number; objections: string }>;
}

export class Candidates {
	private readonly items: Candidate[] = [];
	private readonly trace: TraceSink;
	constructor(trace: TraceSink) {
		this.trace = trace;
	}
	propose(c: Omit<Candidate, "id" | "critiques">): Candidate {
		const cand: Candidate = { ...c, id: `C${this.items.length + 1}`, critiques: [] };
		this.items.push(cand);
		this.trace.write({ kind: "candidate", ...cand });
		return cand;
	}
	critique(id: string, by: string, keep: boolean, score: number, objections: string) {
		const c = this.items.find((x) => x.id === id);
		if (!c) throw new Error(`no candidate ${id}`);
		c.critiques.push({ by, keep, score, objections });
		this.trace.write({ kind: "critique", id, by, keep, score, objections });
	}
	list() {
		return [...this.items];
	}
	ranked() {
		const s = (c: Candidate) => (c.critiques.at(-1)?.keep ? 10 : 0) + (c.critiques.at(-1)?.score ?? 0);
		return [...this.items].sort((a, b) => s(b) - s(a));
	}
}

/**
 * FindingStore over a runs/ directory. What was recorded is what the rst tester wrote to
 * runs/<run>/rst/<agent>/findings.md: it appends there only after its own checks pass, so a refused
 * or merely attempted rst_finding call never appears. Retractions are events in the run's own
 * append-only trace (P5), kind "finding_retracted".
 *
 * findings.md is vendor/rst's format; parsing it is this adapter's job and nobody else's.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type FindingRetraction, type FindingStore, findingId, type RecordedFinding } from "../../core/findings.ts";
import { JsonlTrace } from "./jsonl-trace.ts";

export const RETRACTION_EVENT = "finding_retracted";

/** A run id or agent name is one plain path segment: no separators, no dot-dot. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** vendor/rst/tester-tools.ts writes `- [<iso>] Problem: …\n  Example: …\n  Oracle: …\n`; a field may run on over lines. */
export function parseFindingsMd(text: string, agent: string): RecordedFinding[] {
	const out: RecordedFinding[] = [];
	let at = "";
	let fields: Record<string, string[]> | null = null;
	let current: "problem" | "example" | "oracle" | null = null;
	const flush = () => {
		if (fields === null) return;
		const draft = {
			problem: fields.problem.join("\n").trim(),
			example: fields.example.join("\n").trim(),
			oracle: fields.oracle.join("\n").trim(),
		};
		out.push({ id: findingId(draft), agent, at, ...draft });
	};
	for (const line of text.split("\n")) {
		const head = /^- \[([^\]]+)\] Problem: ?(.*)$/.exec(line);
		if (head) {
			flush();
			at = head[1] as string;
			fields = { problem: [head[2] as string], example: [], oracle: [] };
			current = "problem";
			continue;
		}
		if (fields === null) continue;
		const sub = /^ {2}(Example|Oracle): ?(.*)$/.exec(line);
		if (sub) {
			current = sub[1] === "Example" ? "example" : "oracle";
			fields[current].push(sub[2] as string);
			continue;
		}
		if (current !== null) fields[current].push(line);
	}
	flush();
	return out;
}

export class FsFindingStore implements FindingStore {
	private readonly runsDir: string;
	constructor(runsDir: string) {
		this.runsDir = runsDir;
	}

	private runDir(runId: string): string | undefined {
		if (!SEGMENT.test(runId)) return undefined;
		const dir = join(this.runsDir, runId);
		return existsSync(dir) ? dir : undefined;
	}

	recorded(runId: string): RecordedFinding[] {
		const dir = this.runDir(runId);
		const rst = dir && join(dir, "rst");
		if (!rst || !existsSync(rst)) return [];
		const all: RecordedFinding[] = [];
		for (const agent of readdirSync(rst).sort()) {
			const file = join(rst, agent, "findings.md");
			if (!SEGMENT.test(agent) || !statSync(join(rst, agent)).isDirectory() || !existsSync(file)) continue;
			all.push(...parseFindingsMd(readFileSync(file, "utf8"), agent));
		}
		return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
	}

	retractions(runId: string): FindingRetraction[] {
		const dir = this.runDir(runId);
		const trace = dir && join(dir, "trace.jsonl");
		if (!trace || !existsSync(trace)) return [];
		const out: FindingRetraction[] = [];
		for (const line of readFileSync(trace, "utf8").split("\n")) {
			if (!line.includes(RETRACTION_EVENT)) continue;
			try {
				const row = JSON.parse(line) as Record<string, unknown>;
				if (row.kind !== RETRACTION_EVENT) continue;
				out.push({ findingId: String(row.findingId), reason: String(row.reason), by: String(row.by) });
			} catch {
				// a torn line is not a retraction
			}
		}
		return out;
	}

	appendRetraction(runId: string, retraction: FindingRetraction): void {
		const dir = this.runDir(runId);
		if (!dir) throw new Error(`no run ${runId}`);
		new JsonlTrace(join(dir, "trace.jsonl")).write({ kind: RETRACTION_EVENT, ...retraction });
	}
}

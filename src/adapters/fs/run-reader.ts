/**
 * Reads one finished run directory into RunFacts (design §5). The shapes are the ones
 * src/swarms/build.ts writes: outcome.json (writeOutcome) and trace.jsonl (JsonlTrace).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Backend } from "../../core/worker-port.ts";
import type { RunFacts } from "../../core/metrics.ts";

interface Outcome {
	costUsd?: number;
	durationMs?: number;
	reason?: string;
	mode?: string;
	/** The worker backend, recorded since the CLI names it; older runs wrote "vibe-acp". */
	backend?: string;
	/** bestof only: the task id whose gate passed first, or null. */
	winner?: string | null;
	summary?: {
		spec?: string;
		build?: { status?: string; attempts?: number };
		explore?: { status?: string; findings?: unknown[] };
	}[];
}

/** Old outcome.json files name the vibe adapter "vibe-acp"; map it to the CLI's "vibe". */
export function outcomeBackend(raw: string | undefined): Backend {
	return raw === "vibe" || raw === "vibe-acp" ? "vibe" : "pi";
}

function traceEvents(path: string): Record<string, unknown>[] {
	const events: Record<string, unknown>[] = [];
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return events;
	}
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			events.push(JSON.parse(line) as Record<string, unknown>);
		} catch {
			// torn tail: the run died mid-write
		}
	}
	return events;
}

export function readRunFacts(runDir: string, condition: string): RunFacts {
	const outcome = JSON.parse(readFileSync(join(runDir, "outcome.json"), "utf8")) as Outcome;
	const summary = outcome.summary ?? [];
	const tasks: RunFacts["tasks"] = [];
	if (outcome.mode === "bestof") {
		// Best-of-N: one task, attempted N times. It succeeds if any attempt passed the gate,
		// and its cost is the whole run's.
		tasks.push({
			id: summary[0]?.spec ?? "?",
			kind: "build",
			status: outcome.winner != null ? "verified" : "failed",
			attempts: summary.length,
		});
	} else {
		for (const s of summary) {
			const id = s.spec ?? "?";
			if (s.build)
				tasks.push({
					id,
					kind: "build",
					status: s.build.status ?? "open",
					attempts: s.build.attempts ?? 0,
				});
			if (s.explore)
				tasks.push({
					id,
					kind: "explore",
					status: s.explore.status ?? "open",
					attempts: s.explore.findings?.length ?? 0,
				});
		}
	}
	const events = traceEvents(join(runDir, "trace.jsonl"));
	const kindOf = (e: Record<string, unknown>) => String(e.kind);
	const messages = events.filter((e) => kindOf(e) === "message").length;
	const reports = events.filter((e) => kindOf(e) === "report").length;
	const refusedClaims = events.filter((e) => {
		if (kindOf(e) !== "tool_result" || e.tool !== "claim") return false;
		const out = String(e.out ?? "");
		return out.startsWith("ERROR") || out.includes("refused");
	}).length;
	const verifiedTasks = tasks.filter((t) => t.status === "verified").length;
	return {
		condition,
		runDir,
		backend: outcomeBackend(outcome.backend),
		costUsd: outcome.costUsd ?? 0,
		durationMs: outcome.durationMs ?? 0,
		reason: outcome.reason ?? "unknown",
		tasks,
		messages,
		reports,
		rejectedReports: Math.max(0, reports - verifiedTasks),
		refusedClaims,
	};
}

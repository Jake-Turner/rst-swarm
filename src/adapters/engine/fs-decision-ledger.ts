/**
 * Review decisions on disk: the project's engine decisions file and the harness's runs/decisions.jsonl.
 *
 * The UI has written runs/decisions.jsonl since the review queue existed; the engine (TTech:
 * engine/decisions.jsonl) reads verdicts from its own file. Writing both means whichever reader looks
 * sees the judgement, and reading both means an item judged in either is not offered again. Appends
 * heal a torn tail first, exactly like the engine inbox: a killed writer must not swallow the next row.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DecisionLedger } from "../../core/decision-ledger-port.ts";
import type { Decision } from "../../core/review-queue.ts";

/** Every readable row of one JSONL file; a missing file reads as nothing and a torn line is skipped. */
function readRows(file: string): Decision[] {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	const rows: Decision[] = [];
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		let row: unknown;
		try {
			row = JSON.parse(line);
		} catch {
			continue; // a torn trailing line (or any damage) is skipped, never guessed
		}
		if (!row || typeof row !== "object" || Array.isArray(row)) continue;
		const { ts, runId, verdict } = row as { ts?: unknown; runId?: unknown; verdict?: unknown };
		if (typeof runId !== "string" || runId === "") continue;
		if (verdict !== "accepted" && verdict !== "rejected") continue;
		rows.push(row as Decision & { ts: string });
		// Legacy rows without a timestamp still match their run; the queue only reads ts when decided.
		if (typeof ts !== "string") (rows[rows.length - 1] as { ts: string }).ts = "";
	}
	return rows;
}

/** True when the file exists and its last byte is not a newline: a writer was killed mid-row. */
function hasTornTail(file: string): boolean {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return false;
	}
	return text !== "" && !text.endsWith("\n");
}

/** Append one row to one file, closing a torn tail first so the new row keeps its own line. */
function appendRow(file: string, row: Decision): void {
	mkdirSync(dirname(file), { recursive: true });
	if (hasTornTail(file)) appendFileSync(file, "\n", { flag: "a" });
	appendFileSync(file, JSON.stringify(row) + "\n", { flag: "a" });
}

/**
 * The decision ledgers at their files. `engineFile` is the project's engine decisions file when one
 * is configured; without it the runs ledger is the only one, which is the legacy behaviour.
 */
export function fsDecisionLedger(runsFile: string, engineFile?: string): DecisionLedger {
	const files = engineFile ? [engineFile, runsFile] : [runsFile];
	return {
		read: () => files.flatMap(readRows),
		append: (decision: Decision) => {
			for (const file of files) appendRow(file, decision);
		},
	};
}

/** The project's engine decisions file, when one is configured: ENGINE_DECISIONS_FILE wins. */
export function configuredEngineDecisionsFile(
	env: Record<string, string | undefined> = process.env,
): string | undefined {
	const file = env.ENGINE_DECISIONS_FILE?.trim();
	return file ? file : undefined;
}

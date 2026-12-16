/**
 * Review decisions as one port (the Command Center writes them via POST /api/decision).
 *
 * A decision is append-only, so the store is two ledgers that must be read as one: the project's
 * engine decisions file when one is configured, and the harness's own runs/decisions.jsonl. An item
 * judged in either is judged, which is what keeps it off the review queue; a write goes to both, so
 * neither reader loses the verdict. Reading drops blank and torn lines (a killed writer) and never
 * rewrites what is there.
 */
import type { Decision } from "./review-queue.ts";

export interface DecisionLedger {
	/** Every readable row of both ledgers, in file order: must not be pending-filtered. */
	read(): Decision[];
	/** One row, appended to every ledger. Never a rewrite. */
	append(decision: Decision): void;
}

/** What both ledgers hold for a run and spec: the last row wins, as the queue reads them. */
export function mergeDecisions(...ledgers: readonly Decision[][]): Decision[] {
	return ledgers.flat();
}

/**
 * The engine's inbox, as one port (plan: portfolio control surface, Task 6).
 *
 * The engine's inbox.jsonl is append-only: every row says `status:"open"`, and the real state lives in
 * queue-state.json. Reading is never lossy (a torn trailing line is skipped); writing appends exactly
 * one approved row and never rewrites what is already there.
 */
import type { InboxRow } from "./work-ledger.ts";

/**
 * A row this harness queued: open (the engine owns the rest of its life), stamped with who approved it,
 * when, and why (the ranking it was approved from).
 */
export interface QueuedRow extends InboxRow {
	status: "open";
	source: "pace-wave";
	approvedBy: string;
	approvedAt: string;
	planRef: "next_moves";
}

export interface EngineInbox {
	/** Every readable row, oldest first. A missing file reads as nothing and a torn line is skipped. */
	read(): InboxRow[];
	/** One row, appended. Never a rewrite. */
	append(row: QueuedRow): void;
}

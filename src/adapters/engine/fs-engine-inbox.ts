/**
 * The engine's inbox on disk: one JSONL file, append-only (plan: portfolio control surface, Task 6).
 *
 * Reading skips blank and torn lines, so a writer caught mid-line never fails a read; a missing file
 * reads as nothing. Writing heals a torn tail first (a newline when the file does not end in one, so the
 * next row starts on a line of its own) and then appends one `JSON.stringify(row) + "\n"` with the "a"
 * flag: the file is never rewritten, so a row is never lost to a concurrent append.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { EngineInbox, QueuedRow } from "../../core/engine-inbox-port.ts";
import type { InboxRow } from "../../core/work-ledger.ts";

/** The engine's inbox file: `ENGINE_INBOX_FILE`, else `ENGINE_DIR`/inbox.jsonl, else the default engine dir. */
export function defaultEngineInboxFile(env: Record<string, string | undefined> = process.env): string {
	if (env.ENGINE_INBOX_FILE) return env.ENGINE_INBOX_FILE;
	return join(env.ENGINE_DIR ?? join(homedir(), "dev", "TTech-project", "engine"), "inbox.jsonl");
}

function readRows(file: string): InboxRow[] {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	const rows: InboxRow[] = [];
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		let row: unknown;
		try {
			row = JSON.parse(line);
		} catch {
			continue; // a torn trailing line (or any damage) is skipped, never guessed
		}
		if (!row || typeof row !== "object" || Array.isArray(row)) continue;
		const id = (row as { id?: unknown }).id;
		if (typeof id !== "string" || id === "") continue;
		rows.push(row as InboxRow);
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

/** The engine's inbox as the port sees it. */
export function fsEngineInbox(file: string): EngineInbox {
	return {
		read: () => readRows(file),
		append: (row: QueuedRow) => {
			mkdirSync(dirname(file), { recursive: true });
			// Close a torn line first: without the newline the next row would join it and be lost with it.
			if (hasTornTail(file)) appendFileSync(file, "\n", { flag: "a" });
			appendFileSync(file, JSON.stringify(row) + "\n", { flag: "a" });
		},
	};
}

/** The engine's inbox from the environment, as the MCP server and the Cockpit use it. */
export function defaultEngineInbox(env: Record<string, string | undefined> = process.env): EngineInbox {
	return fsEngineInbox(defaultEngineInboxFile(env));
}

/** True when the inbox file exists, so a caller can say who it is not going to write for. */
export function engineInboxExists(file: string): boolean {
	return existsSync(file);
}

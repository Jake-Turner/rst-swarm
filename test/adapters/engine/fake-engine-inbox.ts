/** The in-memory EngineInbox the contract runs against beside the file adapter. */
import type { EngineInbox, QueuedRow } from "../../../src/core/engine-inbox-port.ts";
import type { InboxRow } from "../../../src/core/work-ledger.ts";

/** A port over one array of rows. Appends only: it never rewrites, so a released row stays on record. */
export class FakeEngineInbox implements EngineInbox {
	rows: InboxRow[];

	constructor(rows: InboxRow[] = []) {
		this.rows = [...rows];
	}

	read(): InboxRow[] {
		// A row with no id is a line that was never finished: skipped, exactly as the file adapter skips it.
		return this.rows.filter((row) => typeof row.id === "string" && row.id !== "").map((row) => ({ ...row }));
	}

	append(row: QueuedRow): void {
		this.rows.push({ ...row });
	}
}

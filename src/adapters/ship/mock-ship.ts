/**
 * In-memory deterministic `ShipPort` adapter for zero-cost unit and integration tests.
 */
import {
	type ShipPort,
	type ShipRequest,
	type ShipState,
	type ShipStatus,
	type ShipTicket,
	validateShipRequest,
} from "../../core/ship-port.ts";

export class MockShipAdapter implements ShipPort {
	readonly adapter = "mock-ship";
	private seq = 0;
	private readonly tickets = new Map<string, ShipStatus>();
	readonly submitted: ShipRequest[] = [];

	async submit(req: ShipRequest): Promise<ShipTicket> {
		const errs = validateShipRequest(req);
		if (errs.length > 0) throw new Error(`Invalid ship request: ${errs.join("; ")}`);
		this.seq += 1;
		const id = `SHIP-${String(this.seq).padStart(4, "0")}`;
		const now = req.approval.at;
		this.submitted.push(req);
		this.tickets.set(id, {
			id,
			project: req.project,
			branch: req.branch,
			sha: req.sha,
			state: "queued",
			summary: req.summary,
			updatedAt: now,
		});
		return {
			id,
			project: req.project,
			branch: req.branch,
			sha: req.sha,
			state: "queued",
			submittedAt: now,
		};
	}

	/** Test helper to transition a ticket's state (e.g. verified, rejected with detail). */
	setState(ticketId: string, state: ShipState, extra: Partial<ShipStatus> = {}): void {
		const cur = this.tickets.get(ticketId);
		if (!cur) throw new Error(`Unknown mock ship ticket: ${ticketId}`);
		this.tickets.set(ticketId, { ...cur, ...extra, state });
	}

	async status(ticketId: string): Promise<ShipStatus> {
		const cur = this.tickets.get(ticketId);
		if (!cur) {
			return { id: ticketId, branch: "", state: "unknown", detail: "Ticket not found" };
		}
		return { ...cur };
	}

	async list(): Promise<ShipStatus[]> {
		return [...this.tickets.values()].map((t) => ({ ...t }));
	}
}

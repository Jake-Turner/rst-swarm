/**
 * TTech-project ADR 0032 ship orchestrator adapter (`node scripts/ship.mjs`).
 * Enforces explicit founder SHA approval via `validateShipRequest` before invoking `ship.mjs`.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	parseShipListOutput,
	parseShipStatusOutput,
	type ShipPort,
	type ShipRequest,
	type ShipStatus,
	type ShipTicket,
	validateShipRequest,
} from "../../core/ship-port.ts";

const execFileAsync = promisify(execFile);

export interface TTechShipOptions {
	repoRoot: string;
	scriptRelPath?: string;
}

export class TTechShipAdapter implements ShipPort {
	readonly adapter = "ttech-ship";
	private readonly repoRoot: string;
	private readonly scriptRelPath: string;

	constructor(opts: TTechShipOptions) {
		this.repoRoot = opts.repoRoot;
		this.scriptRelPath = opts.scriptRelPath ?? "scripts/ship.mjs";
	}

	private async runShip(args: string[]): Promise<string> {
		const { stdout } = await execFileAsync("node", [this.scriptRelPath, ...args], {
			cwd: this.repoRoot,
			timeout: 30_000,
			maxBuffer: 4 * 1024 * 1024,
		});
		return stdout;
	}

	async submit(req: ShipRequest): Promise<ShipTicket> {
		const errs = validateShipRequest(req);
		if (errs.length > 0) throw new Error(`Invalid ship request: ${errs.join("; ")}`);
		const out = await this.runShip(["submit", req.branch, req.sha, "-m", req.summary]);
		const m = out.match(/(SHIP-\d+)/);
		const id = m?.[1] ?? `SHIP-UNKNOWN`;
		return {
			id,
			project: req.project,
			branch: req.branch,
			sha: req.sha,
			state: "queued",
			submittedAt: new Date().toISOString(),
			detail: out.trim(),
		};
	}

	async status(ticketId: string): Promise<ShipStatus> {
		const out = await this.runShip(["status", ticketId]);
		return parseShipStatusOutput(out, ticketId);
	}

	async list(): Promise<ShipStatus[]> {
		const out = await this.runShip(["list"]);
		return parseShipListOutput(out);
	}
}

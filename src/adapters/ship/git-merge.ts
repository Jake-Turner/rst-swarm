/**
 * Local fast-forward git merge `ShipPort` adapter for self-hosted repos (e.g. `harness`, `jobfind`).
 * Merges an explicitly approved `(branch, sha)` into `targetBranch` (default `"main"`) using
 * `--ff-only`, verifies the tip matches the approved SHA, and never pushes unless `pushRemote` is
 * explicitly configured.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	type ShipPort,
	type ShipRequest,
	type ShipStatus,
	type ShipTicket,
	validateShipRequest,
} from "../../core/ship-port.ts";

const execFileAsync = promisify(execFile);

export interface GitMergeShipOptions {
	repoRoot: string;
	targetBranch?: string;
	pushRemote?: string;
}

export class GitMergeShipAdapter implements ShipPort {
	readonly adapter = "git-merge";
	private readonly repoRoot: string;
	private readonly targetBranch: string;
	private readonly pushRemote?: string;
	private readonly history = new Map<string, ShipStatus>();

	constructor(opts: GitMergeShipOptions) {
		this.repoRoot = opts.repoRoot;
		this.targetBranch = opts.targetBranch ?? "main";
		this.pushRemote = opts.pushRemote;
	}

	private async git(args: string[]): Promise<string> {
		const { stdout } = await execFileAsync("git", args, {
			cwd: this.repoRoot,
			timeout: 30_000,
			maxBuffer: 2 * 1024 * 1024,
		});
		return stdout.trim();
	}

	async submit(req: ShipRequest): Promise<ShipTicket> {
		const errs = validateShipRequest(req);
		if (errs.length > 0) throw new Error(`Invalid ship request: ${errs.join("; ")}`);

		const id = `GIT-${req.sha.slice(0, 8)}`;
		const resolved = await this.git(["rev-parse", req.branch]);
		if (!resolved.toLowerCase().startsWith(req.sha.toLowerCase())) {
			throw new Error(`Branch ${req.branch} is at ${resolved}, expected approved SHA ${req.sha}`);
		}
		const currentBranch = await this.git(["rev-parse", "--abbrev-ref", "HEAD"]);
		if (currentBranch !== this.targetBranch) {
			throw new Error(`Expected repo to be on ${this.targetBranch}, found ${currentBranch}`);
		}
		try {
			await this.git(["merge", "--ff-only", resolved]);
			if (this.pushRemote) {
				await this.git(["push", this.pushRemote, this.targetBranch]);
			}
			const now = new Date().toISOString();
			const status: ShipStatus = {
				id,
				project: req.project,
				branch: req.branch,
				sha: resolved,
				state: "verified",
				summary: req.summary,
				detail: `Fast-forwarded ${this.targetBranch} to ${resolved.slice(0, 12)}`,
				updatedAt: now,
			};
			this.history.set(id, status);
			return {
				id,
				project: req.project,
				branch: req.branch,
				sha: resolved,
				state: "verified",
				submittedAt: now,
				detail: status.detail,
			};
		} catch (e) {
			const now = new Date().toISOString();
			const msg = e instanceof Error ? e.message : String(e);
			const status: ShipStatus = {
				id,
				project: req.project,
				branch: req.branch,
				sha: resolved,
				state: "rejected",
				summary: req.summary,
				detail: `Merge conflict / non-FF: ${msg}`,
				updatedAt: now,
			};
			this.history.set(id, status);
			return {
				id,
				project: req.project,
				branch: req.branch,
				sha: resolved,
				state: "rejected",
				submittedAt: now,
				detail: status.detail,
			};
		}
	}

	async status(ticketId: string): Promise<ShipStatus> {
		return this.history.get(ticketId) ?? { id: ticketId, branch: "", state: "unknown" };
	}

	async list(): Promise<ShipStatus[]> {
		return [...this.history.values()];
	}
}

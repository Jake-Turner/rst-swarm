/**
 * Shared runtime pool (Resource-Aware Swarm Orchestrator, slice 3). Pure: time comes from the
 * Clock port, so expiry is testable.
 *
 * Five workers each running `npm run dev` and `dynamodb-local` fill the machine with copies of
 * the same servers. The pool keeps one preview server and one DynamoDB Local configuration alive
 * for the whole swarm: the first holder of a SHA gets a lease and every later holder asking for
 * that SHA is handed the same URL. Each holder still gets its own `tablePrefix`, so two testers
 * writing tables on the shared DynamoDB Local do not collide.
 */
import type { Clock } from "./clock.ts";
import { sanitizeSha } from "./result-cache.ts";
import type { TraceSink } from "./trace.ts";

export interface RuntimeLease {
	id: string;
	/** Git SHA whose preview the lease serves. */
	sha: string;
	/** Base URL of the shared preview server; every holder of a SHA gets the same one. */
	url: string;
	/** Tables this holder owns on the shared DynamoDB Local. */
	tablePrefix: string;
	holder: string;
	acquiredAtMs: number;
	expiresAtMs: number;
}

export interface RuntimePoolOptions {
	clock: Clock;
	/** Port the shared preview listens on. A port, not a URL: the pool owns the address shape. */
	previewPort?: number;
	/** Stable namespaced prefix for table names; defaults to `swarm_`. */
	tablePrefixBase?: string;
	trace?: TraceSink;
}

export const DEFAULT_PREVIEW_PORT = 5173;

/**
 * The canonical SHA a lease is keyed by. A SHA can arrive from a worker's message and becomes a URL
 * path segment, so it is validated through the cache's own rules and refused when it is not a SHA.
 */
function leaseSha(sha: string): string {
	const normalised = sanitizeSha(sha);
	if (normalised === null) throw new Error(`invalid git SHA: ${JSON.stringify(sha)}`);
	return normalised;
}

/** `leaseSha` for a read-only lookup: an invalid SHA names no lease, so it matches nothing. */
function findSha(sha: string): string {
	return sanitizeSha(sha) ?? "";
}

export class RuntimePool {
	private readonly clock: Clock;
	private readonly previewPort: number;
	private readonly tablePrefixBase: string;
	private readonly trace?: TraceSink;
	private readonly leases = new Map<string, RuntimeLease>();
	private nextId = 0;

	constructor(opts: RuntimePoolOptions) {
		this.clock = opts.clock;
		this.previewPort = opts.previewPort ?? DEFAULT_PREVIEW_PORT;
		this.tablePrefixBase = opts.tablePrefixBase ?? "swarm";
		this.trace = opts.trace;
	}

	/** The shared preview URL for a SHA. One server per SHA, so the address is the SHA itself. */
	urlFor(sha: string): string {
		return `http://localhost:${this.previewPort}/preview/${leaseSha(sha)}`;
	}

	/** The tables a holder owns. Per holder, so siblings on one DynamoDB Local do not collide. */
	tablePrefixFor(holder: string): string {
		return this.slug(`${this.tablePrefixBase}_${holder}`);
	}

	/**
	 * Take a lease on the SHA's shared runtime. The same holder re-acquiring refreshes its TTL on
	 * the lease it already has; a second holder is added to the same URL. Expired leases are swept
	 * first, so a dead holder's slot is reusable without a special case.
	 */
	acquire(sha: string, holder: string, ttlMs: number): RuntimeLease {
		const valid = leaseSha(sha);
		if (!Number.isFinite(ttlMs) || ttlMs <= 0)
			throw new Error(`runtime lease needs a positive ttlMs, got ${JSON.stringify(ttlMs)}`);
		this.sweepExpired();
		const expiresAtMs = this.clock.now() + ttlMs;
		const existing = this.leaseFor(valid, holder);
		if (existing) {
			existing.expiresAtMs = expiresAtMs;
			this.trace?.write({ kind: "runtime_lease_refreshed", sha: valid, holder, leaseId: existing.id, ttlMs });
			return { ...existing };
		}
		const lease: RuntimeLease = {
			id: `runtime-${++this.nextId}`,
			sha: valid,
			url: this.urlFor(valid),
			tablePrefix: this.tablePrefixFor(holder),
			holder,
			acquiredAtMs: this.clock.now(),
			expiresAtMs,
		};
		this.leases.set(lease.id, lease);
		this.trace?.write({ kind: "runtime_lease_acquired", sha: valid, holder, leaseId: lease.id, ttlMs });
		return { ...lease };
	}

	/** Drop every live lease `holder` owns. Returns how many were released. */
	release(holder: string): number {
		let released = 0;
		for (const lease of [...this.leases.values()]) {
			if (lease.holder !== holder) continue;
			this.leases.delete(lease.id);
			this.trace?.write({ kind: "runtime_lease_released", sha: lease.sha, holder, leaseId: lease.id });
			released++;
		}
		return released;
	}

	/** Leases live on `sha`: after a sweep, so only unexpired holders are listed. */
	activeForSha(sha: string): RuntimeLease[] {
		const wanted = findSha(sha);
		this.sweepExpired();
		return [...this.leases.values()].filter((lease) => lease.sha === wanted).map((lease) => ({ ...lease }));
	}

	/** Drop leases past their deadline (now >= expiresAtMs), tracing each for the one log (P5). */
	sweepExpired(): RuntimeLease[] {
		const now = this.clock.now();
		const expired: RuntimeLease[] = [];
		for (const lease of [...this.leases.values()]) {
			if (now < lease.expiresAtMs) continue;
			this.leases.delete(lease.id);
			expired.push({ ...lease });
			this.trace?.write({ kind: "runtime_lease_expired", sha: lease.sha, holder: lease.holder, leaseId: lease.id });
		}
		return expired;
	}

	/** Every live lease, swept. */
	active(): RuntimeLease[] {
		this.sweepExpired();
		return [...this.leases.values()].map((lease) => ({ ...lease }));
	}

	private leaseFor(sha: string, holder: string): RuntimeLease | undefined {
		for (const lease of this.leases.values()) {
			if (lease.sha === sha && lease.holder === holder) return lease;
		}
		return undefined;
	}

	private slug(name: string): string {
		return (
			name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "_")
				.replace(/^_+|_+$/g, "") || "holder"
		);
	}
}

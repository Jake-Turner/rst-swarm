/**
 * Resource leases (design §3.5, Slice 2): the harness, not a prompt, decides who may use a scarce
 * resource (an expensive `full_suite`, a browser, a GPU) and for how long. A lease has a TTL, so a
 * dead agent's slot frees itself; an abort frees it at once; and a duplicate request for work whose
 * input SHA already has a cached result is redirected to that result instead of spending again.
 * Pure: time comes from the Clock port and events go to the TraceSink, so expiry is testable.
 */
import type { Clock } from "./clock.ts";
import type { TraceSink } from "./trace.ts";

export interface LeaseRequest {
	kind: string;
	holder: string;
	ttlMs: number;
	/** Hash of the input; with a cached result for it, the request is redirected, not granted. */
	sha?: string;
}

export type LeaseResult =
	| { ok: true; leaseId: string; expiresAt: number }
	| { ok: false; reason: "busy"; holders: string[]; hint: string }
	| { ok: false; reason: "cached"; hint: string }
	| { ok: false; reason: "ttl"; hint: string };

/** A lease lives strictly into the future: a TTL of zero would expire before the holder used it. */
const validTtl = (ttlMs: number) => Number.isFinite(ttlMs) && ttlMs > 0;

export interface LeaseView {
	leaseId: string;
	kind: string;
	holder: string;
	expiresAt: number;
	sha?: string;
}

export interface LeaseSnapshot {
	active: LeaseView[];
	/** `<kind>:<sha>` for every result the broker knows to be cached. */
	cached: string[];
}

export interface LeaseBrokerOptions {
	clock: Clock;
	/** Concurrent leases per kind. A kind that is not listed allows none. */
	slots: Record<string, number>;
	trace?: TraceSink;
	/** Where cached results live, for the hints. Defaults to `runs/shared`. */
	sharedDir?: string;
}

export class LeaseBroker {
	private readonly clock: Clock;
	private readonly slots: Record<string, number>;
	private readonly trace?: TraceSink;
	private readonly sharedDir: string;
	private readonly leases = new Map<string, LeaseView>();
	private readonly cached = new Set<string>();
	private nextId = 0;

	constructor(opts: LeaseBrokerOptions) {
		this.clock = opts.clock;
		this.slots = opts.slots;
		this.trace = opts.trace;
		this.sharedDir = opts.sharedDir ?? "runs/shared";
	}

	/** The path hints point at: the one cached result for `kind` on input `sha`. */
	resultPath(kind: string, sha?: string): string {
		return `${this.sharedDir}/${kind}/${sha ?? "<sha>"}.json`;
	}

	/**
	 * Ask for a slot. A TTL that is not a positive finite number is refused, so no lease is granted
	 * already expired; then expired leases are evicted, a cached SHA short-circuits, and the slot
	 * count decides. Refusals are traced and carry a hint the refused agent can act on.
	 */
	acquire(req: LeaseRequest): LeaseResult {
		if (!validTtl(req.ttlMs)) {
			this.trace?.write({
				kind: "lease_refused",
				resource: req.kind,
				holder: req.holder,
				reason: "ttl",
			});
			return {
				ok: false,
				reason: "ttl",
				hint: `${req.kind} lease needs a positive ttlMs, got ${JSON.stringify(req.ttlMs)}; ask again with the time the work needs`,
			};
		}
		this.evictExpired();
		if (req.sha !== undefined && this.cached.has(`${req.kind}:${req.sha}`)) {
			return {
				ok: false,
				reason: "cached",
				hint: `cached result for SHA ${req.sha} at ${this.resultPath(req.kind, req.sha)}`,
			};
		}
		const running = [...this.leases.values()].filter((lease) => lease.kind === req.kind);
		if (running.length >= (this.slots[req.kind] ?? 0)) {
			const holders = [...new Set(running.map((lease) => lease.holder))];
			const listed = holders.length ? `held by ${holders.join(", ")}` : "held by nobody yet";
			this.trace?.write({ kind: "lease_refused", resource: req.kind, holder: req.holder, reason: "busy" });
			return {
				ok: false,
				reason: "busy",
				holders,
				hint: `${req.kind} slot busy (${listed}); retry later or read ${this.resultPath(req.kind, req.sha)}`,
			};
		}
		const leaseId = `lease-${++this.nextId}`;
		const expiresAt = this.clock.now() + req.ttlMs;
		this.leases.set(leaseId, { leaseId, kind: req.kind, holder: req.holder, expiresAt, sha: req.sha });
		this.trace?.write({
			kind: "lease_granted",
			resource: req.kind,
			holder: req.holder,
			leaseId,
			ttlMs: req.ttlMs,
			sha: req.sha,
		});
		return { ok: true, leaseId, expiresAt };
	}

	/** Give a slot back early. False if the lease was already released or has expired. */
	release(leaseId: string): boolean {
		const lease = this.leases.get(leaseId);
		if (!lease || this.expired(lease)) {
			this.leases.delete(leaseId);
			return false;
		}
		this.leases.delete(leaseId);
		this.trace?.write({ kind: "lease_released", resource: lease.kind, holder: lease.holder, leaseId });
		return true;
	}

	/** Abort path: free every lease a dead or stopped agent holds. Returns how many were freed. */
	releaseHolder(holder: string): number {
		let freed = 0;
		for (const lease of [...this.leases.values()]) {
			if (lease.holder === holder && this.release(lease.leaseId)) freed++;
		}
		return freed;
	}

	/** Record that `kind` has a result for `sha`, so a duplicate request is redirected to it. */
	markCached(kind: string, sha: string): void {
		this.cached.add(`${kind}:${sha}`);
	}

	snapshot(): LeaseSnapshot {
		this.evictExpired();
		const active = [...this.leases.values()].map((lease) => ({ ...lease }));
		return { active, cached: [...this.cached] };
	}

	/** Expired at the deadline itself (now >= expiresAt), matching RuntimePool's sweep. */
	private expired(lease: LeaseView): boolean {
		return this.clock.now() >= lease.expiresAt;
	}

	private evictExpired(): void {
		for (const lease of [...this.leases.values()]) {
			if (this.expired(lease)) this.leases.delete(lease.leaseId);
		}
	}
}

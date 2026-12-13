import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clock } from "../../src/core/clock.ts";
import { LeaseBroker } from "../../src/core/lease-broker.ts";
import { MemoryTrace } from "./memory-trace.ts";

class FakeClock implements Clock {
	t = 1_000;
	now() {
		return this.t;
	}
	every() {
		return () => {};
	}
	advance(ms: number) {
		this.t += ms;
	}
}

const setup = (slots: Record<string, number> = { full_suite: 1, build: 2 }) => {
	const clock = new FakeClock();
	const trace = new MemoryTrace();
	const broker = new LeaseBroker({ clock, slots, trace });
	return { clock, trace, broker };
};

test("lease broker: one machine-wide full_suite slot refuses the second holder with an actionable hint", () => {
	const { broker, trace, clock } = setup();
	const first = broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs: 60_000, sha: "abc123" });
	assert.equal(first.ok, true);
	assert.equal(first.ok && first.expiresAt, clock.now() + 60_000);

	const second = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 60_000, sha: "def456" });
	assert.deepEqual(second, {
		ok: false,
		reason: "busy",
		holders: ["worker-1"],
		hint: "full_suite slot busy (held by worker-1); retry later or read runs/shared/full_suite/def456.json",
	});
	assert.equal(broker.snapshot().active.length, 1);
	assert.deepEqual(
		trace.events.map((e) => e.kind),
		["lease_granted", "lease_refused"],
	);

	// The slot frees when the holder releases, not before.
	const leaseId = first.ok ? first.leaseId : "";
	assert.equal(broker.release(leaseId), true);
	const third = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 60_000 });
	assert.equal(third.ok, true);
});

test("lease broker: per-kind slots are independent, and an unlisted kind allows none", () => {
	const { broker } = setup({ full_suite: 1, build: 2 });
	assert.equal(broker.acquire({ kind: "build", holder: "worker-1", ttlMs: 1_000 }).ok, true);
	assert.equal(broker.acquire({ kind: "build", holder: "worker-2", ttlMs: 1_000 }).ok, true);
	const third = broker.acquire({ kind: "build", holder: "worker-3", ttlMs: 1_000 });
	assert.deepEqual(third, {
		ok: false,
		reason: "busy",
		holders: ["worker-1", "worker-2"],
		hint: "build slot busy (held by worker-1, worker-2); retry later or read runs/shared/build/<sha>.json",
	});

	const gpu = broker.acquire({ kind: "gpu", holder: "worker-1", ttlMs: 1_000 });
	assert.equal(gpu.ok ? "granted" : gpu.reason, "busy");
});

test("lease broker: an expired TTL frees the slot of an agent that died without releasing", () => {
	const { broker, clock } = setup();
	assert.equal(broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs: 5_000 }).ok, true);

	clock.advance(4_999);
	const early = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 5_000 });
	assert.equal(early.ok ? "granted" : early.reason, "busy");

	// `now >= expiresAt` is expired: the dead holder's lease is gone and the slot is free.
	clock.advance(1);
	assert.deepEqual(broker.snapshot().active, []);
	const late = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 5_000 });
	assert.equal(late.ok, true);
	assert.deepEqual(
		broker.snapshot().active.map((lease) => lease.holder),
		["worker-2"],
	);

	// A lease that expired is no longer releasable.
	const stale = broker.release("lease-1");
	assert.equal(stale, false);
});

test("lease broker: releaseHolder frees every slot a mid-lease abort left behind", () => {
	const { broker, trace } = setup({ build: 2, full_suite: 1 });
	broker.acquire({ kind: "build", holder: "worker-1", ttlMs: 60_000 });
	const suite = broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs: 60_000 });
	broker.acquire({ kind: "build", holder: "worker-2", ttlMs: 60_000 });
	assert.equal(broker.snapshot().active.length, 3);

	assert.equal(broker.releaseHolder("worker-1"), 2);
	assert.equal(broker.releaseHolder("worker-1"), 0, "nothing left to free");
	assert.deepEqual(
		broker.snapshot().active.map((lease) => lease.holder),
		["worker-2"],
	);
	assert.deepEqual(
		trace.events.filter((e) => e.kind === "lease_released").map((e) => [e.holder, e.resource]),
		[
			["worker-1", "build"],
			["worker-1", "full_suite"],
		],
	);
	assert.equal(suite.ok && broker.release(suite.leaseId), false, "released by the abort already");

	// The aborted agent's slots are usable again straight away, before any TTL expiry.
	assert.equal(broker.acquire({ kind: "full_suite", holder: "worker-3", ttlMs: 60_000 }).ok, true);
});

test("lease broker: a known SHA is redirected to its cached result instead of a lease", () => {
	const { broker, clock } = setup();
	broker.markCached("full_suite", "abc123");
	const redirect = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 60_000, sha: "abc123" });
	assert.deepEqual(redirect, {
		ok: false,
		reason: "cached",
		hint: "cached result for SHA abc123 at runs/shared/full_suite/abc123.json",
	});
	assert.deepEqual(broker.snapshot().active, [], "a redirect takes no slot and starts no lease");
	assert.equal(broker.releaseHolder("worker-1"), 0);

	// The cache is per kind and per SHA: another input, or another resource, still grants.
	clock.advance(1_000);
	assert.equal(broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 60_000, sha: "other" }).ok, true);
	assert.equal(broker.acquire({ kind: "build", holder: "worker-2", ttlMs: 60_000, sha: "abc123" }).ok, true);
});

test("lease broker: a cached SHA wins over a busy slot, so no one queues for work already done", () => {
	const { broker } = setup();
	broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs: 60_000, sha: "abc123" });
	broker.markCached("full_suite", "abc123");
	const dup = broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 60_000, sha: "abc123" });
	assert.equal(dup.ok ? "granted" : dup.reason, "cached");
});

test("lease broker: snapshot reports active leases and cached keys, and honours sharedDir", () => {
	const clock = new FakeClock();
	const broker = new LeaseBroker({ clock, slots: { build: 1 }, sharedDir: "runs/shared/my-run" });
	const granted = broker.acquire({ kind: "build", holder: "worker-1", ttlMs: 2_000, sha: "s1" });
	assert.equal(granted.ok, true);
	broker.markCached("build", "s1");
	assert.deepEqual(broker.snapshot(), {
		active: [
			{ leaseId: granted.ok ? granted.leaseId : "", kind: "build", holder: "worker-1", expiresAt: 3_000, sha: "s1" },
		],
		cached: ["build:s1"],
	});
	const redirect = broker.acquire({ kind: "build", holder: "worker-2", ttlMs: 2_000, sha: "s1" });
	assert.equal(redirect.ok ? "" : redirect.hint, "cached result for SHA s1 at runs/shared/my-run/build/s1.json");

	// The snapshot does not show expired leases, without anyone acquiring first.
	clock.advance(2_000);
	assert.deepEqual(broker.snapshot().active, []);
});

test("lease broker: trace carries the grant, refusal and release fields and nothing else", () => {
	const { broker, trace, clock } = setup({ full_suite: 1 });
	broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs: 1_000, sha: "abc" });
	clock.advance(10);
	broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 1_000, sha: "def" });
	broker.releaseHolder("worker-1");
	assert.deepEqual(
		trace.events.map(({ t, ...event }) => ({ ...event })),
		[
			{
				kind: "lease_granted",
				resource: "full_suite",
				holder: "worker-1",
				leaseId: "lease-1",
				ttlMs: 1_000,
				sha: "abc",
			},
			{ kind: "lease_refused", resource: "full_suite", holder: "worker-2", reason: "busy" },
			{ kind: "lease_released", resource: "full_suite", holder: "worker-1", leaseId: "lease-1" },
		],
	);
	for (const event of trace.events) assert.equal(typeof event.t, "number");
});

test("lease broker: a ttl of zero, a negative ttl and NaN are refused instead of granted already expired", () => {
	const { broker, trace } = setup({ full_suite: 1 });
	for (const ttlMs of [0, -1, -60_000, Number.NaN, Number.POSITIVE_INFINITY]) {
		const refused = broker.acquire({ kind: "full_suite", holder: "worker-1", ttlMs });
		assert.equal(refused.ok, false, `ttlMs ${ttlMs} must not be granted`);
		assert.equal(refused.ok ? "" : refused.reason, "ttl");
		assert.match(refused.ok ? "" : refused.hint, /^full_suite lease needs a positive ttlMs, got /);
	}
	assert.deepEqual(broker.snapshot().active, [], "a refused ttl starts no lease and takes no slot");
	assert.equal(
		broker.acquire({ kind: "full_suite", holder: "worker-2", ttlMs: 1_000 }).ok,
		true,
		"the only slot was never consumed by the refused requests",
	);
	assert.deepEqual(
		trace.events.filter((e) => e.kind === "lease_refused").map((e) => e.reason),
		["ttl", "ttl", "ttl", "ttl", "ttl"],
	);
});

test("lease broker: releasing an unknown lease id is a no-op, not an error", () => {
	const { broker, trace } = setup();
	assert.equal(broker.release("lease-nope"), false);
	assert.equal(broker.releaseHolder("worker-1"), 0);
	assert.deepEqual(trace.events, []);
});

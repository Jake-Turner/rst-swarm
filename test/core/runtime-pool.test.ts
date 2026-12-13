import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clock } from "./../../src/core/clock.ts";
import { RuntimePool } from "./../../src/core/runtime-pool.ts";
import type { TraceEvent, TraceSink } from "./../../src/core/trace.ts";

/** A clock the test moves by hand: expiry is asserted, never waited for. */
function testClock(start = 1_000): Clock & { set(ms: number): void; advance(ms: number): void } {
	let now = start;
	return {
		now: () => now,
		every: () => () => {},
		set: (ms: number) => {
			now = ms;
		},
		advance: (ms: number) => {
			now += ms;
		},
	};
}

function recorder(): TraceSink & { events: Array<Omit<TraceEvent, "t">> } {
	const events: Array<Omit<TraceEvent, "t">> = [];
	return {
		events,
		write: (event: Omit<TraceEvent, "t">) => {
			events.push(event);
		},
	};
}

const SHA_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHA_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("RuntimePool: two holders on one SHA share a single preview URL", () => {
	const pool = new RuntimePool({ clock: testClock(), previewPort: 4321, tablePrefixBase: "swarm" });
	const first = pool.acquire(SHA_A, "tester-1", 60_000);
	const second = pool.acquire(SHA_A, "tester-2", 60_000);
	assert.equal(first.url, second.url, "the second holder is handed the URL, not a second server");
	assert.match(first.url, /^http:\/\/localhost:4321\//);
	assert.notEqual(first.id, second.id, "each holder gets its own lease");
	assert.equal(pool.activeForSha(SHA_A).length, 2);
	assert.equal(pool.urlFor(SHA_A), first.url);
	assert.notEqual(pool.acquire(SHA_B, "tester-1", 60_000).url, first.url, "a different SHA is a different preview");
});

test("RuntimePool: tablePrefix is isolated per holder on the shared DynamoDB Local", () => {
	const pool = new RuntimePool({ clock: testClock(), tablePrefixBase: "swarm" });
	const one = pool.acquire(SHA_A, "tester-1", 60_000);
	const two = pool.acquire(SHA_A, "tester-2", 60_000);
	assert.notEqual(one.tablePrefix, two.tablePrefix);
	assert.equal(one.tablePrefix, "swarm_tester_1");
	assert.equal(two.tablePrefix, "swarm_tester_2");
	assert.equal(pool.acquire(SHA_A, "Tester 1", 60_000).tablePrefix, "swarm_tester_1", "one namespace per holder");
});

test("RuntimePool: re-acquiring refreshes the holder own lease instead of adding one", () => {
	const clock = testClock();
	const pool = new RuntimePool({ clock });
	const first = pool.acquire(SHA_A, "tester-1", 10_000);
	clock.advance(5_000);
	const again = pool.acquire(SHA_A, "tester-1", 10_000);
	assert.equal(again.id, first.id);
	assert.equal(again.expiresAtMs, 16_000);
	assert.equal(pool.activeForSha(SHA_A).length, 1);
});

test("RuntimePool: a stale lease expires via the Clock and frees the SHA", () => {
	const clock = testClock();
	const trace = recorder();
	const pool = new RuntimePool({ clock, trace });
	pool.acquire(SHA_A, "tester-1", 1_000);
	clock.advance(999);
	assert.equal(pool.activeForSha(SHA_A).length, 1, "not yet expired");

	clock.advance(1);
	assert.deepEqual(pool.activeForSha(SHA_A), [], "expiry is exclusive at the deadline");
	assert.deepEqual(pool.sweepExpired(), [], "activeForSha already swept it");
	assert.deepEqual(
		trace.events.filter((e) => e.kind === "runtime_lease_expired"),
		[{ kind: "runtime_lease_expired", sha: SHA_A, holder: "tester-1", leaseId: "runtime-1" }],
		"a stopped runtime is recorded once in the trace",
	);

	const fresh = pool.acquire(SHA_A, "tester-2", 1_000);
	assert.equal(fresh.url, pool.urlFor(SHA_A), "a reaped SHA is served again");
	assert.equal(pool.activeForSha(SHA_A).length, 1);
});

test("RuntimePool: sweepExpired reports what it reaped and release frees only that holder", () => {
	const clock = testClock();
	const pool = new RuntimePool({ clock });
	pool.acquire(SHA_A, "tester-1", 1_000);
	pool.acquire(SHA_A, "tester-2", 5_000);
	clock.advance(2_000);
	assert.deepEqual(
		pool.sweepExpired().map((lease) => lease.holder),
		["tester-1"],
	);
	assert.equal(pool.activeForSha(SHA_A).length, 1);
	assert.equal(pool.activeForSha(SHA_A)[0].holder, "tester-2");

	assert.equal(pool.release("tester-1"), 0, "already swept");
	assert.equal(pool.release("tester-2"), 1);
	assert.deepEqual(pool.active(), []);
});

test("RuntimePool: lease snapshots are copies, so a caller cannot mutate the pool", () => {
	const pool = new RuntimePool({ clock: testClock() });
	const lease = pool.acquire(SHA_A, "tester-1", 60_000);
	lease.url = "http://elsewhere";
	lease.expiresAtMs = 0;
	assert.equal(pool.activeForSha(SHA_A)[0].url, pool.urlFor(SHA_A));
	assert.equal(pool.activeForSha(SHA_A)[0].expiresAtMs, 61_000);
});

test("RuntimePool: a ttl of zero, a negative ttl and NaN are rejected instead of leased already expired", () => {
	const pool = new RuntimePool({ clock: testClock() });
	for (const ttlMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
		assert.throws(() => pool.acquire(SHA_A, "tester-1", ttlMs), /positive ttlMs/, `ttlMs ${ttlMs}`);
	}
	assert.deepEqual(pool.active(), [], "a rejected ttl starts no lease");
	assert.equal(pool.acquire(SHA_A, "tester-1", 1).expiresAtMs, 1_001, "a one-ms ttl is still a lease");
});

test("RuntimePool: a SHA is validated through the cache's sanitizeSha before it reaches a URL", () => {
	const pool = new RuntimePool({ clock: testClock(), previewPort: 4321 });
	for (const bad of ["../../etc/passwd", "not-a-sha", "", "a1b2c3", "a".repeat(41), " sha "]) {
		assert.throws(() => pool.urlFor(bad), /invalid git SHA/, `urlFor(${JSON.stringify(bad)})`);
		assert.throws(() => pool.acquire(bad, "tester-1", 1_000), /invalid git SHA/, `acquire(${JSON.stringify(bad)})`);
		assert.deepEqual(pool.activeForSha(bad), [], `activeForSha(${JSON.stringify(bad)})`);
	}
	assert.deepEqual(pool.active(), [], "a refused SHA never became a lease");

	// A SHA that arrives in another case is normalised, so one commit is one preview server.
	const lease = pool.acquire(SHA_A.toUpperCase(), "tester-1", 1_000);
	assert.equal(lease.sha, SHA_A);
	assert.equal(lease.url, `http://localhost:4321/preview/${SHA_A}`);
	assert.equal(pool.activeForSha(SHA_A).length, 1);
	assert.equal(pool.acquire(SHA_A, "tester-2", 1_000).url, lease.url, "the normalised SHA is the shared key");
});

test("RuntimePool: acquired, refreshed and released leases are traced", () => {
	const pool = new RuntimePool({ clock: testClock(), trace: recorder() });
	const trace = recorder();
	const traced = new RuntimePool({ clock: testClock(), trace });
	pool.acquire(SHA_A, "tester-1", 1_000);
	traced.acquire(SHA_A, "tester-1", 1_000);
	traced.acquire(SHA_A, "tester-1", 1_000);
	traced.release("tester-1");
	assert.deepEqual(
		trace.events.map((e) => e.kind),
		["runtime_lease_acquired", "runtime_lease_refreshed", "runtime_lease_released"],
	);
});

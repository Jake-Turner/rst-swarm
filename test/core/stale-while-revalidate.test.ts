import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { staleWhileRevalidate } from "../../src/core/stale-while-revalidate.ts";

/** A loader whose calls resolve only when the test says so. */
function gatedLoader() {
	const pending: ((v: number) => void)[] = [];
	let calls = 0;
	return {
		load: () => {
			calls += 1;
			return new Promise<number>((ok) => pending.push(ok));
		},
		resolveNext: (v: number) => pending.shift()?.(v),
		get calls() {
			return calls;
		},
	};
}

const tick = () => new Promise((ok) => setImmediate(ok));

describe("staleWhileRevalidate", () => {
	it("waits for the first load, then serves the cached value while fresh", async () => {
		let now = 0;
		const g = gatedLoader();
		const r = staleWhileRevalidate(g.load, 60_000, () => now);
		const first = r.get();
		g.resolveNext(1);
		assert.equal(await first, 1);
		now = 30_000;
		assert.equal(await r.get(), 1);
		assert.equal(g.calls, 1);
	});

	it("serves a stale value at once and refreshes it in the background, once", async () => {
		let now = 0;
		const g = gatedLoader();
		const r = staleWhileRevalidate(g.load, 60_000, () => now);
		const first = r.get();
		g.resolveNext(1);
		await first;
		now = 61_000;
		assert.equal(await r.get(), 1);
		assert.equal(await r.get(), 1);
		assert.equal(g.calls, 2);
		g.resolveNext(2);
		await tick();
		assert.equal(await r.get(), 2);
		assert.deepEqual(r.peek(), { value: 2, ageMs: 0 });
	});

	it("shares one load between concurrent cold callers, and force waits for a fresh load", async () => {
		const g = gatedLoader();
		const r = staleWhileRevalidate(g.load, 60_000, () => 0);
		const a = r.get();
		const b = r.get();
		g.resolveNext(5);
		assert.deepEqual([await a, await b], [5, 5]);
		const forced = r.get({ force: true });
		g.resolveNext(6);
		assert.equal(await forced, 6);
		assert.equal(g.calls, 2);
	});

	it("keeps the last good value when a background refresh fails, and drops it on invalidate", async () => {
		let now = 0;
		let fail = false;
		let calls = 0;
		const r = staleWhileRevalidate(
			async () => {
				calls += 1;
				if (fail) throw new Error("scan failed");
				return calls;
			},
			10,
			() => now,
		);
		assert.equal(await r.get(), 1);
		fail = true;
		now = 100;
		assert.equal(await r.get(), 1);
		await tick();
		assert.equal(r.peek()?.value, 1);
		r.invalidate();
		assert.equal(r.peek(), undefined);
	});
});

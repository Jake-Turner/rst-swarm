import assert from "node:assert/strict";
import { test } from "node:test";
import {
	CACHE_KINDS,
	type CachedResult,
	cacheRelativePath as cachePath,
	formatCacheHit,
	isCacheFresh,
	isCacheKind,
	sanitizeSha,
} from "./../../../src/core/result-cache.ts";

const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHORT = "a1b2c3d";
const SPACE = String.fromCharCode(32);

const entry = (over: Partial<CachedResult> = {}): CachedResult => ({
	kind: "gate",
	sha: SHA,
	ok: true,
	recordedAtMs: Date.UTC(2026, 11, 7, 10, 0, 0),
	summary: "npm run check passed",
	...over,
});

test("sanitizeSha accepts 7-40 hex characters and lowercases them", () => {
	assert.equal(sanitizeSha(SHA), SHA);
	assert.equal(sanitizeSha(SHA.toUpperCase()), SHA);
	assert.equal(sanitizeSha(SHORT), SHORT, "git default --short length is 7");
	assert.equal(sanitizeSha("a".repeat(40)), "a".repeat(40));
});

test("sanitizeSha rejects non-hex input and anything that is not a path-safe SHA", () => {
	const SEP = String.fromCharCode(47);
	const DOTDOT = String.fromCharCode(46, 46);
	const rejected = [
		"",
		"a1b2c3",
		"a".repeat(41),
		DOTDOT + SEP + "etc" + SEP + "passwd",
		DOTDOT + SEP + SHORT,
		SHORT + SEP + DOTDOT + SEP + "x",
		"shared/gate/" + SHORT,
		"a1b2c3d4zzzzzzz",
		SHORT + SPACE,
		SPACE + SHORT,
		SHA + "\n",
		SHORT + ";ls",
		"notahexsha",
		String.fromCharCode(92, 92) + SHORT,
	];
	for (const bad of rejected) {
		assert.equal(sanitizeSha(bad), null, "must be rejected: " + JSON.stringify(bad));
	}
});

test("sanitizeSha rejects non-string input rather than coercing it", () => {
	assert.equal(sanitizeSha(undefined as unknown as string), null);
	assert.equal(sanitizeSha(1234567 as unknown as string), null);
});

test("cachePath is shared/<kind>/<sha>.json and refuses an invalid SHA", () => {
	const SEP = String.fromCharCode(47);
	const DOTDOT = String.fromCharCode(46, 46);
	assert.equal(cachePath("build", SHA), "shared/build/" + SHA + ".json");
	assert.equal(cachePath("gate", SHA), "shared/gate/" + SHA + ".json");
	assert.equal(cachePath("suite", SHA), "shared/suite/" + SHA + ".json");
	assert.equal(cachePath("gate", SHA.toUpperCase()), "shared/gate/" + SHA + ".json", "normalised SHA");
	assert.throws(() => cachePath("gate", DOTDOT + SEP + "b"), /invalid git SHA/);
	assert.throws(() => cachePath("gate", "a1b2c3"), /invalid git SHA/, "below git minimum");
});

test("isCacheFresh: a git SHA is immutable, so without a max age a hit is always fresh", () => {
	const old = entry({ recordedAtMs: 0 });
	assert.equal(isCacheFresh(old, 10 * 365 * 24 * 3600 * 1000), true, "old but immutable still counts");
});

test("isCacheFresh: with a max age, the record ages out", () => {
	const e = entry({ recordedAtMs: 1_000 });
	assert.equal(isCacheFresh(e, 1_500, 1_000), true);
	assert.equal(isCacheFresh(e, 2_000, 1_000), true, "exactly at the age limit is still fresh");
	assert.equal(isCacheFresh(e, 2_001, 1_000), false);
	assert.equal(isCacheFresh(entry({ recordedAtMs: Number.NaN }), 1_000, 0), false, "NaN is never fresh");
});

test("isCacheFresh: with a max age, a timestamp in the future is never fresh", () => {
	const skewed = entry({ recordedAtMs: 2_000 });
	assert.equal(isCacheFresh(skewed, 1_000, 1_000), false, "a record stamped after now has no known age");
	assert.equal(isCacheFresh(skewed, 1_999, 10_000), false, "even a generous max age cannot age a future record");
	assert.equal(isCacheFresh(skewed, 2_000, 1_000), true, "once now reaches the stamp, it ages normally");
	assert.equal(isCacheFresh(skewed, 2_001, 1_000), true);
	assert.equal(isCacheFresh(entry({ recordedAtMs: 1_000 }), Number.NaN, 1_000), false, "NaN now is never fresh");
});

test("formatCacheHit redirects an agent to the passing result", () => {
	const text = formatCacheHit(entry({ source: "builder-1" }));
	assert.match(text, /^gate passed for (\w+)/);
	assert.match(text, /npm run check passed/);
	assert.ok(text.includes("shared/gate/" + SHA + ".json"), "the hit names where the detail lives");
	assert.match(text, /builder-1/);
	assert.doesNotMatch(text, /undefined|NaN/);
});

test("formatCacheHit marks a failed result as failed rather than smoothing it over", () => {
	const text = formatCacheHit(entry({ ok: false, summary: "tsc: 2 errors" }));
	assert.match(text, /^gate FAILED/);
	assert.match(text, /tsc: 2 errors/);
	assert.doesNotMatch(text, / by /, "no source is mentioned when there is none");
});

test("isCacheKind and CACHE_KINDS cover exactly build, gate and suite", () => {
	assert.deepEqual([...CACHE_KINDS], ["build", "gate", "suite"]);
	for (const kind of CACHE_KINDS) assert.equal(isCacheKind(kind), true);
	for (const other of ["test", "BUILD", "", "preview"]) assert.equal(isCacheKind(other), false);
});

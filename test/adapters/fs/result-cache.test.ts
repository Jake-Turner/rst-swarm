import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FsResultCache, cacheKindDir } from "../../../src/adapters/fs/result-cache.ts";
import { type CachedResult, formatCacheHit, isCacheFresh } from "../../../src/core/result-cache.ts";

const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const OTHER_SHA = "0123456789abcdef0123456789abcdef01234567";

const runsDir = (): string => mkdtempSync(join(tmpdir(), "result-cache-"));

const entry = (over: Partial<CachedResult> = {}): CachedResult => ({
	kind: "gate",
	sha: SHA,
	ok: true,
	recordedAtMs: 1_767_000_000_000,
	summary: "npm run check passed",
	detail: "ok 412 tests",
	source: "builder-1",
	...over,
});

test("result-cache fs: a CachedResult round-trips under runs/shared/<kind>/<sha>.json", () => {
	const dir = runsDir();
	const cache = new FsResultCache({ runsDir: dir });
	const written = cache.write(entry());
	assert.equal(written, join(dir, "shared", "gate", SHA + ".json"));
	assert.deepEqual(JSON.parse(readFileSync(written, "utf8")), entry(), "the file on disk is the entry");
	assert.deepEqual(cache.read("gate", SHA), entry());
});

test("result-cache fs: each kind has its own directory and reading another kind misses", () => {
	const cache = new FsResultCache({ runsDir: runsDir() });
	cache.write(entry({ kind: "build", summary: "tsc clean", detail: undefined, source: undefined }));
	cache.write(entry({ kind: "suite", ok: false, summary: "2 suites failed" }));
	assert.deepEqual(cache.read("build", SHA), {
		kind: "build",
		sha: SHA,
		ok: true,
		recordedAtMs: 1_767_000_000_000,
		summary: "tsc clean",
	});
	assert.equal(cache.read("suite", SHA)?.ok, false);
	assert.equal(cache.read("gate", SHA), null, "a build result is not a gate result");
	assert.deepEqual(cache.shas("suite"), [SHA]);
});

test("result-cache fs: a missing entry is a miss, not a throw", () => {
	const cache = new FsResultCache({ runsDir: join(runsDir(), "never", "written") });
	assert.equal(cache.read("gate", SHA), null);
	assert.deepEqual(cache.list(), []);
	assert.deepEqual(cache.shas("gate"), []);
});

test("result-cache fs: corrupt JSON is a miss, never a pass", () => {
	const dir = runsDir();
	const cache = new FsResultCache({ runsDir: dir });
	const target = join(cacheKindDir(dir, "gate"), SHA + ".json");
	mkdirSync(cacheKindDir(dir, "gate"), { recursive: true });
	for (const garbage of ['{"kind":"gate","ok":tr', "", "null", "[]", '"passed"', "42"]) {
		writeFileSync(target, garbage);
		assert.equal(cache.read("gate", SHA), null, "a corrupt file must not read as a hit");
		assert.deepEqual(cache.list("gate"), [], "a corrupt file is not listed");
	}
});

test("result-cache fs: an entry whose fields are wrong is a miss, not a pass", () => {
	const dir = runsDir();
	assert.notEqual(dir, undefined);
	const cache = new FsResultCache({ runsDir: dir });
	const target = join(cacheKindDir(dir, "gate"), SHA + ".json");
	mkdirSync(cacheKindDir(dir, "gate"), { recursive: true });
	type Mistyped = [string, Record<string, unknown>];
	const bad: Mistyped[] = [
		["bad-sha-in-body.json", { ...entry(), sha: "../../etc/passwd" }],
		["foreign-sha-in-body.json", { ...entry(), sha: OTHER_SHA }],
		["ok-as-string.json", { ...entry(), ok: "true" }],
		["time-as-string.json", { ...entry(), recordedAtMs: "yesterday" }],
		["summary-as-number.json", { ...entry(), summary: 12 }],
		["detail-as-number.json", { ...entry(), detail: 12 }],
	];
	for (const [name, value] of bad) {
		writeFileSync(join(cacheKindDir(dir, "gate"), name), JSON.stringify(value));
		assert.equal(cache.read("gate", SHA), null, "a mistyped entry must not read as a hit: " + name);
	}
	writeFileSync(target, JSON.stringify({ ...entry(), kind: "preview" }));
	assert.equal(cache.read("gate", SHA), null, "an unknown kind is not a hit");
	writeFileSync(target, JSON.stringify(entry()));
	assert.deepEqual(cache.read("gate", SHA), entry(), "a well-formed entry still reads after the bad ones");
});

test("result-cache fs: invalid SHAs never become paths", () => {
	const dir = runsDir();
	const cache = new FsResultCache({ runsDir: dir });
	assert.throws(() => cache.write(entry({ sha: "../../etc/passwd" })), /invalid git SHA/);
	assert.throws(() => cache.pathFor("gate", "../../x"), /invalid git SHA/);
	assert.equal(cache.read("gate", "../../etc/passwd"), null);
	assert.equal(existsSync(join(dir, "shared")), false, "a refused write creates nothing");
});

test("result-cache fs: an invalid SHA on disk is not listed", () => {
	const dir = runsDir();
	const cache = new FsResultCache({ runsDir: dir });
	mkdirSync(cacheKindDir(dir, "gate"), { recursive: true });
	writeFileSync(join(cacheKindDir(dir, "gate"), "..json"), "{}");
	assert.deepEqual(cache.shas("gate"), []);
});

test("result-cache fs: list returns every readable entry across kinds and skips strays", () => {
	const dir = runsDir();
	const cache = new FsResultCache({ runsDir: dir });
	cache.write(entry({ kind: "build" }));
	cache.write(entry({ kind: "gate", sha: OTHER_SHA, ok: false }));
	cache.write(entry({ kind: "gate" }));
	cache.write(entry({ kind: "suite" }));
	mkdirSync(cacheKindDir(dir, "gate"), { recursive: true });
	writeFileSync(join(cacheKindDir(dir, "gate"), "not-a-sha.json"), "{}");
	writeFileSync(join(cacheKindDir(dir, "gate"), SHA + ".json.tmp"), "{}");
	const seen = cache.list().map((e) => e.kind + ":" + e.sha.slice(0, 7) + ":" + e.ok);
	assert.deepEqual(
		seen.sort(),
		["build:a1b2c3d:true", "gate:0123456:false", "gate:a1b2c3d:true", "suite:a1b2c3d:true"].sort(),
	);
	assert.deepEqual(cache.shas("gate"), [OTHER_SHA, SHA].sort());
});

test("result-cache fs: a stored entry formats and ages exactly as the core says", () => {
	const cache = new FsResultCache({ runsDir: runsDir() });
	cache.write(entry());
	const hit = cache.read("gate", SHA);
	assert.ok(hit);
	assert.match(formatCacheHit(hit), /^gate passed for a1b2c3d4/);
	assert.equal(isCacheFresh(hit, hit.recordedAtMs + 1_000, 60_000), true);
	assert.equal(isCacheFresh(hit, hit.recordedAtMs + 60_001, 60_000), false);
});

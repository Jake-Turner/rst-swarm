import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBackend, workerFactory } from "../../src/swarms/workers.ts";

test("parseBackend: defaults to pi and leaves positional args alone", () => {
	assert.deepEqual(parseBackend(["a.json", "0.5", "3"], {}), { backend: "pi", args: ["a.json", "0.5", "3"] });
});

test("parseBackend: --backend <name> and --backend=<name> are stripped wherever they appear", () => {
	assert.deepEqual(parseBackend(["--backend", "vibe", "a.json", "1"], {}), { backend: "vibe", args: ["a.json", "1"] });
	assert.deepEqual(parseBackend(["a.json", "--backend=pi", "1"], {}), { backend: "pi", args: ["a.json", "1"] });
});

test("parseBackend: HARNESS_BACKEND applies unless the flag overrides it", () => {
	assert.equal(parseBackend(["a.json"], { HARNESS_BACKEND: "vibe" }).backend, "vibe");
	assert.equal(parseBackend(["--backend", "pi", "a.json"], { HARNESS_BACKEND: "vibe" }).backend, "pi");
});

test("parseBackend: an unknown backend or a missing value is refused", () => {
	assert.throws(() => parseBackend(["--backend", "gpt", "a.json"], {}), /backend/);
	assert.throws(() => parseBackend(["a.json"], { HARNESS_BACKEND: "x" }), /backend/);
	assert.throws(() => parseBackend(["a.json", "--backend"], {}), /backend/);
});

test("workerFactory: names its backend and billing so outcomes never mix metered and subscription spend", () => {
	assert.deepEqual(
		[workerFactory("pi", "/tmp/run")].map((f) => [f.backend, f.billing]),
		[["pi", "metered-api"]],
	);
	assert.deepEqual(
		[workerFactory("vibe", "/tmp/run")].map((f) => [f.backend, f.billing]),
		[["vibe-acp", "vibe-subscription"]],
	);
});

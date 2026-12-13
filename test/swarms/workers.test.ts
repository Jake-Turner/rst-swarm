import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseBackend, workerFactory } from "../../src/swarms/workers.ts";

test("parseBackend: defaults to pi and leaves positional args alone", () => {
	assert.deepEqual(parseBackend(["a.json", "0.5", "3"], {}), {
		backend: "pi",
		args: ["a.json", "0.5", "3"],
	});
});

test("parseBackend: --backend <name> and --backend=<name> are stripped wherever they appear", () => {
	assert.deepEqual(parseBackend(["--backend", "vibe", "a.json", "1"], {}), {
		backend: "vibe",
		args: ["a.json", "1"],
	});
	assert.deepEqual(parseBackend(["a.json", "--backend=pi", "1"], {}), {
		backend: "pi",
		args: ["a.json", "1"],
	});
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

test("workerFactory: names its backend with the CLI's vocabulary and its billing", async () => {
	assert.deepEqual(
		[await workerFactory("pi", "/tmp/run")].map((f) => [f.backend, f.billing]),
		[["pi", "metered-api"]],
	);
	assert.deepEqual(
		[await workerFactory("vibe", "/tmp/run")].map((f) => [f.backend, f.billing]),
		[["vibe", "vibe-subscription"]],
	);
});

test("workers.ts takes the Backend union from the core port, so the flag and factory.backend agree", () => {
	const source = readFileSync(new URL("../../src/swarms/workers.ts", import.meta.url), "utf8");
	assert.doesNotMatch(source, /export type Backend\b/, "workers.ts must not declare its own Backend union");
	assert.match(source, /import type \{[^}]*\bBackend\b[^}]*\} from "\.\.\/core\/worker-port\.ts"/);
});

test("workers.ts imports the worker backends dynamically, so no swarm root loads both", () => {
	const source = readFileSync(new URL("../../src/swarms/workers.ts", import.meta.url), "utf8");
	const staticImports = [...source.matchAll(/^\s*import\s+(?!\()([\s\S]*?)from\s+"([^"]+)"/gm)].map((m) => m[2]!);
	for (const backend of ["../adapters/pi/live-agent.ts", "../adapters/vibe/vibe-agent.ts"])
		assert.ok(!staticImports.includes(backend), `static import of ${backend} in workers.ts`);
	assert.match(source, /await import\(\s*"\.\.\/adapters\/pi\/live-agent\.ts"\s*\)/);
	assert.match(source, /await import\(\s*"\.\.\/adapters\/vibe\/vibe-agent\.ts"\s*\)/);
});

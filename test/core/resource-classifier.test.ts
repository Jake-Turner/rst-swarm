import assert from "node:assert/strict";
import { test } from "node:test";
import {
	classifyCommand,
	DEFAULT_SLOTS,
	effectiveSlots,
	parseLoadAvg,
	RESOURCE_CLASSES,
} from "../../src/core/resource-classifier.ts";

test("resource-classifier: the five classes and their default slots", () => {
	assert.deepEqual(RESOURCE_CLASSES, ["read", "explore", "targeted", "build", "full_suite"]);
	assert.deepEqual(Object.keys(DEFAULT_SLOTS), ["read", "explore", "targeted", "build", "full_suite"]);
	assert.equal(DEFAULT_SLOTS.read, Number.POSITIVE_INFINITY);
	assert.equal(DEFAULT_SLOTS.explore, 8);
	assert.equal(DEFAULT_SLOTS.targeted, 4);
	assert.equal(DEFAULT_SLOTS.build, 1);
	assert.equal(DEFAULT_SLOTS.full_suite, 1);
});

test("resource-classifier: full_suite commands need the whole machine", () => {
	for (const command of [
		"task gate",
		"task ci",
		"npm run check",
		"npm run test:e2e",
		"playwright test",
		"npx playwright test",
		"vitest",
		"vitest run",
		"node --test",
		"lighthouse https://localhost:3000",
		"stryker run",
	]) {
		assert.equal(classifyCommand(command).kind, "full_suite", command);
	}
});

test("resource-classifier: build commands are bounded but heavy", () => {
	for (const command of [
		"task build",
		"npm run build",
		"astro build",
		"esbuild src/index.ts --bundle",
		"tsc",
		"tsc --build",
		"vite build",
	]) {
		assert.equal(classifyCommand(command).kind, "build", command);
	}
});

test("resource-classifier: targeted commands run one bounded piece of work", () => {
	for (const command of [
		"vitest run test/core/metrics.test.ts",
		"npx vitest run src/core/resource-classifier.ts",
		"pytest tests/test_board.py",
		"python -m pytest tests",
		"node --test test/core/hiccups.test.ts",
		"playwright test tests/login.spec.ts",
		"tsc --noEmit",
	]) {
		assert.equal(classifyCommand(command).kind, "targeted", command);
	}
});

test("resource-classifier: explore commands leave the machine", () => {
	for (const command of [
		"agent-browser open https://example.test",
		"curl -sS https://example.test/api",
		"wget https://example.test/file.tgz",
		"http GET https://example.test/api",
	]) {
		assert.equal(classifyCommand(command).kind, "explore", command);
	}
});

test("resource-classifier: read commands are cheap and unbounded", () => {
	for (const command of [
		"git status",
		"git diff --stat",
		"git log --oneline -5",
		"ls -la",
		"cat src/core/metrics.ts",
		"rg classifyCommand src",
		"grep -n slots README.md",
		"head -20 package.json",
		"tail -5 package.json",
		"find . -name '*.ts'",
		"wc -l src/core/metrics.ts",
	]) {
		assert.equal(classifyCommand(command).kind, "read", command);
	}
});

test("resource-classifier: unknown heavy-looking commands default to the stricter class", () => {
	const heavy = ["npm run deploy", "npm install", "task release", "docker build .", "terraform apply", "make all"];
	for (const command of heavy) {
		const { kind, reason } = classifyCommand(command);
		assert.equal(kind, "build", command);
		assert.ok(reason.length > 0, `${command} needs a reason`);
	}
});

test("resource-classifier: an unknown benign command defaults to targeted, never to read", () => {
	const { kind, reason } = classifyCommand("scripts/do-the-thing.sh --dry-run");
	assert.equal(kind, "targeted");
	assert.match(reason, /unrecognised/);
});

test("resource-classifier: a compound command takes its strictest segment", () => {
	assert.equal(classifyCommand("git status && npm run build").kind, "build");
	assert.equal(classifyCommand("cat package.json | grep version").kind, "read");
	assert.equal(classifyCommand("curl -sS https://example.test | grep ok").kind, "explore");
	assert.equal(classifyCommand("npm run build; task gate").kind, "full_suite");
	assert.equal(classifyCommand("ls\nnpm run check").kind, "full_suite");
	assert.deepEqual(classifyCommand("git diff"), {
		kind: "read",
		reason: "git status/diff/log only reads history and the worktree",
	});
});

test("resource-classifier: classification is deterministic and ignores extra whitespace", () => {
	assert.deepEqual(classifyCommand("  npm   run   build "), classifyCommand("npm run build"));
	assert.deepEqual(classifyCommand("npm run build"), classifyCommand("npm run build"));
});

test("resource-classifier: parseLoadAvg reads /proc/loadavg and uptime lines", () => {
	assert.deepEqual(parseLoadAvg("0.52 0.61 0.70 1/456 7890"), { load1: 0.52, load5: 0.61, load15: 0.7 });
	assert.deepEqual(parseLoadAvg(" 14:03  up 3 days,  load average: 12.50, 8.25, 4.00"), {
		load1: 12.5,
		load5: 8.25,
		load15: 4,
	});
	assert.deepEqual(parseLoadAvg("1.00,2.00,3.00"), { load1: 1, load5: 2, load15: 3 });
});

test("resource-classifier: parseLoadAvg refuses anything without three non-negative numbers", () => {
	for (const raw of ["", "   ", "load average:", "1.0 2.0", "a b c", "1.0 2.0 -3.0", "NaN 1.0 2.0"]) {
		assert.equal(parseLoadAvg(raw), null, JSON.stringify(raw));
	}
});

test("resource-classifier: slots hold while load stays below 75% of the cores", () => {
	assert.equal(effectiveSlots(4, 0, 8), 4);
	assert.equal(effectiveSlots(4, 5.9, 8), 4);
	assert.equal(effectiveSlots(1, 15, 8), 1);
	assert.equal(effectiveSlots(Number.POSITIVE_INFINITY, 100, 8), Number.POSITIVE_INFINITY);
	assert.equal(effectiveSlots(0, 100, 8), 0);
});

test("resource-classifier: slots shrink gracefully as load rises past 75% of the cores", () => {
	// 8 cores: threshold 6, so 7 is half-way to saturation and 8 is saturated.
	assert.equal(effectiveSlots(8, 6, 8), 8);
	assert.equal(effectiveSlots(8, 7, 8), 4);
	assert.equal(effectiveSlots(8, 8, 8), 1);
	assert.equal(effectiveSlots(8, 40, 8), 1);
	assert.equal(effectiveSlots(4, 7, 8), 2);
	// Never below one, never above the base, and monotone in load.
	let previous = effectiveSlots(4, 6, 8);
	for (const load1 of [6.5, 7, 7.5, 8, 9, 20]) {
		const slots = effectiveSlots(4, load1, 8);
		assert.ok(slots >= 1 && slots <= 4, `load ${load1} gave ${slots}`);
		assert.ok(slots <= previous, `load ${load1} gave ${slots}, above ${previous}`);
		previous = slots;
	}
});

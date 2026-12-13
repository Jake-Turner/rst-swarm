import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadBillingConfig, resolveConfiguredBackend } from "../../../src/adapters/fs/billing-config.ts";

const NOW_MS = Date.parse("2026-12-13T00:00:00Z");

function configFile(cfg: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "billing-config-"));
	const p = join(dir, "harness.config.json");
	writeFileSync(p, JSON.stringify(cfg, null, 2));
	return p;
}

function missingConfigPath(): string {
	return join(mkdtempSync(join(tmpdir(), "billing-config-")), "absent.json");
}

const subscriptionBucket = {
	id: "vibe-sub",
	label: "Vibe subscription",
	backend: "vibe" as const,
	billing: "subscription" as const,
	allowanceEur: 20,
	spentEur: 4,
	resetsOn: "2026-12-31",
};

const meteredBucket = {
	id: "pi-api",
	label: "pi metered API",
	backend: "pi" as const,
	billing: "metered" as const,
	allowanceEur: 50,
	spentEur: 0,
	resetsOn: "2026-12-31",
};

test("billing-config: a missing config file yields empty buckets and goals and defaults to pi", () => {
	const path = missingConfigPath();
	const cfg = loadBillingConfig(path);
	assert.deepEqual(cfg.buckets, []);
	assert.deepEqual(cfg.goals, []);
	assert.equal(cfg.defaultBackend, undefined);
	assert.equal(resolveConfiguredBackend({}, path, NOW_MS), "pi");
});

test("billing-config: an explicit defaultBackend of vibe in the config resolves to vibe", () => {
	const path = configFile({ defaultBackend: "vibe", buckets: [], goals: [] });
	assert.equal(loadBillingConfig(path).defaultBackend, "vibe");
	assert.equal(resolveConfiguredBackend({}, path, NOW_MS), "vibe");
});

test("billing-config: HARNESS_BACKEND overrides the config's defaultBackend", () => {
	const path = configFile({ defaultBackend: "vibe", buckets: [], goals: [] });
	assert.equal(resolveConfiguredBackend({ HARNESS_BACKEND: "pi" }, path, NOW_MS), "pi");
	const other = configFile({ defaultBackend: "pi", buckets: [], goals: [] });
	assert.equal(resolveConfiguredBackend({ HARNESS_BACKEND: "vibe" }, other, NOW_MS), "vibe");
});

test("billing-config: without defaultBackend the active subscription bucket's backend wins over metered API", () => {
	const path = configFile({ buckets: [meteredBucket, subscriptionBucket], goals: [] });
	assert.equal(loadBillingConfig(path).defaultBackend, undefined);
	assert.equal(
		resolveConfiguredBackend({}, path, NOW_MS),
		"vibe",
		"the subscription bucket is active even though the metered bucket has more allowance",
	);
});

test("billing-config: without defaultBackend and with only a metered bucket the metered backend wins", () => {
	const path = configFile({ buckets: [meteredBucket], goals: [] });
	assert.equal(
		resolveConfiguredBackend({}, path, NOW_MS),
		"pi",
		"guards against the subscription preference hard-coding vibe",
	);
});

test("billing-config: an exhausted subscription bucket falls through to the metered bucket", () => {
	const path = configFile({
		buckets: [{ ...subscriptionBucket, spentEur: subscriptionBucket.allowanceEur }, meteredBucket],
		goals: [],
	});
	assert.equal(resolveConfiguredBackend({}, path, NOW_MS), "pi");
});

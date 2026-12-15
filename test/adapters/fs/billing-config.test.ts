import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadBillingConfig, loadPortfolio, resolveConfiguredBackend } from "../../../src/adapters/fs/billing-config.ts";
import { projectWeight, shareKey, spendHeadroomEur } from "../../../src/core/portfolio.ts";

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

test("billing-config: loadPortfolio reads the portfolio block", () => {
	const path = configFile({
		policy: { projectWeights: { ttech: 3, harness: 1 } },
		portfolio: {
			weights: { ttech: 3, harness: 1.5 },
			defaultWeight: 0.3,
			spendShare: { ttech: 0.7, harness: 0.25, other: 0.05 },
			mission: { title: "Batch 1", steps: [{ id: "factory", title: "Harness reliability" }] },
		},
		buckets: [],
		goals: [],
	});
	const p = loadPortfolio(path);
	assert.deepEqual(p.weights, { ttech: 3, harness: 1.5 });
	assert.equal(p.defaultWeight, 0.3);
	assert.deepEqual(p.spendShare, { ttech: 0.7, harness: 0.25, other: 0.05 });
	assert.deepEqual(p.mission, { title: "Batch 1", steps: [{ id: "factory", title: "Harness reliability" }] });
	assert.equal(loadBillingConfig(path).portfolio?.weights.ttech, 3);
});

test("billing-config: loadPortfolio falls back to policy.projectWeights when the block is absent", () => {
	const path = configFile({ policy: { projectWeights: { ttech: 3, harness: 1, house: 0.8, jobfind: 0.5 } } });
	const p = loadPortfolio(path);
	assert.deepEqual(p.weights, { ttech: 3, harness: 1, house: 0.8, jobfind: 0.5 });
	assert.equal(p.defaultWeight, 0.5);
	assert.equal(projectWeight(p, "ttech"), 3);
});

test("billing-config: loadPortfolio survives a missing file and unreadable JSON", () => {
	const missing = loadPortfolio(missingConfigPath());
	assert.deepEqual(missing.weights, {});
	assert.equal(missing.defaultWeight, 1);
	const dir = mkdtempSync(join(tmpdir(), "billing-config-"));
	const broken = join(dir, "harness.config.json");
	writeFileSync(broken, "{ not json");
	const p = loadPortfolio(broken);
	assert.deepEqual(p.weights, {});
	assert.equal(projectWeight(p, "ttech"), 1);
	assert.equal(spendHeadroomEur(p, "ttech", {}, 10), 10);
});

test("harness.config.json: the committed portfolio block matches the plan", () => {
	const p = loadPortfolio();
	assert.equal(projectWeight(p, "ttech"), 3);
	assert.equal(projectWeight(p, "harness"), 1.5);
	assert.equal(projectWeight(p, "jobfind"), 0.3, "jobfind is a novelty under the founder's ranking");
	assert.equal(shareKey(p, "house"), "other");
	assert.deepEqual(
		p.mission.steps.map((s) => s.id),
		["presentation", "outreach", "compliance", "factory"],
	);
});

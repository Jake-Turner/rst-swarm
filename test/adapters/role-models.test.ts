// A model and reasoning level per role (cs26a): the default map reproduces today's config exactly, a
// configured role writes its own model, and a model the catalogue has no price for is reported as unpriced.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	CATALOG_MODELS,
	DEFAULT_ROLE_MODELS,
	estimateModelUsd,
	modelForRole,
	priceList,
	ROLES,
	roleModels,
	SHADOW_PRICES,
	unpricedNote,
	WORKER_MODEL,
} from "../../src/adapters/pricing.ts";
import { writeVibeHome } from "../../src/adapters/vibe/vibe-agent.ts";

const homeDir = (tag: string) => join(mkdtempSync(join(tmpdir(), `role-models-${tag}-`)), "home");

test("default role map: the orchestrator on Mistral Large 4, every other role on today's worker model", () => {
	assert.deepEqual([...ROLES], ["orchestrator", "toolsmith", "worker", "tester"]);
	for (const role of ROLES) {
		assert.deepEqual(DEFAULT_ROLE_MODELS[role], {
			provider: WORKER_MODEL.provider,
			id: role === "orchestrator" ? "mistral-large-4-0" : WORKER_MODEL.id,
			reasoning: "off",
		});
		assert.deepEqual(modelForRole(role), DEFAULT_ROLE_MODELS[role], "an empty configuration changes nothing");
	}
	assert.deepEqual(modelForRole("worker", {}), {
		provider: "mistral",
		id: "deepseek-v4-1-flash-1017",
		reasoning: "off",
	});
});

test("default role map writes today's config: the worker model, no role configured", () => {
	const pinned = homeDir("default");
	writeVibeHome(pinned);
	const toml = readFileSync(join(pinned, "config.toml"), "utf8");
	assert.match(toml, /^name = "deepseek-v4-1-flash-1017"$/m);
	assert.match(toml, /^provider = "mistral"$/m);
	assert.match(toml, /^alias = "harness-worker"$/m);
	assert.match(toml, /^active_model = "harness-worker"$/m);
	assert.match(toml, /^reasoning = "max"$/m, "off is the vibe spelling for unconstrained reasoning");
});

test("a configured orchestrator role writes its own model and reasoning level", () => {
	const configured = { orchestrator: { id: "mistral-large-4-0", reasoning: "high" as const } };
	const home = homeDir("orchestrator");
	writeVibeHome(home, "orchestrator", configured);
	const toml = readFileSync(join(home, "config.toml"), "utf8");
	assert.match(toml, /^name = "mistral-large-4-0"$/m);
	assert.match(toml, /^provider = "mistral"$/m);
	assert.match(toml, /^reasoning = "high"$/m);
	assert.doesNotMatch(toml, /deepseek-v4-1-flash-1017/, "the role's model replaces the default, it does not join it");

	// The same configuration leaves the worker on today's model: roles are independent.
	const worker = homeDir("worker");
	writeVibeHome(worker, "worker", configured);
	assert.match(readFileSync(join(worker, "config.toml"), "utf8"), /^name = "deepseek-v4-1-flash-1017"$/m);

	// Half an entry is not a reason to fall off the default for the other fields.
	assert.deepEqual(roleModels({ tester: { reasoning: "medium" } }).tester, {
		provider: "mistral",
		id: "deepseek-v4-1-flash-1017",
		reasoning: "medium",
	});
	assert.deepEqual(roleModels({ toolsmith: { id: "zai-glm-5-3" } }).toolsmith, {
		provider: "mistral",
		id: "zai-glm-5-3",
		reasoning: "off",
	});
});

test("shadow prices: every catalogue id is named, and only the one with a list price is priced", () => {
	assert.deepEqual(
		[...CATALOG_MODELS],
		["mistral-large-4-0", "zai-glm-5-3", "zai-glm-5-3-flash", "deepseek-v4-1-flash-1017"],
	);
	const priced = priceList();
	assert.equal(priced.find((p) => p.id === "deepseek-v4-1-flash-1017")?.priced, true);
	for (const id of ["mistral-large-4-0", "zai-glm-5-3", "zai-glm-5-3-flash"]) {
		assert.deepEqual(
			priced.find((p) => p.id === id),
			{ id, priced: false, reason: "unpriced" },
			id,
		);
		assert.equal(estimateModelUsd(id, 1_000_000, 500_000), undefined, "unpriced, never zero");
	}
	assert.equal(Math.round((estimateModelUsd("deepseek-v4-1-flash-1017", 1_000_000, 500_000) ?? -1) * 1e6), 900_000);
	assert.equal(Object.keys(SHADOW_PRICES).length, 1, "a price for the flagship ids would be invented, not looked up");
});

test("unpricedNote names what has no price, and says nothing when everything is priced", () => {
	assert.equal(
		unpricedNote(),
		"unpriced (no shadow price, not zero): mistral-large-4-0, zai-glm-5-3, zai-glm-5-3-flash",
	);
	assert.equal(unpricedNote(["deepseek-v4-1-flash-1017"]), "");
});

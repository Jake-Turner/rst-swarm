import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateDeepSeekFlashUsd, WORKER_MODEL } from "../../src/adapters/pricing.ts";

test("pricing: worker model and DeepSeek Flash shadow cost", () => {
	assert.equal(WORKER_MODEL.provider, "mistral");
	assert.equal(WORKER_MODEL.id, "deepseek-v4-1-flash-1017");
	// 1M input ($0.30) + 500k output ($0.60) = $0.90
	assert.equal(estimateDeepSeekFlashUsd(1_000_000, 500_000), 0.9);
	// Cache hits bill at a tenth: 1M input of which 900k cached = 100k*0.30 + 900k*0.03 = $0.057.
	assert.equal(Math.round(estimateDeepSeekFlashUsd(1_000_000, 0, 900_000) * 1e6), 57_000);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CloseableAgentPort } from "../../src/core/agent-port.ts";
import { DEEPSEEK_FLASH_MODEL, estimateDeepSeekFlashUsd, type WorkerFactory } from "../../src/core/worker-port.ts";

test("worker-port: pure core module has no node/pi/adapter imports and computes DeepSeek Flash shadow cost", () => {
	const src = readFileSync("src/core/worker-port.ts", "utf8");
	assert.doesNotMatch(src, /from\s+["'](?:node:|@earendil|\.\.\/adapters)/);
	assert.equal(DEEPSEEK_FLASH_MODEL, "deepseek-v4-1-flash-1017");
	// 1M input ($0.30) + 500k output ($0.60) = $0.90
	assert.equal(estimateDeepSeekFlashUsd(1_000_000, 500_000), 0.9);
	// Cache hits bill at a tenth: 1M input of which 900k cached = 100k*0.30 + 900k*0.03 = $0.057.
	assert.equal(Math.round(estimateDeepSeekFlashUsd(1_000_000, 0, 900_000) * 1e6), 57_000);
	const checkType: WorkerFactory | null = null;
	const checkClose: CloseableAgentPort | null = null;
	assert.equal(checkType, null);
	assert.equal(checkClose, null);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CloseableAgentPort } from "../../src/core/agent-port.ts";
import type { WorkerFactory } from "../../src/core/worker-port.ts";

test("worker-port: keeps its type contract", () => {
	const checkType: WorkerFactory | null = null;
	const checkClose: CloseableAgentPort | null = null;
	assert.equal(checkType, null);
	assert.equal(checkClose, null);
});

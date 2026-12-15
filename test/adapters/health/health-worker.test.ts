import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectProcessHealthOffThread } from "../../../src/adapters/health/health-worker.ts";

test("health worker: collects the report on another thread, so the caller's event loop keeps turning", async () => {
	const runsDir = mkdtempSync(join(tmpdir(), "health-worker-"));
	try {
		let ticks = 0;
		const timer = setInterval(() => ticks++, 5);
		const report = await collectProcessHealthOffThread({ runsDir, worktreeRoots: [] });
		clearInterval(timer);
		assert.ok(["healthy", "degraded", "blocked"].includes(report.overall));
		assert.equal(typeof report.summaryLine, "string");
		assert.ok(ticks > 0, "the main thread ran timers while the worker scanned");
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

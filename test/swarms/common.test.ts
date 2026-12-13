import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runDir } from "../../src/swarms/common.ts";

describe("runDir", () => {
	it("produces distinct directories for concurrent same-second calls", () => {
		const base = mkdtempSync(join(tmpdir(), "harness-rundir-"));
		try {
			const dirs = new Set<string>();
			for (let i = 0; i < 8; i++) {
				const d = runDir("build-solo", base);
				assert.equal(existsSync(d), true);
				dirs.add(d);
			}
			assert.equal(dirs.size, 8);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
});

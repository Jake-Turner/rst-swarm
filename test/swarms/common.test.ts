import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runDir, writeLabBroken } from "../../src/swarms/common.ts";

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

describe("writeLabBroken", () => {
	it("outcome says lab-broken, $0, and names each failed probe", () => {
		const dir = mkdtempSync(join(tmpdir(), "labbroken-"));
		try {
			writeLabBroken(dir, "jobfind", [{ name: "pytest", detail: "No such file" }]);
			const o = JSON.parse(readFileSync(join(dir, "outcome.json"), "utf8"));
			assert.equal(o.reason, "lab-broken");
			assert.equal(o.costUsd, 0);
			assert.deepEqual(o.errors, ["lab jobfind: pytest: No such file"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

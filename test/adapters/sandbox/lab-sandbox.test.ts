// test/adapters/sandbox/lab-sandbox.test.ts
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";
import { sandboxProbeRunner } from "../../../src/adapters/sandbox/lab-probe.ts";
import { sandboxedShellFor } from "../../../src/adapters/ttech/gate.ts";
import { gateCommandFor, parseLabContract } from "../../../src/core/lab-contract.ts";
import { needsBwrap } from "./capability.ts";

function lab() {
	const top = mkdtempSync(join(tmpdir(), "lab-"));
	const root = join(top, "repo");
	const venvBin = join(root, ".venv", "bin");
	mkdirSync(venvBin, { recursive: true });
	const real = join(venvBin, "runner");
	writeFileSync(real, "#!/bin/sh\necho REAL\n");
	chmodSync(real, 0o755);
	const wt = join(top, "wt", "swarm", "a");
	mkdirSync(join(wt, "bin"), { recursive: true });
	for (const shim of [join(wt, "runner"), join(wt, "bin", "runner")]) {
		writeFileSync(shim, "#!/bin/sh\necho FAKE\n");
		chmodSync(shim, 0o755);
	}
	const c = parseLabContract({
		project: "p",
		root,
		runner: [real],
		readOnly: [join(root, ".venv")],
		probes: [{ name: "runner", argv: [real], timeoutMs: 10_000 }],
	});
	return { root, wt, real, c };
}

test("lab gate: the declared runner runs, not a same-named shim in the worktree", { skip: needsBwrap }, () => {
	const { root, wt, c } = lab();
	const r = sandboxedShellFor(root, { roOver: c.readOnly })(wt, `PATH=./bin:.:$PATH ${gateCommandFor(c)}`);
	assert.ok(r.ok, r.out);
	assert.match(r.out, /REAL/);
	assert.doesNotMatch(r.out, /FAKE/);
});

test("lab gate: readOnly stays read-only inside the writable repo root", { skip: needsBwrap }, () => {
	const { root, real, c } = lab();
	const shell = sandboxedShellFor(root, { roOver: c.readOnly });
	assert.equal(shell(root, `echo hacked > ${JSON.stringify(real)}`).ok, false);
	assert.equal(shell(root, "touch elsewhere.txt").ok, true, "the rest of root stays writable");
});

test(
	"worker sandbox: a worker cannot overwrite the repo's runner (root is read-only to workers)",
	{ skip: needsBwrap },
	() => {
		const { root, wt, real } = lab();
		// The same spec shape build.ts's sandboxOf gives builders: ro [root], rw [worktree].
		const cmd = sandboxCommand({ ro: [root], rw: [wt], cwd: wt }, `echo hacked > ${JSON.stringify(real)}`);
		assert.throws(() => execSync(cmd, { stdio: "pipe" }));
	},
);

test("lab probe runner: pass, fail, and a timeout that cuts a slow probe short", { skip: needsBwrap }, async () => {
	const { root, c } = lab();
	const run = sandboxProbeRunner(root, c.readOnly);
	assert.equal((await run(["/bin/true"], 10_000)).ok, true);
	assert.equal((await run(["/nonexistent/tool"], 10_000)).ok, false);
	const t0 = Date.now();
	assert.equal((await run(["/bin/sleep", "20"], 500)).ok, false);
	assert.ok(Date.now() - t0 < 10_000, "timed out quickly");
});

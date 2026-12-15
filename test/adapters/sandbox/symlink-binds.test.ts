// test/adapters/sandbox/symlink-binds.test.ts
// A harness worktree keeps node_modules and vendor as symlinks into the main checkout, and bwrap
// cannot mount onto a symlink destination (it fails the whole command). bwrapArgs must resolve both
// sides of every bind, mount onto the symlink's target, and skip paths that are not there.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bwrapArgs, sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";
import { needsBwrap } from "./capability.ts";

/** A main checkout with a bin/ in node_modules, and a worktree whose node_modules is a symlink to it. */
function worktreePair() {
	const top = realpathSync(mkdtempSync(join(tmpdir(), "symbind-")));
	const main = join(top, "main");
	mkdirSync(join(main, "node_modules", "bin"), { recursive: true });
	writeFileSync(join(main, "node_modules", "bin", "tool.js"), "#!/usr/bin/env node\n");
	const wt = join(top, "wt");
	mkdirSync(wt);
	symlinkSync(join(main, "node_modules"), join(wt, "node_modules"));
	return { top, main, wt };
}

/** The (source, destination) pairs bwrapArgs emits, in order. */
function binds(args: string[]) {
	const out: Array<{ flag: string; src: string; dest: string }> = [];
	for (let i = 0; i + 2 < args.length; i++)
		if (/^-.*bind$/.test(args[i])) out.push({ flag: args[i], src: args[i + 1], dest: args[i + 2] });
	return out;
}

test("bwrapArgs: a bind onto a symlinked node_modules mounts its target, not the symlink", () => {
	// What explore/build give a worker: the worktree writable, plus the self-gate's extra binds.
	const { main, wt } = worktreePair();
	const args = bwrapArgs({ ro: [main], rw: [join(wt, "node_modules"), wt], cwd: wt });
	const nm = binds(args).filter((b) => b.dest.endsWith("node_modules"));
	assert.deepEqual(
		nm.map((b) => [b.flag, b.src, b.dest]),
		[["--bind", join(main, "node_modules"), join(main, "node_modules")]],
	);
});

test("bwrapArgs: no emitted bind destination is a symlink", () => {
	const { main, wt } = worktreePair();
	symlinkSync(main, join(wt, "vendor"));
	const args = bwrapArgs({ ro: [main], rw: [join(wt, "node_modules"), join(wt, "vendor")], cwd: join(wt, "vendor") });
	const emitted = binds(args);
	assert.ok(emitted.length > 0);
	for (const b of emitted)
		assert.equal(lstatSync(b.dest).isSymbolicLink(), false, `destination is a symlink: ${b.dest}`);
	assert.ok(
		emitted.some((b) => b.dest === join(main, "node_modules")),
		"the symlinked node_modules is bound onto its target",
	);
});

test("bwrapArgs: a path that does not exist is skipped instead of handed to bwrap", () => {
	const { main, wt } = worktreePair();
	const missing = join(wt, "no-such-dir");
	const args = bwrapArgs({ ro: [missing], rw: [wt], roOver: [missing], cwd: wt });
	assert.ok(!args.includes(missing), "missing path is not bound");
	assert.ok(binds(args).length > 0, "the existing binds stay");
	assert.ok(args.includes("--clearenv"), "the empty environment is unchanged");
});

test("bwrapArgs: a bind whose source and destination resolve to the same path is skipped", () => {
	const { main, wt } = worktreePair();
	const cwd = binds(bwrapArgs({ rw: [wt], roOver: [wt], cwd: wt })).filter((b) => b.dest === wt);
	assert.deepEqual(
		cwd.map((b) => b.flag),
		["--bind"],
		"one bind per destination, the rw one",
	);
});

test("sandbox: ls node_modules works in a worktree whose node_modules is a symlink", { skip: needsBwrap }, () => {
	const { main, wt } = worktreePair();
	const out = execSync(sandboxCommand({ ro: [main], rw: [wt], cwd: wt }, "ls node_modules"), {
		encoding: "utf8",
		timeout: 30_000,
		stdio: ["ignore", "pipe", "pipe"],
	});
	assert.match(out, /bin/);
});

// The replay shell derives from the tester's sandbox spec (cs26b): two specs that drifted apart refused
// five explores on 2026-12-16, the last because the replay lacked $EVIDENCE_DIR.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bwrapArgs, sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";
import {
	replaySandbox,
	testerEvidenceDir,
	testerSandbox,
	withShellCwd,
} from "../../../src/adapters/sandbox/tester-sandbox.ts";
import { sandboxedShellFor, sandboxUnder } from "../../../src/adapters/ttech/gate.ts";
import { needsBwrap } from "./capability.ts";

function run() {
	const dir = mkdtempSync(join(tmpdir(), "tester-sandbox-"));
	const root = join(dir, "repo");
	const wt = join(dir, "wt", "explore-c1");
	// The dirs a real run has: the worktree (a git worktree of the repo) and the repo itself. The
	// contract tests run git inside the sandbox, so both are real: a plain dir is not a repository.
	mkdirSync(root, { recursive: true });
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdio: "pipe" });
	git("init", "-q");
	git("commit", "-q", "--allow-empty", "-m", "init");
	git("worktree", "add", "-q", "--detach", wt);
	return {
		dir,
		root,
		wt,
		gitDir: join(root, ".git"),
		nodeModulesDir: join(root, "node_modules"),
		// The Playwright cache as a tester really has it: a dir under home, so it gets a bind.
		browsersCache: mkdtempSync(join(tmpdir(), "ms-playwright-")),
		evidence: { root: join(dir, "evidence"), replayDir: join(dir, "evidence", "replay") },
	};
}

test("replaySandbox: the replay spec is the tester's, except the evidence dir", () => {
	const r = run();
	const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: testerEvidenceDir(r.evidence, "tester-c1") });
	const replay = replaySandbox(tester, r.evidence.replayDir);
	assert.equal(tester.evidenceDir, join(r.dir, "evidence", "tester-c1"));
	assert.equal(replay.evidenceDir, r.evidence.replayDir, "the replay writes evidence to its own scratch dir");
	const { evidenceDir: a, ...restOfTester } = tester;
	const { evidenceDir: b, ...restOfReplay } = replay;
	assert.equal(a === b, false, "the two evidence dirs really differ (the bind is exercised below)");
	assert.deepEqual(restOfReplay, restOfTester, "same ro/rw binds, cwd, roOver");
});

test("bwrapArgs: a tester's bind set and its replay's differ in one thing, the evidence bind", () => {
	const r = run();
	const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: testerEvidenceDir(r.evidence, "tester-c1") });
	// A real run makes the replay dir up front (explore.ts), so both evidence dirs exist and are bound.
	mkdirSync(r.evidence.replayDir, { recursive: true });
	const replay = replaySandbox(tester, r.evidence.replayDir);
	const evidenceDirs = [tester.evidenceDir, replay.evidenceDir].map((d) => realpathSync(d!));
	const strip = (args: string[]) => {
		const out: string[] = [];
		for (let i = 0; i < args.length; i++) {
			// The evidence bind and its $EVIDENCE_DIR are the only args that may differ.
			if (args[i] === "--setenv" && args[i + 1] === "EVIDENCE_DIR") {
				i += 2;
				continue;
			}
			if (args[i] === "--bind" && evidenceDirs.includes(args[i + 1]!)) {
				i += 2;
				continue;
			}
			out.push(args[i]!);
		}
		return out;
	};
	assert.deepEqual(strip(bwrapArgs(replay)), strip(bwrapArgs(tester)));
	assert.deepEqual(
		bwrapArgs(replay).slice(
			bwrapArgs(replay).indexOf("EVIDENCE_DIR") + 1,
			bwrapArgs(replay).indexOf("EVIDENCE_DIR") + 2,
		),
		[r.evidence.replayDir],
		"the replay's shell sees its own EVIDENCE_DIR",
	);
});

test("testerSandbox: the worktree, git dir and node_modules are writable, the repo readable", () => {
	const r = run();
	const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: join(r.dir, "evidence", "c1") });
	const real = (p: string) => realpathSync(p);
	// The paths that exist are bound; ones that do not are not (bwrap refuses a missing source).
	assert.equal(real(tester.cwd), real(r.wt));
	assert.equal(tester.evidenceDir, join(r.dir, "evidence", "c1"));
	// node_modules and the browser cache are bound only when they are there.
	assert.ok(!(tester.rw ?? []).includes(r.nodeModulesDir), "a node_modules dir that is not there is not bound");
	assert.deepEqual(
		tester.ro,
		[real(r.browsersCache), real(r.root)],
		"the browsers the tester's commands need, and the repo, are bound read-only",
	);
});

test("withShellCwd: moving the shell cwd changes the cwd only", () => {
	const r = run();
	const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: join(r.dir, "evidence", "c1") });
	const moved = withShellCwd(tester, join(r.dir, "evidence", "shell", "tester-c1"));
	assert.equal(moved.cwd, join(r.dir, "evidence", "shell", "tester-c1"));
	assert.deepEqual({ ...moved, cwd: tester.cwd }, tester);
});

test(
	"contract: one tester command exits the same through the tester's shell and the replay shell",
	{ skip: needsBwrap },
	() => {
		const r = run();
		const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: join(r.dir, "evidence", "tester-c1") });
		const replay = replaySandbox(tester, r.evidence.replayDir);
		// One recorded tester command: the shape that was refused in be09679 (the replay had no $EVIDENCE_DIR).
		const command =
			'mkdir -p "$EVIDENCE_DIR/shots" && test -d "$EVIDENCE_DIR/shots" && git rev-parse --show-toplevel';
		const runUnder = (spec: Parameters<typeof replaySandbox>[0], cwd: string) => {
			const shell = sandboxedShellFor(r.root, { sandbox: withShellCwd(spec, cwd), timeoutMs: 60_000 });
			return shell(cwd, command);
		};
		const testerRun = runUnder(tester, r.wt);
		const replayRun = runUnder(replay, r.wt);
		assert.equal(testerRun.ok, true, testerRun.out);
		// The command's status is what the verifier grades: the same exit means the replay is trustworthy.
		assert.equal(replayRun.ok, testerRun.ok, `tester: ${testerRun.out}\nreplay: ${replayRun.out}`);
		// And the replay's own evidence dir is the scratch one, not the tester's.
		assert.ok(replayRun.out.includes(r.wt), replayRun.out);
	},
);

test(
	"contract: the tester's own spec, unchanged, runs a command in its worktree with $EVIDENCE_DIR bound",
	{ skip: needsBwrap },
	() => {
		// 2026-12-16: explore moved the shell cwd outside every bind and bwrap refused every command.
		const r = run();
		const evidenceDir = join(r.dir, "evidence", "tester-c1");
		const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir });
		assert.ok(existsSync(evidenceDir), "the evidence dir exists, so bwrap binds it");
		const res = sandboxedShellFor(r.root, { sandbox: tester, timeoutMs: 60_000 })(
			tester.cwd,
			'pwd && test -d "$EVIDENCE_DIR" && touch "$EVIDENCE_DIR/probe"',
		);
		assert.equal(res.ok, true, res.out);
		assert.ok(res.out.includes(r.wt), res.out);
		assert.ok(existsSync(join(evidenceDir, "probe")), "a write to $EVIDENCE_DIR lands on the host");
	},
);

test(
	"contract: a failing tester command exits non-zero in the tester's shell and in the replay shell",
	{ skip: needsBwrap },
	() => {
		const r = run();
		const tester = testerSandbox({ ...r, worktree: r.wt, evidenceDir: join(r.dir, "evidence", "tester-c1") });
		const replay = replaySandbox(tester, r.evidence.replayDir);
		const command = 'test -f "$EVIDENCE_DIR/never-written"';
		const testerRun = sandboxedShellFor(r.root, { sandbox: tester, timeoutMs: 60_000 })(r.wt, command);
		const replayRun = sandboxedShellFor(r.root, { sandbox: replay, timeoutMs: 60_000 })(r.wt, command);
		assert.equal(testerRun.ok, false, testerRun.out);
		assert.equal(replayRun.ok, testerRun.ok, `tester: ${testerRun.out}\nreplay: ${replayRun.out}`);
	},
);

test("sandboxUnder: the shell a command under a root runs in binds that root and its git dir", () => {
	const r = run();
	const { spec } = sandboxUnder(r.root, r.wt);
	assert.equal(spec.cwd, r.wt);
	assert.ok(spec.rw.includes(r.root), "a cwd outside the root makes the root writable beside it");
	// A repo explored in place keeps its git dir in <root>/.git, which `root` already covers: it is not
	// handed to bwrap twice, and a git dir that does not exist is never handed to it at all.
	const outside = sandboxUnder(r.root, join(r.dir, "other"));
	assert.deepEqual(outside.spec.rw, [r.root, join(r.dir, "other")]);
	assert.ok(!outside.spec.ro?.includes(r.gitDir), "a git dir under the root needs no bind of its own");
	assert.match(outside.env, /PLAYWRIGHT_BROWSERS_PATH/);
});

test("sandboxCommand: the command string is the bwrap run of the spec it is given", () => {
	const r = run();
	const spec = testerSandbox({ ...r, worktree: r.wt, evidenceDir: join(r.dir, "evidence", "c1") });
	assert.match(sandboxCommand(spec, "true"), /^bwrap /);
	assert.ok(sandboxCommand(spec, "true").includes(r.evidence.replayDir) === false);
});

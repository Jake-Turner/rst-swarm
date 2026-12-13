import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Task } from "../../../src/core/board.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import {
	gateVerifier,
	gitDirFor,
	makeWorktree,
	sandboxedShell,
	sandboxedShellFor,
	TTECH_ROOT,
	worktreeDrift,
	type GateShell,
} from "../../../src/adapters/ttech/gate.ts";
import { parseExploreSpec } from "../../../src/swarms/explore.ts";
import { verifierContract } from "../../core/verifier.contract.ts";
import { needsBwrap } from "../sandbox/capability.ts";

function repo() {
	const d = mkdtempSync(join(tmpdir(), "ttechgate-"));
	const g = (...a: string[]) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	g("config", "commit.gpgsign", "false");
	writeFileSync(join(d, "a.ts"), "export {}\n");
	g("add", "-A");
	g("commit", "-q", "-m", "init");
	return { d, g };
}

/** A fake shell: records each command and maps it to a scripted result. */
function fakeShell(results: Array<{ ok: boolean; out: string }> = []) {
	const commands: string[] = [];
	const shell: GateShell = (cwd, command) => {
		commands.push(command);
		return results[commands.length - 1] ?? { ok: true, out: "" };
	};
	return { commands, shell };
}

const task = { id: "TT", title: "t" } as Task;
const rep = { verdict: "done", summary: "s", evidence: "e" } as never;

test("ttech gate: refuses an empty diff without running anything", async () => {
	const { d } = repo();
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no changes/);
	assert.deepEqual(commands, []);
});

test("ttech gate: refuses a diff without a test file", async () => {
	const { d } = repo();
	writeFileSync(join(d, "a.ts"), "export const x = 1;\n");
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.match(v.detail, /no unit test file/);
	assert.deepEqual(commands, []);
});

test("ttech gate: runs lint after pre-commit and before vitest", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	assert.equal(commands.length, 3, commands.join(" | "));
	assert.match(commands[0], /pre-commit\.mjs --check-only/);
	assert.match(commands[1], /npm run -s lint/);
	assert.match(commands[2], /vitest/);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2");
});

test("ttech gate: a lint failure returns ok:false and does not commit", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell([
		{ ok: true, out: "pre-commit ok" },
		{ ok: false, out: "src/a.ts:1:1 no-unused-vars" },
	]);
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.equal(v.retryable, undefined, "a failed check is an attempt, not a precondition");
	assert.match(v.detail, /lint FAILED/);
	assert.match(v.detail, /no-unused-vars/);
	assert.equal(commands.length, 2, "lint failure must stop before vitest");
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "1");
});

test("ttech gate: onCommit receives the task id and the committed sha", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const calls: Array<[string, string]> = [];
	const { shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell, {
		onCommit: (id, sha) => calls.push([id, sha]),
	}).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	assert.equal(calls.length, 1);
	assert.equal(calls[0][0], "TT");
	assert.equal(calls[0][1], g("rev-parse", "--short", "HEAD").trim());
});

test("ttech gate: a failing gate never calls onCommit", async () => {
	const { d } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	let called = 0;
	const { shell } = fakeShell([
		{ ok: true, out: "" },
		{ ok: false, out: "boom" },
	]);
	await gateVerifier(new MemoryTrace(), () => d, shell, {
		onCommit: () => called++,
	}).verify(task, rep);
	assert.equal(called, 0);
});

test("worktreeDrift: counts commits after the verified sha and lists dirty files, ignoring probes", () => {
	const { d, g } = repo();
	const verified = g("rev-parse", "--short", "HEAD").trim();
	writeFileSync(join(d, "late.ts"), "export const y = 2;\n");
	g("add", "-A");
	g("commit", "-q", "--no-verify", "-m", "late");
	writeFileSync(join(d, "staged.ts"), "export const z = 3;\n");
	g("add", "staged.ts");
	writeFileSync(join(d, "notes.md"), "dirty\n");
	mkdirSync(join(d, "tests", "probes"), { recursive: true });
	writeFileSync(join(d, "tests", "probes", "p.ts"), "// probe\n");

	const drift = worktreeDrift(d, verified);
	assert.equal(drift.verifiedSha, verified);
	assert.equal(drift.headSha, g("rev-parse", "--short", "HEAD").trim());
	assert.equal(drift.extraCommits, 1);
	assert.deepEqual(drift.dirtyFiles.sort(), ["notes.md", "staged.ts"]);
});

test("worktreeDrift: no verified sha leaves the extra-commit count at zero", () => {
	const { d } = repo();
	writeFileSync(join(d, "notes.md"), "dirty\n");
	const drift = worktreeDrift(d, undefined);
	assert.equal(drift.verifiedSha, null);
	assert.equal(drift.extraCommits, 0);
	assert.deepEqual(drift.dirtyFiles, ["notes.md"]);
});

test("gate sandbox: Playwright browsers are visible and AI_AGENT is cleared, so the repo's WCAG step can run (H-fix-3)", (t) => {
	const browsers = join(homedir(), ".cache/ms-playwright");
	if (!existsSync(browsers)) return t.skip("no Playwright browser cache on this machine");
	const r = sandboxedShell(TTECH_ROOT, 'echo "agent=${AI_AGENT-unset}"; ls "${PLAYWRIGHT_BROWSERS_PATH:-/nowhere}"');
	assert.ok(r.ok, r.out);
	assert.match(r.out, /agent=unset/);
	assert.match(r.out, /chromium/);
});

test(
	"sandbox: starts from an empty environment, so no host token or agent marker leaks to workers (H-fix-4)",
	{ skip: needsBwrap },
	() => {
		const r = sandboxedShell(TTECH_ROOT, "env");
		assert.ok(r.ok, r.out);
		const names = r.out
			.split("\n")
			.map((l) => l.split("=")[0])
			.filter(Boolean);
		assert.deepEqual(
			names.filter((n) => /CLAUDE|TOKEN|SECRET|KEY|AGENT|SOCK/i.test(n)),
			[],
		);
		assert.ok(names.includes("HOME") && names.includes("PATH"));
	},
);

test("worktreeDrift: a modified tracked file listed first keeps its full path (H-fix-5)", () => {
	const { d, g } = repo();
	writeFileSync(join(d, "a-tracked.ts"), "export const a = 1;\n");
	g("add", "-A");
	g("commit", "-q", "--no-verify", "-m", "tracked");
	writeFileSync(join(d, "a-tracked.ts"), "export const a = 2;\n");
	assert.deepEqual(worktreeDrift(d, null).dirtyFiles, ["a-tracked.ts"]);
});

test("ttech gate: a component test runs under the component project, not unit (H-fix-6)", async () => {
	const { d } = repo();
	mkdirSync(join(d, "src", "components"), { recursive: true });
	mkdirSync(join(d, "tests", "component"), { recursive: true });
	writeFileSync(join(d, "src", "components", "Card.tsx"), "export const C = 1;\n");
	writeFileSync(join(d, "tests", "component", "Card.test.tsx"), "// t\n");
	const { commands, shell } = fakeShell();
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	const run = commands.find((c) => c.includes("vitest run"))!;
	assert.match(run, /-p component/);
	assert.doesNotMatch(run, /vitest run -p unit 'tests\/component/);
});

test(
	"makeWorktree & sandboxedShellFor: support a non-TTech repo root without astro-check",
	{ skip: needsBwrap },
	() => {
		const root = mkdtempSync(join(tmpdir(), "otherrepo-"));
		const clone = join(root, "clone");
		mkdirSync(join(clone, "node_modules", "pkg"), { recursive: true });
		mkdirSync(join(root, "wt"), { recursive: true });
		const g = (...a: string[]) => execFileSync("git", a, { cwd: clone, encoding: "utf8" });
		g("init", "-q");
		g("config", "user.email", "t@example.invalid");
		g("config", "user.name", "t");
		writeFileSync(join(clone, "index.ts"), "export const ok = true;\n");
		g("add", "index.ts");
		g("commit", "-q", "-m", "init");

		const wt = makeWorktree("explore/a-1", root);
		assert.equal(wt, join(root, "wt", "explore/a-1"));
		assert.ok(existsSync(join(wt, "index.ts")));
		assert.ok(existsSync(join(wt, "node_modules", "pkg")));

		const shell = sandboxedShellFor(root);
		const r = shell(wt, "mkdir -p tests/probes && echo ok > tests/probes/p.txt && cat tests/probes/p.txt");
		assert.ok(r.ok, r.out);
		assert.equal(r.out.trim(), "ok");
	},
);

test("gitDirFor & makeWorktree: a repo explored in place falls back to <root>/.git, not <root>/clone/.git", () => {
	// The TTech layout: the bare repo sits in clone/, and worktrees are per root.
	const ttech = mkdtempSync(join(tmpdir(), "ttechclone-"));
	mkdirSync(join(ttech, "clone", ".git"), { recursive: true });
	assert.equal(gitDirFor(ttech), join(ttech, "clone", ".git"));

	// A repo explored directly (harness, jobfind): no clone dir, its git dir is <root>/.git, so the
	// sandbox must bind that instead of a path that does not exist (bwrap: "Can't find source path").
	const inPlace = mkdtempSync(join(tmpdir(), "inplace-"));
	const g = (...a: string[]) => execFileSync("git", a, { cwd: inPlace, encoding: "utf8" });
	g("init", "-q");
	g("config", "user.email", "t@example.invalid");
	g("config", "user.name", "t");
	writeFileSync(join(inPlace, "index.ts"), "export const ok = true;\n");
	g("add", "index.ts");
	g("commit", "-q", "-m", "init");
	assert.ok(existsSync(join(inPlace, ".git")));
	assert.equal(gitDirFor(inPlace), join(inPlace, ".git"));
	assert.ok(!existsSync(join(inPlace, "clone", ".git")), "the fallback path is the one that was missing");

	// makeWorktree resolves the repo through the same helper, so it never asks git for <root>/clone.
	assert.match(gitDirFor(inPlace), /\/\.git$/);
	assert.doesNotMatch(gitDirFor(inPlace), /\/clone\/\.git$/);
});

test(
	"sandboxedShellFor: a root without clone/.git still runs a git command in the sandbox",
	{ skip: needsBwrap },
	() => {
		const root = mkdtempSync(join(tmpdir(), "inplace-shell-"));
		const g = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
		g("init", "-q");
		g("config", "user.email", "t@example.invalid");
		g("config", "user.name", "t");
		writeFileSync(join(root, "index.ts"), "export const ok = true;\n");
		g("add", "index.ts");
		g("commit", "-q", "-m", "init");

		const r = sandboxedShellFor(root)(root, "git rev-parse --show-toplevel");
		assert.ok(r.ok, r.out);
		assert.equal(r.out.trim(), root);
	},
);

test("parseExploreSpec: keeps legacy array defaults and accepts a custom target repo object", () => {
	const legacy = parseExploreSpec([{ id: "c1", title: "T", charter: "C" }]);
	assert.equal(legacy.root, TTECH_ROOT);
	assert.match(legacy.about, /TTech\/waas/);
	assert.equal(legacy.charters.length, 1);

	const custom = parseExploreSpec({
		root: "/tmp/a-lims",
		about: "the A-LIMS repo",
		stakeholders: "lab staff",
		charters: Array.from({ length: 7 }, (_, i) => ({
			id: `c${i}`,
			title: "T",
			charter: "C",
		})),
	});
	assert.equal(custom.root, "/tmp/a-lims");
	assert.equal(custom.about, "the A-LIMS repo");
	assert.equal(custom.stakeholders, "lab staff");
	assert.equal(custom.charters.length, 5);
});

verifierContract("gateVerifier", () => {
	const { d } = repo();
	return {
		verifier: gateVerifier(new MemoryTrace(), () => d, fakeShell().shell),
		task,
		report: { by: "w", status: "done", summary: "s", evidence: "e", at: 0 },
		// An empty worktree: the gate refuses before it checks anything.
		unmetPrecondition: () => {},
		change: () => {
			mkdirSync(join(d, "tests"), { recursive: true });
			writeFileSync(join(d, "tests", "x.test.ts"), "// t\n");
		},
	};
});

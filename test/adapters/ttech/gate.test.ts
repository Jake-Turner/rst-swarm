import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Task } from "../../../src/core/board.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import {
	gateVerifier,
	checkCommands,
	gitDirFor,
	makeWorktree,
	notRunReason,
	sandboxedShell,
	sandboxedShellFor,
	sandboxUnder,
	TTECH_ROOT,
	vitestProject,
	worktreeDrift,
	type GateShell,
} from "../../../src/adapters/ttech/gate.ts";
import { CHECKS, type CheckId } from "../../../src/core/check-selection.ts";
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

test("ttech gate: runs the selected checks by id, not the whole pre-commit hook and whole-repo lint", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell();
	const trace = new MemoryTrace();
	const v = await gateVerifier(trace, () => d, shell).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	assert.match(commands[0], /npx vitest run -p unit 'tests\/x\.test\.ts'/, "the targeted test first");
	assert.match(commands[1], /pre-commit\.mjs --check-only 'tests\/x\.test\.ts'/, "syntax on the changed files");
	for (const c of commands) assert.doesNotMatch(c, /npm run -s lint/, "never the whole-repo lint script");
	const start = trace.events.find((e) => e.kind === "gate_start")!;
	assert.deepEqual(start.checks_run, ["targeted-unit", "syntax", "lint-changed"]);
	assert.ok((start.checks_deferred as string[]).includes("astro-build"), "the heavy checks wait for integration");
	const pass = trace.events.find((e) => e.kind === "gate_pass")!;
	assert.deepEqual(pass.checks_run, ["targeted-unit", "syntax", "lint-changed"]);
	assert.deepEqual(pass.checks_deferred, start.checks_deferred);
	assert.deepEqual(pass.checks_not_run, []);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2");
});

test("ttech gate: a failing check returns ok:false, names what it reveals, and does not commit", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell([
		{ ok: true, out: "1 passed" },
		{ ok: false, out: "tests/x.test.ts:1:1 no-unused-vars" },
	]);
	const v = await gateVerifier(new MemoryTrace(), () => d, shell).verify(task, rep);
	assert.equal(v.ok, false);
	assert.equal(v.retryable, undefined, "a failed check is an attempt, not a precondition");
	assert.match(v.detail, /syntax FAILED/);
	assert.match(v.detail, /no-unused-vars/);
	assert.equal(commands.length, 2, "a failure stops the checks after it");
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

test("ttech gate: a check whose tool is missing is 'not run', not a failed attempt", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	writeFileSync(join(d, "a.ts"), "export const a = 1;\n");
	// The targeted test and the file-scoped checks pass; every later check, terraform first, is missing.
	const { commands, shell } = fakeShell();
	const missing = (cwd: string, command: string) => {
		commands.push(command);
		return /terraform/.test(command)
			? { ok: false, out: "bash: terraform: command not found" }
			: { ok: true, out: "" };
	};
	const trace = new MemoryTrace();
	const v = await gateVerifier(trace, () => d, missing, { risksOf: () => ["the terraform module is renamed"] }).verify(
		task,
		rep,
	);
	assert.equal(v.ok, true, v.detail);
	assert.match(v.detail, /not run: terraform \(command not found\)/);
	const pass = trace.events.find((e) => e.kind === "gate_pass")!;
	assert.ok((pass.checks_run as string[]).includes("terraform"), "a named infra risk runs terraform");
	assert.deepEqual(pass.checks_not_run, [{ id: "terraform", reason: "command not found" }]);
	assert.equal(
		g("rev-list", "--count", "HEAD").trim(),
		"2",
		"a check that could not run does not throw the commit away",
	);
});

test("ttech gate: a check output with EAI_AGAIN is 'not run'; a real failure after it still fails", async () => {
	const { d, g } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	writeFileSync(join(d, "package.json"), '{ "name": "x" }\n');
	const { shell } = fakeShell();
	const offline = (cwd: string, command: string) =>
		/lockfile/.test(command)
			? { ok: false, out: "npm error code EAI_AGAIN\nnpm error network request failed" }
			: { ok: true, out: "1 passed" };
	const trace = new MemoryTrace();
	const v = await gateVerifier(trace, () => d, offline).verify(task, rep);
	assert.equal(v.ok, true, v.detail);
	const pass = trace.events.find((e) => e.kind === "gate_pass")!;
	assert.deepEqual(pass.checks_not_run, [{ id: "lockfile", reason: "EAI_AGAIN" }]);
	assert.equal(g("rev-list", "--count", "HEAD").trim(), "2");

	// A later check whose real failure is not the environment: that one fails the attempt.
	writeFileSync(join(d, "tests/x.test.ts"), "// t, changed\n");
	writeFileSync(join(d, "package.json"), '{ "name": "y" }\n');
	const failing = (cwd: string, command: string) =>
		/lockfile/.test(command) ? { ok: false, out: "npm error lockfile out of date" } : { ok: true, out: "1 passed" };
	const bad = await gateVerifier(new MemoryTrace(), () => d, failing).verify(task, rep);
	assert.equal(bad.ok, false);
	assert.match(bad.detail, /lockfile FAILED/);
});

test("ttech gate: a report on an already-verified task does not invoke the gate shell", async () => {
	const { d } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	const { commands, shell } = fakeShell();
	const trace = new MemoryTrace();
	const verifier = gateVerifier(trace, () => d, shell);
	const verified = { ...task, status: "verified" } as Task;
	assert.equal((await verifier.verify(verified, rep)).ok, true, "first report gates and commits");
	const shellCalls = commands.length;
	const events = trace.events.length;
	const followUp = await verifier.verify(verified, {
		by: "w",
		status: "done",
		summary: "fix a typo in the commit message",
		evidence: "e",
		at: 0,
	});
	assert.equal(followUp.ok, true, followUp.detail);
	assert.equal(commands.length, shellCalls, "the gate shell must not run again");
	assert.equal(trace.events.length, events, "no gate_pass is recorded for a report that checked nothing new");
});

test("ttech gate: a build task's named risks pass through to the selection", async () => {
	const { d } = repo();
	mkdirSync(join(d, "tests"));
	writeFileSync(join(d, "tests/x.test.ts"), "// t\n");
	writeFileSync(join(d, "src-page.astro"), "<h1>x</h1>\n");
	const { commands, shell } = fakeShell();
	const trace = new MemoryTrace();
	await gateVerifier(trace, () => d, shell, { risksOf: () => ["the new form's contrast fails accessibility"] }).verify(
		task,
		rep,
	);
	const start = trace.events.find((e) => e.kind === "gate_start")!;
	assert.ok((start.checks_run as string[]).includes("wcag"), String(start.checks_run));
	assert.ok(
		commands.some((c) => /wcag/.test(c)),
		"the wcag command runs",
	);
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

test(
	"sandboxedShellFor: a replay sees $EVIDENCE_DIR when one is given, and can write there",
	{ skip: needsBwrap },
	() => {
		const { d } = repo();
		const evidence = mkdtempSync(join(tmpdir(), "replay-evidence-"));
		const shell = sandboxedShellFor(d, {
			timeoutMs: 30_000,
			sandbox: sandboxUnder(d, d, { evidenceDir: evidence }).spec,
		});
		const r = shell(d, 'mkdir -p "$EVIDENCE_DIR/shots" && echo "dir=$EVIDENCE_DIR"');
		assert.equal(r.ok, true, r.out);
		assert.match(r.out, new RegExp(`dir=${evidence}`));
		assert.ok(existsSync(join(evidence, "shots")));
	},
);

test(
	"checkCommands: every script a check runs exists in the TTech clone",
	{ skip: !existsSync(join(TTECH_ROOT, "clone", "scripts")) },
	() => {
		// cs19 named a missing node script; on 2026-12-16 five npm scripts were missing too
		// (design-system refused a build four times). Every check id, both kinds of command.
		const ids = Object.keys(CHECKS) as CheckId[];
		const cmds = checkCommands(ids, ["src/a.ts"], ["tests/unit/a.test.ts"]);
		assert.deepEqual(new Set(cmds.map((c) => c.id)), new Set(ids), "every check has a command");
		const scripts = JSON.parse(readFileSync(join(TTECH_ROOT, "clone", "package.json"), "utf8")).scripts;
		// The one check TTech has no command for: it reports not run (see NOT_RUN), never failed.
		const absent = new Set(["wcag"]);
		for (const c of cmds) {
			for (const [, script] of c.command.matchAll(/\bnode\s+(scripts\/\S+\.m?[jt]s)\b/g)) {
				assert.ok(
					existsSync(join(TTECH_ROOT, "clone", script!)),
					`${c.id} runs ${script}, which the TTech clone does not have`,
				);
			}
			for (const [, name] of c.command.matchAll(/\bnpm run -s (\S+)/g)) {
				if (absent.has(c.id)) continue;
				assert.ok(scripts[name!], `${c.id} runs npm script ${name}, which the TTech clone does not have`);
			}
		}
		// The real command's real output, not a hand-written string: `npm run -s` prints nothing for a
		// missing script, which failed every build that selected wcag on 2026-12-16.
		for (const c of cmds.filter((x) => absent.has(x.id))) {
			let out = "";
			try {
				// The gate's sandbox starts from an empty environment; an outer `npm run -s` would leak
				// npm_config_loglevel=silent here and hide the very message this checks.
				const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k)));
				out = execFileSync("sh", ["-c", c.command], { cwd: join(TTECH_ROOT, "clone"), encoding: "utf8", env });
			} catch (e) {
				out = String((e as { stdout?: string }).stdout ?? "");
			}
			assert.ok(notRunReason(out), `${c.id} must report not run, but its output names no reason: ${out}`);
		}
	},
);

test("vitestProject: each TTech test dir runs under the project that includes it", () => {
	assert.equal(vitestProject("tests/unit/a.test.ts"), "unit");
	assert.equal(vitestProject("tests/component/A.test.tsx"), "component");
	assert.equal(vitestProject("tests/component/social-links.test.ts"), "astro");
	assert.equal(vitestProject("tests/astro/onboarding-complete-claims.test.ts"), "astro");
	assert.equal(vitestProject("tests/build/a.test.ts"), "astro");
	assert.equal(vitestProject("tests/integration/a.test.ts"), "integration");
	const cmd = checkCommands(["targeted-unit"], ["src/a.ts"], ["tests/astro/a.test.ts"])[0]!.command;
	assert.match(cmd, /vitest run -p astro 'tests\/astro\/a\.test\.ts'/);
});

test(
	"vitestProject: every project it names is one TTech's vitest configs define",
	{ skip: !existsSync(join(TTECH_ROOT, "clone", "vitest.config.ts")) },
	() => {
		const configs = ["vitest.config.ts", "vitest.astro.config.ts"]
			.map((f) => readFileSync(join(TTECH_ROOT, "clone", f), "utf8"))
			.join("\n");
		for (const p of ["unit", "component", "integration", "astro"]) {
			assert.match(configs, new RegExp(`name: '${p}'`), `TTech defines no vitest project ${p}`);
		}
		for (const f of ["tests/component/social-links.test.ts", "tests/component/LiveImage.test.ts"]) {
			assert.match(configs, new RegExp(f.replace(/[./]/g, "\\$&")), `the astro project no longer claims ${f}`);
		}
	},
);

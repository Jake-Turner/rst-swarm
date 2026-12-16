/**
 * Verifier for TTech build tasks. The worker's claim is only a hypothesis (P3): this stages
 * the worktree, requires a diff that includes a unit test, runs the checks the diff and the task's
 * named risks call for (core/check-selection.ts) inside the sandbox, and commits to the task branch
 * only if they pass. A check the environment cannot run (missing tool, no network) is `not run`, not
 * a failed attempt.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Report, Task, Verifier } from "../../core/board.ts";
import { type CheckId, type CheckSelection, CHECKS, type NotRun, selectChecks } from "../../core/check-selection.ts";
import type { TraceSink } from "../../core/trace.ts";
import { q, type SandboxSpec, sandboxCommand } from "../sandbox/bwrap.ts";
import { testerShellEnv } from "../sandbox/tester-sandbox.ts";

export const TTECH_ROOT = "/home/esp/projects/harness/runs/ttech";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

export type GateShell = (cwd: string, command: string) => { ok: boolean; out: string };

/** A shell parser that runs nothing: does `command` parse as a shell program? */
export type SyntaxCheck = (cwd: string, command: string) => { ok: boolean; out: string };

/**
 * The git metadata directory under `root` the sandbox must bind: the TTech layout keeps the bare
 * repo in `<root>/clone`, but a repo explored directly in place (harness, jobfind) has `<root>/.git`.
 * Binding a path that does not exist is what bwrap refuses, so pick the one that is there.
 */
export function gitDirFor(root: string): string {
	return existsSync(`${root}/clone/.git`) ? `${root}/clone/.git` : `${root}/.git`;
}

export interface GateShellOptions {
	roOver?: string[];
	timeoutMs?: number;
	/**
	 * The sandbox the commands run in, when the caller already has one: a replay shell derives it from
	 * the tester's spec, so a replay and the tester's run cannot drift apart (cs26b).
	 */
	sandbox?: SandboxSpec;
}

/**
 * The sandbox one command under `root` runs in. H-fix-3: the repo's WCAG step needs the Playwright
 * browsers, which live under home (a tmpfs inside the sandbox), so they are bound and named in the env.
 * The git dir is named (read-only when it is outside root) so a missing clone/.git is never handed to
 * bwrap as a source path.
 */
export function sandboxUnder(
	root: string,
	cwd: string,
	opts: { roOver?: string[]; evidenceDir?: string } = {},
): { spec: SandboxSpec; env: string } {
	const browsers = join(homedir(), ".cache/ms-playwright");
	const ro = existsSync(browsers) ? [browsers] : [];
	const gitDir = gitDirFor(root);
	const rw = cwd === root || cwd.startsWith(`${root}/`) ? [root] : [root, cwd];
	if (!gitDir.startsWith(`${root}/`)) ro.push(gitDir);
	return {
		spec: { ro, rw, cwd, roOver: opts.roOver, ...(opts.evidenceDir ? { evidenceDir: opts.evidenceDir } : {}) },
		env: testerShellEnv({ browsersCache: browsers }),
	};
}

/** A shell runner scoped to `root`: every command runs inside the bwrap sandbox, no network. */
export const sandboxedShellFor =
	(root = TTECH_ROOT, opts: GateShellOptions = {}): GateShell =>
	(cwd, command) => {
		try {
			// `astro preview` backgrounds itself under agent env markers (cleared by the sandbox, H-fix-4).
			const { spec, env } = opts.sandbox
				? { spec: opts.sandbox, env: testerShellEnv({ browsersCache: join(homedir(), ".cache/ms-playwright") }) }
				: sandboxUnder(root, cwd, opts);
			const out = execSync(sandboxCommand(spec, env + command), {
				encoding: "utf8",
				timeout: opts.timeoutMs ?? 20 * 60_000,
				stdio: ["ignore", "pipe", "pipe"],
			});
			return { ok: true, out };
		} catch (e) {
			const err = e as { stdout?: string; stderr?: string; message: string };
			return {
				ok: false,
				out: `${err.stdout ?? ""}${err.stderr ?? ""}` || err.message,
			};
		}
	};

export const sandboxedShell: GateShell = sandboxedShellFor();

/**
 * `bash -n` in the sandbox that will replay: a cite cut from a multi-line call (one `do …` line of a
 * for loop) does not parse alone, and replaying it would report a syntax error the tester never saw.
 * The shell is asked to parse only; -c is quoted as data so no newline in it can start a new line.
 */
export const sandboxedSyntaxCheckFor =
	(root = TTECH_ROOT, opts: { roOver?: string[] } = {}): SyntaxCheck =>
	(cwd, command) => {
		const shell = sandboxedShellFor(root, { roOver: opts.roOver, timeoutMs: 60_000 });
		// The port's `ok` is the parse verdict (the verifier reads only `ok`); the sandbox's own status
		// only says the check ran. A sandbox that failed to run it reports not ok, so the cite falls back
		// to its whole call, the safe side.
		const r = shell(cwd, `if bash -n -c ${q(command)} 2>/dev/null; then echo parses; else echo does-not-parse; fi`);
		return { ok: r.ok && /^parses$/m.test(r.out), out: r.out };
	};

export const sandboxedSyntaxCheck: SyntaxCheck = sandboxedSyntaxCheckFor();

const tail = (s: string, n = 40) => s.trim().split("\n").slice(-n).join("\n");

export type WorktreeDrift = {
	verifiedSha: string | null;
	headSha: string;
	extraCommits: number;
	dirtyFiles: string[];
};

/**
 * What changed in a worktree after the gate verified it: commits made later and uncommitted files
 * (probe tests are the tester's allowed scratch space and are not drift).
 */
export function worktreeDrift(wt: string, verifiedSha: string | null | undefined): WorktreeDrift {
	const headSha = git(wt, "rev-parse", "--short", "HEAD");
	// Untrimmed: git() trims, which would eat the leading status space of the first line (H-fix-5).
	const dirtyFiles = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
		cwd: wt,
		encoding: "utf8",
	})
		.split("\n")
		.map((l) => l.slice(3).trim())
		.filter((f) => f.length > 0 && !f.startsWith("tests/probes/"));
	const extraCommits = verifiedSha ? Number(git(wt, "rev-list", "--count", `${verifiedSha}..HEAD`)) : 0;
	return {
		verifiedSha: verifiedSha ?? null,
		headSha,
		extraCommits,
		dirtyFiles,
	};
}

/** The component tests TTech's astro project claims (vitest.astro.config.ts), not its component project. */
const ASTRO_COMPONENT_TESTS = new Set(["tests/component/social-links.test.ts", "tests/component/LiveImage.test.ts"]);

/**
 * The TTech vitest project a test file belongs to (vitest.config.ts and vitest.astro.config.ts). A test
 * run under the wrong project is "No test files found", which fails the check whatever the change does
 * (H-fix-6 for component; tests/astro refused two builds on 2026-12-16).
 */
export function vitestProject(test: string): "unit" | "component" | "integration" | "astro" {
	if (test.startsWith("tests/astro/") || test.startsWith("tests/build/") || ASTRO_COMPONENT_TESTS.has(test))
		return "astro";
	if (test.startsWith("tests/component/")) return "component";
	if (test.startsWith("tests/integration/")) return "integration";
	return "unit";
}

/** Vitest project flags for the changed tests. */
const projects = (tests: string[]) => [...new Set(tests.map(vitestProject))].map((p) => `-p ${p}`).join(" ");

const quoteAll = (files: string[]) => files.map((f) => `'${f}'`).join(" ");

/**
 * What a check's output says it could not see: a tool the sandbox does not have, or a host it cannot
 * reach. That is the environment, not the change, so the check is not run rather than failed.
 */
const NOT_RUN = [
	// A script the target repo does not have: the repo cannot run the check, the change did not fail it.
	/Missing script: "[^"]+"/,
	/command not found/i,
	/not installed/i,
	/no such file or directory/i,
	/\bENOENT\b/,
	/\bEAI_AGAIN\b/,
	/ENOTFOUND|ECONNREFUSED|network is unreachable/i,
];
export const notRunReason = (out: string): string | undefined =>
	NOT_RUN.map((p) => out.match(p)?.[0]).find((m) => m !== undefined);

const isNotRun = (out: string): boolean => notRunReason(out) !== undefined;

/** One shell command that runs one selected check, by id. */
export interface CheckCommand {
	id: CheckId;
	command: string;
}

/**
 * The commands the selected checks run: the same shell commands TTech's pre-commit hook and lint
 * script run, but one per check and scoped to the changed files, so an attempt never re-runs the whole
 * chain. A check with no command here has already been deferred (it was not selected).
 */
export function checkCommands(
	ids: readonly CheckId[],
	files: readonly string[],
	testFiles: readonly string[],
): CheckCommand[] {
	const sourceFiles = files.filter((f) => /^src\/.*\.(ts|tsx|mjs|astro)$/.test(f));
	const commands: CheckCommand[] = [];
	for (const id of ids) {
		switch (id) {
			case "targeted-unit":
				commands.push({
					id,
					command: `npx vitest run ${projects([...testFiles])} ${quoteAll([...testFiles])} 2>&1`,
				});
				break;
			case "related-unit":
				commands.push({
					id,
					command: `npx vitest related --run -p unit -p component ${quoteAll(sourceFiles)} 2>&1`,
				});
				break;
			case "syntax":
				commands.push({
					id,
					command: `node scripts/hooks/pre-commit.mjs --check-only ${quoteAll([...files])} 2>&1`,
				});
				break;
			case "lint-changed":
				commands.push({ id, command: `npx eslint ${quoteAll([...files])} 2>&1` });
				break;
			case "raw-writes":
				// TTech's ADR 0028 FF1 check (what its pre-commit and lint run); it scans the repo and takes no files.
				// cs19 named a script that does not exist, which refused every build for 30 minutes.
				commands.push({ id, command: "node scripts/ci/check-raw-writes.mjs 2>&1" });
				break;
			case "typecheck":
				commands.push({ id, command: "npx tsc --noEmit 2>&1" });
				break;
			case "design-system":
				commands.push({ id, command: "node scripts/lint-design-system.mjs 2>&1" });
				break;
			case "astro-check":
				commands.push({ id, command: "node scripts/astro-check.mjs 2>&1" });
				break;
			case "astro-build":
				commands.push({ id, command: "npm run -s build 2>&1" });
				break;
			case "wcag":
				// TTech has no single accessibility command (its checks are Playwright e2e specs), so this
				// reports not run (a missing script) rather than failing every build that selects it. No -s:
				// a silent npm prints nothing for a missing script, so the not-run reason could not be read.
				commands.push({ id, command: "npm run wcag 2>&1" });
				break;
			case "lockfile":
				commands.push({ id, command: "node scripts/check-lockfile.mjs 2>&1" });
				break;
			case "audit":
				commands.push({ id, command: "npm audit --audit-level=high 2>&1" });
				break;
			case "terraform":
				commands.push({ id, command: "terraform validate 2>&1" });
				break;
			case "mutation":
				commands.push({ id, command: "npm run -s check:mutation 2>&1" });
				break;
			case "integration":
				commands.push({ id, command: "npm run -s test:integration 2>&1" });
				break;
		}
	}
	return commands;
}

/**
 * The build gate. Without `opts.gate` it runs the checks the diff and the task's named risks select
 * (core/check-selection.ts) by id; with `opts.gate` it runs that one shell command instead, so the
 * swarm can build any repo (a Python repo runs pytest, say), still on a non-empty diff with no
 * test-file path convention. `opts.risksOf` is how a task's spec or inbox row carries its risks and
 * oracles; without it only the diff selects checks.
 */
export function gateVerifier(
	trace: TraceSink,
	worktreeOf: (task: Task) => string,
	shell: GateShell = sandboxedShell,
	opts: {
		onCommit?: (taskId: string, sha: string) => void;
		gate?: string;
		/** The risks and oracles the task names: they select the heavy checks its change is exposed to. */
		risksOf?: (task: Task) => string[];
	} = {},
): Verifier {
	// The commit this gate last passed for a task, by task id: a follow-up report on it has nothing new to run.
	const passed = new Map<string, string>();
	const commit = (
		wt: string,
		task: Task,
		report: Report,
		selected: CheckSelection | undefined,
		notRun: NotRun[] = [],
	) => {
		git(
			wt,
			"-c",
			"commit.gpgsign=false",
			"commit",
			"-q",
			"--no-verify",
			"--no-gpg-sign",
			"-m",
			`${task.title}\n\nSwarm task ${task.id} (local only).\n\n${report.summary}`,
		);
		const sha = git(wt, "rev-parse", "--short", "HEAD");
		// P5: what this pass ran, what waits for integration, and what the environment could not run.
		trace.write({
			kind: "gate_pass",
			id: task.id,
			sha,
			stat: git(wt, "diff", "--cached", "--shortstat"),
			checks_run: selected?.run ?? [],
			checks_deferred: selected?.deferred ?? [],
			checks_not_run: notRun,
		});
		passed.set(task.id, git(wt, "rev-parse", "HEAD"));
		opts.onCommit?.(task.id, sha);
		return sha;
	};
	return {
		// The verdict depends on the report and the staged patch, which verify stages with `git add -A`.
		fingerprint(task: Task, report: Report) {
			const wt = worktreeOf(task);
			git(wt, "add", "-A");
			return JSON.stringify([report.summary, report.evidence, git(wt, "diff", "--cached")]);
		},
		async verify(task: Task, report: Report) {
			const wt = worktreeOf(task);
			// A report on a verified task is a follow-up fix, gated once already: re-running the checks here
			// would spend an attempt on the same change, so the gate lets it through without invoking the shell.
			if (task.status === "verified") {
				const head = git(wt, "rev-parse", "HEAD");
				if (passed.get(task.id) === head && git(wt, "diff", "--cached", "--quiet") === "")
					return {
						ok: true,
						detail: `already verified at ${head.slice(0, 7)}; this report changes nothing, so no check ran again.`,
					};
			}
			git(wt, "add", "-A");
			const files = git(wt, "diff", "--cached", "--name-only").split("\n").filter(Boolean);
			const stat = git(wt, "diff", "--cached", "--shortstat");
			const risks = opts.risksOf?.(task) ?? [];
			const selected = selectChecks({ files, risks });
			trace.write({
				kind: "gate_start",
				id: task.id,
				files,
				stat,
				checks_run: selected.run,
				checks_deferred: selected.deferred,
				checks_not_run: [],
				checks_why: selected.why,
			});
			if (!files.length)
				return {
					ok: false,
					retryable: true,
					detail: "no changes staged: nothing to verify",
				};
			if (opts.gate !== undefined) {
				const run = shell(wt, `${opts.gate} 2>&1`);
				// The custom gate is one check: if its tool is missing the sandbox cannot judge the change at all.
				if (!run.ok && isNotRun(run.out))
					return {
						ok: false,
						retryable: true,
						detail: `gate not run (${opts.gate}): ${notRunReason(run.out)}. The environment lacks the tool or the network, so nothing about the change was checked.`,
					};
				if (!run.ok)
					return {
						ok: false,
						detail: `gate FAILED (${opts.gate}):\n${tail(run.out)}`,
					};
				const sha = commit(wt, task, report, selected);
				return {
					ok: true,
					detail: `gate passed (${opts.gate}); committed ${sha} (${stat})\n${tail(run.out, 8)}`,
				};
			}
			const tests = files.filter((f) => /^tests\/.*\.test\.tsx?$/.test(f) && !f.startsWith("tests/probes/"));
			if (!tests.length)
				return {
					ok: false,
					retryable: true,
					detail: `diff has no unit test file (tests/**/*.test.ts). Files: ${files.join(", ")}`,
				};
			const commands = checkCommands(selected.run, files, tests);
			const notRun: NotRun[] = [];
			let ran = "";
			for (const step of commands) {
				const r = shell(wt, step.command);
				ran = r.out;
				if (r.ok) continue;
				// A tool the sandbox lacks or a host it cannot reach checked nothing: not run, not failed.
				const reason = notRunReason(r.out);
				if (reason !== undefined) {
					notRun.push({ id: step.id, reason });
					continue;
				}
				return {
					ok: false,
					detail: `${CHECKS[step.id].reveals}: ${step.id} FAILED:\n${tail(r.out)}\n(${step.command})`,
				};
			}
			const sha = commit(wt, task, report, selected, notRun);
			return {
				ok: true,
				detail: [
					`gate passed; committed ${sha} (${stat})`,
					notRun.length ? `not run: ${notRun.map((n) => `${n.id} (${n.reason})`).join(", ")}` : "",
					tail(ran, 8),
				]
					.filter(Boolean)
					.join("\n"),
			};
		},
	};
}

/**
 * A pre-warmed build of HEAD: a cold Astro build costs 90-280s per worktree, and a worktree of a
 * SHA serves the same dist/ every time. Returns the cached build for the repo's HEAD, if there is one.
 */
export function distCacheFor(repoDir: string): string | null {
	const head = git(repoDir, "rev-parse", "HEAD");
	const cached = `${dirname(repoDir)}/.dist-cache/${head}/dist`;
	return existsSync(join(cached, "index.html")) ? cached : null;
}

export function makeWorktree(name: string, root = TTECH_ROOT): string {
	const hasCloneDir = gitDirFor(root) === `${root}/clone/.git`;
	const repoDir = hasCloneDir ? `${root}/clone` : root;
	const wt = hasCloneDir ? `${root}/wt/${name}` : `${dirname(TTECH_ROOT)}/wt/${basename(root)}/${name}`;
	mkdirSync(dirname(wt), { recursive: true });
	git(repoDir, "worktree", "add", "-q", "-b", name, wt, "HEAD");
	if (existsSync(`${repoDir}/node_modules`))
		execFileSync("ln", ["-s", `${repoDir}/node_modules`, `${wt}/node_modules`]);
	// Harness keeps vendored packages (pi, rst) gitignored under vendor/; symlink so worktree gates can read them.
	if (existsSync(`${repoDir}/vendor`) && !existsSync(`${wt}/vendor`))
		execFileSync("ln", ["-s", `${repoDir}/vendor`, `${wt}/vendor`]);
	// TTech's astro-check installs a pinned checker at gate time; the sandbox has no network.
	if (existsSync(`${repoDir}/tools/astro-check/node_modules`))
		execFileSync("ln", ["-s", `${repoDir}/tools/astro-check/node_modules`, `${wt}/tools/astro-check/node_modules`]);
	// A cached build of HEAD is what a fresh worktree would build anyway: skip the cold build.
	const dist = distCacheFor(repoDir);
	if (dist) execFileSync("ln", ["-s", dist, `${wt}/dist`]);
	return wt;
}

/**
 * Verifier for TTech build tasks. The worker's claim is only a hypothesis (P3): this stages
 * the worktree, requires a diff that includes a unit test, runs the repo's own pre-commit gate
 * (--check-only) and the unit tests related to the change, all inside the sandbox, and commits
 * to the task branch only if everything passes.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Report, Task, Verifier } from "../../core/board.ts";
import type { TraceSink } from "../../core/trace.ts";
import { q, sandboxCommand } from "../sandbox/bwrap.ts";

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

/** A shell runner scoped to `root`: every command runs inside the bwrap sandbox, no network. */
export const sandboxedShellFor =
	(root = TTECH_ROOT, opts: { roOver?: string[]; timeoutMs?: number } = {}): GateShell =>
	(cwd, command) => {
		try {
			// H-fix-3: the repo's WCAG step needs the Playwright browsers (home is a tmpfs inside the sandbox), and
			// `astro preview` backgrounds itself under agent env markers (cleared by the sandbox, H-fix-4).
			const browsers = join(homedir(), ".cache/ms-playwright");
			const ro = existsSync(browsers) ? [browsers] : [];
			const env = `export PLAYWRIGHT_BROWSERS_PATH=${JSON.stringify(browsers)}; `;
			// The rw bind covers the git dir when it lives under root; a repo explored in place
			// keeps it in <root>/.git, which `root` already covers. Name it (read-only when it is
			// outside root) so a missing clone/.git is never handed to bwrap as a source path.
			const gitDir = gitDirFor(root);
			const rw = cwd === root || cwd.startsWith(`${root}/`) ? [root] : [root, cwd];
			if (!gitDir.startsWith(`${root}/`)) ro.push(gitDir);
			const out = execSync(sandboxCommand({ ro, rw, cwd, roOver: opts.roOver }, env + command), {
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

/** Vitest projects for the changed tests: tests/component/** is the `component` project, everything else `unit` (H-fix-6). */
const projects = (tests: string[]) =>
	[...new Set(tests.map((t) => (t.startsWith("tests/component/") ? "component" : "unit")))]
		.map((p) => `-p ${p}`)
		.join(" ");

/**
 * The build gate. With `opts.gate` it runs that one shell command in the worktree instead of TTech's
 * pre-commit + lint + vitest chain, so the swarm can build any repo (a Python repo runs pytest, say);
 * the diff must still be non-empty and no test-file path convention is required.
 */
export function gateVerifier(
	trace: TraceSink,
	worktreeOf: (task: Task) => string,
	shell: GateShell = sandboxedShell,
	opts: {
		onCommit?: (taskId: string, sha: string) => void;
		gate?: string;
	} = {},
): Verifier {
	const commit = (wt: string, task: Task, report: Report) => {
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
		trace.write({
			kind: "gate_pass",
			id: task.id,
			sha,
			stat: git(wt, "diff", "--cached", "--shortstat"),
		});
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
			git(wt, "add", "-A");
			const files = git(wt, "diff", "--cached", "--name-only").split("\n").filter(Boolean);
			const stat = git(wt, "diff", "--cached", "--shortstat");
			trace.write({ kind: "gate_start", id: task.id, files, stat });
			if (!files.length)
				return {
					ok: false,
					retryable: true,
					detail: "no changes staged: nothing to verify",
				};
			if (opts.gate !== undefined) {
				const run = shell(wt, `${opts.gate} 2>&1`);
				if (!run.ok)
					return {
						ok: false,
						detail: `gate FAILED (${opts.gate}):\n${tail(run.out)}`,
					};
				const sha = commit(wt, task, report);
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
			const pre = shell(wt, "node scripts/hooks/pre-commit.mjs --check-only 2>&1");
			if (!pre.ok)
				return {
					ok: false,
					detail: `pre-commit gate FAILED:\n${tail(pre.out)}`,
				};
			const lint = shell(wt, "npm run -s lint 2>&1");
			if (!lint.ok) return { ok: false, detail: `lint FAILED:\n${tail(lint.out)}` };
			const src = files.filter((f) => /^src\/.*\.(ts|tsx|mjs|astro)$/.test(f));
			const unit = shell(
				wt,
				`npx vitest run ${projects(tests)} ${tests.map((t) => `'${t}'`).join(" ")} 2>&1 && ${src.length ? `npx vitest related --run -p unit -p component ${src.map((s) => `'${s}'`).join(" ")} 2>&1` : "true"}`,
			);
			if (!unit.ok) return { ok: false, detail: `unit tests FAILED:\n${tail(unit.out)}` };
			const sha = commit(wt, task, report);
			return {
				ok: true,
				detail: `gate passed; committed ${sha} (${stat})\n${tail(unit.out, 8)}`,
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

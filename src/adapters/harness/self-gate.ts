/**
 * Verifier for changes to the harness itself (the "pi headless" route). Same shape as the TTech
 * gate: the worker's report is a hypothesis; this stages the worktree, requires a test file under
 * test/, runs the harness's own checks in the sandbox, and commits to the task branch on pass.
 */
import { execFileSync, execSync } from "node:child_process";
import type { Report, Task, Verifier } from "../../core/board.ts";
import type { TraceSink } from "../../core/trace.ts";
import { sandboxCommand } from "../sandbox/bwrap.ts";

export const HARNESS_ROOT = "/home/esp/projects/harness";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const tail = (s: string, n = 40) => s.trim().split("\n").slice(-n).join("\n");

export type Checker = (worktree: string) => { ok: boolean; out: string };

/** The default checker: typecheck and the full node test suite, sandboxed, no network. */
export const sandboxedChecks: Checker = (wt) => {
	try {
		const out = execSync(
			sandboxCommand(
				{ ro: [HARNESS_ROOT], rw: [wt], cwd: wt },
				"npm run -s typecheck 2>&1 && npm run -s check 2>&1",
			),
			{
				encoding: "utf8",
				timeout: 10 * 60_000,
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		return { ok: true, out };
	} catch (e) {
		const err = e as { stdout?: string; stderr?: string; message: string };
		return {
			ok: false,
			out: `${err.stdout ?? ""}${err.stderr ?? ""}` || err.message,
		};
	}
};

export function selfGate(
	trace: TraceSink,
	worktreeOf: (task: Task) => string,
	check: Checker = sandboxedChecks,
): Verifier {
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
			if (!files.some((f) => /^test\/.*\.test\.ts$/.test(f)))
				return {
					ok: false,
					retryable: true,
					detail: `diff has no test file (test/**/*.test.ts). Files: ${files.join(", ")}`,
				};
			const r = check(wt);
			if (!r.ok) return { ok: false, detail: `checks FAILED:\n${tail(r.out)}` };
			git(
				wt,
				"-c",
				"commit.gpgsign=false",
				"commit",
				"-q",
				"--no-verify",
				"--no-gpg-sign",
				"-m",
				`${task.title}\n\nHarness task ${task.id}, written by a pi/DeepSeek worker, gated by typecheck + tests.\n\n${report.summary}`,
			);
			const sha = git(wt, "rev-parse", "--short", "HEAD");
			trace.write({ kind: "gate_pass", id: task.id, sha, stat });
			return {
				ok: true,
				detail: `checks passed; committed ${sha} (${stat})\n${tail(r.out, 8)}`,
			};
		},
	};
}

/** A worktree of the harness repo on a new branch, sharing node_modules (which link into vendor/). */
/** base: the ref the task branch starts from, e.g. an unmerged branch that later tasks build on. */
export function makeHarnessWorktree(branch: string, opts: { root?: string; base?: string } = {}): string {
	const root = opts.root ?? HARNESS_ROOT;
	const wt = `${root}/runs/harness-wt/${branch.replace(/\//g, "-")}`;
	git(root, "worktree", "add", "-q", "-b", branch, wt, opts.base ?? "main");
	execFileSync("ln", ["-s", `${root}/node_modules`, `${wt}/node_modules`]);
	execFileSync("ln", ["-s", `${root}/vendor`, `${wt}/vendor`]);
	return wt;
}

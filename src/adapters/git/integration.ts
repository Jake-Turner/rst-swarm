/**
 * git IntegrationPort. Cherry-picks onto a worktree beside the target repo, so the human's own
 * checkout is never switched; a second call for the same branch reuses the worktree instead of
 * failing on the existing branch. Conflicts are aborted before the next item is tried. Commit
 * signing follows the target repo's own config: nothing is forced either way.
 *
 * @see docs/design.md §3.0a — adapters keep every node import; the port is in src/core.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { IntegrationPort, PickResult } from "../../core/integration-port.ts";
import { worktreePathFor } from "../../core/integration-port.ts";
import { branchSlug, type CheckResult, checkVerdict, type CheckRunner } from "../../core/integration-plan.ts";

/** Run git in `cwd`; returns stdout plus the exit code and stderr instead of throwing. */
function gitRun(cwd: string, args: string[]) {
	try {
		const stdout = execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
		});
		return { status: 0, stdout: stdout.trim(), stderr: "" };
	} catch (e) {
		const err = e as { status?: number; stdout?: string; stderr?: string; message: string };
		return {
			status: err.status ?? 1,
			stdout: (err.stdout ?? "").toString().trim(),
			stderr: (err.stderr ?? err.message).toString().trim(),
		};
	}
}

/** Run git in `cwd` and throw the message when it fails: for steps that cannot be skipped. */
function git(cwd: string, args: string[]): string {
	const r = gitRun(cwd, args);
	if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr || r.stdout}`);
	return r.stdout;
}

const repoRootOf = (path: string) => git(path, ["rev-parse", "--show-toplevel"]);

const shaOf = (rev: string) => /^[0-9a-f]{7,40}$/i.test(rev);
const base = (sourceRepo: string) => branchSlug(basename(sourceRepo.replace(/\/+$/, "")));

export function gitIntegrationPort(checks: CheckRunner): IntegrationPort {
	return {
		createWorktree(repo: string, branch: string, baseRef: string): string {
			const root = repoRootOf(repo);
			const path = worktreePathFor(root, branchSlug(branch));
			if (existsSync(path)) {
				// A previous call (or a crashed one) left it: keep going on the same branch.
				const wt = gitRun(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
				if (wt.stdout !== branch) throw new Error(`${path} exists but is not on ${branch}`);
				return path;
			}
			mkdirSync(dirname(path), { recursive: true });
			const branchExists = gitRun(root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).status === 0;
			git(
				root,
				branchExists
					? ["worktree", "add", "-q", path, branch]
					: ["worktree", "add", "-q", "-b", branch, path, baseRef],
			);
			return path;
		},

		fetchCommit(repo: string, sourceRepo: string, shortOrFullSha: string): string {
			if (!shaOf(shortOrFullSha)) throw new Error(`not a commit id: ${shortOrFullSha}`);
			const present = () => gitRun(repo, ["rev-parse", "--verify", "-q", `${shortOrFullSha}^{commit}`]);
			const found = present();
			if (found.status === 0) return found.stdout;
			const source = repoRootOf(sourceRepo);
			const ns = `refs/swarm/${base(source)}/`;
			// Every branch of the source, into a namespace of its own: this is what makes a short sha
			// the source holds only on a branch resolvable here.
			const heads = gitRun(source, ["for-each-ref", "--format=%(refname)", "refs/heads"])
				.stdout.split("\n")
				.filter(Boolean);
			const refspec = (ref: string) => `+${ref}:${ns}${ref.replace(/^refs\/heads\//, "")}`;
			if (heads.length > 0) gitRun(repo, ["fetch", "-q", "--no-tags", source, ...heads.map(refspec)]);
			const byBranch = present();
			if (byBranch.status === 0) return byBranch.stdout;
			// On no branch of the source: a worktree commit, so ask it for the object by id.
			const full = gitRun(source, ["rev-parse", "--verify", "-q", `${shortOrFullSha}^{commit}`]).stdout;
			if (full) gitRun(repo, ["-c", "uploadpack.allowAnySHA1InWant=true", "fetch", "-q", "--no-tags", source, full]);
			const after = present();
			if (after.status !== 0) throw new Error(`${shortOrFullSha} is in neither ${repo} nor ${sourceRepo}`);
			return after.stdout;
		},

		pick(worktree: string, sha: string): PickResult {
			const r = gitRun(worktree, ["cherry-pick", "-x", sha]);
			if (r.status === 0) {
				const landed = gitRun(worktree, ["rev-parse", "HEAD"]).stdout;
				return { sha: landed, outcome: "landed", detail: `landed as ${landed.slice(0, 12)}` };
			}
			// Never leave a half-done pick behind: abort before reporting.
			const aborted = gitRun(worktree, ["cherry-pick", "--abort"]);
			if (aborted.status !== 0) gitRun(worktree, ["reset", "--hard", "HEAD"]);
			const files = gitRun(worktree, ["diff", "--name-only", "--diff-filter=U"]).stdout;
			const why = (r.stderr || r.stdout).split("\n")[0] ?? "";
			const detail = aborted.status === 0 ? `conflict, pick aborted: ${why}` : `conflict, abort failed: ${why}`;
			return { outcome: "conflicted", detail: files ? `${detail} (${files.split("\n").join(", ")})` : detail };
		},

		runChecks(worktree: string, logDir: string): CheckResult[] {
			mkdirSync(logDir, { recursive: true });
			const names = checks.list(worktree);
			const ready = checks.prepare?.(worktree) ?? { ok: true, detail: "" };
			if (!ready.ok) {
				const reason = `not run: dependencies not installed (${ready.detail})`;
				return names.map((name) => {
					const logPath = join(logDir, `${branchSlug(name)}.log`);
					writeFileSync(logPath, `${reason}\n`);
					return { name, durationMs: 0, logPath, status: "not run" as const, reason };
				});
			}
			return names.map((name) => {
				const logPath = join(logDir, `${branchSlug(name)}.log`);
				// A rerun reuses the log dir: drop the last run's log so it is never reported as this one's.
				rmSync(logPath, { force: true });
				const started = Date.now();
				let exitCode = 0;
				let log = "";
				try {
					const r = checks.run(worktree, name, logDir);
					exitCode = r.exitCode;
					log = r.log;
				} catch (e) {
					exitCode = 1;
					log = e instanceof Error ? e.message : String(e);
				}
				const durationMs = Date.now() - started;
				if (!existsSync(logPath)) writeFileSync(logPath, log);
				const verdict = checkVerdict(name, exitCode, log);
				return { name, durationMs, logPath, ...verdict };
			});
		},
	};
}

// src/adapters/git/worktree-archive.ts
/**
 * P9 adapter over git. Inspection and capture build a throwaway index (GIT_INDEX_FILE) from HEAD
 * plus every working-tree change, so the worktree's own index and files are never touched.
 * Ignored files are not work and are not captured. Removal is `git worktree remove --force`
 * from the owning repo: the branch stays.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
	CaptureManifest,
	ListedWorktree,
	WorktreeArchive,
	WorktreeFacts,
} from "../../core/worktree-disposition.ts";

function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, ...env },
		maxBuffer: 512 * 1024 * 1024,
		stdio: ["ignore", "pipe", "pipe"],
	});
}
const tryGit = (cwd: string, args: string[]) => {
	try {
		return git(cwd, args).trim();
	} catch {
		return null;
	}
};

/** Run `f` with a scratch index holding HEAD plus every working-tree change (untracked included). */
function withWorkIndex<T>(wt: string, f: (env: Record<string, string>) => T): T {
	const dir = mkdtempSync(join(tmpdir(), "wt-index-"));
	const env = { GIT_INDEX_FILE: join(dir, "index") };
	try {
		git(wt, ["read-tree", "HEAD"], env);
		git(wt, ["add", "-A"], env);
		return f(env);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Does `patch` apply to a fresh index of `head`? Checked against the index, no checkout needed. */
function appliesTo(wt: string, head: string, patch: string): boolean {
	const dir = mkdtempSync(join(tmpdir(), "wt-check-"));
	const env = { GIT_INDEX_FILE: join(dir, "index") };
	try {
		git(wt, ["read-tree", head], env);
		git(wt, ["apply", "--cached", "--check", "--binary", patch], env);
		return true;
	} catch {
		return false;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export function gitWorktreeArchive(): WorktreeArchive {
	return {
		inspect(path: string): WorktreeFacts {
			const head = git(path, ["rev-parse", "HEAD"]).trim();
			const branch = tryGit(path, ["symbolic-ref", "--short", "-q", "HEAD"]) || null;
			const holders = git(path, ["for-each-ref", "--contains", head, "--format=%(refname)", "refs/heads"]).trim();
			const dirtyFiles = withWorkIndex(path, (env) =>
				git(path, ["diff", "--cached", "--no-renames", "--name-only", "HEAD"], env)
					.split("\n")
					.filter(Boolean)
					.sort(),
			);
			return { path, branch, head, headOnBranch: holders.length > 0, dirtyFiles };
		},
		capture(facts: WorktreeFacts, destDir: string): CaptureManifest {
			mkdirSync(destDir, { recursive: true });
			const patch = join(destDir, "uncommitted.patch");
			const body = withWorkIndex(facts.path, (env) =>
				git(facts.path, ["diff", "--cached", "--binary", "--no-renames", "HEAD"], env),
			);
			writeFileSync(patch, body);
			const patchFiles = git(facts.path, ["apply", "--numstat", patch])
				.split("\n")
				.filter(Boolean)
				.map((l) => l.split("\t").slice(2).join("\t"))
				.sort();
			const m: CaptureManifest = {
				dir: destDir,
				head: facts.head,
				branch: facts.branch,
				patch,
				patchFiles,
				applies: appliesTo(facts.path, facts.head, patch),
			};
			writeFileSync(join(destDir, "manifest.json"), `${JSON.stringify({ ...m, source: facts.path }, null, 2)}\n`);
			return m;
		},
		remove(path: string): void {
			const common = git(path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
			const repo = basename(common) === ".git" ? dirname(common) : common;
			git(repo, ["worktree", "remove", "--force", path]);
		},
	};
}

export function listWorktrees(repo: string): ListedWorktree[] {
	const paths = git(repo, ["worktree", "list", "--porcelain"])
		.split("\n")
		.filter((l) => l.startsWith("worktree "))
		.map((l) => l.slice("worktree ".length));
	return paths.map((path, i) => {
		const gitDir = tryGit(path, ["rev-parse", "--path-format=absolute", "--git-dir"]);
		const touched = gitDir
			? ["index", "HEAD"]
					.map((f) => join(gitDir, f))
					.filter((f) => existsSync(f))
					.map((f) => statSync(f).mtimeMs)
			: [];
		return { path, main: i === 0, touchedMs: touched.length ? Math.max(...touched) : 0 };
	});
}

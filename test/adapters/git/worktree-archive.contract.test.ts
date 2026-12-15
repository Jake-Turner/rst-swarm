// test/adapters/git/worktree-archive.contract.test.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitWorktreeArchive } from "../../../src/adapters/git/worktree-archive.ts";
import { worktreeArchiveContract } from "../../core/worktree-archive.contract.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

worktreeArchiveContract("git WorktreeArchive", () => {
	const top = mkdtempSync(join(tmpdir(), "wtarchive-"));
	const repo = join(top, "repo");
	mkdirSync(repo);
	git(repo, "init", "-q", "-b", "main");
	git(repo, "config", "user.email", "t@example.invalid");
	git(repo, "config", "user.name", "t");
	git(repo, "config", "commit.gpgsign", "false");
	git(repo, "commit", "-q", "--allow-empty", "-m", "root");
	let k = 0;
	return {
		archive: gitWorktreeArchive(),
		makeWorktree(committed) {
			const name = `w${++k}`;
			const wt = join(top, "wt", name);
			git(repo, "worktree", "add", "-q", "-b", `swarm/${name}`, wt, "main");
			for (const [f, c] of Object.entries(committed)) {
				mkdirSync(dirname(join(wt, f)), { recursive: true });
				writeFileSync(join(wt, f), c);
			}
			git(wt, "add", "-A");
			git(wt, "commit", "-q", "-m", "seed");
			return wt;
		},
		write(wt, f, c) {
			mkdirSync(dirname(join(wt, f)), { recursive: true });
			writeFileSync(join(wt, f), c);
		},
		del: (wt, f) => rmSync(join(wt, f)),
		read: (wt, f) => (existsSync(join(wt, f)) ? readFileSync(join(wt, f), "utf8") : undefined),
		commitDetached(wt) {
			git(wt, "checkout", "-q", "--detach");
			writeFileSync(join(wt, "detached.txt"), "d\n");
			git(wt, "add", "-A");
			git(wt, "commit", "-q", "-m", "detached");
		},
		exists: (wt) => existsSync(wt),
		branchTip(b) {
			try {
				return git(repo, "rev-parse", "--verify", "-q", `refs/heads/${b}`);
			} catch {
				return undefined;
			}
		},
		restored(m, f) {
			const fresh = join(top, `restore-${++k}`);
			git(repo, "worktree", "add", "-q", "--detach", fresh, m.head);
			git(fresh, "apply", "--binary", m.patch);
			const p = join(fresh, f);
			return existsSync(p) ? readFileSync(p, "utf8") : undefined;
		},
		destDir: () => join(top, "captures", String(++k)),
	};
});

// test/core/fake-integration.ts
/**
 * In-memory IntegrationPort for core tests: a commit is an id plus the files it sets, a worktree
 * holds a files map and a HEAD, and a cherry-pick copies the commit's files onto it. A file the
 * worktree holds with different content, that the commit also changes, is a conflict; the pick is
 * "aborted" by leaving the worktree exactly as it was, which is what the contract checks.
 */
import type { IntegrationPort, PickResult } from "../../src/core/integration-port.ts";
import { worktreePathFor } from "../../src/core/integration-port.ts";
import { branchSlug } from "../../src/core/integration-plan.ts";

export interface FakeCommit {
	id: string;
	files: Record<string, string>;
	/** The commit this one builds on; absent for a root commit. */
	parent?: string;
}

interface FakeWt {
	repo: string;
	head: string;
	files: Record<string, string>;
}

const wtDir = (repo: string) => worktreePathFor(repo, "x").replace(/\/x$/, "");

export class FakeIntegration implements IntegrationPort {
	/** Commits per repo: `repo -> id -> commit`. */
	readonly commits = new Map<string, Map<string, FakeCommit>>();
	/** Branch tips per repo: `repo -> branch -> commit id`. */
	readonly refs = new Map<string, Map<string, string>>();
	/** Worktrees by path. */
	readonly worktrees = new Map<string, FakeWt>();
	/** Commits that always conflict, whatever the worktree holds. */
	readonly conflicted = new Set<string>();
	private n = 0;
	readonly repo: string;
	readonly source: string;

	constructor(repo: string, source: string) {
		this.repo = repo;
		this.source = source;
		this.commits.set(repo, new Map());
		this.commits.set(source, new Map());
		this.refs.set(repo, new Map());
		this.refs.set(source, new Map());
		this.refs.get(repo)!.set("main", this.commit(repo, { "shared.txt": "ours\n" }));
	}

	commit(repo: string, files: Record<string, string>, parent?: string): string {
		// Ids are prefixed, so no commit is the short prefix of another.
		// Ids are grouped by magnitude, so the shortest one is not a prefix of any longer one.
		const id = `${repo === this.source ? "5" : "a"}${(++this.n).toString(16)}`.padEnd(40, "0");
		this.commits.get(repo)?.set(id, { id, files, parent });
		return id;
	}

	/** Commit `files` on a branch of the source repo: reachable there only through that branch. */
	commitOnBranch(branch: string, files: Record<string, string>, parent?: string): string {
		const id = this.commit(this.source, files, parent);
		this.refs.get(this.source)!.set(branch, id);
		return id;
	}

	createWorktree(repo: string, branch: string, base: string): string {
		const path = worktreePathFor(repo, branchSlug(branch));
		const existing = this.worktrees.get(path);
		if (existing) return path;
		const head = this.refs.get(repo)?.get(base);
		if (!head) throw new Error(`no such base: ${base}`);
		this.worktrees.set(path, { repo, head, files: { ...this.commits.get(repo)!.get(head)!.files } });
		this.refs.get(repo)!.set(branch, head);
		return path;
	}

	fetchCommit(repo: string, sourceRepo: string, sha: string): string {
		// The target repo before the source: the commit may already be here (it shares objects with
		// the source when the source is one of its own worktrees), and then nothing is fetched.
		// An id is the short sha plus the rest of the full id (7 to 40 chars, as a git sha): a match
		// is a tail of it, so a longer id never answers a shorter sha by prefix alone.
		const mine = this.commits.get(repo)!;
		const local = [...mine.keys()].find((id) => id.startsWith(sha));
		if (local) return local;
		const theirs = this.commits.get(sourceRepo);
		const at = theirs ? [...theirs.values()].find((c) => c.id.startsWith(sha)) : undefined;
		if (!at) throw new Error(`${sha} is in neither ${repo} nor ${sourceRepo}`);
		mine.set(at.id, at);
		return at.id;
	}

	pick(worktree: string, sha: string): PickResult {
		const wt = this.worktrees.get(worktree);
		if (!wt) throw new Error(`no such worktree: ${worktree}`);
		const commit = this.commits.get(wt.repo)!.get(sha);
		if (!commit) throw new Error(`unknown commit: ${sha}`);
		const touched = Object.keys(commit.files);
		// What the commit changes against its own parent: a file it merely keeps is not a clash.
		const changed = touched.filter((f) => commit.files[f] !== this.parentFileOf(commit, f));
		const clash = this.conflicted.has(sha) || changed.some((f) => f in wt.files && wt.files[f] !== commit.files[f]);
		if (clash) return { outcome: "conflicted", detail: `conflict, pick aborted: ${changed.join(", ")}` };
		Object.assign(wt.files, commit.files);
		wt.head = sha;
		return { outcome: "landed", sha, detail: `landed as ${sha.slice(0, 12)}` };
	}

	runChecks(): never {
		throw new Error("FakeIntegration runs no checks");
	}

	/** The commit a commit builds on, so a change can be told from a file it keeps. */
	private parentFileOf(commit: FakeCommit, file: string): string | undefined {
		// A commit fetched in copies its own parent with it, so any repo that has it has the parent.
		if (!commit.parent) return undefined;
		for (const commits of this.commits.values()) {
			const parent = commits.get(commit.parent);
			if (parent) return parent.files[file];
		}
		return undefined;
	}

	/** What the worktree holds at `file`, after landing. */
	readFile(worktree: string, file: string): string | undefined {
		return this.worktrees.get(worktree)?.files[file];
	}

	head(worktree: string): string {
		return this.worktrees.get(worktree)!.head;
	}

	/** The repo's own checkout: the fake never moves it. */
	targetCheckout(): { head: string; branch: string } {
		return { head: this.refs.get(this.repo)!.get("main")!, branch: "main" };
	}

	/** Where a worktree of this fake's repo lives, so a test can assert it is beside the repo. */
	worktreePath(branch: string): string {
		return `${wtDir(this.repo)}/${branchSlug(branch)}`;
	}
}

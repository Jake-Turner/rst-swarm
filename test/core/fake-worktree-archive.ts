// test/core/fake-worktree-archive.ts
/** In-memory WorktreeArchive for core tests. "Reachable from a branch" is simplified to "is a branch tip". */
import type { CaptureManifest, WorktreeArchive, WorktreeFacts } from "../../src/core/worktree-disposition.ts";

interface FakeWt {
	branch: string | null;
	head: string;
	files: Record<string, string>;
}

export class FakeWorktreeArchive implements WorktreeArchive {
	readonly wts = new Map<string, FakeWt>();
	readonly commits = new Map<string, Record<string, string>>();
	readonly branches = new Map<string, string>();
	readonly captures = new Map<string, Record<string, string | null>>();
	private n = 0;

	commit(files: Record<string, string>): string {
		const id = `c${++this.n}`;
		this.commits.set(id, { ...files });
		return id;
	}
	add(path: string, committed: Record<string, string>): void {
		const head = this.commit(committed);
		const branch = `wt-${this.n}`;
		this.branches.set(branch, head);
		this.wts.set(path, { branch, head, files: { ...committed } });
	}
	wt(path: string): FakeWt {
		const w = this.wts.get(path);
		if (!w) throw new Error(`no worktree ${path}`);
		return w;
	}
	inspect(path: string): WorktreeFacts {
		const w = this.wt(path);
		const base = this.commits.get(w.head)!;
		const keys = new Set([...Object.keys(base), ...Object.keys(w.files)]);
		return {
			path,
			branch: w.branch,
			head: w.head,
			headOnBranch: [...this.branches.values()].includes(w.head),
			dirtyFiles: [...keys].filter((k) => base[k] !== w.files[k]).sort(),
		};
	}
	capture(facts: WorktreeFacts, dir: string): CaptureManifest {
		const w = this.wt(facts.path);
		const delta: Record<string, string | null> = {};
		for (const f of facts.dirtyFiles) delta[f] = f in w.files ? w.files[f]! : null;
		this.captures.set(dir, delta);
		return {
			dir,
			head: facts.head,
			branch: facts.branch,
			patch: `${dir}/uncommitted.patch`,
			patchFiles: Object.keys(delta).sort(),
			applies: true,
		};
	}
	remove(path: string): void {
		this.wts.delete(path);
	}
}

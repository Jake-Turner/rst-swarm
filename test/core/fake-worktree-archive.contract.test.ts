// test/core/fake-worktree-archive.contract.test.ts
import { FakeWorktreeArchive } from "./fake-worktree-archive.ts";
import { worktreeArchiveContract } from "./worktree-archive.contract.ts";

worktreeArchiveContract("fake WorktreeArchive", () => {
	const a = new FakeWorktreeArchive();
	let k = 0;
	return {
		archive: a,
		makeWorktree(committed) {
			const p = `/wt/w${++k}`;
			a.add(p, committed);
			return p;
		},
		write: (wt, f, c) => {
			a.wt(wt).files[f] = c;
		},
		del: (wt, f) => {
			delete a.wt(wt).files[f];
		},
		read: (wt, f) => a.wt(wt).files[f],
		commitDetached(wt) {
			const w = a.wt(wt);
			w.files["detached.txt"] = "d\n";
			w.head = a.commit(w.files);
			w.branch = null;
		},
		exists: (wt) => a.wts.has(wt),
		branchTip: (b) => a.branches.get(b),
		restored(m, f) {
			const delta = a.captures.get(m.dir)!;
			if (f in delta) return delta[f] ?? undefined;
			return a.commits.get(m.head)![f];
		},
		destDir: () => `/run/captures/${++k}`,
	};
});

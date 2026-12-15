// test/core/worktree-archive.contract.ts
/**
 * Contract every WorktreeArchive adapter meets: inspection changes nothing; a capture restores the
 * worktree's content on a fresh checkout of its head; removal keeps the branch; a HEAD on no branch
 * is reported so the core keeps it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type CaptureManifest, closeWorktree, type WorktreeArchive } from "../../src/core/worktree-disposition.ts";

export interface ArchiveRig {
	archive: WorktreeArchive;
	/** A new worktree on its own branch, at a commit holding exactly `committed`. */
	makeWorktree(committed: Record<string, string>): string;
	write(wt: string, file: string, content: string): void;
	del(wt: string, file: string): void;
	read(wt: string, file: string): string | undefined;
	/** Detach HEAD and commit a change that no branch holds. */
	commitDetached(wt: string): void;
	exists(wt: string): boolean;
	/** The tip of `branch`, or undefined if the branch is gone. */
	branchTip(branch: string): string | undefined;
	/** `file`'s content after applying the capture to a fresh checkout of its head; undefined = absent. */
	restored(m: CaptureManifest, file: string): string | undefined;
	/** A fresh empty directory for captures. */
	destDir(): string;
}

export function worktreeArchiveContract(label: string, make: () => ArchiveRig) {
	test(`${label}: a clean worktree reports nothing dirty, and removal keeps its branch`, () => {
		const r = make();
		const wt = r.makeWorktree({ "a.txt": "a\n" });
		const f = r.archive.inspect(wt);
		assert.deepEqual(f.dirtyFiles, []);
		assert.equal(f.headOnBranch, true);
		assert.ok(f.branch);
		const d = closeWorktree(r.archive, wt, { destDir: r.destDir(), remove: true });
		assert.equal(d.action, "removed", d.reason);
		assert.equal(r.exists(wt), false);
		assert.equal(r.branchTip(f.branch!), f.head);
	});

	test(`${label}: edits, deletions, new files and probes are captured and restore exactly`, () => {
		const r = make();
		const wt = r.makeWorktree({ "a.txt": "a\n", "c.txt": "c\n" });
		r.write(wt, "a.txt", "a2\n");
		r.del(wt, "c.txt");
		r.write(wt, "new/b.txt", "b\n");
		r.write(wt, "tests/probes/p.sh", "echo p\n");
		const before = r.archive.inspect(wt);
		assert.deepEqual(before.dirtyFiles, ["a.txt", "c.txt", "new/b.txt", "tests/probes/p.sh"]);
		assert.deepEqual(r.archive.inspect(wt), before, "inspect changes nothing");
		assert.equal(r.read(wt, "a.txt"), "a2\n", "inspect leaves files alone");
		const d = closeWorktree(r.archive, wt, { destDir: r.destDir(), remove: true });
		assert.equal(d.action, "removed", d.reason);
		const m = d.captured!;
		assert.equal(m.applies, true);
		assert.equal(r.restored(m, "a.txt"), "a2\n");
		assert.equal(r.restored(m, "c.txt"), undefined);
		assert.equal(r.restored(m, "new/b.txt"), "b\n");
		assert.equal(r.restored(m, "tests/probes/p.sh"), "echo p\n");
	});

	test(`${label}: without remove, the capture is made and the worktree stays`, () => {
		const r = make();
		const wt = r.makeWorktree({ "a.txt": "a\n" });
		r.write(wt, "a.txt", "changed\n");
		const d = closeWorktree(r.archive, wt, { destDir: r.destDir(), remove: false });
		assert.equal(d.action, "kept");
		assert.ok(d.captured);
		assert.equal(r.exists(wt), true);
	});

	test(`${label}: a commit on no branch is reported and the worktree is kept`, () => {
		const r = make();
		const wt = r.makeWorktree({ "a.txt": "a\n" });
		r.commitDetached(wt);
		assert.equal(r.archive.inspect(wt).headOnBranch, false);
		const d = closeWorktree(r.archive, wt, { destDir: r.destDir(), remove: true });
		assert.equal(d.action, "kept");
		assert.equal(r.exists(wt), true);
	});
}

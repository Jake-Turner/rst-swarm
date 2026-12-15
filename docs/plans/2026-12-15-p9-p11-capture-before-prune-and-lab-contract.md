# P9 + P11: Capture-Before-Prune and Lab Contract Implementation Plan

> **For the executor:** run this plan task by task with the `executing-plans` skill (single flow, one task at a time, review between tasks). This repo has no `.agent/workflows/`; track progress in `docs/plans/task.md` (table only; add a new table under a `## P9 + P11 (2026-12-15)` heading, leave the old table alone).

**Goal:** Every worker worktree ends in a checked terminal state (P9), and a run on a repo with a declared Lab Contract refuses to start on a broken lab and gates with the real, read-only test runner (P11).

**Architecture:** Two pure core modules (`src/core/worktree-disposition.ts`, `src/core/lab-contract.ts`) decide what happens; side effects sit behind ports with contract tests (a git `WorktreeArchive` adapter; a sandboxed `ProbeRunner`). The swarm scripts (`build.ts`, `explore.ts`) and two small CLIs (`sweep.ts`, `lab-check.ts`) wire them in. Capture is always on and never destructive; removal is opt-in (`--prune`) until a live run shows the captures restore.

**Tech Stack:** TypeScript on Node 26 (`.ts` run directly), `node --test`, Biome via `npm run format`, git (scratch index via `GIT_INDEX_FILE`), bubblewrap (`src/adapters/sandbox/bwrap.ts`).

---

## Read first (10 minutes)

- `AGENTS.md`: hexagonal rule (core has no fs/process/network imports), contract tests for every port, verify with `npm run check` + `npm run typecheck`.
- `docs/harness-design-principles.md` P9 and P11 (the `[PROPOSED]` text this plan implements).
- `src/adapters/ttech/gate.ts`: `makeWorktree`, `worktreeDrift`, `sandboxedShellFor`, `gateVerifier`.
- `src/adapters/sandbox/bwrap.ts`: `SandboxSpec`, `bwrapArgs` (bind order matters: a later bind of a parent hides an earlier bind of a child).
- `src/swarms/build.ts` (end of file: `summary`, `writeOutcome`), `src/swarms/explore.ts` (`if (import.meta.main)` block), `src/swarms/land.ts`.
- Test style: `test/adapters/ttech/gate.test.ts` (`repo()` fixture, `needsBwrap` skip), `test/core/verifier.contract.ts` (contract pattern), `test/core/memory-trace.ts`.

## Why, with evidence (keep this in mind when you make judgement calls)

- **Lost and unauditable work.** On 2026-12-15 jobfind had 38 worktrees, 28 dirty. They were pruned by hand into `runs/jobfind-worktrees-archive-2026-12-15.tar.gz` (10 patches + 17 explore probe dirs). There is no manifest, so nobody can check that every dirty worktree was captured. TTech's clone still has 202 worktrees, 19 dirty. **The point of P9 is not deleting worktrees; it is that removal only follows a capture that has been checked.**
- **`land.ts` depends on worktrees existing:** it runs `git fetch <worktree> <sha>`. Pruning breaks landing unless Task 4 lands first.
- **Fabricated runner** (jobfind `e2b988e8`): `python3 -m pytest` failed in the sandbox (the real one is `/home/esp/projects/jobfind/.venv/bin/pytest`, not on PATH), so the worker wrote `pytest/__init__.py` + `tests/_mini_pytest.py`. `python3 -m pytest` imports the cwd's `pytest/` package first; an absolute console-script path does not.
- **Editable install risk:** jobfind's `.venv` has `__editable__.jobfind-0.1.0.pth` → `/home/esp/projects/jobfind/src` (the main checkout). `pyproject.toml` sets `pythonpath = ["src"]`, which should put the worktree's `src` first. Task 11 checks this live; do not assume it.

## Design decisions (already made; do not relitigate in code)

1. **Capture = one binary patch of everything that differs from HEAD** (tracked edits, deletions, untracked non-ignored files, probes included), built in a throwaway index so the worktree's own index and files are never touched. Commits are not captured: removal keeps the branch, and the branch holds them.
2. **The capture check is the oracle:** every dirty file is in the patch, the patch's head is the worktree's head, and the patch applies (`git apply --cached --check`) to a fresh index of that head. Any failure → keep the worktree and say why.
3. **A detached HEAD whose commit is on no branch is never removed** (removing it would orphan commits).
4. **Any error while closing a worktree keeps it** (fail safe), and is recorded.
5. **Removal is opt-in** (`--prune`) for build/explore and for the sweep. Flip the default only after Task 12's live check, by a separate human decision.
6. **Lab Contract lives in `labs/<project>.json`** and is passed with `--lab`. It names its repo `root`, the gate `runner` argv (absolute), `readOnly` paths (re-bound read-only over the writable repo root), and preflight `probes` with per-probe timeouts.
7. **Anti-fabrication is structural, not pattern-matching:** the gate runs the runner by absolute path, with its install dir read-only. Workers already see the repo root read-only (`sandboxOf` in `build.ts`); Task 9 adds a test that keeps it so.

---

## Part A: P9, capture before prune

### Task 1: Pure core `worktree-disposition.ts`

**Files:**
- Create: `src/core/worktree-disposition.ts`
- Test: `test/core/worktree-disposition.test.ts`

**Step 1: Write the failing test**

```ts
// test/core/worktree-disposition.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type CaptureManifest,
	captureDirName,
	closeRunWorktrees,
	closeWorktree,
	type WorktreeArchive,
	type WorktreeFacts,
} from "../../src/core/worktree-disposition.ts";
import { MemoryTrace } from "./memory-trace.ts";

function stub(facts: Partial<WorktreeFacts> = {}, manifest: Partial<CaptureManifest> = {}) {
	const calls: string[] = [];
	const f: WorktreeFacts = {
		path: "/wt/swarm/a",
		branch: "swarm/a",
		head: "abc123",
		headOnBranch: true,
		dirtyFiles: [],
		...facts,
	};
	const port: WorktreeArchive = {
		inspect: () => {
			calls.push("inspect");
			return f;
		},
		capture: (_facts, dir) => {
			calls.push(`capture ${dir}`);
			return {
				dir,
				head: f.head,
				branch: f.branch,
				patch: `${dir}/uncommitted.patch`,
				patchFiles: [...f.dirtyFiles],
				applies: true,
				...manifest,
			};
		},
		remove: (p) => {
			calls.push(`remove ${p}`);
		},
	};
	return { port, calls };
}

test("close: a clean worktree on a branch is removed without a capture", () => {
	const { port, calls } = stub();
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "removed");
	assert.equal(d.captured, undefined);
	assert.deepEqual(calls, ["inspect", "remove /wt/swarm/a"]);
});

test("close: a dirty worktree is captured, the capture checked, then removed", () => {
	const { port, calls } = stub({ dirtyFiles: ["a.ts", "tests/probes/p.sh"] });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "removed");
	assert.deepEqual(d.captured?.patchFiles, ["a.ts", "tests/probes/p.sh"]);
	assert.deepEqual(calls, ["inspect", "capture /run/c", "remove /wt/swarm/a"]);
});

test("close: a patch missing a dirty file keeps the worktree and names the file", () => {
	const { port, calls } = stub({ dirtyFiles: ["a.ts", "b.ts"] }, { patchFiles: ["a.ts"] });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "kept");
	assert.match(d.reason, /not in the patch: b\.ts/);
	assert.ok(!calls.some((c) => c.startsWith("remove")));
});

test("close: a patch that does not apply keeps the worktree", () => {
	const { port } = stub({ dirtyFiles: ["a.ts"] }, { applies: false });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "kept");
	assert.match(d.reason, /does not apply/);
});

test("close: a capture of a different head keeps the worktree", () => {
	const { port } = stub({ dirtyFiles: ["a.ts"] }, { head: "zzz999" });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "kept");
	assert.match(d.reason, /head/);
});

test("close: a HEAD on no branch is kept even when clean, so no commit is orphaned", () => {
	const { port, calls } = stub({ branch: null, headOnBranch: false });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: true });
	assert.equal(d.action, "kept");
	assert.match(d.reason, /no branch/);
	assert.ok(!calls.some((c) => c.startsWith("remove")));
});

test("close: without remove, a dirty worktree is still captured and kept", () => {
	const { port, calls } = stub({ dirtyFiles: ["a.ts"] });
	const d = closeWorktree(port, "/wt/swarm/a", { destDir: "/run/c", remove: false });
	assert.equal(d.action, "kept");
	assert.ok(d.captured);
	assert.deepEqual(calls, ["inspect", "capture /run/c"]);
});

test("captureDirName: the last two path segments, safe for a directory name", () => {
	assert.equal(captureDirName("/x/runs/ttech/wt/swarm/C5-mx1"), "swarm__C5-mx1");
	assert.equal(captureDirName("/x/wt/explore/a b:c"), "explore__a_b_c");
});

test("closeRunWorktrees: an error keeps that worktree, the rest still close, one trace event each", () => {
	const trace = new MemoryTrace();
	const ok = stub().port;
	const port: WorktreeArchive = {
		...ok,
		inspect: (p) => {
			if (p.endsWith("/bad")) throw new Error("boom");
			return ok.inspect(p);
		},
	};
	const ds = closeRunWorktrees(port, ["/wt/x/bad", "/wt/swarm/a"], { runDir: "/run", remove: true, trace });
	assert.deepEqual(
		ds.map((d) => d.action),
		["kept", "removed"],
	);
	assert.match(ds[0]!.reason, /boom/);
	assert.equal(trace.events.filter((e) => e.kind === "worktree_disposition").length, 2);
});
```

**Step 2: Run it to make sure it fails**

Run: `node --test test/core/worktree-disposition.test.ts`
Expected: FAIL, `Cannot find module '.../src/core/worktree-disposition.ts'`.

**Step 3: Write the minimal implementation**

```ts
// src/core/worktree-disposition.ts
/**
 * P9: every worker worktree ends in a checked terminal state. A worktree is removed only when
 * everything it holds that its branch does not (uncommitted files, probes) has been captured into
 * the run directory and the capture passed its check. Any doubt keeps the worktree. Removing a
 * worktree never deletes its branch, so committed work stays on the branch.
 */
import type { TraceSink } from "./trace.ts";

export interface WorktreeFacts {
	path: string;
	/** Short branch name, or null when HEAD is detached. */
	branch: string | null;
	/** Full commit id of HEAD. */
	head: string;
	/** HEAD is reachable from some branch, so removing the worktree orphans no commit. */
	headOnBranch: boolean;
	/** Paths that differ from HEAD: edits, deletions, untracked non-ignored files (probes included). Sorted. */
	dirtyFiles: string[];
}

export interface CaptureManifest {
	dir: string;
	head: string;
	branch: string | null;
	/** The patch file, relative to nothing: an absolute path. */
	patch: string;
	/** Paths the patch touches, as `git apply --numstat` lists them. */
	patchFiles: string[];
	/** The patch applies cleanly to a fresh index of `head`. */
	applies: boolean;
}

/** Port: the side effects of closing a worktree. Contract: test/core/worktree-archive.contract.ts. */
export interface WorktreeArchive {
	inspect(path: string): WorktreeFacts;
	capture(facts: WorktreeFacts, destDir: string): CaptureManifest;
	/** Remove the worktree; never its branch. */
	remove(path: string): void;
}

export interface Disposition {
	path: string;
	branch: string | null;
	head: string;
	action: "removed" | "kept";
	reason: string;
	captured?: CaptureManifest;
}

/** Why a capture is not safe to remove the worktree on; empty means safe. */
export function captureProblems(facts: WorktreeFacts, m: CaptureManifest): string[] {
	const problems: string[] = [];
	if (m.head !== facts.head) problems.push(`capture head ${m.head} is not worktree head ${facts.head}`);
	const missing = facts.dirtyFiles.filter((f) => !m.patchFiles.includes(f));
	if (missing.length) problems.push(`not in the patch: ${missing.join(", ")}`);
	if (!m.applies) problems.push("patch does not apply to a fresh index of head");
	return problems;
}

export function closeWorktree(
	port: WorktreeArchive,
	path: string,
	opts: { destDir: string; remove: boolean },
): Disposition {
	const facts = port.inspect(path);
	const base = { path, branch: facts.branch, head: facts.head };
	let captured: CaptureManifest | undefined;
	if (facts.dirtyFiles.length) {
		captured = port.capture(facts, opts.destDir);
		const problems = captureProblems(facts, captured);
		if (problems.length)
			return { ...base, action: "kept", reason: `capture failed its check: ${problems.join("; ")}`, captured };
	}
	if (!facts.headOnBranch)
		return { ...base, action: "kept", reason: `HEAD ${facts.head} is on no branch; removing would orphan it`, captured };
	if (!opts.remove) return { ...base, action: "kept", reason: "removal not requested (--prune)", captured };
	port.remove(path);
	const reason = captured
		? `captured ${captured.patchFiles.length} file(s) to ${captured.dir}, then removed`
		: "clean; the branch holds all work";
	return { ...base, action: "removed", reason, captured };
}

/** A directory name for a worktree's capture: its last two path segments (e.g. `swarm__C5-mx1`). */
export const captureDirName = (path: string) =>
	path
		.split("/")
		.filter(Boolean)
		.slice(-2)
		.join("__")
		.replace(/[^\w.-]+/g, "_");

/** Close every worktree of a run; an error keeps that worktree. One trace event per worktree (P5). */
export function closeRunWorktrees(
	port: WorktreeArchive,
	paths: string[],
	opts: { runDir: string; remove: boolean; trace: TraceSink },
): Disposition[] {
	return paths.map((path) => {
		let d: Disposition;
		try {
			d = closeWorktree(port, path, {
				destDir: `${opts.runDir}/captures/${captureDirName(path)}`,
				remove: opts.remove,
			});
		} catch (e) {
			d = { path, branch: null, head: "", action: "kept", reason: `error, kept: ${(e as Error).message}` };
		}
		opts.trace.write({
			kind: "worktree_disposition",
			path: d.path,
			branch: d.branch,
			action: d.action,
			reason: d.reason,
			patchFiles: d.captured?.patchFiles.length ?? 0,
		});
		return d;
	});
}
```

**Step 4: Run the tests and make sure they pass**

Run: `node --test test/core/worktree-disposition.test.ts`
Expected: PASS, 9 tests.

**Step 5: Commit**

```bash
npm run format
git add src/core/worktree-disposition.ts test/core/worktree-disposition.test.ts
git commit -m "feat(p9): pure worktree disposition: capture, check, then remove

Removal only follows a capture that lists every dirty file, matches HEAD and
applies; a HEAD on no branch and any error keep the worktree."
```

---

### Task 2: `WorktreeArchive` contract and in-memory fake

**Files:**
- Create: `test/core/worktree-archive.contract.ts`
- Create: `test/core/fake-worktree-archive.ts`
- Test: `test/core/fake-worktree-archive.contract.test.ts`

**Step 1: Write the contract (it is the failing test)**

```ts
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
```

**Step 2: Write the fake and run the contract against it; it fails until the fake exists**

```ts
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
```

```ts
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
```

Run: `node --test test/core/fake-worktree-archive.contract.test.ts`
Expected: PASS, 4 tests. (If you wrote the contract before the fake, the first run fails on the missing import, which is the red step.)

**Step 3: Commit**

```bash
npm run format
git add test/core/worktree-archive.contract.ts test/core/fake-worktree-archive.ts test/core/fake-worktree-archive.contract.test.ts
git commit -m "test(p9): WorktreeArchive contract and in-memory fake"
```

---

### Task 3: Git adapter `gitWorktreeArchive`

**Files:**
- Create: `src/adapters/git/worktree-archive.ts`
- Test: `test/adapters/git/worktree-archive.contract.test.ts`

**Step 1: Write the failing test (the contract, against real git)**

```ts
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
```

Run: `node --test test/adapters/git/worktree-archive.contract.test.ts`
Expected: FAIL, cannot find `src/adapters/git/worktree-archive.ts`.

**Step 2: Write the minimal implementation**

```ts
// src/adapters/git/worktree-archive.ts
/**
 * P9 adapter over git. Inspection and capture build a throwaway index (GIT_INDEX_FILE) from HEAD
 * plus every working-tree change, so the worktree's own index and files are never touched.
 * Ignored files are not work and are not captured. Removal is `git worktree remove --force`
 * from the owning repo: the branch stays.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { CaptureManifest, WorktreeArchive, WorktreeFacts } from "../../core/worktree-disposition.ts";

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
			const holders = git(path, ["branch", "--contains", head, "--format=%(refname:short)"]).trim();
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
```

**Step 3: Run the tests and make sure they pass**

Run: `node --test test/adapters/git/worktree-archive.contract.test.ts test/core/fake-worktree-archive.contract.test.ts`
Expected: PASS, 8 tests (4 per adapter).

If `apply --numstat` prints a path that differs from `diff --name-only` (quoted paths with unusual characters), fix it in the adapter, not by loosening `captureProblems`.

**Step 4: Commit**

```bash
npm run format
git add src/adapters/git/worktree-archive.ts test/adapters/git/worktree-archive.contract.test.ts
git commit -m "feat(p9): git WorktreeArchive adapter (scratch-index capture, apply check)"
```

---

### Task 4: `land.ts` fetches from the repo, not the worktree

Must land before any worktree is removed: today `land.ts` runs `git fetch <worktree> <sha>`.

**Files:**
- Modify: `src/swarms/land.ts` (whole file: wrap the script in `if (import.meta.main)`, add `fetchSource`)
- Modify: `src/swarms/build.ts` (add `repo: clone` to the `writeOutcome` extras)
- Test: `test/swarms/land.test.ts`

**Step 1: Write the failing test**

```ts
// test/swarms/land.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchSource } from "../../src/swarms/land.ts";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

test("land: fetches from the outcome's repo when recorded, else the worktree (older runs)", () => {
	assert.equal(fetchSource({ repo: "/r/clone" }, { worktree: "/r/wt/x" }), "/r/clone");
	assert.equal(fetchSource({}, { worktree: "/r/wt/x" }), "/r/wt/x");
	assert.equal(fetchSource({}, {}), undefined);
});

test("land: a verified sha is still fetchable from the repo after its worktree is removed", () => {
	const top = mkdtempSync(join(tmpdir(), "land-"));
	const repo = join(top, "repo");
	mkdirSync(repo);
	git(repo, "init", "-q", "-b", "main");
	git(repo, "config", "user.email", "t@example.invalid");
	git(repo, "config", "user.name", "t");
	git(repo, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "root");
	const wt = join(top, "wt");
	git(repo, "worktree", "add", "-q", "-b", "swarm/x", wt, "main");
	writeFileSync(join(wt, "f.txt"), "x\n");
	git(wt, "add", "-A");
	git(wt, "commit", "-q", "--no-gpg-sign", "-m", "work");
	const sha = git(wt, "rev-parse", "HEAD");
	git(repo, "worktree", "remove", "--force", wt);
	const target = join(top, "target");
	mkdirSync(target);
	git(target, "init", "-q");
	git(target, "fetch", "-q", fetchSource({ repo }, { worktree: wt })!, sha);
	assert.equal(git(target, "rev-parse", "FETCH_HEAD"), sha);
});
```

Run: `node --test test/swarms/land.test.ts`
Expected: FAIL, `fetchSource` is not exported (importing `land.ts` today also runs the script and exits 2).

**Step 2: Implement.** Replace `src/swarms/land.ts` with:

```ts
#!/usr/bin/env node
/**
 * Cherry-pick verified commit(s) from a harness build run onto a clean branch in a target repo.
 * Usage: node src/swarms/land.ts <runId> [--repo <path>] [--branch <name>]
 * Commits are fetched from the run's repo (outcome.repo), which shares objects with every
 * worktree, so landing works after the worktrees are removed (P9). Older runs fall back to the worktree.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Where to fetch a verified commit from. */
export const fetchSource = (outcome: { repo?: string }, item: { worktree?: string }) => outcome.repo ?? item.worktree;

if (import.meta.main) {
	const HARNESS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
	const args = process.argv.slice(2);
	const runId = args[0];
	if (!runId) {
		console.error("usage: node src/swarms/land.ts <runId> [--repo <path>] [--branch <name>]");
		process.exit(2);
	}
	let repoPath = "/home/esp/dev/TTech-project";
	let branchName = `land/${runId}`;
	for (let i = 1; i < args.length; i++) {
		if (args[i] === "--repo" && args[i + 1]) repoPath = resolve(args[++i]!);
		else if (args[i] === "--branch" && args[i + 1]) branchName = args[++i]!;
	}
	const outcomePath = join(HARNESS_DIR, "runs", runId, "outcome.json");
	if (!existsSync(outcomePath)) {
		console.error(`outcome.json not found: ${outcomePath}`);
		process.exit(1);
	}
	const outcome = JSON.parse(readFileSync(outcomePath, "utf8")) as {
		repo?: string;
		summary?: Array<{ spec: string; worktree?: string; drift?: { verifiedSha?: string | null } }>;
	};
	const verified = (outcome.summary ?? []).filter((s) => s.drift?.verifiedSha && fetchSource(outcome, s));
	if (!verified.length) {
		console.error(`No verified commits in ${runId}`);
		process.exit(1);
	}
	const git = (...a: string[]) => execFileSync("git", a, { cwd: repoPath, encoding: "utf8" }).trim();
	git("checkout", "-b", branchName);
	for (const item of verified) {
		const sha = item.drift!.verifiedSha!;
		git("fetch", fetchSource(outcome, item)!, sha);
		git("-c", "commit.gpgsign=false", "cherry-pick", "--no-gpg-sign", "FETCH_HEAD");
		console.log(`Landed ${item.spec} (${sha}) onto ${branchName}`);
	}
	console.log(git("log", "-n", String(verified.length), "--oneline"));
}
```

In `src/swarms/build.ts`, change the `writeOutcome` call's extras from `{ mode, summary, ...billing }` / `{ mode, summary, winner, ...billing }` to include `repo: clone`:

```ts
writeOutcome(
	dir,
	outcome,
	winner === undefined
		? { mode, repo: clone, summary, ...billing }
		: { mode, repo: clone, summary, winner, ...billing },
);
```

**Step 3: Run the tests**

Run: `node --test test/swarms/land.test.ts && npm run -s typecheck`
Expected: PASS, 2 tests; typecheck clean.

**Step 4: Commit**

```bash
npm run format
git add src/swarms/land.ts src/swarms/build.ts test/swarms/land.test.ts
git commit -m "fix(land): fetch verified commits from the run's repo, not its worktree

Removing worktrees (P9) would otherwise break landing. build outcomes now record repo."
```

---

### Task 5: `--prune` flag

**Files:**
- Modify: `src/swarms/workers.ts` (`parseSwarmArgs`)
- Modify: `test/build-multi-repo-gate.test.ts` (the `deepEqual` at lines 20-33 lists every returned key)

**Step 1: Write the failing test.** Add to `test/build-multi-repo-gate.test.ts`:

```ts
test("parseSwarmArgs: --prune is off by default and stripped when given", () => {
	assert.equal(parseSwarmArgs(["t.json"], {}).prune, false);
	const a = parseSwarmArgs(["t.json", "--prune", "solo"], {});
	assert.equal(a.prune, true);
	assert.deepEqual(a.args, ["t.json", "solo"]);
});
```

And in the existing `--root and --gate are stripped` test, add `prune: false,` to the expected object.

Run: `node --test test/build-multi-repo-gate.test.ts`
Expected: FAIL (`prune` is undefined).

**Step 2: Implement.** In `parseSwarmArgs` add `let prune = false;`, a branch `else if (a === "--prune") prune = true;` before `else rest.push(a);`, return `{ ...parseBackend(rest, env), root, gate, prune }`, and add `--prune` (remove worktrees after a checked capture) to the doc comment.

**Step 3: Run, then commit**

Run: `node --test test/build-multi-repo-gate.test.ts` → PASS.

```bash
npm run format
git add src/swarms/workers.ts test/build-multi-repo-gate.test.ts
git commit -m "feat(p9): --prune flag (removal opt-in; capture is always on)"
```

---

### Task 6: Close worktrees at the end of build and explore runs

**Files:**
- Modify: `src/swarms/build.ts`
- Modify: `src/swarms/explore.ts`

No new unit test: the behaviour is tested in Tasks 1-3; this task only wires it in. Task 12 is the live check.

**Step 1: `build.ts`.** Import:

```ts
import { gitWorktreeArchive } from "../adapters/git/worktree-archive.ts";
import { closeRunWorktrees } from "../core/worktree-disposition.ts";
```

Destructure `prune`: `const { backend, root, gate, prune, args } = parseSwarmArgs(process.argv.slice(2));`

After `const winner = ...` and **before** `writeOutcome` (`summary` has already read `worktreeDrift`, which needs the worktree):

```ts
// P9: capture every worktree's uncommitted work into the run dir; remove only with --prune.
const dispositions = closeRunWorktrees(
	gitWorktreeArchive(),
	attempts.map((a) => a.wt),
	{ runDir: dir, remove: prune, trace },
);
```

Add `dispositions` to both `writeOutcome` extras (next to `repo: clone`), and add `kept: dispositions.filter((d) => d.action === "kept").length` to the final `console.log` JSON.

**Step 2: `explore.ts`.** Explore parses only `--backend` today. Inside `if (import.meta.main)`:

```ts
const prune = process.argv.includes("--prune");
const { backend, args } = parseBackend(process.argv.slice(2).filter((a) => a !== "--prune"));
```

After `const summary = ...` and before `writeOutcome`:

```ts
const dispositions = closeRunWorktrees(gitWorktreeArchive(), [...wtOf.values()], { runDir: dir, remove: prune, trace });
```

Add `repo: repoDir, dispositions` to its `writeOutcome` extras, and update the usage string to `explore.ts [--backend pi|vibe] [--prune] <charters.json> [budgetUsd] [minutes]`.

**Step 3: Verify**

Run: `npm run -s typecheck && npm run check 2>&1 | grep -E "^ℹ (tests|pass|fail)"`
Expected: typecheck clean; `fail 0`.

**Step 4: Commit**

```bash
npm run format
git add src/swarms/build.ts src/swarms/explore.ts
git commit -m "feat(p9): build and explore close their worktrees (capture always, remove with --prune)"
```

---

### Task 7: `sweep.ts`, capture (and with `--prune`, remove) existing stale worktrees

This deals with the backlog (TTech's 202 worktrees, 19 dirty) using the same checked path.

**Files:**
- Modify: `src/core/worktree-disposition.ts` (add `staleWorktrees`)
- Modify: `src/adapters/git/worktree-archive.ts` (add `listWorktrees`)
- Create: `src/swarms/sweep.ts`
- Test: `test/core/worktree-disposition.test.ts`, `test/adapters/git/worktree-archive.list.test.ts`

**Step 1: Failing tests**

```ts
// append to test/core/worktree-disposition.test.ts
import { staleWorktrees } from "../../src/core/worktree-disposition.ts";

test("staleWorktrees: only those untouched for longer than the threshold, main excluded", () => {
	const now = 100 * 3_600_000;
	const list = [
		{ path: "/r", main: true, touchedMs: 0 },
		{ path: "/wt/old", main: false, touchedMs: now - 48 * 3_600_000 },
		{ path: "/wt/new", main: false, touchedMs: now - 1 * 3_600_000 },
	];
	assert.deepEqual(staleWorktrees(list, now, 24 * 3_600_000), ["/wt/old"]);
});
```

```ts
// test/adapters/git/worktree-archive.list.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listWorktrees } from "../../../src/adapters/git/worktree-archive.ts";

test("listWorktrees: the main checkout first and marked, every linked worktree with a touch time", () => {
	const top = mkdtempSync(join(tmpdir(), "wtlist-"));
	const repo = join(top, "repo");
	mkdirSync(repo);
	const g = (...a: string[]) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
	g("init", "-q", "-b", "main");
	g("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "r");
	g("worktree", "add", "-q", "-b", "swarm/a", join(top, "a"), "main");
	const l = listWorktrees(repo);
	assert.equal(l.length, 2);
	assert.equal(l[0]!.main, true);
	assert.equal(l[1]!.path, join(top, "a"));
	assert.ok(l[1]!.touchedMs > 0);
});
```

Run both; expected FAIL (missing exports).

**Step 2: Implement**

```ts
// src/core/worktree-disposition.ts (append)
export interface ListedWorktree {
	path: string;
	main: boolean;
	/** Last time the worktree's index or HEAD changed, ms since epoch. */
	touchedMs: number;
}

/** Linked worktrees untouched for longer than `olderThanMs`: a sweep never closes one a live run may use. */
export const staleWorktrees = (list: ListedWorktree[], nowMs: number, olderThanMs: number) =>
	list.filter((w) => !w.main && nowMs - w.touchedMs > olderThanMs).map((w) => w.path);
```

```ts
// src/adapters/git/worktree-archive.ts (append; add existsSync, statSync to the node:fs import
// and ListedWorktree to the core type import)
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
```

```ts
// src/swarms/sweep.ts
/**
 * P9 sweep: capture every stale linked worktree of a repo into runs/<stamp>-sweep-*/captures/,
 * and with --prune remove those whose capture passed its check. Without --prune nothing is removed.
 * Usage: node src/swarms/sweep.ts --repo <repoDir> [--older-than-hours 24] [--prune]
 */
import { join } from "node:path";
import { gitWorktreeArchive, listWorktrees } from "../adapters/git/worktree-archive.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { closeRunWorktrees, staleWorktrees } from "../core/worktree-disposition.ts";
import { runDir } from "./common.ts";

if (import.meta.main) {
	const argv = process.argv.slice(2);
	const flag = (n: string) => {
		const i = argv.indexOf(n);
		return i >= 0 ? argv[i + 1] : undefined;
	};
	const repo = flag("--repo");
	if (!repo) throw new Error("usage: sweep.ts --repo <repoDir> [--older-than-hours 24] [--prune]");
	const hours = Number(flag("--older-than-hours") ?? "24");
	const prune = argv.includes("--prune");
	const paths = staleWorktrees(listWorktrees(repo), Date.now(), hours * 3_600_000);
	const dir = runDir("sweep");
	const trace = new JsonlTrace(join(dir, "trace.jsonl"));
	const ds = closeRunWorktrees(gitWorktreeArchive(), paths, { runDir: dir, remove: prune, trace });
	for (const d of ds) console.log(`${d.action.padEnd(7)} ${d.path}  ${d.reason}`);
	console.log(
		JSON.stringify({
			dir,
			stale: paths.length,
			removed: ds.filter((d) => d.action === "removed").length,
			kept: ds.filter((d) => d.action === "kept").length,
		}),
	);
}
```

**Step 3: Run, then commit**

Run: `node --test test/core/worktree-disposition.test.ts test/adapters/git/worktree-archive.list.test.ts` → PASS.

```bash
npm run format
git add src/core/worktree-disposition.ts src/adapters/git/worktree-archive.ts src/swarms/sweep.ts test/core/worktree-disposition.test.ts test/adapters/git/worktree-archive.list.test.ts
git commit -m "feat(p9): sweep CLI captures stale worktrees; removes only with --prune"
```

---

## Part B: P11, Lab Contract

### Task 8: Pure core `lab-contract.ts`

**Files:**
- Create: `src/core/lab-contract.ts`
- Test: `test/core/lab-contract.test.ts`

**Step 1: Write the failing test**

```ts
// test/core/lab-contract.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { gateCommandFor, type LabContract, parseLabContract, preflight, runnerOutside } from "../../src/core/lab-contract.ts";

const valid = {
	project: "p",
	root: "/r",
	runner: ["/r/.venv/bin/pytest", "-q"],
	readOnly: ["/r/.venv"],
	probes: [{ name: "pytest", argv: ["/r/.venv/bin/pytest", "--version"], timeoutMs: 30000 }],
};

test("lab: a valid contract parses", () => {
	const c = parseLabContract(valid);
	assert.equal(c.runner[0], "/r/.venv/bin/pytest");
	assert.deepEqual(c.readOnly, ["/r/.venv"]);
});

test("lab: relative runner, relative probe, missing probes and bad timeouts are refused with a reason", () => {
	assert.throws(() => parseLabContract({ ...valid, runner: ["pytest"] }), /runner\[0\] must be an absolute path/);
	assert.throws(
		() => parseLabContract({ ...valid, probes: [{ name: "x", argv: ["python3"], timeoutMs: 1 }] }),
		/probe x: argv\[0\] must be an absolute path/,
	);
	assert.throws(() => parseLabContract({ ...valid, probes: [] }), /at least one probe/);
	assert.throws(
		() => parseLabContract({ ...valid, probes: [{ name: "x", argv: ["/bin/true"], timeoutMs: 0 }] }),
		/timeoutMs/,
	);
	assert.throws(() => parseLabContract({ ...valid, readOnly: ["rel"] }), /readOnly/);
	assert.throws(() => parseLabContract({ ...valid, root: "" }), /root/);
});

test("lab: the runner must live outside the worktree, so a worker can never supply it", () => {
	const c = parseLabContract(valid);
	assert.equal(runnerOutside(c, "/runs/wt/p/swarm/a"), true);
	assert.equal(runnerOutside({ ...c, runner: ["/runs/wt/p/swarm/a/pytest"] }, "/runs/wt/p/swarm/a"), false);
	assert.equal(runnerOutside(c, "/r/.venv"), false, "a worktree containing the runner");
});

test("lab: the gate command is the quoted absolute runner argv", () => {
	assert.equal(gateCommandFor(parseLabContract(valid)), "'/r/.venv/bin/pytest' '-q'");
	assert.equal(gateCommandFor({ ...parseLabContract(valid), runner: ["/a b/x", "it's"] }), `'/a b/x' 'it'\\''s'`);
});

test("lab: preflight runs every probe with its own timeout and reports each failure", async () => {
	const c: LabContract = {
		...parseLabContract(valid),
		probes: [
			{ name: "ok", argv: ["/bin/true"], timeoutMs: 5 },
			{ name: "bad", argv: ["/bin/false"], timeoutMs: 7 },
		],
	};
	const seen: Array<[string, number]> = [];
	const r = await preflight(c, (argv, t) => {
		seen.push([argv[0]!, t]);
		return { ok: argv[0] === "/bin/true", out: argv[0] === "/bin/true" ? "" : "exit 1" };
	});
	assert.equal(r.ok, false);
	assert.deepEqual(r.failures, [{ name: "bad", detail: "exit 1" }]);
	assert.deepEqual(seen, [
		["/bin/true", 5],
		["/bin/false", 7],
	]);
});
```

Run: `node --test test/core/lab-contract.test.ts`
Expected: FAIL, module not found.

**Step 2: Implement**

```ts
// src/core/lab-contract.ts
/**
 * P11: a repo's Lab Contract, the tools a worker's gate needs, declared rather than assumed. The
 * gate runs the declared runner by absolute path, with `readOnly` paths re-bound read-only, so a
 * runner a worker writes inside its worktree is never the one that runs. Preflight probes run
 * before any worker is spawned: a broken lab costs nothing.
 */
export interface LabProbe {
	name: string;
	argv: string[];
	timeoutMs: number;
}
export interface LabContract {
	project: string;
	/** Absolute repo root the swarm's --root must equal. */
	root: string;
	/** Gate command argv; argv[0] absolute. */
	runner: string[];
	/** Absolute paths re-bound read-only inside the gate sandbox (e.g. the venv). */
	readOnly: string[];
	probes: LabProbe[];
}

export type ProbeRunner = (
	argv: string[],
	timeoutMs: number,
) => { ok: boolean; out: string } | Promise<{ ok: boolean; out: string }>;

const abs = (p: unknown): p is string => typeof p === "string" && p.startsWith("/");
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

export function parseLabContract(raw: unknown): LabContract {
	const o = (raw ?? {}) as Record<string, unknown>;
	if (typeof o.project !== "string" || !o.project) throw new Error("lab: project must be a non-empty string");
	if (!abs(o.root)) throw new Error("lab: root must be an absolute path");
	if (!strings(o.runner) || !o.runner.length || !abs(o.runner[0]))
		throw new Error("lab: runner[0] must be an absolute path");
	const readOnly = o.readOnly ?? [];
	if (!strings(readOnly) || !readOnly.every(abs)) throw new Error("lab: readOnly must be absolute paths");
	if (!Array.isArray(o.probes) || !o.probes.length) throw new Error("lab: at least one probe is required");
	const probes = o.probes.map((p: Record<string, unknown>) => {
		const name = typeof p.name === "string" && p.name ? p.name : "?";
		if (!strings(p.argv) || !abs(p.argv[0])) throw new Error(`lab: probe ${name}: argv[0] must be an absolute path`);
		const t = p.timeoutMs;
		if (typeof t !== "number" || !Number.isInteger(t) || t <= 0 || t > 600_000)
			throw new Error(`lab: probe ${name}: timeoutMs must be an integer in 1..600000`);
		return { name, argv: p.argv, timeoutMs: t };
	});
	return { project: o.project, root: o.root, runner: o.runner, readOnly, probes };
}

/** The runner is not inside the worktree (and the worktree is not inside the runner's path). */
export function runnerOutside(c: LabContract, worktree: string): boolean {
	const r = c.runner[0]!;
	const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
	return !inside(r, worktree) && !c.readOnly.some((p) => inside(worktree, p) || inside(p, worktree));
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
export const gateCommandFor = (c: LabContract) => c.runner.map(quote).join(" ");

export async function preflight(
	c: LabContract,
	run: ProbeRunner,
): Promise<{ ok: boolean; failures: Array<{ name: string; detail: string }> }> {
	const failures: Array<{ name: string; detail: string }> = [];
	for (const p of c.probes) {
		const r = await run(p.argv, p.timeoutMs);
		if (!r.ok) failures.push({ name: p.name, detail: r.out.trim().slice(-400) });
	}
	return { ok: failures.length === 0, failures };
}
```

Note: the third `runnerOutside` assertion (`/r/.venv` as the worktree) is covered by the `readOnly` overlap clause; if you change the function, keep that case.

**Step 3: Run, then commit**

Run: `node --test test/core/lab-contract.test.ts` → PASS, 5 tests.

```bash
npm run format
git add src/core/lab-contract.ts test/core/lab-contract.test.ts
git commit -m "feat(p11): pure Lab Contract: parse, runner-outside check, gate command, preflight"
```

---

### Task 9: Sandbox read-only overlay, timeouts, and a probe runner

**Files:**
- Modify: `src/adapters/sandbox/bwrap.ts` (`SandboxSpec.roOver`, `bwrapArgs`)
- Modify: `src/adapters/ttech/gate.ts` (`sandboxedShellFor(root, opts)`)
- Create: `src/adapters/sandbox/lab-probe.ts`
- Test: `test/adapters/sandbox/lab-sandbox.test.ts`

**Step 1: Write the failing tests** (all real bwrap, skipped where bwrap cannot run)

```ts
// test/adapters/sandbox/lab-sandbox.test.ts
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";
import { sandboxProbeRunner } from "../../../src/adapters/sandbox/lab-probe.ts";
import { sandboxedShellFor } from "../../../src/adapters/ttech/gate.ts";
import { gateCommandFor, parseLabContract } from "../../../src/core/lab-contract.ts";
import { needsBwrap } from "./capability.ts";

function lab() {
	const top = mkdtempSync(join(tmpdir(), "lab-"));
	const root = join(top, "repo");
	const venvBin = join(root, ".venv", "bin");
	mkdirSync(venvBin, { recursive: true });
	const real = join(venvBin, "runner");
	writeFileSync(real, "#!/bin/sh\necho REAL\n");
	chmodSync(real, 0o755);
	const wt = join(top, "wt", "swarm", "a");
	mkdirSync(join(wt, "bin"), { recursive: true });
	for (const shim of [join(wt, "runner"), join(wt, "bin", "runner")]) {
		writeFileSync(shim, "#!/bin/sh\necho FAKE\n");
		chmodSync(shim, 0o755);
	}
	const c = parseLabContract({
		project: "p",
		root,
		runner: [real],
		readOnly: [join(root, ".venv")],
		probes: [{ name: "runner", argv: [real], timeoutMs: 10_000 }],
	});
	return { root, wt, real, c };
}

test("lab gate: the declared runner runs, not a same-named shim in the worktree", { skip: needsBwrap }, () => {
	const { root, wt, c } = lab();
	const r = sandboxedShellFor(root, { roOver: c.readOnly })(wt, `PATH=./bin:.:$PATH ${gateCommandFor(c)}`);
	assert.ok(r.ok, r.out);
	assert.match(r.out, /REAL/);
	assert.doesNotMatch(r.out, /FAKE/);
});

test("lab gate: readOnly stays read-only inside the writable repo root", { skip: needsBwrap }, () => {
	const { root, real, c } = lab();
	const shell = sandboxedShellFor(root, { roOver: c.readOnly });
	assert.equal(shell(root, `echo hacked > ${JSON.stringify(real)}`).ok, false);
	assert.equal(shell(root, "touch elsewhere.txt").ok, true, "the rest of root stays writable");
});

test("worker sandbox: a worker cannot overwrite the repo's runner (root is read-only to workers)", { skip: needsBwrap }, () => {
	const { root, wt, real } = lab();
	// The same spec shape build.ts's sandboxOf gives builders: ro [root], rw [worktree].
	const cmd = sandboxCommand({ ro: [root], rw: [wt], cwd: wt }, `echo hacked > ${JSON.stringify(real)}`);
	assert.throws(() => execSync(cmd, { stdio: "pipe" }));
});

test("lab probe runner: pass, fail, and a timeout that cuts a slow probe short", { skip: needsBwrap }, async () => {
	const { root, c } = lab();
	const run = sandboxProbeRunner(root, c.readOnly);
	assert.equal((await run(["/bin/true"], 10_000)).ok, true);
	assert.equal((await run(["/nonexistent/tool"], 10_000)).ok, false);
	const t0 = Date.now();
	assert.equal((await run(["/bin/sleep", "20"], 500)).ok, false);
	assert.ok(Date.now() - t0 < 10_000, "timed out quickly");
});
```

Run: `node --test test/adapters/sandbox/lab-sandbox.test.ts`
Expected: FAIL, `lab-probe.ts` not found, and `sandboxedShellFor` ignores the second argument.

**Step 2: Implement**

`src/adapters/sandbox/bwrap.ts`, `SandboxSpec` gains:

```ts
	/** Paths re-bound read-only AFTER the rw binds, so they stay read-only inside a writable path (P11). */
	roOver?: string[];
```

and in `bwrapArgs`, right after `for (const p of spec.rw) args.push("--bind", p, p);`:

```ts
	for (const p of spec.roOver ?? []) args.push("--ro-bind", p, p);
```

`src/adapters/ttech/gate.ts`, change the signature and the two places it applies:

```ts
export const sandboxedShellFor =
	(root = TTECH_ROOT, opts: { roOver?: string[]; timeoutMs?: number } = {}): GateShell =>
	(cwd, command) => {
		// ... unchanged up to the execSync call, which becomes:
		const out = execSync(sandboxCommand({ ro, rw, cwd, roOver: opts.roOver }, env + command), {
			encoding: "utf8",
			timeout: opts.timeoutMs ?? 20 * 60_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
```

`src/adapters/sandbox/lab-probe.ts`:

```ts
/** P11 adapter: runs a Lab Contract probe inside the same sandbox the gate uses, with the probe's own timeout. */
import type { ProbeRunner } from "../../core/lab-contract.ts";
import { sandboxedShellFor } from "../ttech/gate.ts";
import { q } from "./bwrap.ts";

export const sandboxProbeRunner =
	(root: string, roOver: string[]): ProbeRunner =>
	(argv, timeoutMs) =>
		sandboxedShellFor(root, { roOver, timeoutMs })(root, `${argv.map(q).join(" ")} 2>&1`);
```

**Step 3: Run, then commit**

Run: `node --test test/adapters/sandbox/lab-sandbox.test.ts test/adapters/ttech/gate.test.ts` → PASS (bwrap tests skip with a reason where bwrap cannot run, e.g. under the self-gate).

```bash
npm run format
git add src/adapters/sandbox/bwrap.ts src/adapters/ttech/gate.ts src/adapters/sandbox/lab-probe.ts test/adapters/sandbox/lab-sandbox.test.ts
git commit -m "feat(p11): read-only overlay in the sandbox, per-call timeout, lab probe runner

The gate runs the declared runner by absolute path with its install dir read-only;
a same-named shim in the worktree never runs (tested)."
```

---

### Task 10: `--lab`: preflight before spawning, lab runner as the gate

**Files:**
- Modify: `src/swarms/workers.ts` (`parseSwarmArgs`: `--lab <file>`)
- Modify: `src/swarms/common.ts` (`writeLabBroken`)
- Modify: `src/swarms/build.ts`
- Create: `src/swarms/lab-check.ts`
- Test: `test/build-multi-repo-gate.test.ts`, `test/swarms/common.test.ts`

**Step 1: Failing tests**

```ts
// append to test/build-multi-repo-gate.test.ts
test("parseSwarmArgs: --lab is stripped and refused together with --gate", () => {
	assert.equal(parseSwarmArgs(["--lab", "labs/x.json", "t.json"], {}).lab, "labs/x.json");
	assert.equal(parseSwarmArgs(["t.json"], {}).lab, undefined);
	assert.throws(() => parseSwarmArgs(["--lab", "l.json", "--gate", "pytest", "t.json"], {}), /--lab or --gate/);
	assert.throws(() => parseSwarmArgs(["--lab"], {}), /--lab/);
});
```

Also add `lab: undefined,` to the expected object in the existing `--root and --gate` deepEqual test.

```ts
// append to test/swarms/common.test.ts (keep its existing imports; add these)
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeLabBroken } from "../../src/swarms/common.ts";

test("writeLabBroken: outcome says lab-broken, $0, and names each failed probe", () => {
	const dir = mkdtempSync(join(tmpdir(), "labbroken-"));
	writeLabBroken(dir, "jobfind", [{ name: "pytest", detail: "No such file" }]);
	const o = JSON.parse(readFileSync(join(dir, "outcome.json"), "utf8"));
	assert.equal(o.reason, "lab-broken");
	assert.equal(o.costUsd, 0);
	assert.deepEqual(o.errors, ["lab jobfind: pytest: No such file"]);
});
```

Run: `node --test test/build-multi-repo-gate.test.ts test/swarms/common.test.ts` → FAIL.

**Step 2: Implement**

`parseSwarmArgs`: `let lab: string | undefined;` plus `--lab <file>` / `--lab=<file>` branches like `--gate`; after the loop:

```ts
	if (lab !== undefined && !lab.trim()) throw new Error("--lab needs a file");
	if (lab !== undefined && gate !== undefined) throw new Error("use --lab or --gate, not both");
	return { ...parseBackend(rest, env), root, gate, prune, lab };
```

`src/swarms/common.ts`:

```ts
/** P11: the lab failed its preflight; nothing was spawned and nothing was spent. */
export function writeLabBroken(dir: string, project: string, failures: Array<{ name: string; detail: string }>) {
	writeFileSync(
		`${dir}/outcome.json`,
		JSON.stringify(
			{
				reason: "lab-broken",
				costUsd: 0,
				durationMs: 0,
				perAgent: {},
				errors: failures.map((f) => `lab ${project}: ${f.name}: ${f.detail}`),
				unattempted: [],
				unreported: [],
			},
			null,
			2,
		),
	);
}
```

`src/swarms/build.ts`:
- Import `parseLabContract, preflight, gateCommandFor, runnerOutside` from `../core/lab-contract.ts`, `sandboxProbeRunner` from `../adapters/sandbox/lab-probe.ts`, `writeLabBroken` from `./common.ts`.
- Destructure `lab: labFile` from `parseSwarmArgs`.
- Right after `const trace = new JsonlTrace(...)` and **before** the `attempts` loop (no worktree, no worker yet):

```ts
const lab = labFile ? parseLabContract(JSON.parse(readFileSync(labFile, "utf8"))) : undefined;
if (lab) {
	if (lab.root !== root) throw new Error(`lab ${lab.project} is for ${lab.root}, but --root is ${root}`);
	const pf = await preflight(lab, sandboxProbeRunner(root, lab.readOnly));
	trace.write({ kind: "lab_preflight", project: lab.project, ok: pf.ok, failures: pf.failures });
	if (!pf.ok) {
		writeLabBroken(dir, lab.project, pf.failures);
		console.error(JSON.stringify({ dir, reason: "lab-broken", failures: pf.failures }));
		process.exit(2);
	}
}
const gateCmd = gate ?? (lab ? gateCommandFor(lab) : undefined);
```

- Replace the remaining uses of `gate` (the `gateVerifier` option, `gateNote(gate)`, and both `gate === undefined` checks in `BUILDER`) with `gateCmd`, and give the gate shell the overlay: `sandboxedShellFor(root, { roOver: lab?.readOnly })`.
- After the `attempts` loop: `if (lab) for (const a of attempts) if (!runnerOutside(lab, a.wt)) throw new Error(\`lab runner is inside worktree ${a.wt}\`);`

`src/swarms/lab-check.ts` (a $0 way to run only the preflight):

```ts
/**
 * P11: run a Lab Contract's preflight probes in the gate sandbox, spawn nothing.
 * Usage: node src/swarms/lab-check.ts <labs/project.json>   exit 0 = lab ok, 2 = lab broken.
 */
import { readFileSync } from "node:fs";
import { sandboxProbeRunner } from "../adapters/sandbox/lab-probe.ts";
import { parseLabContract, preflight } from "../core/lab-contract.ts";

if (import.meta.main) {
	const file = process.argv[2];
	if (!file) throw new Error("usage: lab-check.ts <lab.json>");
	const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
	const r = await preflight(lab, sandboxProbeRunner(lab.root, lab.readOnly));
	console.log(JSON.stringify({ project: lab.project, ...r }, null, 2));
	process.exit(r.ok ? 0 : 2);
}
```

**Step 3: Verify, then commit**

Run: `node --test test/build-multi-repo-gate.test.ts test/swarms/common.test.ts && npm run -s typecheck` → PASS, clean.

```bash
npm run format
git add src/swarms/workers.ts src/swarms/common.ts src/swarms/build.ts src/swarms/lab-check.ts test/build-multi-repo-gate.test.ts test/swarms/common.test.ts
git commit -m "feat(p11): --lab runs a fail-closed preflight before spawning and gates with the declared runner"
```

`explore.ts` does not gate builds, so it gets no `--lab` in this plan (YAGNI). If an explore tester needs the lab's tools, that is a follow-up with its own evidence.

---

### Task 11: jobfind's Lab Contract and live $0 checks

**Files:**
- Create: `labs/jobfind.json`

**Step 1: Write the contract**

```json
{
	"project": "jobfind",
	"root": "/home/esp/projects/jobfind",
	"runner": ["/home/esp/projects/jobfind/.venv/bin/pytest", "-q"],
	"readOnly": ["/home/esp/projects/jobfind/.venv"],
	"probes": [
		{ "name": "pytest", "argv": ["/home/esp/projects/jobfind/.venv/bin/pytest", "--version"], "timeoutMs": 30000 }
	]
}
```

**Step 2: Preflight passes (no spend)**

Run: `node src/swarms/lab-check.ts labs/jobfind.json; echo exit=$?`
Expected: `"ok": true`, `exit=0`.

**Step 3: A broken lab is refused (no spend).** Copy to `$CLAUDE_JOB_DIR/tmp/broken.json` (or any scratch dir outside the repo) with the probe's argv[0] changed to `/home/esp/projects/jobfind/.venv/bin/pytest-missing`.

Run: `node src/swarms/lab-check.ts <scratch>/broken.json; echo exit=$?`
Expected: `"ok": false`, a `pytest` failure naming the missing file, `exit=2`.

**Step 4: The gate tests the worktree's code, not the editable install's (no spend).** This checks the editable-install risk in "Why".

```bash
WT=$(mktemp -d)/wt
git -C /home/esp/projects/jobfind worktree add -q --detach "$WT" HEAD
# Break the package in the worktree only.
echo 'raise ImportError("worktree copy is the one under test")' >> "$WT/src/jobfind/__init__.py"
node -e '
import("./src/adapters/ttech/gate.ts").then(({ sandboxedShellFor }) => {
  const r = sandboxedShellFor("/home/esp/projects/jobfind", { roOver: ["/home/esp/projects/jobfind/.venv"] })(
    process.argv[1], "/home/esp/projects/jobfind/.venv/bin/pytest -q 2>&1 | tail -5");
  console.log(r.out);
});' "$WT"
git -C /home/esp/projects/jobfind worktree remove --force "$WT"
```

Expected: output contains `worktree copy is the one under test` (collection errors). **If pytest passes instead, stop.** The gate is testing the main checkout. Fix the contract (e.g. a runner wrapper that sets `PYTHONPATH=src` or `-p no:...`) and add a test before going on. Record the result in the journal either way.

**Step 5: Commit**

```bash
git add labs/jobfind.json
git commit -m "feat(p11): jobfind Lab Contract (absolute pytest, read-only venv, preflight probe)"
```

---

### Task 12: Live acceptance on jobfind (spends money: about $0.05, cap $0.20)

Say the expected spend before you start (AGENTS.md). One run at a time.

**Step 1: Pick one small, already-specified jobfind task** (a `tasks.json` with one entry; reuse a past `runs/*wave-jobfind*` spec if one is still open). Do not invent product work.

**Step 2: Solo build with the lab, capture on, no removal**

Run: `node src/swarms/build.ts --root /home/esp/projects/jobfind --lab labs/jobfind.json <tasks.json> solo 0.20`

Check, with these oracles:
- `trace.jsonl` has `lab_preflight` with `ok: true` **before** the first agent event.
- `outcome.json` has `repo`, and one `dispositions` entry with `action: "kept"`, reason `removal not requested (--prune)`.
- If the worktree was dirty: `captures/<name>/manifest.json` exists, `applies: true`, and restoring works: `git -C /home/esp/projects/jobfind worktree add --detach /tmp/r <head> && git -C /tmp/r apply --binary <patch>` gives the same `git status` as the original worktree.
- The gate's output in the trace shows real pytest (version banner / `passed` line), not a stub.

**Step 3: The same task with `--prune`** (second run, same cap): the disposition says `removed`, the worktree dir is gone, its branch still exists (`git -C /home/esp/projects/jobfind branch --list 'baseline/*'`), and `node src/swarms/land.ts <runId> --repo <scratch clone>` fetches the verified sha.

**Step 4: Sweep dry run on TTech (no spend, nothing removed)**

Run: `node src/swarms/sweep.ts --repo /home/esp/projects/harness/runs/ttech/clone --older-than-hours 24`
Expected: every line `kept ... removal not requested`, unless the check failed (then the reason names it). The `captures/` count equals the number of dirty stale worktrees. **Do not run with `--prune`.** That is the founder's call after reviewing this output.

**Step 5: Record the results.** Journal entry: run ids, spend, each oracle and its result, anything not checked.

---

### Task 13: Docs: tag what is now enforced

**Files:**
- Modify: `docs/harness-design-principles.md` (P9, P11 headings and bullets only)
- Modify: `README.md` (command table: `sweep.ts`, `lab-check.ts`, `--lab`, `--prune`)
- Modify: `docs/loop/journal.md`
- Modify: `docs/plans/task.md`

Another session has uncommitted edits to `docs/harness-design-principles.md`, `docs/design.md`, `docs/loop/backlog.md`, `docs/loop/journal.md` and `AGENTS.md` in the main checkout (§7a retirement). Before this task, `git fetch && git rebase origin/main`. Touch only the P9/P11 lines, and resolve conflicts by keeping their text.

**Step 1:** In P9, mark the capture/check/remove bullets `[ENFORCED: test/core/worktree-disposition.test.ts, test/core/worktree-archive.contract.ts]` and the removal default `[PROPOSED: --prune opt-in until a founder decision]`. In P11, mark the absolute runner + read-only overlay `[ENFORCED: test/adapters/sandbox/lab-sandbox.test.ts]` and preflight `[ENFORCED: test/core/lab-contract.test.ts]` (jobfind only; other repos `[PROPOSED]` until they have a `labs/*.json`).

**Step 2: Verify the whole suite and paste the output into the journal entry**

Run: `npm run -s typecheck; echo tc=$?; npm run check 2>&1 | grep -E "^ℹ (tests|pass|fail|skipped)"`
Expected: `tc=0`; `fail 0`.

**Step 3: Commit**

```bash
npm run format
git add docs/harness-design-principles.md README.md docs/loop/journal.md docs/plans/task.md
git commit -m "docs(p9,p11): tag enforced parts with their tests; journal the live checks"
```

---

## Out of scope (do not build here)

- Flipping `--prune` to the default, or pruning TTech's backlog: founder decision after Task 12.
- `--lab` for explore runs, Lab Contracts for TTech/house/harness: one repo first, then evidence.
- P10, P12, P13: separate plans. P13 should later read `dispositions` and `lab_preflight` from traces; that is why both are trace events.
- Capturing gitignored files: deliberately excluded (bootstrap symlinks, venvs, builds). If a run loses ignored work, that is new evidence.

## Risks the executor should watch

1. **Editable install** (Task 11 Step 4): the gate could test the main checkout. Stop if it does.
2. **Bind order:** `roOver` must come after the `rw` binds or it is hidden. The `readOnly stays read-only` test guards this.
3. **Path quoting:** `git apply --numstat` quotes unusual paths; if `captureProblems` reports a missing file that is in the patch, fix parsing in the adapter (e.g. `-z`), never by relaxing the check.
4. **Locked worktrees:** `git worktree remove --force` refuses a locked worktree; that surfaces as `kept` with the error, which is the right outcome.
5. **Running worktrees:** `sweep.ts`'s 24 h threshold is the only guard against sweeping a live run's worktree. Do not lower it without a lock (P10's claim lock).

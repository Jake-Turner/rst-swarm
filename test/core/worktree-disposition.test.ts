// test/core/worktree-disposition.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type CaptureManifest,
	captureDirName,
	closeRunWorktrees,
	closeWorktree,
	staleWorktrees,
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

test("staleWorktrees: only those untouched for longer than the threshold, main excluded", () => {
	const now = 100 * 3_600_000;
	const list = [
		{ path: "/r", main: true, touchedMs: 0 },
		{ path: "/wt/old", main: false, touchedMs: now - 48 * 3_600_000 },
		{ path: "/wt/new", main: false, touchedMs: now - 1 * 3_600_000 },
	];
	assert.deepEqual(staleWorktrees(list, now, 24 * 3_600_000), ["/wt/old"]);
});

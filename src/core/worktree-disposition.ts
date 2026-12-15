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

/**
 * P9 capture verdict for one worktree path, from the run trace events in order (last one wins):
 * `kept` with nothing to capture (clean, or no removal requested) or `removed` means its work is
 * on its branch or in a checked capture; anything else, including a failed capture check, is
 * uncaptured.
 */
export function capturedWorktreePaths(events: ReadonlyArray<Record<string, unknown>>): Set<string> {
	const verdict = new Map<string, boolean>();
	for (const ev of events) {
		if (ev.kind !== "worktree_disposition" || typeof ev.path !== "string") continue;
		const reason = String(ev.reason ?? "");
		verdict.set(ev.path, ev.action === "removed" || (ev.action === "kept" && /not requested|--prune/i.test(reason)));
	}
	return new Set([...verdict].filter(([, safe]) => safe).map(([path]) => path));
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
		return {
			...base,
			action: "kept",
			reason: `HEAD ${facts.head} is on no branch; removing would orphan it`,
			captured,
		};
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

export interface ListedWorktree {
	path: string;
	main: boolean;
	/** Last time the worktree's index or HEAD changed, ms since epoch. */
	touchedMs: number;
}

/** Linked worktrees untouched for longer than `olderThanMs`: a sweep never closes one a live run may use. */
export const staleWorktrees = (list: ListedWorktree[], nowMs: number, olderThanMs: number) =>
	list.filter((w) => !w.main && nowMs - w.touchedMs > olderThanMs).map((w) => w.path);

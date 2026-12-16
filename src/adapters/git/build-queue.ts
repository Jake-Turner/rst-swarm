/**
 * The real BuildQueueGitPort: git in the harness repo, through execFile (no shell), for the build
 * queue (src/swarms/harness-queue.ts).
 *
 * Two rules are the point of this adapter. A merge is run with --no-ff and reported, never thrown:
 * git leaves nothing half-merged when it fails, so a failure is only a fact to record. And the
 * queue's `--into` branch is checked out in the harness repo, so a test that runs against a
 * scratch repo gets a scratch repo and the harness checkout is never touched.
 */
import { execFileSync } from "node:child_process";
import {
	type BuildQueueGitPort,
	isSignerError,
	type MergeOutcome,
	type PushOutcome,
} from "../../core/build-queue-port.ts";

const tail = (s: string, n = 20) => s.trim().split("\n").slice(-n).join("\n");

export class GitBuildQueue implements BuildQueueGitPort {
	readonly root: string;
	constructor(root: string) {
		this.root = root;
	}

	private git(...args: string[]): string {
		return execFileSync("git", args, { cwd: this.root, encoding: "utf8" }).trim();
	}

	revParse(branch: string): string {
		return this.git("rev-parse", "--verify", `${branch}^{commit}`);
	}

	merge(sha: string, into: string, message: string): MergeOutcome {
		return this.attempt(
			["merge", "--no-ff", "-q", "-m", message, sha],
			(point) => `Merge --no-ff of ${sha.slice(0, 12)} into ${into} (${point.slice(0, 12)})`,
		);
	}

	/**
	 * `git revert --no-commit -m 1 <sha>`: the branch is left as it was before that merge. The commit is
	 * made unsigned, so a revert is never blocked by the signer that broke the merge in the first place.
	 */
	revert(sha: string, into: string): MergeOutcome {
		const before = this.git("rev-parse", "HEAD");
		try {
			const out = execFileSync("git", ["revert", "--no-commit", "-m", "1", sha], {
				cwd: this.root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			});
			this.git("commit", "-q", "--no-verify", "--no-gpg-sign", "-m", `Revert the build merge ${sha.slice(0, 12)}`);
			return { ok: true, detail: tail(out, 4) || `reverted ${sha.slice(0, 12)} from ${into}` };
		} catch (e) {
			const err = e as { stdout?: string; stderr?: string; message: string };
			try {
				this.git("revert", "--abort");
			} catch {
				// not mid-revert
			}
			try {
				this.git("reset", "-q", "--hard", before);
			} catch {
				// the branch did not move
			}
			return { ok: false, detail: tail(`${err.stdout ?? ""}${err.stderr ?? ""}`) || err.message };
		}
	}

	push(branch: string): PushOutcome {
		try {
			const out = execFileSync("git", ["push", "origin", `${branch}:${branch}`], {
				cwd: this.root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			});
			return { ok: true, detail: tail(out) || "pushed" };
		} catch (e) {
			const err = e as { stdout?: string; stderr?: string; message: string };
			return { ok: false, detail: tail(`${err.stdout ?? ""}${err.stderr ?? ""}`) || err.message };
		}
	}

	/** Run a merging step, leaving nothing half-done when it fails, and report what happened. */
	private attempt(args: string[], message: (point: string) => string): MergeOutcome {
		const before = this.git("rev-parse", "HEAD");
		try {
			const out = execFileSync("git", [...args, "-m", message(before)], {
				cwd: this.root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			});
			return { ok: true, detail: tail(out, 4) || "ok" };
		} catch (e) {
			const err = e as { stdout?: string; stderr?: string; message: string };
			// A conflict leaves the index mid-merge; anything else leaves it alone.
			try {
				this.git("merge", "--abort");
			} catch {
				// not mid-merge
			}
			try {
				this.git("reset", "-q", "--hard", before);
			} catch {
				// the branch did not move
			}
			const detail = tail(`${err.stdout ?? ""}${err.stderr ?? ""}`) || err.message;
			// git names the signer only on the commit it tries to make; git version and config decide
			// whether that text appears. Ask the signer directly when the merge's own text would not tell
			// the queue that waiting for the key is worth it.
			if (isSignerError(detail)) return { ok: false, detail };
			const signer = signerProblem(this.root);
			return signer && isSignerError(signer) ? { ok: false, detail: `${detail}\n${signer}` } : { ok: false, detail };
		}
	}
}

/** The commit signer, asked directly: the message git would give when the key is not there. */
export function signerProblem(root: string): string | undefined {
	try {
		execFileSync("git", ["commit", "-q", "--dry-run", "--allow-empty", "-m", "probe"], {
			cwd: root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
		return undefined;
	} catch (e) {
		const err = e as { stdout?: string; stderr?: string; message: string };
		return tail(`${err.stdout ?? ""}${err.stderr ?? ""}`) || err.message;
	}
}

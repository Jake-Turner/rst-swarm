/**
 * The one sandbox a tester runs in, and the replay shell its cited commands run in (cs26b). A replay
 * must run the way the tester's command ran: the same binds, environment, browsers and serve-dist.
 * On 2026-12-16 five explore refusals came from the two specs drifting apart (the replay lacked
 * $EVIDENCE_DIR). So the spec is built here, by one function, and the replay derives from it.
 */
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SandboxSpec } from "./bwrap.ts";

/** Where a run's evidence lives: one dir per agent for its screenshots, one scratch dir for replays. */
export interface RunEvidence {
	/** The run directory the evidence dirs hang off (normally `<run>/evidence`). */
	root: string;
	/** The dir the replay shell writes to: a scratch dir, so a replay never touches a tester's screenshots. */
	replayDir: string;
}

/** The dir a tester drops its screenshots in (`$EVIDENCE_DIR`). */
export const testerEvidenceDir = (evidence: RunEvidence, tester: string): string => join(evidence.root, tester);

/** The env a tester's commands are exported before each one: the browsers and their path, as in the bind. */
export const testerShellEnv = (opts: { browsersCache: string }): string =>
	`export PLAYWRIGHT_BROWSERS_PATH="${opts.browsersCache}"; `;

/**
 * The sandbox spec for one tester: the repo read-only, its worktree and git metadata writable, plus the
 * pre-installed Playwright browsers `agent-browser` needs (home is a tmpfs inside the sandbox, so the
 * browser cache under it is bound and `PLAYWRIGHT_BROWSERS_PATH` names it).
 */
export function testerSandbox(o: {
	root: string;
	/** The git metadata dir the sandbox must bind (see `gitDirFor`). */
	gitDir: string;
	worktree: string;
	nodeModulesDir?: string | undefined;
	evidenceDir: string;
	browsersCache?: string | undefined;
}): SandboxSpec {
	const spec: SandboxSpec = {
		ro: o.browsersCache && existsSync(o.browsersCache) ? [o.browsersCache] : [],
		rw: [o.worktree, o.gitDir, ...(o.nodeModulesDir && existsSync(o.nodeModulesDir) ? [o.nodeModulesDir] : [])],
		cwd: o.worktree,
		evidenceDir: o.evidenceDir,
	};
	// The repo itself stays readable even when the worktree is not inside it.
	if (!o.worktree.startsWith(`${o.root}/`)) spec.ro = [...(spec.ro ?? []), o.root];
	return spec;
}

/**
 * A tester's shell cwd: a scratch dir of its own inside the evidence root. Its worktree stays writable
 * (it runs the repo's tests), but a tester that never changes dir writes probes beside its screenshots
 * instead of into the repo, where a stray file lives until the worktree is archived.
 */
export function testerShellCwd(evidence: RunEvidence, tester: string): string {
	const dir = join(evidence.root, "shell", tester);
	mkdirSync(dir, { recursive: true });
	// The worktree's node_modules is read inside the sandbox as the tester, so the tmpfs cwd has to be
	// writable by it: bwrap mounts the host dirs as they are.
	chmodSync(dir, 0o777);
	return dir;
}

/** The tester's spec with its shell cwd moved: same binds, same evidence dir, one cwd. */
export const withShellCwd = (tester: SandboxSpec, cwd: string): SandboxSpec => ({ ...tester, cwd });

/**
 * The spec the verifier replays a tester's cited commands in: the tester's own spec, changed in one
 * place only — the evidence dir becomes the replay's scratch dir.
 */
export const replaySandbox = (tester: SandboxSpec, replayDir: string): SandboxSpec => ({
	...tester,
	evidenceDir: replayDir,
});

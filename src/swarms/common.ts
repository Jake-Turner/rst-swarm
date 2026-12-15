import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SwarmOutcome } from "../core/swarm.ts";

export const PROTOCOL = `
TEAM PROTOCOL (enforced by the harness):
- You are one worker in a small team. The harness wakes you with a "[harness]" notice saying how many unread messages you have and which tasks you can claim.
- Never poll. Do not loop on read_messages or sleep waiting for someone. When you have nothing to do, END YOUR TURN; you will be woken when mail or work arrives.
- Read your messages before claiming (claim is refused while you have unread mail).
- 'report done' is a hypothesis: the harness runs the real checks and tells you the verdict. If NOT VERIFIED, fix and report again (limited attempts). After VERIFIED, a fix a tester asks for is reported on the same task (report done again): the harness re-runs the checks and commits it if they pass.
- Evidence means what you actually ran and observed. Never claim a check you did not run.
- Your shell is sandboxed: no network, no access outside the repo. Do not try to work around it.
- Your shell starts in your worktree.
- Cited commands are replayed verbatim: run each one you cite once bare (no cd, pipes or redirects) and quote that exact line.
- Be terse in messages. Spend tokens on the work, not on narration.`;

export const WORKER_MODEL_NOTE = "DeepSeek V4.1 Flash";

export function runDir(kind: string, baseDir = "/home/esp/projects/harness/runs"): string {
	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const suffix = randomBytes(3).toString("hex");
	const dir = join(baseDir, `${stamp}-${kind}-${suffix}`);
	mkdirSync(dir, { recursive: true });
	return dir;
}

export function writeOutcome(dir: string, outcome: SwarmOutcome, extra: Record<string, unknown> = {}) {
	writeFileSync(`${dir}/outcome.json`, JSON.stringify({ ...outcome, ...extra }, null, 2));
}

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

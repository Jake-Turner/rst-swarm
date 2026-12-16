/**
 * A repo's check list, read from its Taskfile and run one subtask at a time through its own
 * `scripts/run-task.mjs` (TTech's driver: `node scripts/run-task.mjs <task>`). Another repo
 * declares its list the same way: a `gate` task whose `cmds` are `task: <name>` entries.
 *
 * Parsing is deliberately shallow: the Taskfile subset a gate needs is `tasks:`, `gate:`, `cmds:`
 * and `- task: name` (or `- cmd: ...`), which keeps this adapter free of a YAML dependency.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckRunner } from "../../core/integration-plan.ts";

/** The subtask names a `gate` task declares, in order; `gate` itself when it is the task. */
export function parseGateTasks(yaml: string, gate = "gate"): string[] {
	const lines = yaml.split("\n");
	let inTasks = false;
	let inGate = false;
	let inCmds = false;
	const names: string[] = [];
	for (const raw of lines) {
		const line = raw.replace(/\r$/, "");
		if (!line.trim() || line.trim().startsWith("#")) continue;
		const indent = line.length - line.trimStart().length;
		if (indent === 0) {
			inTasks = /^tasks:\s*$/.test(line);
			inGate = false;
			inCmds = false;
			continue;
		}
		if (!inTasks) continue;
		if (indent === 2) {
			const m = line.trim().match(/^([^:]+):\s*$/);
			inGate = m?.[1] === gate;
			inCmds = false;
			continue;
		}
		if (!inGate) continue;
		if (/^cmds:\s*$/.test(line.trim())) {
			inCmds = true;
			continue;
		}
		if (!inCmds) continue;
		const sub = line.trim().match(/^-\s+task:\s*(\S+)/);
		if (sub?.[1]) names.push(sub[1].replace(/^["']|["']$/g, ""));
	}
	return names;
}

const DEFAULT_RUNNERS: ReadonlyArray<readonly string[]> = [["scripts/run-task.mjs"], ["scripts/run-task.mjs", "run"]];

export interface TaskfileChecksOptions {
	/** The gate task whose subtasks are the full check list. Default `gate`. */
	gate?: string;
	/** How to run one task, relative to the repo root. Default `node scripts/run-task.mjs`. */
	runner?: (task: string) => string[];
	/** How to list the tasks for a repo that has no Taskfile gate. */
	listTasks?: (worktree: string) => string[];
}

export function taskfileChecks(opts: TaskfileChecksOptions = {}): CheckRunner {
	const gate = opts.gate ?? "gate";
	return {
		list(worktree: string): string[] {
			const file = join(worktree, "Taskfile.yml");
			if (existsSync(file)) {
				const names = parseGateTasks(readFileSync(file, "utf8"), gate);
				if (names.length > 0) return names;
			}
			return opts.listTasks?.(worktree) ?? [];
		},
		run(worktree: string, name: string): { exitCode: number; log: string } {
			const argv = opts.runner?.(name) ?? ["node", ...DEFAULT_RUNNERS[0]!, name];
			try {
				const out = execFileSync(argv[0]!, argv.slice(1), {
					cwd: worktree,
					encoding: "utf8",
					maxBuffer: 256 * 1024 * 1024,
					stdio: ["ignore", "pipe", "pipe"],
					env: { ...process.env, CI: process.env.CI ?? "1" },
				});
				return { exitCode: 0, log: out };
			} catch (e) {
				const err = e as { status?: number; code?: string; stdout?: string; stderr?: string; message: string };
				const log = `${(err.stdout ?? "").toString()}${(err.stderr ?? err.message).toString()}`;
				// A missing runner is a missing tool, not a failed check: 127 reads that way downstream.
				// The runner itself, not a task it ran: no such file, or a module node cannot find.
				const missing = err.code === "ENOENT" || /ENOENT|Cannot find module/.test(err.message);
				const exitCode = missing ? 127 : (err.status ?? 1);
				return { exitCode, log: missing ? `${argv.join(" ")}: command not found\n${log}` : log };
			}
		},
	};
}

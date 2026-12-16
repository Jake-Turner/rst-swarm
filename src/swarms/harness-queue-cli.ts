/**
 * The build queue's command line and the one subprocess it runs (plan: control surface, cs23).
 *
 * Kept apart from src/swarms/harness-queue.ts so a test can read the flags without running a queue.
 * `runBuild` spawns src/swarms/harness-task.ts and hands back nothing but the last line it printed:
 * every other line of a build's output is log text, and log text decides nothing.
 */
import { spawn } from "node:child_process";
import { parseQueueSpecs } from "../core/build-queue.ts";
import { protectedBranch } from "../core/build-queue-port.ts";

export interface Args {
	into: string;
	push: boolean;
	capUsd: number;
	specs: string[];
	backend: string;
}

/** `--into <branch> [--push] [--cap <usd>] [--backend pi|vibe] <spec.json[:budgetUsd]>...` */
export function parseArgs(argv: string[]): Args {
	const rest: string[] = [];
	const value = (a: string, name: string, next: () => string) =>
		a === name ? next() : a.startsWith(`${name}=`) ? a.slice(name.length + 1) : undefined;
	let into: string | undefined;
	let push = false;
	let capUsd = 0;
	let backend = process.env.HARNESS_BACKEND ?? "vibe";
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		const v = value(a, "--into", () => argv[++i] ?? "");
		const cap = value(a, "--cap", () => argv[++i] ?? "");
		const be = value(a, "--backend", () => argv[++i] ?? "");
		if (v !== undefined) into = v;
		else if (cap !== undefined) capUsd = Number(cap);
		else if (be !== undefined) backend = be;
		else if (a === "--push") push = true;
		else rest.push(a);
	}
	if (!into) throw new Error("--into <branch> is required: the queue merges into it");
	if (protectedBranch(into)) throw new Error(`refusing --into ${into}: the queue never merges into a main branch`);
	if (!rest.length) throw new Error("name at least one spec.json[:budgetUsd]");
	if (!Number.isFinite(capUsd) || capUsd < 0) throw new Error("--cap must be a number of dollars");
	return { into, push, capUsd, specs: rest, backend };
}

/** The last non-blank line a build printed: its result, whatever it said before. */
export function lastLine(stdout: string): string {
	return (
		stdout
			.split("\n")
			.filter((l) => l.trim() !== "")
			.at(-1) ?? ""
	);
}

/** Run one harness-task build; returns the last line it printed, never anything else. */
export function runBuild(
	root: string,
	backend: string,
	file: string,
	budgetUsd: number,
	base: string,
): Promise<{ line: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			["src/swarms/harness-task.ts", "--backend", backend, "--base", base, file, String(budgetUsd)],
			{
				cwd: root,
				env: process.env,
			},
		);
		let out = "";
		child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
		child.stderr.setEncoding("utf8").on("data", (d: string) => process.stderr.write(d));
		child.on("error", reject);
		child.on("close", () => {
			for (const line of out.split("\n").filter((l) => l.trim() !== "")) process.stdout.write(`  | ${line}\n`);
			resolve({ line: lastLine(out) });
		});
	});
}

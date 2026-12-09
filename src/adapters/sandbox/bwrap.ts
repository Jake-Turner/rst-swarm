/**
 * Shell sandbox for worker commands: bubblewrap with no network, the whole of $HOME hidden
 * (only the node install and the run directory are visible), /run/user hidden (no ssh-agent),
 * and write access only to the given paths.
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

export interface SandboxSpec {
	/** Paths visible read-write. */
	rw: string[];
	/** Extra paths visible read-only (inside $HOME). */
	ro?: string[];
	/** Working directory inside the sandbox. */
	cwd: string;
}

/** POSIX single-quote a shell word. */
export const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function nodeInstallDir(): string {
	return dirname(dirname(realpathSync(process.execPath)));
}

export function bwrapArgs(spec: SandboxSpec): string[] {
	const home = homedir();
	const args = [
		"--ro-bind",
		"/",
		"/",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		"--tmpfs",
		"/tmp",
		"--tmpfs",
		home,
		"--tmpfs",
		`/run/user/${process.getuid?.() ?? 1000}`,
		"--ro-bind",
		nodeInstallDir(),
		nodeInstallDir(),
	];
	for (const p of spec.ro ?? []) args.push("--ro-bind", p, p);
	for (const p of spec.rw) args.push("--bind", p, p);
	args.push("--unshare-net", "--unshare-pid", "--die-with-parent", "--new-session", "--chdir", spec.cwd);
	// H-fix-4: an empty environment. The host's (session tokens, agent markers, sockets) never reaches a worker.
	args.push("--clearenv");
	args.push(
		"--setenv",
		"HOME",
		"/tmp/home",
		"--setenv",
		"PATH",
		`${nodeInstallDir()}/bin:/usr/local/bin:/usr/bin:/bin`,
	);
	args.push("--setenv", "CI", "1", "--setenv", "GIT_TERMINAL_PROMPT", "0", "--setenv", "LANG", "C.UTF-8");
	return args;
}

/** A shell command string that runs `command` inside the sandbox. */
export function sandboxCommand(spec: SandboxSpec, command: string): string {
	return `bwrap ${bwrapArgs(spec).map(q).join(" ")} bash -c ${q(`mkdir -p /tmp/home; ${command}`)}`;
}

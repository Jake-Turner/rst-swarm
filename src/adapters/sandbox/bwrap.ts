/**
 * Shell sandbox for worker commands: bubblewrap with no network, the whole of $HOME hidden
 * (only the node install, cached Playwright/agent-browser binaries, and the run directory are
 * visible), /run/user hidden (no ssh-agent), and write access only to the given paths.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface SandboxSpec {
	/** Paths visible read-write. */
	rw: string[];
	/** Extra paths visible read-only (inside $HOME). */
	ro?: string[];
	/** Working directory inside the sandbox. */
	cwd: string;
	/** Paths re-bound read-only AFTER the rw binds, so they stay read-only inside a writable path (P11). */
	roOver?: string[];
	/** Optional writable directory where agents drop visual evidence (screenshots/recordings) for the dashboard. */
	evidenceDir?: string;
}

/** POSIX single-quote a shell word. */
export const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function nodeInstallDir(): string {
	return dirname(dirname(realpathSync(process.execPath)));
}

/** The one-shot static server copied to /tmp/bin/serve-dist: it must run inside the sandbox, bare `node`. */
const STATIC_SERVE = new URL("./static-serve.ts", import.meta.url);

/** The page-probe CLI, inside this adapter: the non-visual replacement for reading screenshots. */
export function pageProbeEntry(): string {
	return fileURLToPath(new URL("./page-probe.ts", import.meta.url));
}

function findAgentBrowser(): { root: string; bin: string } | null {
	const npxDir = join(homedir(), ".npm", "_npx");
	if (!existsSync(npxDir)) return null;
	for (const entry of readdirSync(npxDir)) {
		const root = join(npxDir, entry);
		const bin = join(root, "node_modules", ".bin", "agent-browser");
		if (existsSync(bin)) return { root, bin };
	}
	return null;
}

function findPlaywrightChrome(): {
	cacheDir: string;
	chromeBin: string;
} | null {
	const cacheDir = join(homedir(), ".cache", "ms-playwright");
	if (!existsSync(cacheDir)) return null;
	const chromes = readdirSync(cacheDir)
		.filter((d) => d.startsWith("chromium-"))
		.sort()
		.reverse();
	for (const c of chromes) {
		const bin = join(cacheDir, c, "chrome-linux64", "chrome");
		if (existsSync(bin)) return { cacheDir, chromeBin: bin };
	}
	return null;
}

export function bwrapArgs(spec: SandboxSpec): string[] {
	const home = homedir();
	const ab = findAgentBrowser();
	const pw = findPlaywrightChrome();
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
	if (pw) args.push("--ro-bind", pw.cacheDir, pw.cacheDir);
	if (ab) args.push("--ro-bind", ab.root, ab.root);
	for (const p of spec.ro ?? []) args.push("--ro-bind", p, p);
	for (const p of spec.rw) args.push("--bind", p, p);
	for (const p of spec.roOver ?? []) args.push("--ro-bind", p, p);
	if (spec.evidenceDir) args.push("--bind", spec.evidenceDir, spec.evidenceDir);
	args.push("--unshare-net", "--unshare-pid", "--die-with-parent", "--new-session", "--chdir", spec.cwd);
	// H-fix-4: an empty environment. The host's (session tokens, agent markers, sockets) never reaches a worker.
	args.push("--clearenv");
	args.push(
		"--setenv",
		"HOME",
		"/tmp/home",
		"--setenv",
		"PATH",
		`/tmp/bin:${nodeInstallDir()}/bin:/usr/local/bin:/usr/bin:/bin`,
	);
	if (pw) args.push("--setenv", "PLAYWRIGHT_BROWSERS_PATH", pw.cacheDir);
	if (spec.evidenceDir) args.push("--setenv", "EVIDENCE_DIR", spec.evidenceDir);
	args.push("--setenv", "CI", "1", "--setenv", "GIT_TERMINAL_PROMPT", "0", "--setenv", "LANG", "C.UTF-8");
	return args;
}

/** A shell command string that runs `command` inside the sandbox. */
export function sandboxCommand(spec: SandboxSpec, command: string): string {
	const ab = findAgentBrowser();
	const pw = findPlaywrightChrome();
	const setup: string[] = ["mkdir -p /tmp/home /tmp/bin"];
	// A tester serves built output without hand-rolling a background server: serve-dist <dir> -- <cmd>.
	// Node resolves the copy's .ts import extensions, so it runs the harness source unchanged.
	if (existsSync(STATIC_SERVE)) {
		const shim = '#!/bin/sh\nexec node /tmp/bin/serve-dist.ts "$@"\n';
		setup.push(`printf %s ${q(shim)} > /tmp/bin/serve-dist`);
		setup.push(`printf %s ${q(readFileSync(STATIC_SERVE, "utf8"))} > /tmp/bin/serve-dist.ts`);
		setup.push("chmod +x /tmp/bin/serve-dist");
	}
	if (ab && pw) {
		// Provide a zero-boilerplate `agent-browser` wrapper pre-configured for headless bwrap Chromium.
		const wrapper = `#!/bin/sh\nexec ${q(ab.bin)} --executable-path ${q(pw.chromeBin)} --args "--no-sandbox,--disable-dev-shm-usage" "$@"\n`;
		setup.push(`printf %s ${q(wrapper)} > /tmp/bin/agent-browser && chmod +x /tmp/bin/agent-browser`);
		// `page-probe <url>`: the same Chromium, driven into a DOM/a11y/forced-colours report a blind
		// tester can act on instead of looking at a screenshot.
		const probe = `#!/bin/sh\nexec ${q(process.execPath)} ${q(pageProbeEntry())} "$@"\n`;
		setup.push(`printf %s ${q(probe)} > /tmp/bin/page-probe && chmod +x /tmp/bin/page-probe`);
	}
	return `bwrap ${bwrapArgs(spec).map(q).join(" ")} bash -c ${q(`${setup.join(" && ")}; ${command}`)}`;
}

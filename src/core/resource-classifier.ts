/**
 * Resource classification for shell commands (Resource-Aware Swarm Orchestrator, slice 1).
 * Pure: no files, no processes, no pi — a command string goes in, a resource class comes out.
 *
 * The classifier is deliberately a heuristic over the command text: it exists to stop a swarm
 * from launching five full-repo gates at once, not to be a shell parser. Two consequences:
 * a command with several segments (`a && b`, `a | b`, `a; b`) takes the strictest segment's
 * class, and an unrecognised command is never assumed cheap.
 */

/** How much of the machine a command is expected to take. Ordered cheapest → strictest. */
export type ResourceClass = "read" | "explore" | "targeted" | "build" | "full_suite";

export interface Classification {
	kind: ResourceClass;
	/** Why this class was chosen: shown to the orchestrator and in the trace. */
	reason: string;
}

/** Classes ordered cheapest → strictest. */
export const RESOURCE_CLASSES: ReadonlyArray<ResourceClass> = ["read", "explore", "targeted", "build", "full_suite"];

/** How many commands of each class may run at once on an idle machine. */
export const DEFAULT_SLOTS: Record<ResourceClass, number> = {
	read: Number.POSITIVE_INFINITY,
	explore: 8,
	targeted: 4,
	build: 1,
	full_suite: 1,
};

const RANK: Record<ResourceClass, number> = { read: 0, explore: 1, targeted: 2, build: 3, full_suite: 4 };

const stricter = (a: ResourceClass, b: ResourceClass): ResourceClass => (RANK[a] >= RANK[b] ? a : b);

/** Plain commands that only read the workspace. */
const READ_COMMANDS = new Set(["ls", "cat", "rg", "grep", "head", "tail", "find", "wc"]);
const READ_GIT_SUBCOMMANDS = new Set(["status", "diff", "log"]);
/** Commands that leave the machine and bring text back. */
const EXPLORE_COMMANDS = new Set(["agent-browser", "curl", "wget", "http"]);

/** Segments of a compound command: `a && b`, `a || b`, `a; b`, `a | b`, newlines. */
const SEGMENT = /&&|\|\||;|\n|\|/;

/** Leading noise that does not change which program runs. */
const PREFIX = /^(?:sudo\s+|npx\s+)+/;

/** Does one of these arguments name a specific test target (a path or file) rather than a whole suite? */
function hasSpecificTarget(args: ReadonlyArray<string>): boolean {
	return args.some((arg) => !arg.startsWith("-") && /[./]/.test(arg));
}

function classifySegment(segment: string): Classification {
	const text = segment.trim().toLowerCase().replace(PREFIX, "").replace(/\s+/g, " ");
	if (text === "") return { kind: "targeted", reason: "empty command: nothing heavy to run" };
	const tokens = text.split(" ");
	const first = tokens[0] ?? "";

	// full_suite: repo-wide gates, test suites with no specific file, and machine-wide scanners.
	if (/\btask\s+(?:gate|ci)\b/.test(text)) {
		return { kind: "full_suite", reason: "task gate/ci runs the repo-wide gate" };
	}
	if (/\bnpm\s+(?:run\s+)?(?:check|test(?::[\w:-]+)?)\b/.test(text)) {
		return { kind: "full_suite", reason: "npm check/test runs the whole test suite" };
	}
	if (/\b(?:lighthouse|stryker)\b/.test(text)) {
		return { kind: "full_suite", reason: "browser audit or mutation run: machine-wide and slow" };
	}
	if (/\bplaywright\s+test\b/.test(text)) {
		const args = tokens.slice(tokens.indexOf("test") + 1);
		return hasSpecificTarget(args)
			? { kind: "targeted", reason: "playwright test with a specific file" }
			: { kind: "full_suite", reason: "playwright test with no file runs the whole e2e suite" };
	}
	if (/\bvitest\b/.test(text)) {
		const rest = tokens.slice(tokens.indexOf("vitest") + 1);
		const args = rest[0] === "run" || rest[0] === "watch" ? rest.slice(1) : rest;
		return hasSpecificTarget(args)
			? { kind: "targeted", reason: "vitest run with a specific file" }
			: { kind: "full_suite", reason: "vitest with no file runs the whole suite" };
	}
	if (/\bnode\s+--test\b/.test(text)) {
		const args = tokens.slice(tokens.indexOf("--test") + 1);
		return hasSpecificTarget(args)
			? { kind: "targeted", reason: "node --test with a specific file" }
			: { kind: "full_suite", reason: "node --test with no file runs every test file" };
	}

	// targeted: bounded work — one file's tests, a typecheck, a single test runner.
	if (/\btsc\s+--noemit\b/.test(text)) {
		return { kind: "targeted", reason: "tsc --noEmit: a typecheck, no emit and no bundling" };
	}
	if (first === "pytest" || (first === "python" && tokens[1] === "-m" && tokens[2] === "pytest")) {
		return { kind: "targeted", reason: "pytest: bounded to the test target it is given" };
	}

	// build: real but bounded work — compile, bundle, or an unknown heavy tool.
	if (/\bnpm\s+run\s+build\b/.test(text)) {
		return { kind: "build", reason: "npm run build compiles or bundles the workspace" };
	}
	if (/\b(?:astro|vite)\s+build\b/.test(text)) {
		return { kind: "build", reason: "site or bundle build: heavy, but bounded" };
	}
	if (/\besbuild\b/.test(text)) {
		return { kind: "build", reason: "esbuild compiles or bundles: heavy, but bounded" };
	}
	if (/\btsc\b/.test(text)) {
		return { kind: "build", reason: "tsc without --noEmit emits a full build" };
	}
	if (/\btask\s+\S/.test(text)) {
		return { kind: "build", reason: "unrecognised task script: assume it builds or runs tests" };
	}
	if (/\b(?:docker|terraform|make|cmake|gradle|mvn|cargo|pnpm|yarn)\b/.test(text)) {
		return { kind: "build", reason: "unrecognised build tooling: assume the stricter build class" };
	}
	if (/\bnpm\b/.test(text)) {
		return { kind: "build", reason: "unrecognised npm invocation: assume a build-class task" };
	}

	// explore: leaves the machine, brings text back.
	if (EXPLORE_COMMANDS.has(first)) {
		return { kind: "explore", reason: "network or browser tool: slow and not workspace-bound" };
	}

	// read: touches the workspace only through reads.
	if (first === "git" && READ_GIT_SUBCOMMANDS.has(tokens[1] ?? "")) {
		return { kind: "read", reason: "git status/diff/log only reads history and the worktree" };
	}
	if (READ_COMMANDS.has(first)) {
		return { kind: "read", reason: "read-only workspace command" };
	}

	return { kind: "targeted", reason: "unrecognised command: benign default, but still bounded" };
}

/**
 * Tag a shell command with the resource class it should be scheduled under. Deterministic:
 * the same string always yields the same class, and a compound command takes its strictest
 * segment's class.
 */
export function classifyCommand(command: string): Classification {
	const segments = command.split(SEGMENT).map(classifySegment);
	let result = segments[0] ?? classifySegment("");
	for (const segment of segments.slice(1)) {
		const kind = stricter(result.kind, segment.kind);
		if (kind !== result.kind) result = { kind, reason: `strictest segment of a compound command: ${segment.reason}` };
	}
	return result;
}

export interface LoadAverage {
	load1: number;
	load5: number;
	load15: number;
}

/**
 * Parse a load average from `/proc/loadavg` ("0.52 0.61 0.70 1/456 7890") or from the
 * `uptime` line that ends in "load average: 0.52, 0.61, 0.70". Returns null on anything
 * that does not carry three non-negative numbers.
 */
export function parseLoadAvg(raw: string): LoadAverage | null {
	// `uptime` puts the numbers after a "load average:" label and other text before it.
	const marker = /load averages?:?/i.exec(raw);
	const tail = marker ? raw.slice(marker.index + marker[0].length) : raw;
	const numbers = tail
		.split(/[\s,]+/)
		.filter((part) => part !== "")
		.slice(0, 3);
	if (numbers.length < 3) return null;
	const parsed = numbers.map(Number);
	if (!parsed.every((value) => Number.isFinite(value) && value >= 0)) return null;
	const [load1, load5, load15] = parsed as [number, number, number];
	return { load1, load5, load15 };
}

/**
 * Shrink a class's slot count under load. Slots stay at `base` while `load1` is below
 * `cores * 0.75`; from there they fall linearly to 1 at `load1 === cores` and stay at 1
 * above it. Zero stays zero and Infinity (reads) stays unbounded.
 */
export function effectiveSlots(base: number, load1: number, cores: number): number {
	if (base <= 0) return 0;
	if (!Number.isFinite(base)) return base;
	if (!Number.isFinite(cores) || cores <= 0 || !Number.isFinite(load1)) return base;
	const threshold = cores * 0.75;
	if (load1 < threshold) return base;
	const headroom = 1 - (load1 - threshold) / (cores - threshold);
	const scaled = Math.round(base * Math.max(0, Math.min(1, headroom)));
	return Math.max(1, Math.min(base, scaled));
}

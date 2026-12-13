/**
 * Backend-neutral worker tools. pi's own file tools, the bwrap shell and vendor/rst become plain
 * WorkerTools, so a non-pi runtime (vibe-acp) gets the same lane policy, sandbox, trace and RST
 * ledger as a pi worker. The lane check here is the one live-agent.ts uses too.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve } from "node:path";
import {
	createBashTool,
	createEditTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	createReadTool,
	createWriteTool,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import type { WorkerSpec, WorkerTool } from "../../core/worker-port.ts";
import { unreadLine } from "../../core/swarm.ts";
import { createRstTester } from "../pi/rst-extension.ts";
import { q, sandboxCommand, type SandboxSpec } from "../sandbox/bwrap.ts";

interface PiToolLike {
	name: string;
	label?: string;
	description: string;
	parameters: unknown;
	prepareArguments?: (args: unknown) => unknown;
	execute(id: string, params: never, signal?: AbortSignal): Promise<unknown>;
}
type Spec = Pick<WorkerSpec, "name" | "cwd" | "profile" | "sandbox" | "readRoots" | "writeRoots" | "trace">;

let seq = 0;
const nextId = (name: string) => `${name}-${++seq}`;

export const fileToolNames = (profile: "read" | "build") =>
	profile === "build" ? ["read", "grep", "find", "ls", "edit", "write"] : ["read", "grep", "find", "ls"];

export const inside = (p: string, roots: string[]) =>
	roots.some((r) => {
		const rel = relative(r, p);
		return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
	});

/** The lane policy: file tools stay inside their roots and never touch .env*. Traces and returns a denial. */
export function laneDenial(spec: Spec, tool: string, input: Record<string, unknown>): string | undefined {
	if (!fileToolNames("build").includes(tool)) return undefined;
	const raw =
		typeof input.path === "string" ? input.path : typeof input.file_path === "string" ? input.file_path : ".";
	const abs = resolve(spec.cwd, raw.replace(/^~(?=\/|$)/, homedir()));
	const writing = tool === "edit" || tool === "write";
	const roots = writing ? spec.writeRoots : spec.readRoots;
	const deny = !inside(abs, roots)
		? `path outside your lane (${writing ? "write" : "read"} roots: ${roots.join(", ")})`
		: /^\.env/.test(basename(abs))
			? "secrets files are off-limits"
			: undefined;
	if (deny)
		spec.trace.write({
			kind: "blocked",
			agent: spec.name,
			tool,
			path: abs,
			reason: deny,
		});
	return deny;
}

/** bash spawn hook: every command runs in the bwrap sandbox. */
export const sandboxHook =
	(sandbox: SandboxSpec) =>
	<C extends { command: string; cwd: string }>(ctx: C): C => ({
		...ctx,
		command: sandboxCommand({ ...sandbox, cwd: ctx.cwd }, ctx.command),
	});

export function fromPiTool(t: PiToolLike): WorkerTool {
	return {
		name: t.name,
		label: t.label,
		description: t.description,
		parameters: t.parameters as Record<string, unknown>,
		// pi reports a failure (bash's nonzero exit) as a result with isError, not a throw. Throw it, so the
		// trace and the rst ledger record the status the verifier's replay is compared against.
		execute: async (args, signal) => {
			const r = await t.execute(nextId(t.name), (t.prepareArguments?.(args) ?? args) as never, signal);
			if ((r as { isError?: boolean } | undefined)?.isError) throw new Error(resultText(r));
			return resultText(r);
		},
	};
}

const FILE_TOOLS: Record<string, (cwd: string) => PiToolLike> = {
	read: createReadTool,
	grep: createGrepTool,
	find: createFindTool,
	ls: createLsTool,
	edit: createEditTool,
	write: createWriteTool,
} as never;

/** pi's file tools behind the lane policy, plus bash in bwrap. */
export function laneTools(spec: Spec): WorkerTool[] {
	const files = fileToolNames(spec.profile).map((name): WorkerTool => {
		const tool = fromPiTool(FILE_TOOLS[name](spec.cwd));
		return {
			...tool,
			execute: (args, signal) => {
				const deny = laneDenial(spec, name, args);
				if (deny) throw new Error(deny);
				return tool.execute(args, signal);
			},
		};
	});
	return [
		...files,
		fromPiTool(
			createBashTool(spec.cwd, {
				spawnHook: sandboxHook(spec.sandbox),
			}) as never,
		),
	];
}

export interface ToolHooks {
	start(id: string, tool: string, args: Record<string, unknown>): Promise<unknown>;
	end(id: string, tool: string, isError: boolean): Promise<unknown>;
}

/** Every call goes to the trace (P5) and, for a tester, to the RST ledger. */
/** Appends the harness's unread-mail line to a tool result whenever the count changes (mid-turn push). */
export function mailNotice(tools: () => WorkerTool[], unread: () => number): () => WorkerTool[] {
	let told = 0;
	return () =>
		tools().map((t) => ({
			...t,
			execute: async (args, signal) => {
				const out = await t.execute(args, signal);
				const n = unread();
				if (n === told) return out;
				told = n;
				return n ? `${out}\n\n${unreadLine(n)}` : out;
			},
		}));
}

export function traced(spec: Pick<Spec, "name" | "trace">, tools: WorkerTool[], hooks?: ToolHooks): WorkerTool[] {
	return tools.map((t) => ({
		...t,
		execute: async (args, signal) => {
			const id = nextId(spec.name);
			spec.trace.write({
				kind: "tool",
				agent: spec.name,
				tool: t.name,
				input: summarize(args),
			});
			await hooks?.start(id, t.name, args);
			let out = "";
			let isError = true;
			try {
				out = await t.execute(args, signal);
				isError = false;
				return out;
			} catch (e) {
				out = (e as Error).message;
				throw e;
			} finally {
				spec.trace.write({
					kind: "tool_result",
					agent: spec.name,
					toolCallId: id,
					tool: t.name,
					isError,
					out: out.slice(0, 2000),
				});
				await hooks?.end(id, t.name, isError);
			}
		},
	}));
}

/**
 * vendor/rst hosted without pi: a minimal ExtensionAPI (flags, tools, events, exec). Its toolbox
 * `exec` runs in bwrap. session_start fires now; close() fires session_shutdown (summary.json).
 */
export function hostRst(opts: { dir: string; toolbox?: string }, sandbox: SandboxSpec) {
	const tools = new Map<string, WorkerTool>();
	const handlers: Record<string, ((e: object, ctx: object) => unknown)[]> = {};
	const flags: Record<string, unknown> = {};
	const emit = (type: string, e: object = {}) => Promise.all((handlers[type] ?? []).map((h) => h({ type, ...e }, {})));
	const api = {
		registerFlag: (name: string) => void (flags[name] ??= undefined),
		getFlag: (name: string) => flags[name],
		registerTool: (t: PiToolLike) => void tools.set(t.name, fromPiTool(t)),
		on: (type: string, h: (e: object, ctx: object) => unknown) => void (handlers[type] ??= []).push(h),
		exec: (cmd: string, args: string[]) =>
			new Promise((done) =>
				execFile(
					"bash",
					["-c", sandboxCommand(sandbox, [cmd, ...args].map(q).join(" "))],
					{ encoding: "utf8", timeout: 120_000, maxBuffer: 16 << 20 },
					(err, stdout, stderr) =>
						done({
							stdout,
							stderr,
							code: err ? (typeof err.code === "number" ? err.code : 1) : 0,
							killed: !!err?.killed,
						}),
				),
			),
		getAllTools: () => [...tools.values()],
		setActiveTools: () => {},
	};
	createRstTester(opts)(api as unknown as ExtensionAPI);
	const started = emit("session_start");
	return {
		tools: () => [...tools.values()],
		hooks: {
			start: async (toolCallId, toolName, args) => {
				await started;
				return emit("tool_execution_start", { toolCallId, toolName, args });
			},
			end: (toolCallId, toolName, isError) => emit("tool_execution_end", { toolCallId, toolName, isError }),
		} satisfies ToolHooks,
		close: async () => {
			await started;
			await emit("session_shutdown", { reason: "quit" });
		},
	};
}

export function resultText(result: unknown): string {
	const content = (result as { content?: unknown } | undefined)?.content;
	if (Array.isArray(content)) {
		return content
			.filter(
				(b): b is { type: string; text?: string } =>
					!!b && typeof b === "object" && (b as { type?: unknown }).type === "text",
			)
			.map((b) => b.text ?? "")
			.join("");
	}
	return typeof result === "string" ? result : JSON.stringify(result ?? "");
}

export function summarize(input: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(input))
		out[k] = typeof v === "string" && v.length > 300 ? `${v.slice(0, 300)}…(${v.length})` : v;
	return out;
}

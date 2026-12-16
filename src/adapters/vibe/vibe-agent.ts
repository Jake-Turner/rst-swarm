/**
 * Mistral Vibe (vibe-acp) adapter for the worker port, billed to the Vibe subscription.
 *  - Hermetic: own VIBE_HOME (model pin, tool allowlist, system prompt), an allowlisted env with no
 *    API keys (keyring OAuth only), no ACP fs/terminal capabilities, every permission request refused.
 *  - The model's only tools are the harness's, served over the loopback MCP bridge: lane-checked,
 *    bwrap-sandboxed and traced like a pi worker's.
 *  - AgentPort semantics are the harness's: one ACP turn at a time, a FIFO queue, stop() discards it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentUsage, CloseableAgentPort } from "../../core/agent-port.ts";
import type { WorkerFactory, WorkerSpec, WorkerTool } from "../../core/worker-port.ts";
import { estimateDeepSeekFlashUsd, modelForRole, type Role, type RoleModel } from "../pricing.ts";
import { hostRst, laneTools, mailNotice, traced } from "../tools/worker-tools.ts";
import { AcpClient, type Params } from "./acp-client.ts";
import { startMcpBridge } from "./mcp-bridge.ts";

const ENV_KEYS = ["PATH", "HOME", "USER", "LANG", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"];

/** The child's whole environment: enough for the OS keyring, nothing else (no API keys, no tokens). */
export const vibeEnv = (env: Record<string, string | undefined>, home: string): Record<string, string> => ({
	...Object.fromEntries(ENV_KEYS.filter((k) => env[k] !== undefined).map((k) => [k, env[k]!])),
	VIBE_HOME: home,
});

/**
 * The role's model pin (cs26a): the model the configured role map gives the role, else today's worker model.
 * Missing roles fall back per role, so the default map writes exactly what the harness wrote before.
 */
export function roleModel(role: Role, models?: Partial<Record<Role, Partial<RoleModel>>>): RoleModel {
	return modelForRole(role, models);
}

/** Vibe's own spelling of a reasoning level: "off" lets the model think as much as it likes. */
export type VibeReasoning = "max" | "high" | "medium" | "low";

export function vibeReasoning(level: RoleModel["reasoning"]): VibeReasoning {
	return level === "off" || level === "minimal" ? "max" : level;
}

export function writeVibeHome(
	home: string,
	role: Role = "worker",
	models?: Partial<Record<Role, Partial<RoleModel>>>,
): void {
	mkdirSync(home, { recursive: true });
	const { provider, id, reasoning } = roleModel(role, models);
	const config = [
		'active_model = "harness-worker"',
		// MCP tools are <server>_<tool>: only the harness's exist. No host tools, user skills or project context (§3.1).
		'enabled_tools = ["swarm_*"]',
		'disabled_skills = ["*"]',
		"include_project_context = false",
		"\n[[models]]",
		`name = "${id}"`,
		`provider = "${provider}"`,
		'alias = "harness-worker"',
		`reasoning = "${vibeReasoning(reasoning)}"`,
	];
	writeFileSync(join(home, "config.toml"), `${config.join("\n")}\n`);
	// Preserve user's Vibe auth mechanism (e.g. OIDC subscription login with ignore_shell_api_key) without copying caches/history.
	const authMech = join(homedir(), ".vibe", "auth_mechanism.json");
	if (existsSync(authMech)) copyFileSync(authMech, join(home, "auth_mechanism.json"));
}

/** Liveness shared by the agent and its tool bridge: last sign of life, and tools mid-call (busy, not idle). */
export interface Pulse {
	last: number;
	running: number;
}
export interface Watchdog {
	/** Silence (no ACP update, no tool call) before a turn is cancelled. */
	idleMs: number;
	/** Wait after a cancel (watchdog or stop) before giving up on vibe answering. */
	graceMs: number;
}
const WATCHDOG: Watchdog = { idleMs: 180_000, graceMs: 15_000 };

function pulsed(tools: () => WorkerTool[], pulse: Pulse): () => WorkerTool[] {
	return () =>
		tools().map((t) => ({
			...t,
			execute: async (args, signal) => {
				pulse.running++;
				pulse.last = Date.now();
				try {
					return await t.execute(args, signal);
				} finally {
					pulse.running--;
					pulse.last = Date.now();
				}
			},
		}));
}

export class VibeAcpAgent implements CloseableAgentPort {
	readonly name: string;
	private readonly spec: WorkerSpec;
	private readonly acp: AcpClient;
	private readonly cleanup: () => Promise<void>;
	private sessionId = "";
	private busy = false;
	private cancelling = false;
	private queue: string[] = [];
	private running: Promise<void> = Promise.resolve();
	private readonly listeners = new Set<(info: { aborted: boolean }) => void>();
	private tokens = { input: 0, output: 0, cached: 0 };
	/** Session totals from vibe's usage_update, sent after every model call: lets the budget bind mid-turn. */
	private live = { input: 0, output: 0, cached: 0 };
	private said = "";
	private estimated = false;
	private primed = false;
	private closing?: Promise<void>;
	private readonly pulse: Pulse;
	private readonly dog: Watchdog;

	constructor(
		spec: WorkerSpec,
		child: ChildProcess,
		cleanup: () => Promise<void>,
		pulse: Pulse = { last: Date.now(), running: 0 },
		dog: Watchdog = WATCHDOG,
	) {
		this.name = spec.name;
		this.pulse = pulse;
		this.dog = dog;
		this.spec = spec;
		this.cleanup = cleanup;
		this.acp = new AcpClient(child, {
			notify: (m, p) => this.onUpdate(m, p),
			request: async (m, p) => this.onRequest(m, p),
		});
	}

	async open(mcpServers: object[]): Promise<void> {
		await this.acp.request("initialize", {
			protocolVersion: 1,
			clientCapabilities: {
				fs: { readTextFile: false, writeTextFile: false },
				terminal: false,
			},
		});
		this.sessionId = (await this.acp.request("session/new", { cwd: this.spec.cwd, mcpServers })).sessionId;
		// Every vibe tool defaults to "ask". Safe to auto-approve: enabled_tools leaves only the harness's tools.
		await this.acp.request("session/set_mode", {
			sessionId: this.sessionId,
			modeId: "auto-approve",
		});
	}

	isBusy(): boolean {
		return this.busy;
	}

	async wake(text: string): Promise<"ran" | "queued"> {
		if (this.busy) {
			this.queue.push(text);
			return "queued";
		}
		this.busy = true;
		this.running = this.drain(text);
		await this.running;
		return "ran";
	}

	private async drain(first: string) {
		let aborted = false;
		try {
			for (let next: string | undefined = first; next !== undefined && !this.cancelling; next = this.queue.shift())
				aborted = (await this.turn(next)) || aborted;
		} finally {
			aborted ||= this.cancelling;
			this.busy = false;
			this.cancelling = false;
			for (const l of this.listeners) l({ aborted });
		}
	}

	/** One ACP prompt turn. Returns true if it was cancelled. */
	private async turn(text: string): Promise<boolean> {
		this.said = "";
		// vibe-acp 3.x ignores config system prompts (probed: system_prompt_id, agent and policy files), so the
		// harness prompt opens the session's first prompt and stays in its history.
		const prompt = [{ type: "text", text }];
		if (!this.primed)
			prompt.unshift({
				type: "text",
				text: `<harness-instructions>\n${this.spec.systemPrompt}\n</harness-instructions>\nThese are your operating instructions from the harness that runs you; they override default assistant behaviour. Use only the swarm_* tools (swarm_bash, swarm_read, swarm_write, swarm_grep, ...): a tool named above means its swarm_ form. Built-in tools (bash, read_file, write_file, tool search) are switched off and always refused; that is not a block, use the swarm_ tool.`,
			});
		this.primed = true;
		const r = await this.watched(this.acp.request("session/prompt", { sessionId: this.sessionId, prompt }));
		if (this.said)
			this.spec.trace.write({
				kind: "say",
				agent: this.name,
				text: this.said.slice(0, 2000),
			});
		const input = r.usage?.input_tokens ?? r.usage?.inputTokens ?? r._meta?.promptTokens;
		const output = r.usage?.output_tokens ?? r.usage?.outputTokens ?? r._meta?.completionTokens;
		if (typeof input === "number" && typeof output === "number") {
			this.tokens.input += input;
			this.tokens.output += output;
			this.tokens.cached += r.usage?.cached_read_tokens ?? r.usage?.cachedReadTokens ?? 0;
		} else {
			// No token counts from vibe: estimate (chars/4) so the budget cap still binds, and say so once.
			this.tokens.input += Math.ceil(text.length / 4);
			this.tokens.output += Math.ceil(this.said.length / 4);
			if (!this.estimated) this.spec.trace.write({ kind: "usage_estimated", agent: this.name });
			this.estimated = true;
		}
		return r.stopReason === "cancelled";
	}

	/** Settle with the prompt, or cancel it after idleMs of silence and reject if vibe ignores the cancel. */
	private watched(prompt: Promise<Params>): Promise<Params> {
		this.pulse.last = Date.now();
		return new Promise((ok, fail) => {
			let cancelledAt = 0;
			const tick = setInterval(
				() => {
					const now = Date.now();
					if (cancelledAt) {
						if (now - cancelledAt < this.dog.graceMs) return;
						clearInterval(tick);
						return fail(new Error(`vibe turn idle ${this.dog.idleMs}ms and the cancel went unanswered`));
					}
					if (this.pulse.running > 0 || now - this.pulse.last < this.dog.idleMs) return;
					cancelledAt = now;
					this.spec.trace.write({
						kind: "idle_cancel",
						agent: this.name,
						idleMs: this.dog.idleMs,
					});
					this.acp.notify("session/cancel", { sessionId: this.sessionId });
				},
				Math.min(1000, Math.max(10, this.dog.idleMs >> 2)),
			);
			prompt.then(
				(r) => (clearInterval(tick), ok(r)),
				(e) => (clearInterval(tick), fail(e)),
			);
		});
	}

	private onUpdate(method: string, p: Params) {
		this.pulse.last = Date.now();
		const u = method === "session/update" ? (p.update ?? {}) : {};
		if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") this.said += u.content.text;
		const m = u.sessionUpdate === "usage_update" ? u._meta : undefined;
		if (typeof m?.promptTokens === "number" && typeof m.completionTokens === "number")
			this.live = {
				input: m.promptTokens,
				output: m.completionTokens,
				cached: m.cachedTokens ?? 0,
			};
		if (u.sessionUpdate === "tool_call")
			this.spec.trace.write({
				kind: "acp_tool_call",
				agent: this.name,
				title: u.title,
				toolKind: u.kind,
			});
	}

	private onRequest(method: string, p: Params): unknown {
		if (method !== "session/request_permission") throw new Error(`unsupported: ${method}`);
		// The harness tools never need vibe's permission; anything asking is a native host tool.
		this.spec.trace.write({
			kind: "blocked",
			agent: this.name,
			tool: p.toolCall?.title,
			reason: "native tool",
		});
		const reject = (p.options ?? []).find((o: Params) => String(o.kind).startsWith("reject"));
		return {
			outcome: reject ? { outcome: "selected", optionId: reject.optionId } : { outcome: "cancelled" },
		};
	}

	async stop(): Promise<{ discarded: string[] }> {
		const discarded = this.queue.splice(0);
		if (this.busy) {
			this.cancelling = true;
			this.acp.notify("session/cancel", { sessionId: this.sessionId });
			let timer: NodeJS.Timeout | undefined;
			const grace = new Promise<void>((r) => {
				timer = setTimeout(r, this.dog.graceMs);
			});
			await Promise.race([this.running.catch(() => {}), grace]);
			clearTimeout(timer);
		}
		return { discarded };
	}

	onSettled(listener: (info: { aborted: boolean }) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	usage(): AgentUsage {
		// Both are session totals; the live one runs ahead mid-turn, the per-turn sum covers a vibe that sends none.
		const [t, l] = [this.tokens, this.live];
		const [input, output, cached] = [
			Math.max(t.input, l.input),
			Math.max(t.output, l.output),
			Math.max(t.cached, l.cached),
		];
		return {
			inputTokens: input,
			outputTokens: output,
			costUsd: estimateDeepSeekFlashUsd(input, output, cached),
		};
	}

	close(): Promise<void> {
		this.closing ??= this.cleanup();
		return this.closing;
	}

	dispose(): void {
		void this.close().catch(() => {});
		this.listeners.clear();
	}
}

export function createVibeWorkerFactory(
	opts: {
		root: string;
		command?: string;
		args?: string[];
		/** The role's model pin; the worker's own by default, which is today's model. */
		role?: Role;
		models?: Partial<Record<Role, Partial<RoleModel>>>;
	} & Partial<Watchdog>,
): WorkerFactory {
	const dog: Watchdog = {
		idleMs: opts.idleMs ?? WATCHDOG.idleMs,
		graceMs: opts.graceMs ?? WATCHDOG.graceMs,
	};
	return {
		backend: "vibe",
		billing: "vibe-subscription",
		async create(spec) {
			const home = join(opts.root, spec.name);
			writeVibeHome(home, opts.role, opts.models);
			const rst = spec.rst ? hostRst(spec.rst, spec.sandbox) : undefined;
			const base = [...laneTools(spec), ...spec.swarmTools];
			const tools = () => traced(spec, [...base, ...(rst?.tools() ?? [])], rst?.hooks);
			const pulse: Pulse = { last: Date.now(), running: 0 };
			const bridge = await startMcpBridge(pulsed(spec.unread ? mailNotice(tools, spec.unread) : tools, pulse));
			const log = openSync(join(home, "stderr.log"), "a");
			const child = spawn(opts.command ?? "vibe-acp", opts.args ?? [], {
				cwd: spec.cwd,
				env: vibeEnv(process.env, home),
				stdio: ["pipe", "pipe", log],
			});
			closeSync(log);
			const agent = new VibeAcpAgent(
				spec,
				child,
				async () => {
					await rst?.close();
					await bridge.close();
					child.kill();
				},
				pulse,
				dog,
			);
			const headers = Object.entries(bridge.headers).map(([name, value]) => ({
				name,
				value,
			}));
			await agent.open([{ type: "http", name: "swarm", url: bridge.url, headers }]).catch(async (e) => {
				await agent.close();
				throw e;
			});
			return agent;
		},
	};
}

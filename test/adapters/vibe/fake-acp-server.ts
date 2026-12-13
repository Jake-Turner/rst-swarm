/**
 * A deterministic stand-in for vibe-acp: newline-delimited JSON-RPC 2.0 over stdio.
 * Usage: node fake-acp-server.ts <dir>. Prompts are logged to <dir>/seen.jsonl.
 * Control files in <dir>: `hold` makes the next prompt wait (writing `started`) until `release`
 * exists or session/cancel arrives. `hang` makes every prompt go silent forever, ignoring cancel
 * (vibe-acp stalling after session/new, seen live). Prompt lines:
 *   CALL <tool> <json-args>  call a tool on the session's MCP server (results -> <dir>/results.jsonl)
 *   ASKPERM                  ask the client for permission to run a native tool (outcome -> results)
 *   USAGE <in> <out> <cached> send a mid-turn usage_update with these session-cumulative totals
 *   WAIT                     hold the turn here (writing `started`) until `release` or session/cancel
 */
import { appendFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const dir = process.argv[2]!;
const out = (m: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const log = (file: string, v: unknown) => appendFileSync(join(dir, file), `${JSON.stringify(v)}\n`);
let mcp: { url: string; headers: Record<string, string> } | undefined;
let cancelled = false;
let nextId = 1000;
const waiting = new Map<number, (r: unknown) => void>();
const ask = (method: string, params: object) =>
	new Promise((resolve) => {
		const id = nextId++;
		waiting.set(id, resolve);
		out({ id, method, params });
	});

async function mcpCall(method: string, params: object) {
	const res = await fetch(mcp!.url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json",
			...mcp!.headers,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
	});
	return ((await res.json()) as { result: unknown }).result;
}

async function prompt(id: number, params: { sessionId: string; prompt: { text: string }[] }) {
	const text = params.prompt.map((p) => p.text).join("\n");
	log("seen.jsonl", params.prompt.at(-1)?.text);
	log(
		"prompts.jsonl",
		params.prompt.map((p) => p.text),
	);
	cancelled = false;
	const say = (t: string) =>
		out({
			method: "session/update",
			params: {
				sessionId: params.sessionId,
				update: {
					sessionUpdate: "agent_message_chunk",
					content: { type: "text", text: t },
				},
			},
		});
	if (existsSync(join(dir, "hang"))) return appendFileSync(join(dir, "started"), "1");
	if (existsSync(join(dir, "hold"))) {
		rmSync(join(dir, "hold"));
		appendFileSync(join(dir, "started"), "1");
		while (!cancelled && !existsSync(join(dir, "release"))) await new Promise((r) => setTimeout(r, 5));
		rmSync(join(dir, "release"), { force: true });
		if (cancelled) return out({ id, result: { stopReason: "cancelled" } });
	}
	for (const line of text.split("\n")) {
		// Like vibe-acp 3.2.1 after each model call: session-cumulative token totals in usage_update._meta.
		const usage = /^USAGE (\d+) (\d+) (\d+)$/.exec(line);
		if (usage)
			out({
				method: "session/update",
				params: {
					sessionId: params.sessionId,
					update: {
						sessionUpdate: "usage_update",
						used: 0,
						size: 128000,
						_meta: {
							promptTokens: +usage[1]!,
							completionTokens: +usage[2]!,
							cachedTokens: +usage[3]!,
						},
					},
				},
			});
		if (line === "WAIT") {
			appendFileSync(join(dir, "started"), "1");
			while (!cancelled && !existsSync(join(dir, "release"))) await new Promise((r) => setTimeout(r, 5));
			rmSync(join(dir, "release"), { force: true });
			if (cancelled) return out({ id, result: { stopReason: "cancelled" } });
		}
		const call = /^CALL (\S+) (.*)$/.exec(line);
		if (call) {
			await mcpCall("initialize", {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: "fake", version: "0" },
			});
			log(
				"results.jsonl",
				await mcpCall("tools/call", {
					name: call[1],
					arguments: JSON.parse(call[2]!),
				}),
			);
		}
		if (line === "ASKPERM") {
			const options = [
				{ optionId: "allow", name: "Allow", kind: "allow_once" },
				{ optionId: "deny", name: "Deny", kind: "reject_once" },
			];
			const toolCall = {
				toolCallId: "n1",
				title: "swarm_bash",
				kind: "execute",
				rawInput: { command: "id" },
			};
			log(
				"results.jsonl",
				await ask("session/request_permission", {
					sessionId: params.sessionId,
					toolCall,
					options,
				}),
			);
		}
	}
	say(`done: ${text.slice(0, 40)}`);
	out({
		id,
		result: {
			stopReason: "end_turn",
			usage: {
				input_tokens: text.length,
				output_tokens: 7,
				cached_read_tokens: text.length >> 1,
			},
		},
	});
}

createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line) as {
		id?: number;
		method?: string;
		params?: unknown;
		result?: unknown;
	};
	if (m.method === undefined && m.id !== undefined) return waiting.get(m.id)?.(m.result);
	if (m.method === "initialize")
		return out({
			id: m.id,
			result: {
				protocolVersion: 1,
				agentCapabilities: { mcpCapabilities: { http: true } },
			},
		});
	if (m.method === "session/new") {
		const s = (
			m.params as {
				mcpServers: {
					url: string;
					headers: { name: string; value: string }[];
				}[];
			}
		).mcpServers[0];
		if (s)
			mcp = {
				url: s.url,
				headers: Object.fromEntries(s.headers.map((h) => [h.name, h.value])),
			};
		return out({ id: m.id, result: { sessionId: "s1" } });
	}
	// Like vibe: every tool asks unless the session is in auto-approve; the harness must set it.
	if (m.method === "session/set_mode")
		return (m.params as { modeId: string }).modeId === "auto-approve"
			? out({ id: m.id, result: {} })
			: out({
					id: m.id,
					error: { code: -32602, message: "fake only accepts auto-approve" },
				});
	if (m.method === "session/prompt") return void prompt(m.id!, m.params as never);
	if (m.method === "session/cancel") cancelled = true;
});

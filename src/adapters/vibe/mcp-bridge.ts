/**
 * Serves a worker's WorkerTools to vibe-acp as an MCP server (Streamable HTTP, JSON responses only)
 * on loopback, behind a per-worker bearer token. Tools run in-process, so lane checks, bwrap and
 * the trace are the harness's own. The tool list is read on every call (rst can add tools).
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { WorkerTool } from "../../core/worker-port.ts";

type Msg = {
	id?: number | string;
	method?: string;
	params?: Record<string, unknown>;
};

export async function startMcpBridge(tools: () => WorkerTool[]) {
	const token = randomBytes(24).toString("hex");
	const answer = async (m: Msg): Promise<unknown> => {
		if (m.method === "initialize")
			return {
				protocolVersion: "2025-03-26",
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: "swarm-harness", version: "1.0.0" },
			};
		if (m.method === "ping") return {};
		if (m.method === "tools/list")
			return {
				tools: tools().map((t) => ({
					name: t.name,
					description: t.description,
					inputSchema: t.parameters,
				})),
			};
		if (m.method === "tools/call") {
			const tool = tools().find((t) => t.name === m.params?.name);
			if (!tool) throw new Error(`unknown tool ${String(m.params?.name)}`);
			try {
				const text = await tool.execute((m.params?.arguments ?? {}) as Record<string, unknown>);
				return { content: [{ type: "text", text }], isError: false };
			} catch (e) {
				return {
					content: [{ type: "text", text: `ERROR: ${(e as Error).message}` }],
					isError: true,
				};
			}
		}
		throw new Error(`method not found: ${m.method}`);
	};
	const server = createServer(async (req, res) => {
		if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
		if (req.method !== "POST") return res.writeHead(405).end();
		let body = "";
		for await (const chunk of req) body += chunk;
		const m = JSON.parse(body) as Msg;
		if (m.id === undefined) return res.writeHead(202).end();
		const reply = await answer(m).then(
			(result) => ({ result }),
			(e: Error) => ({ error: { code: -32601, message: e.message } }),
		);
		res.writeHead(200, { "content-type": "application/json" }).end(
			JSON.stringify({ jsonrpc: "2.0", id: m.id, ...reply }),
		);
	});
	await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
		headers: { authorization: `Bearer ${token}` },
		close: () =>
			new Promise<void>((ok) => {
				server.close(() => ok());
				server.closeAllConnections();
			}),
	};
}

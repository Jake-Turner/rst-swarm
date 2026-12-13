/**
 * The loopback MCP bridge, checked with an independent client (pi's McpClient over Streamable HTTP).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import type { WorkerTool } from "../../../src/core/worker-port.ts";
import { startMcpBridge } from "../../../src/adapters/vibe/mcp-bridge.ts";

const echo: WorkerTool = {
	name: "echo",
	description: "Echo the text back.",
	parameters: {
		type: "object",
		properties: { text: { type: "string" } },
		required: ["text"],
	},
	execute: (args) => `echo:${String(args.text)}`,
};
const boom: WorkerTool = {
	name: "boom",
	description: "Always fails.",
	parameters: { type: "object", properties: {} },
	execute: () => {
		throw new Error("path outside your lane");
	},
};

const connect = async (url: string, headers: Record<string, string>) => {
	const client = new McpClient({ name: "test", version: "0" });
	await client.connect(new StreamableHttpTransport({ url, headers }));
	return client;
};

test("mcp bridge: lists the live tool set with schemas and runs calls in-process", async () => {
	const tools = [echo];
	const bridge = await startMcpBridge(() => tools);
	try {
		assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+\//);
		const client = await connect(bridge.url, bridge.headers);
		assert.deepEqual(
			(await client.listTools()).map((t) => [t.name, t.inputSchema]),
			[["echo", echo.parameters]],
		);
		const r = await client.callTool("echo", { text: "hi" });
		assert.deepEqual(r.content, [{ type: "text", text: "echo:hi" }]);
		assert.notEqual(r.isError, true);
		tools.push(boom);
		assert.deepEqual(
			(await client.listTools()).map((t) => t.name),
			["echo", "boom"],
			"a tool registered mid-session is listed",
		);
		const bad = await client.callTool("boom", {});
		assert.equal(bad.isError, true);
		assert.match(JSON.stringify(bad.content), /outside your lane/);
		await client.close();
	} finally {
		await bridge.close();
	}
});

test("mcp bridge: refuses a request without the session token", async () => {
	const bridge = await startMcpBridge(() => [echo]);
	try {
		await assert.rejects(connect(bridge.url, {}));
		const res = await fetch(bridge.url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: "Bearer wrong",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		assert.equal(res.status, 401);
	} finally {
		await bridge.close();
	}
});

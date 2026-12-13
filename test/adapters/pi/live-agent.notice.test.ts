import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai";
import { createPiWorkerFactory } from "../../../src/adapters/pi/live-agent.ts";
import type { WorkerSpec, WorkerTool } from "../../../src/core/worker-port.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import { createFauxRuntime } from "./faux-agent.ts";

/** The tool results the model saw, as text. */
function toolResults(context: unknown): string[] {
	const messages = (context as { messages?: Array<{ role: string; content: unknown }> }).messages ?? [];
	return messages
		.filter((m) => m.role === "toolResult")
		.map((m) =>
			Array.isArray(m.content)
				? (m.content as Array<{ type: string; text?: string }>)
						.filter((b) => b.type === "text")
						.map((b) => b.text ?? "")
						.join("")
				: String(m.content ?? ""),
		);
}

const call = (name: string) => fauxAssistantMessage([fauxToolCall(name, {})], { stopReason: "toolUse" });

test("pi worker: unread mail rides the next tool result, once per change", async () => {
	let unread = 0;
	const deliver: WorkerTool = {
		name: "deliver",
		description: "",
		parameters: {},
		execute: () => `n=${++unread}`,
	};
	const quiet: WorkerTool = {
		name: "quiet",
		description: "",
		parameters: {},
		execute: () => `n=${unread}`,
	};
	const clear: WorkerTool = {
		name: "clear",
		description: "",
		parameters: {},
		execute: () => `n=${(unread = 0)}`,
	};

	const seen: string[][] = [];
	const steps: FauxResponseStep[] = ["deliver", "quiet", "deliver", "clear", "deliver"].map((name) => (context) => {
		seen.push(toolResults(context));
		return call(name);
	});
	steps.push((context) => {
		seen.push(toolResults(context));
		return fauxAssistantMessage("done");
	});

	const faux = await createFauxRuntime("notice");
	faux.script(steps);
	const factory = createPiWorkerFactory({
		runtime: faux.runtime,
		model: faux.model,
	});
	assert.equal(factory.backend, "pi");

	const lane = mkdtempSync(join(tmpdir(), "pi-notice-"));
	const spec: WorkerSpec = {
		name: "w1",
		cwd: lane,
		systemPrompt: "SYSTEM PROMPT",
		profile: "read",
		sandbox: { rw: [lane], cwd: lane },
		readRoots: [lane],
		writeRoots: [lane],
		swarmTools: [deliver, quiet, clear],
		unread: () => unread,
		trace: new MemoryTrace(),
	};

	const agent = await factory.create(spec);
	try {
		await agent.wake("go");
		const notice = /\[harness\] Unread messages: (\d+) \(call read_messages\)/;
		const texts = seen.map((results) => results.at(-1) ?? "");
		assert.deepEqual(
			texts.map((t) => notice.exec(t)?.[1] ?? "-"),
			["-", "1", "-", "2", "-", "1"],
		);
	} finally {
		await agent.close();
	}
});

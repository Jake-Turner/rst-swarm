/**
 * The RST tester extension through OUR host, not pi's CLI: createFauxAgent binds extensions
 * (session_start) and close() emits session_shutdown before dispose. Faux model, no network.
 * Mirrors vendor/rst/test/sdk.test.ts, which pins the same lifecycle in vendor/rst itself.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { createFauxAgent, type FauxAgent } from "./faux-agent.ts";
import { AFTER_CLOSE, createRstTester, RST_TOOLS } from "../../../src/adapters/pi/rst-extension.ts";
import { sheetPinProblem } from "../../../src/adapters/ttech/rst-verifier.ts";
import { waitFor } from "./faux-steps.ts";

const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
	fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const GOOD =
	"## Charter\nexplore x\n## Testing story\n### How good the testing was\nshallow, one probe\n## Not covered\neverything else";

/** A hermetic agent whose session is an RST testing session in <tmp>/rst/<name>. */
async function rstAgent(name: string) {
	const dir = mkdtempSync(join(tmpdir(), `rst-host-${name}-`));
	const rstDir = join(dir, "rst", name);
	const agent = await createFauxAgent({
		name,
		tools: ["bash", ...RST_TOOLS],
		extensionFactories: [createRstTester({ dir: rstDir, toolbox: join(dir, "rst", "toolbox") })],
	});
	return { agent, rstDir };
}

const file = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");

test("host lifecycle: session_start opens the ledger, session_shutdown writes summary.json", async () => {
	const { agent, rstDir } = await rstAgent("t1");
	try {
		agent.script([
			call("rst_mode", { mode: "T", why: "probe" }),
			call("bash", { command: "echo hello" }),
			call("rst_finding", { problem: "p", example: "e", oracle: "o" }),
			call("rst_end", { narrative: GOOD }),
			fauxAssistantMessage("done"),
		]);
		await agent.session.prompt("go");

		// The ledger exists because createHermeticSession bound extensions (session_start fired).
		const ledger = file(rstDir, "ledger.jsonl");
		assert.match(ledger, /"kind":"mode","at":\d+,"mode":"T"/, "mode recorded");
		assert.match(
			ledger,
			/"name":"bash","args":\{"command":"echo hello"\},"mode":"T"/,
			"tool call recorded with its mode",
		);
		assert.match(file(rstDir, "sheet.md"), /Oracle: o/, "the finding reached the rendered sheet");
		assert.ok(existsSync(join(rstDir, "closed")), "rst_end accepted the sheet");

		// close() emits session_shutdown, which is where the extension writes its summary.
		await agent.close();
		assert.ok(existsSync(join(rstDir, "summary.json")), "summary.json written on session_shutdown");
	} finally {
		agent.dispose();
	}
});

test("host lifecycle: a certainty word in the narrative is not accepted (no closed)", async () => {
	const { agent, rstDir } = await rstAgent("t2");
	try {
		agent.script([call("rst_end", { narrative: `${GOOD}\nThe upload works.` }), fauxAssistantMessage("done")]);
		await agent.session.prompt("go");
		assert.ok(existsSync(join(rstDir, "sheet.md")), "the sheet is written");
		assert.equal(existsSync(join(rstDir, "closed")), false, "lint rejected the narrative");
	} finally {
		agent.dispose();
	}
});

test("dispose() still flushes: fire-and-forget close emits session_shutdown", async () => {
	const { agent, rstDir } = await rstAgent("t3");
	agent.script([call("rst_mode", { mode: "S", why: "setup" }), fauxAssistantMessage("done")]);
	await agent.session.prompt("go");
	agent.dispose();
	await waitFor(() => existsSync(join(rstDir, "summary.json")));
	assert.ok(existsSync(join(rstDir, "summary.json")));
});

test("rst_end pins the accepted sheet in `closed`; a later rejected rst_end leaves the pin stale", async () => {
	const { agent, rstDir } = await rstAgent("t5");
	try {
		agent.script([call("rst_end", { narrative: GOOD }), fauxAssistantMessage("done")]);
		await agent.session.prompt("go");
		const sha = createHash("sha256").update(file(rstDir, "sheet.md")).digest("hex");
		assert.match(file(rstDir, "closed"), new RegExp(`^sheet-sha256 ${sha}$`, "m"));
		assert.equal(sheetPinProblem(rstDir), undefined, "the pinned sheet is unchanged");

		// rst_end again with a narrative lint refuses: sheet.md is rewritten, `closed` is not.
		agent.script([call("rst_end", { narrative: `${GOOD}\nThe upload works.` }), fauxAssistantMessage("done")]);
		await agent.session.prompt("again");
		assert.match(sheetPinProblem(rstDir) ?? "", /sheet changed since rst_end/);
	} finally {
		agent.dispose();
	}
});

test("RST_TOOLS is the eight tools the extension registers", async () => {
	const { agent } = await rstAgent("t4");
	try {
		const active = new Set(agent.session.getActiveToolNames());
		for (const tool of RST_TOOLS) assert.ok(active.has(tool), `${tool} should be in the allowlist`);
		assert.equal(RST_TOOLS.length, 8);
	} finally {
		agent.dispose();
	}
});

/** The text of every tool result the session saw, in order. */
function resultTexts(agent: FauxAgent): string[] {
	const messages = (agent.session as unknown as { messages: Array<{ role: string; content: unknown }> }).messages;
	return messages
		.filter((m) => m.role === "toolResult")
		.map((m) =>
			(m.content as Array<{ type: string; text?: string }>)
				.filter((b) => b.type === "text")
				.map((b) => b.text ?? "")
				.join(""),
		);
}

test("check_only: rst_finding answers what it would do and records nothing", async () => {
	const { agent, rstDir } = await rstAgent("t-check");
	try {
		const draft = { problem: "the total drops a line", example: "add two items", oracle: "[Claims] cart" };
		agent.script([
			call("rst_mode", { mode: "T", why: "probe" }),
			call("rst_finding", { ...draft, check_only: true }),
			call("rst_finding", { ...draft, oracle: "it works", check_only: true }),
			call("rst_issue", { text: "it works", check_only: true }),
			call("rst_finding", draft),
			fauxAssistantMessage("done"),
		]);
		await agent.session.prompt("go");
		const texts = resultTexts(agent);
		assert.match(texts[1] ?? "", /^check only: this would be recorded\. Nothing was recorded\./);
		assert.match(texts[2] ?? "", /^check only: this would be rejected: oracle trips certainty-word/);
		assert.match(texts[3] ?? "", /^check only: this would be rejected: text trips certainty-word/);
		assert.match(texts[4] ?? "", /^finding recorded \(1\)/, "the one real call is the first finding");
		assert.equal(file(rstDir, "findings.md").match(/^- \[/gm)?.length, 1, "only the real call reached findings.md");
		assert.equal(existsSync(join(rstDir, "issues.md")), false, "the checked issue was not recorded");
	} finally {
		agent.dispose();
	}
});

test("rst_end that closes the sheet tells the tester to report, not to stop (a task stays open until reported)", async () => {
	const { agent } = await rstAgent("t9");
	try {
		agent.script([call("rst_end", { narrative: GOOD }), fauxAssistantMessage("done")]);
		await agent.session.prompt("go");
		const last = resultTexts(agent).at(-1) ?? "";
		assert.equal(last, AFTER_CLOSE);
		assert.doesNotMatch(last, /stop now/i);
	} finally {
		agent.dispose();
	}
});

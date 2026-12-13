/**
 * Backend-neutral worker tools: the same lane policy, bwrap shell, trace and RST ledger that
 * pi workers get, without a pi session. Real bwrap, no model, no network.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkerSpec, WorkerTool } from "../../../src/core/worker-port.ts";
import { hostRst, laneTools, traced } from "../../../src/adapters/tools/worker-tools.ts";
import { RST_TOOLS } from "../../../src/adapters/pi/rst-extension.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import { needsBwrap } from "../sandbox/capability.ts";

function rig(profile: "read" | "build" = "build") {
	const root = mkdtempSync(join(tmpdir(), "worker-tools-"));
	const lane = join(root, "lane");
	mkdirSync(lane);
	writeFileSync(join(lane, ".env"), "SECRET=1\n");
	writeFileSync(join(root, "outside.txt"), "outside\n");
	const trace = new MemoryTrace();
	const spec: WorkerSpec = {
		name: "w1",
		cwd: lane,
		systemPrompt: "",
		profile,
		sandbox: { rw: [lane], cwd: lane },
		readRoots: [lane],
		writeRoots: [lane],
		swarmTools: [],
		trace,
	};
	return { root, lane, trace, spec };
}

const byName = (tools: WorkerTool[], name: string) => {
	const t = tools.find((x) => x.name === name);
	assert.ok(t, `tool ${name} present`);
	return t;
};

test("lane tools: build profile has file tools + bash; read profile has no edit/write", () => {
	assert.deepEqual(
		laneTools(rig("build").spec)
			.map((t) => t.name)
			.sort(),
		["bash", "edit", "find", "grep", "ls", "read", "write"],
	);
	assert.deepEqual(
		laneTools(rig("read").spec)
			.map((t) => t.name)
			.sort(),
		["bash", "find", "grep", "ls", "read"],
	);
});

test("lane tools: writes inside the lane, blocks writes outside and .env reads, and traces all of it", async () => {
	const { root, lane, trace, spec } = rig();
	const tools = traced(spec, laneTools(spec));
	await byName(tools, "write").execute({ path: "a.txt", content: "hi\n" });
	assert.equal(readFileSync(join(lane, "a.txt"), "utf8"), "hi\n");
	await assert.rejects(
		async () =>
			byName(tools, "write").execute({
				path: join(root, "escape.txt"),
				content: "x",
			}),
		/outside your lane/,
	);
	assert.equal(existsSync(join(root, "escape.txt")), false);
	await assert.rejects(async () => byName(tools, "read").execute({ path: ".env" }), /secrets/);
	await assert.rejects(async () => byName(tools, "read").execute({ path: join(root, "outside.txt") }), /outside/);
	const kinds = trace.events.map((e) => e.kind);
	assert.equal(kinds.filter((k) => k === "blocked").length, 3);
	assert.equal(kinds.filter((k) => k === "tool").length, 4);
	assert.ok(trace.events.some((e) => e.kind === "tool_result" && e.tool === "write" && e.isError === false));
	assert.ok(trace.events.some((e) => e.kind === "tool_result" && e.tool === "read" && e.isError === true));
});

test("lane tools: bash runs in bwrap with an empty environment and $HOME hidden", { skip: needsBwrap }, async () => {
	const { spec } = rig();
	process.env.WORKER_TOOLS_LEAK = "leaked";
	try {
		const out = await byName(laneTools(spec), "bash").execute({
			command: `echo "leak=\${WORKER_TOOLS_LEAK:-none} home=$HOME"; ls ${JSON.stringify(process.env.HOME)} | wc -l`,
		});
		assert.match(out, /leak=none home=\/tmp\/home/);
		assert.match(out, /^0$/m, "the real home is an empty tmpfs");
	} finally {
		delete process.env.WORKER_TOOLS_LEAK;
	}
});

const GOOD =
	"## Charter\nexplore x\n## Testing story\n### How good the testing was\nshallow, one probe\n## Not covered\neverything else";

test(
	"hostRst: vendor/rst without pi records modes and tool calls, closes the sheet, writes summary.json",
	{ skip: needsBwrap },
	async () => {
		const { root, spec } = rig();
		const dir = join(root, "rst", "w1");
		const rst = hostRst({ dir, toolbox: join(root, "rst", "toolbox") }, spec.sandbox);
		assert.deepEqual(
			rst
				.tools()
				.map((t) => t.name)
				.sort(),
			[...RST_TOOLS].sort(),
		);
		const tools = traced(spec, [...laneTools(spec), ...rst.tools()], rst.hooks);
		await byName(tools, "rst_mode").execute({ mode: "T", why: "probe" });
		await byName(tools, "bash").execute({ command: "echo hello" });
		await byName(tools, "rst_finding").execute({
			problem: "p",
			example: "e",
			oracle: "o",
		});
		await byName(tools, "rst_end").execute({ narrative: GOOD });
		const ledger = readFileSync(join(dir, "ledger.jsonl"), "utf8");
		assert.match(ledger, /"kind":"mode","at":\d+,"mode":"T"/);
		assert.match(ledger, /"name":"bash","args":\{"command":"echo hello"\},"mode":"T"/);
		assert.match(readFileSync(join(dir, "sheet.md"), "utf8"), /Oracle: o/);
		assert.ok(existsSync(join(dir, "closed")));
		assert.equal(existsSync(join(dir, "summary.json")), false);
		await rst.close();
		assert.ok(existsSync(join(dir, "summary.json")));
	},
);

test(
	"hostRst: toolbox tools proposed by the tester run inside bwrap, not on the host",
	{ skip: needsBwrap },
	async () => {
		const { root, spec } = rig();
		const rst = hostRst({ dir: join(root, "rst", "w1"), toolbox: join(root, "rst", "toolbox") }, spec.sandbox);
		await byName(rst.tools(), "rst_tool_propose").execute({
			name: "show_home",
			purpose: "print home",
			command: "echo home={{x}}$HOME",
			params: ["x"],
			evidence: "typed it 3 times",
		});
		const out = await byName(rst.tools(), "show_home").execute({ x: "-" });
		assert.match(out, /home=-\/tmp\/home/);
		await rst.close();
	},
);

test(
	"lane tools: a nonzero bash exit is an error in the trace and the rst ledger, so replay can match it",
	{ skip: needsBwrap },
	async () => {
		const { root, spec, trace } = rig();
		const dir = join(root, "rst", "w1");
		const rst = hostRst({ dir, toolbox: join(root, "rst", "toolbox") }, spec.sandbox);
		const tools = traced(spec, [...laneTools(spec), ...rst.tools()], rst.hooks);
		await byName(tools, "rst_mode").execute({ mode: "T", why: "probe" });
		await assert.rejects(
			async () => byName(tools, "bash").execute({ command: "echo out; exit 3" }),
			/out[\s\S]*code 3/,
		);
		await byName(tools, "bash").execute({ command: "true" });
		const results = trace.events.filter((e) => e.kind === "tool_result" && e.tool === "bash");
		assert.deepEqual(
			results.map((e) => e.isError),
			[true, false],
		);
		await rst.close();
		const bash = readFileSync(join(dir, "ledger.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l))
			.filter((e) => e.name === "bash");
		assert.deepEqual(
			bash.map((e) => e.error),
			[true, false],
		);
	},
);

test("hostRst: issue and not-covered text that would trip the sheet lint is refused when recorded, not at rst_end", async () => {
	const { root, spec } = rig();
	const dir = join(root, "rst", "w1");
	const rst = hostRst({ dir, toolbox: join(root, "rst", "toolbox") }, spec.sandbox);
	const tools = traced(spec, [...laneTools(spec), ...rst.tools()], rst.hooks);
	await byName(tools, "rst_mode").execute({ mode: "T", why: "probe" });
	assert.match(
		await byName(tools, "rst_issue").execute({
			text: "design note P3 (board.ts)",
		}),
		/^rejected: .*severity-word/,
	);
	assert.match(
		await byName(tools, "rst_not_covered").execute({
			text: "line one\nStanding blocker",
		}),
		/^rejected/,
	);
	assert.match(
		await byName(tools, "rst_issue").execute({
			text: "design note `P3` (board.ts)",
		}),
		/issue recorded/,
	);
	assert.match(await byName(tools, "rst_not_covered").execute({ text: "the pi backend" }), /recorded/);
	await byName(tools, "rst_finding").execute({
		problem: "p",
		example: "e",
		oracle: "o",
	});
	await byName(tools, "rst_end").execute({ narrative: GOOD });
	assert.ok(existsSync(join(dir, "closed")), "sheet closed: no refused text reached it");
	assert.doesNotMatch(readFileSync(join(dir, "issues.md"), "utf8"), /design note P3/);
	await rst.close();
});

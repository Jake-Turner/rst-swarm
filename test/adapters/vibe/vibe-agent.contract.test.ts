/**
 * VibeAcpAgent against a fake vibe-acp (stdio JSON-RPC) with the real MCP bridge, lane tools,
 * bwrap and hosted rst. No model, no network beyond loopback.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Board } from "../../../src/core/board.ts";
import { Mailbox } from "../../../src/core/mailbox.ts";
import { runSwarm } from "../../../src/core/swarm.ts";
import type { WorkerSpec, WorkerTool } from "../../../src/core/worker-port.ts";
import { estimateDeepSeekFlashUsd } from "../../../src/adapters/pricing.ts";
import { createVibeWorkerFactory, vibeEnv, writeVibeHome } from "../../../src/adapters/vibe/vibe-agent.ts";
import { agentPortContract } from "../../core/agent-port.contract.ts";
import { MemoryTrace } from "../../core/memory-trace.ts";
import { needsBwrap } from "../sandbox/capability.ts";

const FAKE = join(import.meta.dirname, "fake-acp-server.ts");
// A failed assertion skips a test's dispose(); the fake child would then keep node --test waiting forever.
const started: Array<{ dispose(): void }> = [];
after(() => {
	for (const a of started) a.dispose();
});
const lines = (file: string) =>
	existsSync(file)
		? readFileSync(file, "utf8")
				.trim()
				.split("\n")
				.map((l) => JSON.parse(l))
		: [];

async function start(
	opts: { rst?: boolean; swarmTools?: WorkerTool[]; unread?: () => number; idleMs?: number; graceMs?: number } = {},
) {
	const root = mkdtempSync(join(tmpdir(), "vibe-agent-"));
	const fake = join(root, "fake");
	const lane = join(root, "lane");
	mkdirSync(fake);
	mkdirSync(lane);
	const trace = new MemoryTrace();
	const spec: WorkerSpec = {
		name: "v1",
		cwd: lane,
		systemPrompt: "SYSTEM PROMPT",
		profile: "build",
		sandbox: { rw: [lane], cwd: lane },
		readRoots: [lane],
		writeRoots: [lane],
		swarmTools: opts.swarmTools ?? [],
		unread: opts.unread,
		rst: opts.rst ? { dir: join(root, "rst", "v1"), toolbox: join(root, "rst", "toolbox") } : undefined,
		trace,
	};
	const factory = createVibeWorkerFactory({
		command: process.execPath,
		args: [FAKE, fake],
		root: join(root, "vibe"),
		idleMs: opts.idleMs,
		graceMs: opts.graceMs,
	});
	assert.equal(factory.backend, "vibe");
	assert.equal(factory.billing, "vibe-subscription");
	const agent = await factory.create(spec);
	started.push(agent);
	return { root, fake, lane, trace, agent, spec };
}

agentPortContract("VibeAcpAgent (fake ACP)", async () => {
	const { fake, agent } = await start();
	const waitFile = async (f: string) => {
		while (!existsSync(f)) await new Promise((r) => setTimeout(r, 5));
	};
	return {
		agent,
		holdNextRun() {
			writeFileSync(join(fake, "hold"), "");
			return {
				started: waitFile(join(fake, "started")),
				release: () => writeFileSync(join(fake, "release"), ""),
			};
		},
		seen: () => lines(join(fake, "seen.jsonl")),
		dispose: () => agent.dispose(),
	};
});

test("vibe env: an allowlist with keyring access and no API keys", () => {
	const env = vibeEnv(
		{
			PATH: "/bin",
			HOME: "/home/x",
			MISTRAL_API_KEY: "k",
			OPENAI_API_KEY: "k",
			AWS_SECRET_ACCESS_KEY: "k",
			DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus",
			XDG_RUNTIME_DIR: "/run/user/1",
		},
		"/vh",
	);
	assert.deepEqual(env, {
		PATH: "/bin",
		HOME: "/home/x",
		DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus",
		XDG_RUNTIME_DIR: "/run/user/1",
		VIBE_HOME: "/vh",
	});
});

test("vibe home: pins DeepSeek Flash, allows only the harness MCP tools, no skills or project context", () => {
	const home = join(mkdtempSync(join(tmpdir(), "vibe-home-")), "h");
	writeVibeHome(home);
	const toml = readFileSync(join(home, "config.toml"), "utf8");
	assert.match(toml, /name = "deepseek-v4-1-flash-1017"/);
	assert.match(toml, /^active_model = "harness-worker"$/m);
	assert.match(toml, /^enabled_tools = \["swarm_\*"\]$/m);
	assert.match(toml, /^disabled_skills = \["\*"\]$/m);
	assert.match(toml, /^alias = "harness-worker"$/m);
	assert.match(toml, /^reasoning = "max"$/m, "no level set leaves it to the model");
	assert.match(toml, /^include_project_context = false$/m);
	assert.doesNotMatch(toml, /system_prompt_id/, "vibe-acp ignores it; the prompt goes in the first turn");
});

test("vibe agent: every permission request is refused, even one titled like a harness tool", async () => {
	const { fake, agent, trace } = await start();
	try {
		await agent.wake("ASKPERM");
		const [answer] = lines(join(fake, "results.jsonl"));
		assert.deepEqual(answer, {
			outcome: { outcome: "selected", optionId: "deny" },
		});
		assert.ok(trace.events.some((e) => e.kind === "blocked" && e.tool === "swarm_bash"));
	} finally {
		await agent.close();
	}
});

const GOOD =
	"## Charter\nexplore x\n## Testing story\n### How good the testing was\nshallow, one probe\n## Not covered\neverything else";

test(
	"vibe agent: fake ACP -> MCP bridge -> bwrap bash, lane block and rst ledger; close() writes summary.json",
	{ skip: needsBwrap },
	async () => {
		const { root, fake, agent, trace, spec } = await start({ rst: true });
		const call = (tool: string, args: object) => `CALL ${tool} ${JSON.stringify(args)}`;
		assert.equal(
			await agent.wake(
				[
					call("rst_mode", { mode: "T", why: "probe" }),
					call("bash", {
						command: 'echo "home=$HOME key=${MISTRAL_API_KEY:-none}"',
					}),
					call("write", { path: join(root, "escape.txt"), content: "x" }),
					call("rst_finding", { problem: "p", example: "e", oracle: "o" }),
					call("rst_end", { narrative: GOOD }),
				].join("\n"),
			),
			"ran",
		);
		const results = lines(join(fake, "results.jsonl"));
		assert.match(results[1].content[0].text, /home=\/tmp\/home key=none/);
		assert.equal(results[2].isError, true);
		assert.equal(existsSync(join(root, "escape.txt")), false);
		assert.ok(trace.events.some((e) => e.kind === "blocked" && e.tool === "write"));
		assert.ok(trace.events.some((e) => e.kind === "tool_result" && e.tool === "bash" && e.isError === false));
		assert.ok(trace.events.some((e) => e.kind === "say" && e.agent === "v1"));
		const dir = spec.rst!.dir;
		assert.match(readFileSync(join(dir, "ledger.jsonl"), "utf8"), /"name":"bash"/);
		assert.ok(existsSync(join(dir, "closed")), "rst_end accepted the sheet");
		assert.ok(agent.usage().inputTokens > 0 && agent.usage().costUsd > 0);
		await agent.close();
		assert.ok(existsSync(join(dir, "summary.json")));
	},
);

test("vibe agent: prices vibe's cached input tokens at the cache-hit rate", async () => {
	const { agent, fake } = await start();
	await agent.wake("x".repeat(1000));
	// The fake bills the prompt's length as input, half of it as cache hits.
	const sent = (lines(join(fake, "prompts.jsonl"))[0] as string[]).join("\n").length;
	assert.deepEqual(agent.usage(), {
		inputTokens: sent,
		outputTokens: 7,
		costUsd: estimateDeepSeekFlashUsd(sent, 7, sent >> 1),
	});
	await agent.close();
});

test("vibe agent: usage counts vibe's mid-turn usage_update, before the turn ends", async () => {
	const { agent, fake } = await start();
	const run = agent.wake("USAGE 50000 400 10000\nWAIT");
	while (!existsSync(join(fake, "started"))) await new Promise((r) => setTimeout(r, 5));
	assert.deepEqual(agent.usage(), {
		inputTokens: 50000,
		outputTokens: 400,
		costUsd: estimateDeepSeekFlashUsd(50000, 400, 10000),
	});
	writeFileSync(join(fake, "release"), "");
	await run;
	// The end-of-turn figure (the fake bills the prompt's length) is lower: the session totals stand.
	assert.equal(agent.usage().inputTokens, 50000);
	await agent.close();
});

test("vibe swarm: the budget cap ends the run mid-turn, not when the turn ends", async () => {
	const { agent, fake, trace } = await start();
	const mailbox = new Mailbox(["v1"], trace);
	const board = new Board(trace, {}, (n) => mailbox.unread(n));
	board.create({ id: "T", kind: "build", title: "t", spec: "s" });
	// ~$0.03 of shadow cost lands mid-turn; the turn itself would never end on its own.
	const out = await runSwarm({
		agents: [agent],
		mailbox,
		board,
		trace,
		briefs: { v1: "USAGE 100000 1000 0\nWAIT" },
		budgetUsd: 0.01,
		deadlineMs: 10_000,
		tickMs: 20,
		quietMs: 5000,
	});
	assert.equal(out.reason, "budget", JSON.stringify(out));
	assert.ok(existsSync(join(fake, "started")), "the turn was still open when the cap bound");
	await agent.close();
});

test("vibe agent: new mail is announced mid-turn in the next tool result, once per change", async () => {
	let unread = 0;
	const deliver: WorkerTool = {
		name: "deliver",
		description: "",
		parameters: {},
		execute: () => `n=${++unread}`,
	};
	const clear: WorkerTool = {
		name: "clear",
		description: "",
		parameters: {},
		execute: () => `n=${(unread = 0)}`,
	};
	const { fake, agent } = await start({
		swarmTools: [deliver, clear],
		unread: () => unread,
	});
	const call = (tool: string) => `CALL ${tool} {}`;
	await agent.wake(["ls", "deliver", "ls", "deliver", "clear", "deliver"].map(call).join("\n"));
	const texts = lines(join(fake, "results.jsonl")).map((r) => r.content[0].text as string);
	const notice = /\[harness\] Unread messages: (\d+) \(call read_messages\)/;
	assert.deepEqual(
		texts.map((t) => notice.exec(t)?.[1] ?? "-"),
		["-", "1", "-", "2", "-", "1"],
	);
	await agent.close();
});

test("vibe agent: the harness system prompt opens the session's first prompt (vibe-acp ignores config prompts)", async () => {
	const { fake, agent } = await start();
	await agent.wake("first");
	await agent.wake("second");
	const prompts = lines(join(fake, "prompts.jsonl")) as string[][];
	assert.equal(prompts.length, 2);
	assert.equal(prompts[0]!.length, 2);
	assert.match(prompts[0]![0]!, /^<harness-instructions>\nSYSTEM PROMPT\n<\/harness-instructions>/);
	assert.match(prompts[0]![0]!, /only the swarm_\* tools \(swarm_bash, swarm_read/);
	// Backend-neutral worker rules live in the shared PROTOCOL, not this vibe-only preamble.
	assert.doesNotMatch(prompts[0]![0]!, /run each one you cite once bare \(no cd, pipes or redirects\)/);
	assert.doesNotMatch(prompts[0]![0]!, /Your shell starts in your worktree\./);
	assert.equal(prompts[0]![1], "first");
	assert.deepEqual(prompts[1], ["second"]);
	await agent.close();
});

test("vibe agent: a turn that goes silent is cancelled, then rejected, and the agent is free again", async () => {
	const { fake, agent, trace } = await start({ idleMs: 150, graceMs: 100 });
	writeFileSync(join(fake, "hang"), "");
	const t0 = Date.now();
	await assert.rejects(agent.wake("anything"), /idle/);
	assert.ok(Date.now() - t0 < 2000, "watchdog fired");
	assert.equal(agent.isBusy(), false);
	assert.ok(trace.events.some((e) => e.kind === "idle_cancel" && e.agent === "v1"));
	agent.dispose();
});

test("vibe agent: a tool still running is activity, not idleness", async () => {
	const slow: WorkerTool = {
		name: "slow",
		description: "sleeps",
		parameters: { type: "object", properties: {} },
		execute: async () => {
			await new Promise((r) => setTimeout(r, 400));
			return "slept";
		},
	};
	const { agent, trace } = await start({
		idleMs: 150,
		graceMs: 100,
		swarmTools: [slow],
	});
	assert.equal(await agent.wake("CALL slow {}"), "ran");
	assert.ok(!trace.events.some((e) => e.kind === "idle_cancel"));
	agent.dispose();
});

test("vibe agent: stop() returns within the grace period even if vibe never answers the cancel", async () => {
	const { fake, agent } = await start({ idleMs: 60_000, graceMs: 100 });
	writeFileSync(join(fake, "hang"), "");
	const woke = agent.wake("anything").catch(() => {});
	while (!existsSync(join(fake, "started"))) await new Promise((r) => setTimeout(r, 5));
	const t0 = Date.now();
	await agent.stop();
	assert.ok(Date.now() - t0 < 1000, `stop took ${Date.now() - t0}ms`);
	agent.dispose();
	await woke;
});

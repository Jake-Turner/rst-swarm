import { Board } from "../core/board.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { createLiveAgent } from "../adapters/pi/live-agent.ts";
import { boardTools, mailTools } from "../adapters/pi/swarm-tools.ts";

const clone = "/home/esp/projects/harness/runs/ttech/clone";
const trace = new JsonlTrace(`runs/smoke-${Date.now()}/trace.jsonl`);
const mailbox = new Mailbox(["w1", "w2"], trace);
const board = new Board(trace, { answer: { verify: async (_t, r) => ({ ok: /\d+/.test(r.summary), detail: "summary must contain a number" }) } }, (n) => mailbox.unread(n));
board.create({ id: "T1", kind: "answer", title: "Count ADR files", spec: "Count the markdown files in docs/adr (use ls or find). Report the number in the summary.", eligible: ["w1"] });
const mk = (name: string, peer: string) =>
	createLiveAgent({
		name, cwd: clone, profile: "read", sandbox: { rw: [], ro: [clone], cwd: clone }, readRoots: [clone], writeRoots: [], trace,
		systemPrompt: `You are ${name}, a worker in a small team. Use the board/claim/report tools for tasks and message/read_messages to talk to ${peer}. Be brief.`,
		swarmTools: [...mailTools(name, mailbox, [peer]), ...boardTools(name, board)],
	});
const agents = [await mk("w1", "w2"), await mk("w2", "w1")];
const out = await runSwarm({
	agents, mailbox, board, trace, budgetUsd: 0.05, deadlineMs: 180_000,
	briefs: { w1: "Check the board, claim T1, do it, report it, then tell w2 the answer.", w2: "Wait for a message from w1, read it, and reply 'thanks'. Do nothing else." },
});
console.log(JSON.stringify({ ...out, trace: trace.path, task: board.get("T1")!.status }, null, 1));
for (const a of agents) a.dispose();

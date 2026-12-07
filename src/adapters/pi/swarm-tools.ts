/** pi ToolDefinitions bridging a worker to the core mailbox, board and candidates. */
import { Type } from "typebox";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Board } from "../../core/board.ts";
import type { Candidates } from "../../core/candidates.ts";
import type { Mailbox } from "../../core/mailbox.ts";

const ok = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
const guard = async (fn: () => Promise<string> | string) => {
	try {
		return ok(await fn());
	} catch (e) {
		return ok(`ERROR: ${(e as Error).message}`);
	}
};

export function mailTools(me: string, mailbox: Mailbox, peers: string[]): ToolDefinition[] {
	return [
		defineTool({
			name: "message",
			label: "Message",
			description: `Send a message to a teammate (${peers.join(", ")}) or "all". Keep it short and specific.`,
			parameters: Type.Object({ to: Type.String(), text: Type.String(), re: Type.Optional(Type.Number()) }),
			execute: async (_id, p) =>
				guard(
					() =>
						`sent ${mailbox
							.send(me, p.to, p.text, p.re)
							.map((m) => `#${m.id}`)
							.join(", ")}`,
				),
		}),
		defineTool({
			name: "read_messages",
			label: "Read messages",
			description: "Read up to 16 unread messages addressed to you.",
			parameters: Type.Object({}),
			execute: async () =>
				guard(() => {
					const ms = mailbox.read(me);
					return ms.length
						? ms.map((m) => `#${m.id} from ${m.from}${m.re ? ` (re #${m.re})` : ""}: ${m.text}`).join("\n")
						: "no unread messages";
				}),
		}),
	];
}

export function boardTools(me: string, board: Board): ToolDefinition[] {
	return [
		defineTool({
			name: "board",
			label: "Board",
			description: "List tasks on the shared board with status and owner.",
			parameters: Type.Object({}),
			execute: async () =>
				guard(
					() =>
						board
							.list()
							.map(
								(t) =>
									`${t.id} [${t.status}${t.owner ? ` by ${t.owner}` : ""}] ${t.title}${t.reports.at(-1)?.verdict ? ` — last verdict: ${t.reports.at(-1)!.verdict!.ok ? "ok" : t.reports.at(-1)!.verdict!.detail.slice(0, 300)}` : ""}`,
							)
							.join("\n") || "board is empty",
				),
		}),
		defineTool({
			name: "claim",
			label: "Claim task",
			description: "Claim an open task. Refused if you have unread messages. Returns the full task spec.",
			parameters: Type.Object({ task_id: Type.String() }),
			execute: async (_id, p) =>
				guard(() => {
					const t = board.claim(p.task_id, me);
					return `claimed ${t.id}\n\nSPEC:\n${t.spec}`;
				}),
		}),
		defineTool({
			name: "report",
			label: "Report",
			description:
				"Report a claimed task done or blocked. 'done' is checked by the harness (it runs the real checks); you will see the verdict. Evidence: what you ran and what you observed.",
			parameters: Type.Object({
				task_id: Type.String(),
				status: Type.Union([Type.Literal("done"), Type.Literal("blocked")]),
				summary: Type.String(),
				evidence: Type.String(),
			}),
			execute: async (_id, p) =>
				guard(async () => {
					const r = await board.report(p.task_id, me, {
						status: p.status,
						summary: p.summary,
						evidence: p.evidence,
					});
					return `verdict: ${r.verdict!.ok ? "VERIFIED" : "NOT VERIFIED"}\n${r.verdict!.detail}`;
				}),
		}),
	];
}

export function scoutTools(me: string, candidates: Candidates): ToolDefinition[] {
	return [
		defineTool({
			name: "propose",
			label: "Propose task",
			description: "Propose one candidate task for the build swarm.",
			parameters: Type.Object({
				title: Type.String(),
				sources: Type.Array(Type.String(), {
					description: "repo-relative paths of the ADRs/specs/plans/code this comes from",
				}),
				spec: Type.String({ description: "what to change and where, concretely (files, functions)" }),
				acceptance: Type.String({ description: "how a machine can check it: which unit tests to add or run" }),
				est_lines: Type.Number({ description: "estimated changed lines" }),
			}),
			execute: async (_id, p) =>
				guard(
					() =>
						`proposed ${candidates.propose({ by: me, title: p.title, sources: p.sources, spec: p.spec, acceptance: p.acceptance, estLines: p.est_lines }).id}`,
				),
		}),
		defineTool({
			name: "candidates",
			label: "Candidates",
			description: "List all proposed candidates with critiques so far.",
			parameters: Type.Object({}),
			execute: async () =>
				guard(
					() =>
						candidates
							.list()
							.map(
								(c) =>
									`${c.id} by ${c.by}: ${c.title} (~${c.estLines} lines) sources=${c.sources.join(",")}\n  spec: ${c.spec}\n  acceptance: ${c.acceptance}\n  critiques: ${c.critiques.map((k) => `${k.keep ? "KEEP" : "DROP"} ${k.score}/5 ${k.objections}`).join(" | ") || "none"}`,
							)
							.join("\n\n") || "none yet",
				),
		}),
		defineTool({
			name: "critique",
			label: "Critique",
			description: "Judge a candidate: keep or drop, score 1-5, objections.",
			parameters: Type.Object({
				id: Type.String(),
				keep: Type.Boolean(),
				score: Type.Number(),
				objections: Type.String(),
			}),
			execute: async (_id, p) =>
				guard(() => {
					candidates.critique(p.id, me, p.keep, p.score, p.objections);
					return `critiqued ${p.id}`;
				}),
		}),
	];
}

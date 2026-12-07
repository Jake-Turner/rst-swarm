/** Scout & Spec swarm: two read-only scouts propose tasks from ADRs/specs/plans; a critic ranks them. */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Board, type Verifier } from "../core/board.ts";
import { Candidates } from "../core/candidates.ts";
import { Mailbox } from "../core/mailbox.ts";
import { runSwarm } from "../core/swarm.ts";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { createLiveAgent } from "../adapters/pi/live-agent.ts";
import { boardTools, mailTools, scoutTools } from "../adapters/pi/swarm-tools.ts";
import { PROTOCOL, runDir, writeOutcome } from "./common.ts";

const clone = "/home/esp/projects/harness/runs/ttech/clone";
const dir = runDir("scout");
const trace = new JsonlTrace(join(dir, "trace.jsonl"));
const names = ["scout-a", "scout-b", "critic"];
const mailbox = new Mailbox(names, trace);
const candidates = new Candidates(trace);

const scoutVerifier: Verifier = {
	async verify(task) {
		const mine = candidates.list().filter((c) => c.by === task.owner);
		if (mine.length < 3)
			return { ok: false, detail: `only ${mine.length} candidates proposed by you; need at least 3` };
		const missing = mine.flatMap((c) =>
			c.sources.filter((s) => !existsSync(join(clone, s.split("#")[0].split(":")[0]))),
		);
		if (missing.length)
			return { ok: false, detail: `these source paths do not exist in the repo: ${missing.join(", ")}` };
		return { ok: true, detail: `${mine.length} candidates, all sources exist` };
	},
};
const criticVerifier: Verifier = {
	async verify() {
		const un = candidates.list().filter((c) => !c.critiques.some((k) => k.by === "critic"));
		return un.length
			? { ok: false, detail: `not yet critiqued: ${un.map((c) => c.id).join(", ")}` }
			: { ok: true, detail: "all candidates critiqued" };
	},
};
const board = new Board(trace, { scout: scoutVerifier, critique: criticVerifier }, (n) => mailbox.unread(n));

const CRITERIA = `A good candidate task:
- comes from a DECIDED source: an accepted ADR, an approved spec, or a plan with no open product question;
- is SMALL: under ~200 changed lines, one concern;
- is CHECKABLE OFFLINE by unit tests (vitest "unit" project) — no AWS, DynamoDB, network, browser/e2e, deploy, or secrets;
- does NOT touch work already in flight: avoid ADR 0086 and ADR 0087 (active branches), and anything a recent commit already did (check git log);
- names concrete files/functions to change and concrete tests to add.
Good kinds: a missing unit test for documented behaviour, a small validation/guard an ADR requires but the code lacks, a pure-function fix, a documented-but-unimplemented helper.
Bad kinds: new features needing design, refactors, UI polish, anything "TODO: decide".`;

board.create({
	id: "S1",
	kind: "scout",
	title: "Scout ADRs 0001-0043 (+ matching docs/specs, docs/plans)",
	eligible: ["scout-a"],
	spec: `Read docs/adr/README.md, then ADRs 0001-0043 and any docs/specs or docs/plans that implement them. Compare what they require with the code under src/ and tests under tests/. Propose 3-5 candidate tasks with the propose tool.\n\n${CRITERIA}`,
});
board.create({
	id: "S2",
	kind: "scout",
	title: "Scout ADRs 0044-0085 (+ docs/specs, docs/plans incl. 2026-12-03-groom-week questions)",
	eligible: ["scout-b"],
	spec: `Read ADRs 0044-0085 (skip 0086, 0087), docs/plans/2026-12-03-groom-week-2026-12-07-questions.md, and docs/specs. Compare with src/ and tests/. Propose 3-5 candidate tasks with the propose tool.\n\n${CRITERIA}`,
});
board.create({
	id: "K1",
	kind: "critique",
	title: "Critique and rank every candidate",
	eligible: ["critic"],
	after: ["S1", "S2"],
	spec: `For every candidate (candidates tool): verify its claims against the repo yourself (does the code really lack it? is the ADR really accepted? is it really unit-testable offline? is it in flight?). Then call critique with keep/drop, score 1-5 (5 = small, certain, valuable, testable), and concrete objections. Be sceptical: a plausible-sounding gap that the code already handles is a DROP.\n\n${CRITERIA}`,
});

const sys = (name: string, role: string) =>
	`You are ${name}, ${role}, working read-only in the TTech/waas repo (cwd is the repo root). Teammates: ${names.filter((n) => n !== name).join(", ")}.\n${PROTOCOL}`;
const mk = (name: string, role: string) =>
	createLiveAgent({
		name,
		cwd: clone,
		profile: "read",
		sandbox: { rw: [], ro: [clone], cwd: clone },
		readRoots: [clone],
		writeRoots: [],
		trace,
		systemPrompt: sys(name, role),
		swarmTools: [
			...mailTools(
				name,
				mailbox,
				names.filter((n) => n !== name),
			),
			...boardTools(name, board),
			...scoutTools(name, candidates),
		],
	});
const agents = [await mk("scout-a", "a scout"), await mk("scout-b", "a scout"), await mk("critic", "the critic")];
const outcome = await runSwarm({
	agents,
	mailbox,
	board,
	trace,
	budgetUsd: Number(process.env.BUDGET ?? 0.5),
	deadlineMs: 45 * 60_000,
	maxNudges: 4,
	briefs: {
		"scout-a": "Claim S1 and do it. Avoid duplicating scout-b (message them if you find something in their range).",
		"scout-b": "Claim S2 and do it. Avoid duplicating scout-a.",
		critic:
			"K1 unlocks when both scouts are verified. Meanwhile you may use the candidates tool and message a scout about a weak candidate early. If there is nothing yet, end your turn.",
	},
});
const ranked = candidates.ranked();
writeFileSync(join(dir, "shortlist.json"), JSON.stringify(ranked, null, 2));
writeFileSync(
	join(dir, "shortlist.md"),
	ranked
		.map(
			(c, i) =>
				`${i + 1}. **${c.id} ${c.title}** (~${c.estLines} lines, by ${c.by})\n   - sources: ${c.sources.join(", ")}\n   - critic: ${c.critiques.map((k) => `${k.keep ? "KEEP" : "DROP"} ${k.score}/5 — ${k.objections}`).join(" | ") || "none"}\n   - spec: ${c.spec}\n   - acceptance: ${c.acceptance}`,
		)
		.join("\n\n"),
);
writeOutcome(dir, outcome, {
	board: board.list().map((t) => ({ id: t.id, status: t.status, reports: t.reports.length })),
	candidates: ranked.length,
});
console.log(
	JSON.stringify({
		dir,
		reason: outcome.reason,
		costUsd: outcome.costUsd.toFixed(3),
		min: (outcome.durationMs / 60000).toFixed(1),
		candidates: ranked.length,
		board: board.list().map((t) => `${t.id}:${t.status}`),
	}),
);
for (const a of agents) a.dispose();
process.exit(0);

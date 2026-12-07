/**
 * Verifier for explore tasks run as RST tester sessions (H2b). A tester's report is only a
 * hypothesis (P3): the session folder must be closed by rst's own lint, the sheet must re-lint
 * clean here, and the cited bash commands must replay with the same success/failure status the
 * ledger recorded. Everything written for humans (replay.json) is written whatever the verdict.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Report, Task, Verifier } from "../../core/board.ts";
import { lintSheet } from "../../../vendor/rst/sheet.ts";
import { sandboxedShell, type GateShell } from "./gate.ts";

export type Replay = { command: string; originalError: boolean; replayOk: boolean; replayOutTail: string };

type LedgerBash = { command: string; error: boolean };

/** The bash calls the rst extension recorded in ledger.jsonl (harness truth, not the model's story). */
function ledgerBash(ledgerPath: string): LedgerBash[] {
	if (!existsSync(ledgerPath)) return [];
	const out: LedgerBash[] = [];
	for (const line of readFileSync(ledgerPath, "utf8").split("\n")) {
		if (!line.trim()) continue;
		let e: { kind?: string; name?: string; args?: unknown; error?: boolean };
		try {
			e = JSON.parse(line);
		} catch {
			continue;
		}
		if (e.kind !== "tool" || e.name !== "bash") continue;
		const command = (e.args as { command?: unknown } | undefined)?.command;
		if (typeof command !== "string") continue;
		out.push({ command, error: !!e.error });
	}
	return out;
}

const heading = /^\s{0,3}#{1,6}\s/;
// A rendered finding is "Problem: …" with the oracle within the following lines (rst_end layout).
function hasProblemWithOracle(sheet: string): boolean {
	const lines = sheet.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		if (!/^\s*(?:[-*]\s*)?(?:\*\*)?problem\b/i.test(lines[i])) continue;
		const block: string[] = [];
		for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
			if (heading.test(lines[j]) || /^\s*(?:[-*]\s*)?(?:\*\*)?problem\b/i.test(lines[j])) break;
			block.push(lines[j]);
		}
		if (block.some((l) => /\boracle\b/i.test(l))) return true;
	}
	return false;
}

const noProblems = /\bno (?:problems?|issues?|defects?|bugs?|findings?)\b|\bnothing (?:to report|found)\b/i;
const tail = (s: string, n = 12) => s.trim().split("\n").slice(-n).join("\n");

export function rstVerifier(opts: {
	worktreeOf: (task: Task) => string;
	rstDirOf: (task: Task) => string;
	shell?: GateShell;
	maxReplays?: number;
}): Verifier {
	const shell = opts.shell ?? sandboxedShell;
	const maxReplays = opts.maxReplays ?? 3;
	return {
		async verify(task: Task, report: Report) {
			const dir = opts.rstDirOf(task);
			if (!existsSync(join(dir, "closed"))) return { ok: false, detail: `no closed session in ${dir}: finish with rst_end until the sheet lint accepts it` };
			const sheetPath = join(dir, "sheet.md");
			if (!existsSync(sheetPath)) return { ok: false, detail: `no sheet.md in ${dir}: finish with rst_end` };
			const sheet = readFileSync(sheetPath, "utf8");
			// Do not trust `closed` alone: re-lint the sheet ourselves.
			const lint = lintSheet(sheet);
			if (!lint.ok) return { ok: false, detail: `sheet.md does not lint clean:\n${lint.problems.map((p) => `- ${p.rule}${p.line ? ` (line ${p.line})` : ""}: ${p.text}`).join("\n")}` };
			if (!hasProblemWithOracle(sheet) && !noProblems.test(sheet)) return { ok: false, detail: "the sheet records no 'Problem' with an 'Oracle' and does not say that no problems were found" };

			const cited = ledgerBash(join(dir, "ledger.jsonl")).filter((c) => {
				const cmd = c.command.trim();
				return cmd.length >= 8 && (sheet.includes(cmd) || report.summary.includes(cmd) || report.evidence.includes(cmd));
			});
			if (!cited.length) return { ok: false, detail: "no cited bash commands: quote the exact commands behind your findings in the report or the sheet (the harness replays them)" };

			const worktree = opts.worktreeOf(task);
			const replays: Replay[] = [];
			for (const c of cited.slice(0, maxReplays)) {
				const r = shell(worktree, c.command);
				replays.push({ command: c.command, originalError: c.error, replayOk: r.ok === !c.error, replayOutTail: tail(r.out) });
			}
			writeFileSync(join(dir, "replay.json"), JSON.stringify(replays, null, 2));
			const bad = replays.filter((r) => !r.replayOk);
			if (bad.length) return { ok: false, detail: `replayed command(s) did not reproduce the ledger's status:\n${bad.map((r) => `- ${r.command} (ledger ${r.originalError ? "failed" : "succeeded"}):\n${r.replayOutTail}`).join("\n")}` };
			return { ok: true, detail: `sheet lint clean; replayed ${replays.length} of ${cited.length} cited commands, statuses matched` };
		},
	};
}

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

export type Replay = {
	command: string;
	whole: boolean;
	originalError: boolean;
	replayOk: boolean;
	replayOutTail: string;
};

type LedgerBash = { command: string; error: boolean };

/**
 * Candidate citations from one ledger bash call: the whole trimmed command, each trimmed line, and
 * each part split on `&&` or `;`. Testers often write a probe and run it in one multi-line call,
 * then quote only the run line in the sheet.
 *
 * Navigation-only segments (`cd`, `pushd`, `popd`) are never candidates: replaying one proves
 * nothing and would take one of the few replay slots (H2d).
 */
export function commandSegments(command: string): string[] {
	const out: string[] = [];
	const navigation = /^(?:cd|pushd|popd)(?:\s|$)/;
	const add = (s: string) => {
		const t = s.trim();
		if (t.length >= 8 && !navigation.test(t) && !out.includes(t)) out.push(t);
	};
	add(command);
	for (const line of command.split(/\r?\n/)) {
		add(line);
		for (const part of line.split(/&&|;/)) add(part);
	}
	return out;
}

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
// A replay that did not run at all (126/127); the shell surfaces those as this output text.
const notFound = /command not found|No such file or directory/i;

export function rstVerifier(opts: {
	worktreeOf: (task: Task) => string;
	rstDirOf: (task: Task) => string;
	shell?: GateShell;
	maxReplays?: number;
}): Verifier {
	const shell = opts.shell ?? sandboxedShell;
	const maxReplays = opts.maxReplays ?? 3;
	return {
		// The verdict depends on the report, the sheet, and the worktree, which only bash/write/edit change.
		fingerprint(task: Task, report: Report) {
			const dir = opts.rstDirOf(task);
			const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
			const acts = read("ledger.jsonl").match(/"name":"(?:bash|write|edit)"/g)?.length ?? 0;
			return JSON.stringify([report.summary, report.evidence, read("sheet.md"), acts]);
		},
		async verify(task: Task, report: Report) {
			const dir = opts.rstDirOf(task);
			if (!existsSync(join(dir, "closed")))
				return {
					ok: false,
					retryable: true,
					detail: `no closed session in ${dir}: finish with rst_end until the sheet lint accepts it`,
				};
			const sheetPath = join(dir, "sheet.md");
			if (!existsSync(sheetPath))
				return { ok: false, retryable: true, detail: `no sheet.md in ${dir}: finish with rst_end` };
			const sheet = readFileSync(sheetPath, "utf8");
			// Do not trust `closed` alone: re-lint the sheet ourselves.
			const lint = lintSheet(sheet);
			if (!lint.ok)
				return {
					ok: false,
					retryable: true,
					detail: `sheet.md does not lint clean:\n${lint.problems.map((p) => `- ${p.rule}${p.line ? ` (line ${p.line})` : ""}: ${p.text}`).join("\n")}`,
				};
			if (!hasProblemWithOracle(sheet) && !noProblems.test(sheet))
				return {
					ok: false,
					retryable: true,
					detail: "the sheet records no 'Problem' with an 'Oracle' and does not say that no problems were found",
				};

			const texts = [sheet, report.summary, report.evidence];
			const cited: Array<{ command: string; whole: boolean; originalError: boolean }> = [];
			for (const entry of ledgerBash(join(dir, "ledger.jsonl"))) {
				const wholeCmd = entry.command.trim();
				for (const seg of commandSegments(entry.command)) {
					if (cited.some((c) => c.command === seg)) continue;
					if (!texts.some((t) => t.includes(seg))) continue;
					cited.push({ command: seg, whole: seg === wholeCmd, originalError: entry.error });
				}
			}
			if (!cited.length)
				return {
					ok: false,
					retryable: true,
					detail:
						"no cited bash commands: quote the exact commands behind your findings in the report or the sheet (the harness replays them). A cite must match a command you ran: if you ran it piped (`X 2>&1 | tail`) run X once bare, then cite X",
				};

			const worktree = opts.worktreeOf(task);
			const replays: Replay[] = [];
			for (const c of cited.slice(0, maxReplays)) {
				const r = shell(worktree, c.command);
				// Whole-command cites must reproduce the ledger's status. A cited segment only has to have
				// run: the ledger's flag covers the whole multi-line call, not the standalone line.
				const replayOk = c.whole ? r.ok === !c.originalError : r.ok || !notFound.test(r.out);
				replays.push({
					command: c.command,
					whole: c.whole,
					originalError: c.originalError,
					replayOk,
					replayOutTail: tail(r.out),
				});
			}
			writeFileSync(join(dir, "replay.json"), JSON.stringify(replays, null, 2));
			const bad = replays.filter((r) => !r.replayOk);
			if (bad.length)
				return {
					ok: false,
					detail: `replayed command(s) did not exit the way they did when you ran them (fix the command or the cite, then report again):\n${bad.map((r) => `- ${r.command} (${r.whole ? `your run ${r.originalError ? "failed" : "exited 0"}, the replay ${r.originalError ? "exited 0" : "failed"}` : "cited segment did not run"}):\n${r.replayOutTail}`).join("\n")}`,
				};
			return {
				ok: true,
				detail: `sheet lint clean; replayed ${replays.length} of ${cited.length} cited commands, statuses matched`,
			};
		},
	};
}

/**
 * Verifier for explore tasks run as RST tester sessions (H2b). A tester's report is only a
 * hypothesis (P3): the session folder must be closed by rst's own lint, the sheet must re-lint
 * clean here, and the cited bash commands must replay with the same success/failure status the
 * ledger recorded. Everything written for humans (replay.json) is written whatever the verdict.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Report, Task, Verifier } from "../../core/board.ts";
import { sheetProblemDetail } from "../../core/lint-detail.ts";
import { lintSheet, RULES } from "../../../vendor/rst/sheet.ts";
import { sandboxedShell, type GateShell } from "./gate.ts";

export type Replay = {
	command: string;
	whole: boolean;
	originalError: boolean;
	replayOk: boolean;
	/** A cited segment of a call that failed passes on replay: disclosed, not refused. */
	redToGreen: boolean;
	/** Which rule graded this replay: the exact exit status, or the browser rule below. */
	rule: "exact" | "browser";
	/** How many times the command ran: more than one only for a browser command. */
	replays: number;
	/** The ledger call the cite is part of, when the cite is not the whole call. */
	wholeCommand?: string;
	/**
	 * What was replayed: the cite itself, the ledger call it came from (a lone fragment is not
	 * valid shell, so the call is the smallest runnable thing), or nothing when no shell can run it.
	 */
	replayed: "segment" | "call" | "none";
	replayOutTail: string;
};

type LedgerBash = { command: string; error: boolean };

/** The line the harness's rst_end wrapper adds to `closed`: the hash of the sheet rst_end accepted. */
export const pinLine = (sheet: string) => `sheet-sha256 ${createHash("sha256").update(sheet).digest("hex")}`;

/** Why the closed session's sheet cannot be trusted as the one rst_end accepted, if it cannot. */
export function sheetPinProblem(dir: string): string | undefined {
	const closed = existsSync(join(dir, "closed")) ? readFileSync(join(dir, "closed"), "utf8") : "";
	const pin = closed.match(/^sheet-sha256 [0-9a-f]{64}$/m)?.[0];
	if (!pin) return `no sheet pin in ${dir}/closed: finish with rst_end`;
	const sheet = existsSync(join(dir, "sheet.md")) ? readFileSync(join(dir, "sheet.md"), "utf8") : "";
	if (pinLine(sheet) !== pin)
		return "sheet changed since rst_end: call rst_end again so the sheet you report is the one accepted";
}

/** The text of every finding's Example (up to its Oracle line, the next finding or heading). */
function exampleTexts(sheet: string): string[] {
	const end = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:oracle|problem)\b|^\s{0,3}#{1,6}\s/i;
	const lines = sheet.split(/\r?\n/);
	const out: string[] = [];
	lines.forEach((l, i) => {
		if (!/^\s*(?:[-*]\s*)?(?:\*\*)?example\b/i.test(l)) return;
		const block = [l];
		for (let j = i + 1; j < lines.length && !end.test(lines[j]); j++) block.push(lines[j]);
		out.push(block.join("\n"));
	});
	return out;
}

/** The body of the sheet's "Not covered" section(s), blank lines dropped. */
const notCoveredBody = (sheet: string) =>
	[...sheet.matchAll(/^\s{0,3}#{1,6}\s*not covered[^\n]*\n([\s\S]*?)(?=^\s{0,3}#{1,6}\s|$(?![\s\S]))/gim)]
		.map((m) => m[1])
		.join("")
		.trim();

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
	// A heredoc's body is data, not commands, and its opener alone would truncate the file it
	// writes: neither is a segment, so a cite from inside one matches only the whole call
	// (2026-12-16: a cited 'return {' from a probe written with cat <<'PROBEEOF' replayed alone).
	let delimiter: string | undefined;
	let dashed = false;
	for (const line of command.split(/\r?\n/)) {
		if (delimiter !== undefined) {
			if ((dashed ? line.replace(/^\t+/, "") : line) === delimiter) delimiter = undefined;
			continue;
		}
		const opener = line.match(/<<(-?)\s*(['"]?)([A-Za-z_][\w]*)\2/);
		if (opener) {
			dashed = opener[1] === "-";
			delimiter = opener[3];
			continue;
		}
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
/**
 * Browser runs through serve-dist or agent-browser are not deterministic enough for exact-exit
 * replay: start-up, timing and port reuse make the same command exit 0 once and not the next time.
 * Detected on the whole command, not the segment: a cite is often just its serve-dist line.
 */
const browserRun = /(?:^|[\s'"`/;&|(])(?:serve-dist|agent-browser)(?:\s|$)/m;
/**
 * A shell syntax error in a replay's output ("bash: -c: line 1: syntax error near ..."). The
 * command never ran, so this is not the tester's command failing: it is the cites being pieces
 * of a shell construct, which replaying in isolation cannot check.
 */
const syntaxError = /\bsyntax error\b|unexpected end of file from|unexpected EOF while looking for matching/;
/**
 * A ledger call that runs its commands inside a wrapper (`serve-dist dist -- sh -c '…'`, or any
 * `… -- sh -c`): a segment of it depends on what the wrapper sets up (the server, $BASE_URL), so it
 * replays as the whole call, never alone (2026-12-16: a cited `agent-browser open "$BASE_URL/…"`
 * replayed bare hit ERR_INTERNET_DISCONNECTED).
 */
const wrappedCall = /^\s*serve-dist\b|\s--\s+(?:ba)?sh\s+-c\s/;
/** Extra runs a browser command gets before the verdict. */
export const browserExtraReplays = 2;

/** Every quoted span of `t`: in backticks, in double quotes, or the shell's `'>...'` form. */
function* quoteStarts(t: string): Generator<{ from: number; close: string }> {
	const opens: Array<[string, string]> = [
		["\`", "\`"],
		['"', '"'],
		["'>", "'"],
	];
	for (const [open, close] of opens) {
		for (let at = t.indexOf(open); at >= 0; at = t.indexOf(open, at + 1)) {
			yield { from: at + open.length, close };
		}
	}
}

/**
 * The text a tester quoted beside a cite, when a browser command's output still holds it: the
 * evidence survives even when the replay's exit status does not.
 */
function segmentKept(cited: string, runOut: string, texts: string[]): string | undefined {
	for (const t of texts) {
		for (const at of quoteStarts(t)) {
			const stop = t.indexOf(at.close, at.from);
			if (stop < 0) continue;
			const text = t.slice(at.from, stop).trim();
			// Too short to be evidence, the cite itself, or the verifier's own reason for refusing.
			if (text.length < 8 || text === cited || text.startsWith(cited.slice(0, 8))) continue;
			if (text.startsWith("cited segment:") || text.startsWith("your run ")) continue;
			if (runOut.includes(text)) return text;
		}
	}
	return undefined;
}

/**
 * A command only a shell parser can throw out (a lone `do …`, `) ;;` of a case branch). Replaying
 * it proves nothing about the tester's run, and bash answers with a syntax error, so it is not a
 * refusal reason either.
 */
function shellFragment(command: string): boolean {
	const words = command.trim().split(/\s+/);
	return /^(?:do|done|then|else|elif|fi|esac|case|for|while|until|if|in)$/.test(words[0]) || /^\)/.test(words[0]);
}

export function rstVerifier(opts: {
	worktreeOf: (task: Task) => string;
	rstDirOf: (task: Task) => string;
	shell?: GateShell;
	/**
	 * The shell for one task's cites, when it depends on the task (an explore replays every cite in its
	 * tester's own sandbox spec, cs26b). Wins over `shell`.
	 */
	replayShell?: (task: Task) => GateShell;
	/**
	 * Runs `command` without executing it (`bash -n`) where the replay shell runs it: kill the
	 * cited fragment and run its whole ledger call instead. A replay shell that cannot check
	 * syntax leaves this out, and the check is left to the replay's own output.
	 */
	syntaxCheck?: GateShell;
	maxReplays?: number;
}): Verifier {
	const shellFor = (task: Task) => opts.replayShell?.(task) ?? opts.shell ?? sandboxedShell;
	const maxReplays = opts.maxReplays ?? 3;
	/**
	 * Whether a shell can parse `command`. A replay shell that cannot check syntax on its own
	 * (no `bash -n`) leaves the check to the replay's output, and a construct keyword is never
	 * a command: its whole call is what has to run.
	 */
	const parses = (shell: GateShell, cwd: string, command: string) =>
		shellFragment(command) ? false : (opts.syntaxCheck?.(cwd, command).ok ?? true);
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
			const shell = shellFor(task);
			if (!existsSync(join(dir, "closed")))
				return {
					ok: false,
					retryable: true,
					detail: `no closed session in ${dir}: finish with rst_end until the sheet lint accepts it`,
				};
			const sheetPath = join(dir, "sheet.md");
			if (!existsSync(sheetPath))
				return {
					ok: false,
					retryable: true,
					detail: `no sheet.md in ${dir}: finish with rst_end`,
				};
			const unpinned = sheetPinProblem(dir);
			if (unpinned) return { ok: false, retryable: true, detail: unpinned };
			const sheet = readFileSync(sheetPath, "utf8");
			// Do not trust `closed` alone: re-lint the sheet ourselves.
			const lint = lintSheet(sheet);
			if (!lint.ok)
				return {
					ok: false,
					retryable: true,
					// Name the matched word and the rule's reason: a rewritten guess costs an attempt each time.
					detail: `sheet.md does not lint clean:\n${sheetProblemDetail(lint.problems, RULES, sheet)}`,
				};
			const problems = hasProblemWithOracle(sheet);
			if (!problems && !noProblems.test(sheet))
				return {
					ok: false,
					retryable: true,
					detail: "the sheet records no 'Problem' with an 'Oracle' and does not say that no problems were found",
				};

			const texts = [sheet, report.summary, report.evidence];
			const cited: Array<{
				command: string;
				whole: boolean;
				originalError: boolean;
				/** The trimmed ledger call this cite was cut from. */
				call: string;
			}> = [];
			for (const entry of ledgerBash(join(dir, "ledger.jsonl"))) {
				const wholeCmd = entry.command.trim();
				for (const seg of commandSegments(entry.command)) {
					if (cited.some((c) => c.command === seg)) continue;
					if (!texts.some((t) => t.includes(seg))) continue;
					cited.push({
						command: seg,
						whole: seg === wholeCmd,
						originalError: entry.error,
						call: wholeCmd,
					});
				}
			}
			if (!cited.length)
				return {
					ok: false,
					retryable: true,
					detail:
						"no cited bash commands: quote the exact commands behind your findings in the report or the sheet (the harness replays them). A cite must match a command you ran: if you ran it piped (`X 2>&1 | tail`) run X once bare, then cite X",
				};

			// A finding is backed only if the command that shows it is quoted in its Example; those cites
			// replay first, so the evidence behind the findings is what the replay slots spend on.
			const examples = exampleTexts(sheet);
			const inExample = (c: { command: string }) => examples.some((e) => e.includes(c.command));
			if (problems && !cited.some(inExample))
				return {
					ok: false,
					retryable: true,
					detail:
						"no finding's Example quotes a command you ran: put the exact command that shows the problem (run bare) in the finding's Example, then rst_end again",
				};
			if (!problems && !notCoveredBody(sheet))
				return {
					ok: false,
					retryable: true,
					detail: "a sheet that reports no problems must say what was not tested: fill its ## Not covered section",
				};
			const ordered = [...cited.filter(inExample), ...cited.filter((c) => !inExample(c))];
			const worktree = opts.worktreeOf(task);
			const replays: Replay[] = [];
			// Cites whose text is a piece of shell, not a command: disclosed, never refused.
			const fragments: string[] = [];
			// Cites replayed as the whole ledger call they were cut from: disclosed with the cite.
			const fellBack: string[] = [];
			let considered = 0;
			for (const c of ordered) {
				if (considered === maxReplays) break;
				// The cite as it will actually run: itself, or the whole ledger call it was cut from.
				let target = c;
				// A call a fragment already replayed is spent.
				if (c.whole && replays.some((r) => r.replayed === "call" && r.command === c.command)) continue;
				// A cite the shell cannot parse alone replays as the ledger call it was cut from: that
				// is the smallest thing a shell can run, and its recorded status is what must reproduce.
				if (
					!c.whole &&
					((wrappedCall.test(c.call) && !wrappedCall.test(c.command)) || !parses(shell, worktree, c.command))
				) {
					// The call may also be cited: it is one replay slot, not two.
					if (
						ordered.slice(0, considered).some((seen) => seen.command === c.call) ||
						replays.some((r) => r.command === c.call)
					) {
						fragments.push(`${c.command} (fragment of a shell construct)`);
						continue;
					}
					target = { ...c, command: c.call, whole: true };
					fellBack.push(`${c.command} (replayed ${c.call})`);
				}
				considered++;
				// Whole-command cites must reproduce the ledger's status. A cited segment must have run and
				// may fail only if the whole ledger call failed (its flag covers the call, not the line).
				const grade = (r: { ok: boolean; out: string }) => {
					const ran = r.ok || !notFound.test(r.out);
					return target.whole ? r.ok === !target.originalError : ran && (r.ok || target.originalError);
				};
				const browser = browserRun.test(target.command);
				const runs: Array<{ ok: boolean; out: string }> = [];
				let matched: { ok: boolean; out: string } | undefined;
				for (let i = 0; i < (browser ? 1 + browserExtraReplays : 1); i++) {
					const run = shell(worktree, target.command);
					runs.push(run);
					// A browser command reproduces on the same exit status, or with the text the tester
					// quoted beside the cite still in its output.
					if (grade(run) || (browser && segmentKept(target.command, run.out, texts))) matched = run;
					if (matched || !browser) break;
				}
				const run = matched ?? runs[runs.length - 1];
				// A shell that never parsed the command says nothing about the tester's run, and the
				// verifier choosing the text to replay must not turn its own choice into an attempt.
				const unparsed = !matched && syntaxError.test(run.out);
				if (unparsed) {
					fragments.push(
						target === c ? `${c.command} (fragment of a shell construct)` : `${c.command} (whole call)`,
					);
					continue;
				}
				replays.push({
					command: target.command,
					whole: target.whole,
					originalError: target.originalError,
					replayOk: matched !== undefined,
					redToGreen: !target.whole && target.originalError && run.ok,
					rule: browser ? "browser" : "exact",
					replays: runs.length,
					...(target === c ? {} : { wholeCommand: c.command }),
					replayed: target === c ? "segment" : "call",
					replayOutTail: tail(run.out),
				});
			}
			// Nothing a shell can run is not a result: the cites are quoted but prove nothing yet.
			if (!replays.length && fragments.length)
				return {
					ok: false,
					retryable: true,
					detail: `nothing could be replayed: a cited fragment is not valid shell alone and no shell can check it: ${fragments.join("; ")}: quote the smallest command that runs, or run it once bare and cite that`,
				};
			const skipped = ordered.slice(considered).map((c) => c.command);
			const disclosed = [
				fragments.length ? `\nnot replayable: ${fragments.join("; ")}` : "",
				fellBack.length ? `\nfragment not valid shell alone; replayed its whole call: ${fellBack.join("; ")}` : "",
				skipped.length ? `\nnot replayed (${skipped.length}): ${skipped.join("; ")}` : "",
			].join("");
			writeFileSync(join(dir, "replay.json"), JSON.stringify(replays, null, 2));
			// The rule and the run count travel with the verdict, so a pass under the looser browser
			// rule is visible rather than inferred from "statuses matched".
			const how = replays
				.filter((r) => r.rule === "browser")
				.map(
					(r) =>
						`\n- ${r.command}: browser replay x${r.replays}${r.replays > 1 ? " (retried until the exit matched or the output kept the cited segment)" : ""}`,
				)
				.join("");
			const why = (r: Replay) =>
				r.whole
					? `your run ${r.originalError ? "failed" : "exited 0"}, the replay ${r.originalError ? "exited 0" : "failed"}`
					: notFound.test(r.replayOutTail)
						? "cited segment did not run"
						: "cited segment: your run exited 0, the replay failed";
			const bad = replays.filter((r) => !r.replayOk);
			if (bad.length)
				return {
					ok: false,
					detail: `replayed command(s) did not exit the way they did when you ran them (fix the command or the cite, then report again):\n${bad
						.map(
							(r) =>
								`- ${r.command} (${why(r)}${r.rule === "browser" ? `, retried x${r.replays} and the output never kept the cited segment` : ""}):\n${r.replayOutTail}`,
						)
						.join("\n")}${disclosed}`,
				};
			const turned = replays
				.filter((r) => r.redToGreen)
				.map((r) => `\n- ${r.command}: failed when you ran it, passes now`)
				.join("");
			return {
				ok: true,
				detail: `sheet lint clean; replayed ${replays.length} of ${replays.length + skipped.length + fragments.length} cited commands, statuses matched${turned}${how}${disclosed}`,
			};
		},
	};
}

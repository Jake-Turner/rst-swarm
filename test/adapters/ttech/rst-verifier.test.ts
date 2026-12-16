import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Report, Task } from "../../../src/core/board.ts";
import type { GateShell } from "../../../src/adapters/ttech/gate.ts";
import { commandSegments, pinLine, rstVerifier } from "../../../src/adapters/ttech/rst-verifier.ts";
import { verifierContract } from "../../core/verifier.contract.ts";

const GOOD_SHEET = [
	"## Charter",
	"Probe the avg CLI with odd inputs.",
	"",
	"## Testing story",
	"Product status: unconfirmed; I ran the CLI on several inputs.",
	"",
	"### How good the testing was",
	"Shallow; a few shell runs on a small surface.",
	"",
	"## Findings recorded (rst_finding)",
	"",
	"- Problem: avg of no numbers prints NaN",
	"  Example: `node calc.mjs avg`",
	"  Oracle: user expectation (a teacher expects a message, not NaN)",
	"  Found at 3m into the session",
	"",
	"## Not covered",
	"- negative numbers",
].join("\n");

/** GOOD_SHEET whose finding's Example quotes `cmd` (the command that shows the problem). */
const sheetCiting = (cmd: string) => GOOD_SHEET.replace("`node calc.mjs avg`", `\`${cmd}\``);

/** One rst session folder; ledger bash events as { command, error }. */
function session(
	opts: { sheet?: string; closed?: boolean; ledger?: Array<{ command: string; error?: boolean }> } = {},
) {
	const root = mkdtempSync(join(tmpdir(), "rstverify-"));
	const rstDir = join(root, "rst", "tester-1");
	const worktree = join(root, "wt");
	mkdirSync(rstDir, { recursive: true });
	mkdirSync(worktree, { recursive: true });
	const sheet = opts.sheet ?? GOOD_SHEET;
	writeFileSync(join(rstDir, "sheet.md"), sheet);
	// What the harness's rst_end wrapper writes: the close time and the accepted sheet's hash.
	if (opts.closed !== false) writeFileSync(join(rstDir, "closed"), `2026-01-01T00:00:00.000Z\n${pinLine(sheet)}\n`);
	const events = [
		{ kind: "start", at: 1 },
		...(opts.ledger ?? [{ command: "node calc.mjs avg", error: false }]).map((c, i) => ({
			kind: "tool",
			at: 10 + i,
			id: `t${i}`,
			name: "bash",
			args: { command: c.command },
			mode: "T",
			error: !!c.error,
		})),
	];
	writeFileSync(join(rstDir, "ledger.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
	const task = {
		id: "X1",
		kind: "explore",
		title: "Explore",
		spec: "s",
		eligible: ["tester-1"],
		meta: { spec: "s1" },
	} as unknown as Task;
	return { root, rstDir, worktree, task };
}

const report = (summary = "avg of empty input returns NaN", evidence = "sheet.md"): Report => ({
	by: "tester-1",
	status: "done",
	summary,
	evidence,
	at: 0,
});

/** A fake shell mapping each command to a scripted result; records what ran, in order. */
function fakeShell(results: Record<string, { ok: boolean; out: string }> = {}) {
	const commands: string[] = [];
	const shell: GateShell = (_cwd, command) => {
		commands.push(command);
		return results[command] ?? { ok: true, out: "" };
	};
	return { commands, shell };
}

/** A fake shell whose nth run of each command returns the nth scripted result (the last one repeats). */
function scriptedShell(perRun: Record<string, Array<{ ok: boolean; out: string }>>) {
	const commands: string[] = [];
	const shell: GateShell = (_cwd, command) => {
		const n = commands.filter((c) => c === command).length;
		commands.push(command);
		const runs = perRun[command] ?? [{ ok: true, out: "" }];
		return runs[Math.min(n, runs.length - 1)];
	};
	return { commands, shell };
}

function verifier(s: ReturnType<typeof session>, shell: GateShell, maxReplays?: number) {
	return rstVerifier({
		worktreeOf: () => s.worktree,
		rstDirOf: () => s.rstDir,
		shell,
		...(maxReplays ? { maxReplays } : {}),
	});
}

test("rst verifier: refuses a session without `closed` and runs nothing", async () => {
	const s = session({ closed: false });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /rst_end/);
	assert.equal(v.retryable, true, "a precondition uses no attempt");
	assert.deepEqual(commands, []);
});

test("rst verifier: re-lints sheet.md itself; a certainty word is refused even though `closed` exists", async () => {
	const sheet = GOOD_SHEET.replace("Product status: unconfirmed", "Product status: the CLI works");
	// only the documented symptom differs: link it to the sheet
	const s = session({ sheet });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report("avg of empty input returns NaN", "see sheet.md"));
	assert.equal(v.ok, false);
	assert.match(v.detail, /certainty-word/);
	assert.deepEqual(commands, []);
});

test("cs16 rst verifier: a lint rejection names the matched word and the rule's reason, and ends with the exemption", async () => {
	// A severity word, a certainty word and a clock time on one line: three rewrites a tester cannot aim
	// without the words named.
	const sheet = GOOD_SHEET.replace(
		"Product status: unconfirmed; I ran the CLI on several inputs.",
		"Product status: the empty-input average works. Design note P2. Found at 14:03.",
	);
	const s = session({ sheet });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.equal(v.retryable, true);
	assert.match(
		v.detail,
		/^- severity-word \(line 5\): matched "P2" — tester assigns severity\/priority; the client decides\. Line: /m,
	);
	assert.match(
		v.detail,
		/^- certainty-word \(line 5\): matched "works" — certainty words; state what was observed and the oracle\. Line: /m,
	);
	assert.match(
		v.detail,
		/^- clock-time \(line 5\): matched "14:03" — the harness owns time; the model writes no clock times\. Line: /m,
	);
	assert.ok(
		v.detail.endsWith("Quote product UI text in backticks or double quotes to exempt it; rewrite your own words."),
		v.detail,
	);
	assert.deepEqual(commands, [], "a lint rejection replays nothing");
});

test("cs16 rst verifier: quoting the product's UI text still passes the lint", async () => {
	const sheet = GOOD_SHEET.replace(
		"Product status: unconfirmed; I ran the CLI on several inputs.",
		"Product status: unconfirmed; the UI label reads " +
			String.fromCharCode(34) +
			"100%" +
			String.fromCharCode(34) +
			" and shows " +
			String.fromCharCode(96) +
			"P0" +
			String.fromCharCode(96) +
			".",
	);
	const s = session({ sheet });
	const { shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
});

test("rst verifier: refuses when no ledger command is cited", async () => {
	const s = session({
		ledger: [{ command: "node calc.mjs sum 1 2", error: false }],
	});
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /cite/i);
	assert.equal(v.retryable, true);
	assert.deepEqual(commands, []);
});

test("rst verifier: refuses when a replayed command's status differs from the ledger, and records it", async () => {
	const s = session();
	const { commands, shell } = fakeShell({
		"node calc.mjs avg": { ok: false, out: "Error: boom" },
	});
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /did not exit the way they did when you ran them/);
	assert.match(v.detail, /your run exited 0, the replay failed/);
	assert.equal(v.retryable, undefined, "a real replay mismatch is an attempt");
	assert.deepEqual(commands, ["node calc.mjs avg"]);
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { command: string; originalError: boolean; replayOk: boolean }) => [
			r.command,
			r.originalError,
			r.replayOk,
		]),
		[["node calc.mjs avg", false, false]],
	);
	assert.equal(replay[0].whole, true, "a single-line cite is the whole ledger command");
	assert.match(replay[0].replayOutTail, /boom/);
});

test("rst verifier: a multi-line probe+run command cited by its run line is replayed and accepted", async () => {
	const command = [
		"cat > tests/probes/avg.ts <<'EOF'",
		"import { avg } from '../../src/calc.ts';",
		"console.log(avg([]));",
		"EOF",
		"npx tsx tests/probes/avg.ts",
	].join("\n");
	const sheet = sheetCiting("npx tsx tests/probes/avg.ts");
	const s = session({ sheet, ledger: [{ command, error: false }] });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, ["npx tsx tests/probes/avg.ts"], "only the cited segment is replayed");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { command: string; whole: boolean; replayOk: boolean }) => [r.command, r.whole, r.replayOk]),
		[["npx tsx tests/probes/avg.ts", false, true]],
	);
});

test("rst verifier: a cited segment that did not run (command not found) is refused", async () => {
	const command = `printf 'x' > tests/probes/x.ts\nnpx tsx tests/probes/x.ts`;
	const s = session({
		sheet: sheetCiting("npx tsx tests/probes/x.ts"),
		ledger: [{ command, error: false }],
	});
	const { commands, shell } = fakeShell({
		"npx tsx tests/probes/x.ts": {
			ok: false,
			out: "sh: 1: npx: command not found",
		},
	});
	const v = await verifier(s, shell).verify(
		s.task,
		report("avg of empty input returns NaN", "ran npx tsx tests/probes/x.ts"),
	);
	assert.equal(v.ok, false);
	assert.match(v.detail, /did not exit the way they did when you ran them/);
	assert.match(v.detail, /command not found/);
	assert.deepEqual(commands, ["npx tsx tests/probes/x.ts"]);
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.equal(replay[0].replayOk, false);
	assert.equal(replay[0].whole, false);
});

test("rst verifier: a multi-line ledger command cited in full keeps the ledger status comparison", async () => {
	const command = `node calc.mjs avg\nnode calc.mjs sum 1 2`;
	const s = session({ ledger: [{ command, error: true }] });
	const { commands, shell } = fakeShell({
		[command.trim()]: { ok: true, out: "ok" },
	});
	const v = await verifier(s, shell).verify(s.task, report("boom", `ran\n${command}`));
	assert.equal(v.ok, false, "the whole command succeeded while the ledger recorded a failure");
	assert.match(v.detail, /did not exit the way they did when you ran them/);
	assert.ok(commands.includes(command.trim()), "the whole command is replayed");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	const whole = replay.find((r: { whole: boolean }) => r.whole);
	assert.equal(whole.replayOk, false);
});

test("rst verifier: all cited commands match; each runs once, at most maxReplays, and replay.json is written", async () => {
	const cmds = [
		"node calc.mjs avg",
		"node calc.mjs avg 1",
		"node calc.mjs sum 1 2",
		"node calc.mjs sum 1",
		"node -e 'process.exit(3)'",
	];
	const sheet = `${GOOD_SHEET}\n\n## Commands\n${cmds.map((c) => `- \`${c}\``).join("\n")}\n`;
	const s = session({ sheet, ledger: cmds.map((command) => ({ command })) });
	const { commands, shell } = fakeShell({
		"node -e 'process.exit(3)'": { ok: false, out: "" },
	});
	const v = await verifier(s, shell, 3).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.match(v.detail, /replayed 3 of 5/);
	assert.deepEqual(commands, cmds.slice(0, 3));
	assert.deepEqual(commands, [...new Set(commands)], "no command ran twice");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.equal(replay.length, 3);
	assert.ok(replay.every((r: { replayOk: boolean }) => r.replayOk));
});

test("rst verifier: accepts a sheet that states no problems were found, if a cited command replays", async () => {
	const sheet = GOOD_SHEET.replace(
		/- Problem: avg of no numbers prints NaN\n  Example: `node calc.mjs avg`\n  Oracle: user expectation \(a teacher expects a message, not NaN\)\n  Found at 3m into the session/,
		"I found no problems in the inputs I tried. Ran: `node calc.mjs avg`.",
	);
	const s = session({ sheet });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report("no problems found", "see sheet.md"));
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, ["node calc.mjs avg"]);
});

test("rst verifier: a navigation-only segment (`cd`) is not a citation and does not take a replay slot", async () => {
	const dir = "/home/esp/projects/harness/wt-tester-1";
	const command = `cd ${dir} && npx tsx tests/probes/a.ts`;
	const sheet = `${sheetCiting("npx tsx tests/probes/a.ts")}\n\n## Commands\n- \`cd ${dir}\`\n`;
	const s = session({ sheet, ledger: [{ command, error: false }] });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report("avg of empty input returns NaN", "see sheet.md"));
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, ["npx tsx tests/probes/a.ts"], "only the probe line is replayed");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { command: string }) => r.command),
		["npx tsx tests/probes/a.ts"],
	);
});

test("rst verifier: navigation-only commands yield no candidates at all", async () => {
	const dir = "/home/esp/projects/harness/wt-tester-1";
	const s = session({
		ledger: [{ command: `cd ${dir}` }, { command: `pushd ${dir}` }, { command: `popd ${dir}` }],
	});
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(
		s.task,
		report("avg of empty input returns NaN", `ran \`cd ${dir}\`, \`pushd ${dir}\`, \`popd ${dir}\``),
	);
	assert.equal(v.ok, false);
	assert.match(v.detail, /cite/i);
	assert.deepEqual(commands, []);
	assert.deepEqual(commandSegments(`cd ${dir}`), []);
	assert.deepEqual(commandSegments(`pushd ${dir}`), []);
});

test("rst verifier: the fingerprint changes with the report, the sheet or a new bash/write/edit call, not with a report call", () => {
	const s = session();
	const v = verifier(s, fakeShell().shell);
	const fp = () => v.fingerprint!(s.task, report());
	const first = fp();
	assert.equal(fp(), first);
	assert.notEqual(v.fingerprint!(s.task, report("other summary")), first);
	const append = (e: object) =>
		writeFileSync(join(s.rstDir, "ledger.jsonl"), `${JSON.stringify(e)}\n`, {
			flag: "a",
		});
	append({
		kind: "tool",
		at: 50,
		id: "r1",
		name: "report",
		args: {},
		mode: "T",
		error: false,
	});
	assert.equal(fp(), first, "re-sending the report is not a change");
	append({
		kind: "tool",
		at: 60,
		id: "b9",
		name: "bash",
		args: { command: "git checkout probe.ts" },
		mode: "T",
	});
	const afterBash = fp();
	assert.notEqual(afterBash, first, "running a command is a change");
	writeFileSync(join(s.rstDir, "sheet.md"), `${GOOD_SHEET}\n- more`);
	assert.notEqual(fp(), afterBash);
});

verifierContract("rstVerifier", () => {
	const s = session();
	return {
		verifier: verifier(s, fakeShell().shell),
		task: s.task,
		report: report(),
		// A session rst_end has not closed yet: the verifier refuses before it checks anything.
		unmetPrecondition: () => rmSync(join(s.rstDir, "closed"), { force: true }),
		change: () =>
			writeFileSync(join(s.rstDir, "sheet.md"), `${GOOD_SHEET}\n\n## Commands\n- \`node calc.mjs avg\`\n`),
	};
});

test("E1.1 rst verifier: a sheet rewritten after rst_end is refused (retryable) and nothing is replayed", async () => {
	const s = session();
	writeFileSync(join(s.rstDir, "sheet.md"), `${GOOD_SHEET}\n- one more thing`);
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /sheet changed since rst_end/);
	assert.equal(v.retryable, true);
	assert.deepEqual(commands, []);
});

test("E1.1 rst verifier: a `closed` without the harness's sheet pin is refused (retryable)", async () => {
	const s = session();
	writeFileSync(join(s.rstDir, "closed"), "2026-01-01T00:00:00.000Z\n");
	const v = await verifier(s, fakeShell().shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /rst_end/);
	assert.equal(v.retryable, true);
});

test("E1.2 rst verifier: a cite in a finding's Example is replayed first; the verdict names the cites not replayed", async () => {
	const cmds = ["node a.mjs one", "node a.mjs two", "node a.mjs three", "node calc.mjs avg", "node a.mjs five"];
	const sheet = `${GOOD_SHEET}\n\n## Commands\n${cmds.map((c) => `- \`${c}\``).join("\n")}\n`;
	const s = session({ sheet, ledger: cmds.map((command) => ({ command })) });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell, 3).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, ["node calc.mjs avg", "node a.mjs one", "node a.mjs two"], "the finding's example first");
	assert.match(v.detail, /not replayed \(2\): node a\.mjs three; node a\.mjs five/);

	const { shell: failing } = fakeShell({
		"node a.mjs one": { ok: false, out: "AssertionError" },
	});
	const refused = await verifier(s, failing, 3).verify(s.task, report());
	assert.equal(refused.ok, false);
	assert.match(refused.detail, /not replayed \(2\)/, "a refusal discloses the skipped cites too");
});

test("E1.3 rst verifier: a cited segment that fails on replay (not not-found) is refused when the whole command passed", async () => {
	const command = `printf 'x' > tests/probes/x.ts\nnpx tsx tests/probes/x.ts`;
	const s = session({
		sheet: sheetCiting("npx tsx tests/probes/x.ts"),
		ledger: [{ command, error: false }],
	});
	const { shell } = fakeShell({
		"npx tsx tests/probes/x.ts": {
			ok: false,
			out: "AssertionError: expected 1",
		},
	});
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /AssertionError/);
	assert.match(v.detail, /your run exited 0, the replay failed/);
});

test("E1.3 rst verifier: a failing segment of a failed whole command is accepted; red→green is disclosed", async () => {
	const command = `printf 'x' > tests/probes/x.ts\nnpx tsx tests/probes/x.ts`;
	const s = session({
		sheet: sheetCiting("npx tsx tests/probes/x.ts"),
		ledger: [{ command, error: true }],
	});
	const red = fakeShell({
		"npx tsx tests/probes/x.ts": { ok: false, out: "AssertionError" },
	});
	const stillRed = await verifier(s, red.shell).verify(s.task, report());
	assert.equal(stillRed.ok, true, stillRed.detail);

	const green = await verifier(s, fakeShell().shell).verify(s.task, report());
	assert.equal(green.ok, true, green.detail);
	assert.match(green.detail, /npx tsx tests\/probes\/x\.ts: failed when you ran it, passes now/);
});

test("E1.4 rst verifier: a finding whose Example cites no command, plus an unrelated passing command, is refused", async () => {
	const vague = GOOD_SHEET.replace("`node calc.mjs avg`", "the average looks off");
	const sheet = `${vague}\n\n## Commands\n- \`node calc.mjs sum 1 2\`\n`;
	const s = session({ sheet, ledger: [{ command: "node calc.mjs sum 1 2" }] });
	const { commands, shell } = fakeShell();
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /Example/);
	assert.equal(v.retryable, true, "nothing was replayed yet");
	assert.deepEqual(commands, []);
});

test("E1.4 rst verifier: a 'no problems found' sheet needs a non-empty Not covered section", async () => {
	const sheet = GOOD_SHEET.replace(
		/- Problem: avg of no numbers prints NaN\n {2}Example: `node calc.mjs avg`\n {2}Oracle: [^\n]*\n {2}Found at 3m into the session/,
		"I found no problems in the inputs I tried. Ran: `node calc.mjs avg`.",
	).replace("## Not covered\n- negative numbers", "## Not covered\n");
	const s = session({ sheet });
	const v = await verifier(s, fakeShell().shell).verify(s.task, report("no problems found", "see sheet.md"));
	assert.equal(v.ok, false);
	assert.match(v.detail, /Not covered/);
	assert.equal(v.retryable, true);
});

/**
 * The command the 2026-12-15 mission explores cited, and the segment the verifier replays: the
 * serve-dist line, quoted by the tester in its Example. The whole command wraps agent-browser.
 */
const BROWSER_CITE = "serve-dist docs/reports/probe-out -- sh -c 'agent-browser set viewport 390 844";
const BROWSER_CMD = `${BROWSER_CITE} && agent-browser open \$BASE_URL/01-report.html && agent-browser get url'`;

test("cs11 rst verifier: a browser command that exits differently once then matches is reproduced", async () => {
	const s = session({
		sheet: sheetCiting(BROWSER_CITE),
		ledger: [{ command: BROWSER_CMD, error: false }],
	});
	const { commands, shell } = scriptedShell({
		[BROWSER_CITE]: [
			{ ok: false, out: "serve-dist: no such directory: dist" },
			{ ok: true, out: "http://127.0.0.1:4321/01-report.html" },
		],
	});
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, [BROWSER_CITE, BROWSER_CITE], "the cited segment is retried once");
	assert.match(v.detail, /statuses matched/);
	assert.match(v.detail, /browser replay x2/, "the verdict names the rule and the runs");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { rule: string; replays: number; replayOk: boolean }) => [r.rule, r.replays, r.replayOk]),
		[["browser", 2, true]],
	);
	assert.match(replay[0].replayOutTail, /01-report\.html/, "the tail is the run that matched");
});

test("cs11 rst verifier: a browser command whose output keeps the cited segment, but exits differently, is reproduced", async () => {
	// The example quotes the page the tap landed on: text the tester cited beside the command.
	const quoted =
		"the page ended on " + String.fromCharCode(34) + "chrome-error://chromewebdata/" + String.fromCharCode(34);
	const sheet = sheetCiting(BROWSER_CITE).replace(
		"  Found at 3m into the session",
		"  Found at 3m into the session; " + quoted,
	);
	const s = session({ sheet, ledger: [{ command: BROWSER_CMD, error: false }] });
	// A sheet edited after it was composed needs closing again, or the pin refuses it first.
	writeFileSync(join(s.rstDir, "closed"), `2026-01-01T00:00:00.000Z\n${pinLine(sheet)}\n`);

	const losing = { ok: false, out: "serve-dist: root not there" };
	// Exits differently on every replay, but the page the tester quoted is still served.
	const noisy = { ok: false, out: "chrome-error://chromewebdata/ after tap" };
	const { commands, shell } = scriptedShell({ [BROWSER_CITE]: [losing, noisy, noisy] });
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, [BROWSER_CITE, BROWSER_CITE], "retried once: the second run kept the quoted text");
	assert.match(v.detail, /browser replay x2/);
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.equal(replay[0].replayOk, true);
	assert.equal(replay[0].replays, 2);
	assert.match(replay[0].replayOutTail, /chromewebdata/, "the run that kept the segment is the one recorded");
});

test("cs11 rst verifier: a non-browser command with a different exit is still rejected, and is not retried", async () => {
	const s = session();
	const { commands, shell } = fakeShell({ "node calc.mjs avg": { ok: false, out: "Error: boom" } });
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /did not exit the way they did when you ran them/);
	assert.deepEqual(commands, ["node calc.mjs avg"], "the exact rule runs once");
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { rule: string; replays: number; replayOk: boolean }) => [r.rule, r.replays, r.replayOk]),
		[["exact", 1, false]],
	);
});

test("cs11 rst verifier: a browser command whose output loses the cited segment on every replay is rejected", async () => {
	const s = session({
		sheet: sheetCiting(BROWSER_CITE),
		ledger: [{ command: BROWSER_CMD, error: false }],
	});
	const lost = { ok: false, out: "serve-dist: no such directory: docs/reports/probe-out" };
	const { commands, shell } = scriptedShell({ [BROWSER_CITE]: [lost] });
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false);
	assert.match(v.detail, /did not exit the way they did when you ran them/);
	assert.match(v.detail, /retried x3 and the output never kept the cited segment/);
	assert.equal(v.retryable, undefined, "a real replay mismatch is an attempt");
	assert.deepEqual(commands, [BROWSER_CITE, BROWSER_CITE, BROWSER_CITE]);
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map((r: { rule: string; replays: number; replayOk: boolean }) => [r.rule, r.replays, r.replayOk]),
		[["browser", 3, false]],
	);
});

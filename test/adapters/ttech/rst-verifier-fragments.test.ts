import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import type { GateShell, SyntaxCheck } from "../../../src/adapters/ttech/gate.ts";
import { sandboxedSyntaxCheck, sandboxedSyntaxCheckFor } from "../../../src/adapters/ttech/gate.ts";
import { commandSegments, pinLine, rstVerifier } from "../../../src/adapters/ttech/rst-verifier.ts";
import type { Report, Task } from "../../../src/core/board.ts";
import { needsBwrap } from "../sandbox/capability.ts";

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
	"- Problem: the listing prints one empty row per file",
	"  Example: `__CMD__`",
	"  Oracle: user expectation (a listing of three files has three rows)",
	"  Found at 3m into the session",
	"",
	"## Not covered",
	"- negative numbers",
].join("\n");

const sheetCiting = (cmd: string) => GOOD_SHEET.replace("__CMD__", cmd);

/** One rst session folder; ledger bash events as { command, error }. */
function session(opts: { sheet?: string; ledger?: Array<{ command: string; error?: boolean }> }) {
	const root = mkdtempSync(join(tmpdir(), "rstverify-cs20-"));
	const rstDir = join(root, "rst", "tester-1");
	const worktree = join(root, "wt");
	mkdirSync(rstDir, { recursive: true });
	mkdirSync(worktree, { recursive: true });
	const sheet = opts.sheet ?? GOOD_SHEET;
	writeFileSync(join(rstDir, "sheet.md"), sheet);
	writeFileSync(join(rstDir, "closed"), `2026-01-01T00:00:00.000Z\n${pinLine(sheet)}\n`);
	const events = (opts.ledger ?? []).map((c, i) => ({
		kind: "tool",
		at: 10 + i,
		id: `t${i}`,
		name: "bash",
		args: { command: c.command },
		mode: "T",
		error: !!c.error,
	}));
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

const report = (): Report => ({ by: "tester-1", status: "done", summary: "listing rows", evidence: "sheet.md", at: 0 });

/** A fake replay shell mapping each command to a scripted result; records what ran, in order. */
function fakeShell(results: Record<string, { ok: boolean; out: string }> = {}) {
	const commands: string[] = [];
	const shell: GateShell = (_cwd, command) => {
		commands.push(command);
		return results[command] ?? { ok: true, out: "" };
	};
	return { commands, shell };
}

/** The real parser, with no process and no sandbox: what the adapter's port must agree with. */
const realParser: SyntaxCheck = (_cwd, command) => {
	try {
		execFileSync("bash", ["-n", "-c", command], { stdio: ["ignore", "ignore", "pipe"] });
		return { ok: true, out: "parses" };
	} catch {
		return { ok: false, out: "does-not-parse" };
	}
};

function verifier(s: ReturnType<typeof session>, shell: GateShell, syntaxCheck?: SyntaxCheck) {
	return rstVerifier({
		worktreeOf: () => s.worktree,
		rstDirOf: () => s.rstDir,
		shell,
		...(syntaxCheck ? { syntaxCheck } : {}),
	});
}

const FOR_LOOP = ["for p in a.ts b.ts; do", '  echo "== $p"', "done"].join("\n");
// The line the tester quoted from the loop: the segment commandSegments yields for it.
const FOR_CITE = "for p in a.ts b.ts; do";

test("cs20 shell port contract: the fake and the real bash agree on what parses", () => {
	// The shell keywords a cite lands on, then the body line a token test would call a fragment.
	const fragments = ['do echo "== $p"', "done", "then echo ok", "esac", ") ;;", 'echo "== $p"'];
	const whole = ["node calc.mjs avg", 'echo "== $p"', FOR_LOOP, "if true; then echo ok; fi", "printf '%s\\n' a b"];
	// bash -n refuses only the construct keywords; the loop's body line parses (and would run $p empty).
	for (const command of fragments.slice(0, 5))
		assert.equal(realParser("", command).ok, false, `bash parsed the fragment ${command}`);
	for (const command of [...fragments.slice(5), ...whole])
		assert.equal(realParser("", command).ok, true, `bash refused ${command}`);
	assert.deepEqual(fakeShell().shell("", "done"), { ok: true, out: "" }, "the fake replay shell runs anything");
});

test(
	"cs20 shell port: the sandboxed syntax check parses a whole command and refuses a lone fragment, running nothing",
	{ skip: needsBwrap },
	() => {
		const root = mkdtempSync(join(tmpdir(), "cs20-syntax-"));
		const wt = join(root, "wt");
		mkdirSync(wt, { recursive: true });
		const check = sandboxedSyntaxCheckFor(root);
		// The verifier reads only `ok`: the real adapter must agree with the real parser on it, not
		// only print the right word (2026-12-16: it printed does-not-parse with ok true, so every
		// fragment counted as parsing and was replayed alone).
		const unclosedBrowserCite = `serve-dist dist -- sh -c 'agent-browser open "$BASE_URL/onboard?plan=dental"`;
		for (const command of [FOR_LOOP, FOR_CITE, unclosedBrowserCite, "echo hi > ran.txt"])
			assert.equal(check(wt, command).ok, realParser("", command).ok, `adapter and parser disagree on ${command}`);
		assert.equal(check(wt, unclosedBrowserCite).ok, false);
		// -n must not execute: the redirect never happens.
		const r = check(wt, "echo hi > ran.txt");
		assert.match(r.out, /parses/);
		assert.equal(existsSync(join(wt, "ran.txt")), false);
		const ls = fakeShell();
		assert.deepEqual(ls.commands, []);
	},
);

test("cs20 rst verifier: a cited `do …` line replays as its whole ledger call, and the detail names the fallback", async () => {
	const s = session({ sheet: sheetCiting(FOR_CITE), ledger: [{ command: FOR_LOOP, error: false }] });
	const { commands, shell } = fakeShell({ [FOR_LOOP]: { ok: true, out: "== a.ts\n== b.ts" } });
	const v = await verifier(s, shell, realParser).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.deepEqual(commands, [FOR_LOOP], "the fragment is never replayed alone");
	assert.match(
		v.detail,
		/fragment not valid shell alone; replayed its whole call: for p in a\.ts b\.ts; do \(replayed for p in a\.ts b\.ts; do/,
	);
	const replay = JSON.parse(readFileSync(join(s.rstDir, "replay.json"), "utf8"));
	assert.deepEqual(
		replay.map(
			(r: { command: string; whole: boolean; replayed: string; wholeCommand: string; replayOk: boolean }) => [
				r.command,
				r.whole,
				r.replayed,
				r.wholeCommand,
				r.replayOk,
			],
		),
		[[FOR_LOOP, true, "call", FOR_CITE, true]],
	);
});

test("cs20 rst verifier: a whole-call fallback still has to reproduce the ledger's status", async () => {
	const s = session({ sheet: sheetCiting(FOR_CITE), ledger: [{ command: FOR_LOOP, error: true }] });
	const { commands, shell } = fakeShell({ [FOR_LOOP]: { ok: true, out: "== a.ts" } });
	const v = await verifier(s, shell, realParser).verify(s.task, report());
	assert.equal(v.ok, false, "the call failed in the ledger and exits 0 on replay");
	assert.match(v.detail, /your run failed, the replay exited 0/);
	assert.match(v.detail, /fragment not valid shell alone; replayed its whole call/);
	assert.deepEqual(commands, [FOR_LOOP]);
});

/** A case statement with a branch: its opener and its `;;` line are both segments, neither parses alone. */
const CASE_CMD = ['case "$1" in', "  a) echo aaa;;", "esac"].join("\n");
const CASE_CITE = 'case "$1" in';

test("cs20 rst verifier: a replay that only printed a bash syntax error does not refuse the debrief", async () => {
	const s = session({ sheet: sheetCiting(CASE_CITE), ledger: [{ command: CASE_CMD, error: false }] });
	// No parser: the check is left to the replay's own output, as a replay shell without bash -n would.
	// Without a parser the fragment falls back to its whole call, so script the call's answer.
	const { commands, shell } = fakeShell({
		[CASE_CMD]: { ok: false, out: "bash: -c: line 1: syntax error near unexpected token `in'" },
	});
	const v = await verifier(s, shell).verify(s.task, report());
	// No parser: the cite falls back to its whole call, the replay still does not parse, and the
	// debrief is neither refused for it nor credited with it.
	assert.equal(v.ok, false, "the call never ran, so nothing was proved");
	assert.equal(v.retryable, true, "an unparsed cite spends no attempt");
	assert.match(v.detail, /not valid shell alone/);
	assert.doesNotMatch(v.detail, /did not exit the way they did when you ran them/);
	assert.deepEqual(commands, [CASE_CMD], "the whole call is replayed once, never retried as a failure");
});

test("cs20 rst verifier: a cited construct keyword falls back to its whole call, not to a line the tester did not cite", async () => {
	const cite = "  a) echo aaa;;";
	const s = session({ sheet: sheetCiting(cite), ledger: [{ command: CASE_CMD, error: false }] });
	const { commands, shell } = fakeShell({ [CASE_CMD]: { ok: true, out: "aaa" } });
	const v = await verifier(s, shell, realParser).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.match(
		v.detail,
		/fragment not valid shell alone; replayed its whole call: a\) echo aaa;; \(replayed case "\$1" in/,
	);
	assert.deepEqual(commands, [CASE_CMD], "the branch line alone is never replayed");
});

test("cs20 rst verifier: when nothing a shell can run was cited, the refusal is retryable and says so", async () => {
	// Two segments of one case statement, both unparseable alone, and a shell that can only say so.
	const cite = "  a) echo aaa;;";
	const s = session({ sheet: sheetCiting(cite), ledger: [{ command: CASE_CMD, error: false }] });
	const commands: string[] = [];
	const shell: GateShell = (_cwd, command) => {
		commands.push(command);
		return { ok: false, out: `bash: -c: line 1: syntax error near unexpected token: ${command}` };
	};
	const v = await verifier(s, shell).verify(s.task, report());
	assert.equal(v.ok, false, "nothing proved anything, so nothing is accepted");
	assert.equal(v.retryable, true, "the verifier could not check anything: no attempt spent");
	assert.match(v.detail, /not valid shell alone/);
	// The branch line and its `;;`-split prefix are both segments; each is disclosed, none is graded.
	assert.deepEqual(commands, [cite.trim(), "a) echo aaa"]);
});

test("rst verifier: a valid-shell cite cut from a serve-dist wrapper replays as its whole call, never bare", async () => {
	const call = ["serve-dist dist -- sh -c '", 'agent-browser open "$BASE_URL/onboard"', "agent-browser read'"].join(
		"\n",
	);
	const cite = `agent-browser open "$BASE_URL/onboard"`;
	const s = session({ sheet: sheetCiting(cite), ledger: [{ command: call, error: false }] });
	const { commands, shell } = fakeShell({
		[call]: { ok: true, out: "onboard page" },
		[cite]: { ok: false, out: "✗ Navigation failed: net::ERR_INTERNET_DISCONNECTED" },
	});
	const v = await verifier(s, shell, realParser).verify(s.task, report());
	assert.equal(v.ok, true, v.detail);
	assert.ok(!commands.includes(cite), "the segment is never replayed outside its wrapper");
	assert.ok(commands.includes(call));
});

const HEREDOC_CALL = [
	"cat > tests/probes/p.probe.test.ts <<'PROBEEOF'",
	"function fakeNotifier() {",
	"  return {",
	"    send() {},",
	"  };",
	"}",
	"PROBEEOF",
	"npx vitest run tests/probes/p.probe.test.ts",
].join("\n");

test("rst verifier: a heredoc's body and opener are not segments: only lines outside it are", () => {
	const segs = commandSegments(HEREDOC_CALL);
	assert.ok(!segs.includes("return {"), "a body line is data, not a command");
	assert.ok(
		!segs.some((s) => s !== HEREDOC_CALL && s.startsWith("cat > tests/probes")),
		"the opener alone would truncate the file",
	);
	assert.ok(segs.includes("npx vitest run tests/probes/p.probe.test.ts"), "a line after the delimiter still is");
	assert.ok(segs.includes(HEREDOC_CALL), "the whole call still is");
	const dashed = ["cat <<-EOF", "\treturn {", "\tEOF", "echo after-the-heredoc"].join("\n");
	assert.deepEqual(commandSegments(dashed).slice(1), ["echo after-the-heredoc"]);
});

test("rst verifier: a cite from inside a heredoc body is never replayed alone", async () => {
	const cite = "return {";
	const s = session({ sheet: sheetCiting(cite), ledger: [{ command: HEREDOC_CALL, error: false }] });
	const { commands, shell } = fakeShell({ [cite]: { ok: false, out: "bash: return: {: numeric argument required" } });
	const v = await verifier(s, shell, realParser).verify(s.task, report());
	assert.ok(!commands.includes(cite), `the body line is never replayed alone (${v.detail})`);
	assert.doesNotMatch(v.detail ?? "", /numeric argument required/);
});

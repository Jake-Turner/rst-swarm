/**
 * RST tester extension for SDK hosts. vendor/rst is the user's pi extension (pinned in RST_PIN);
 * here it is loaded as an inline extension factory with explicit options instead of CLI flags.
 * Host lifecycle: bindSessionExtensions() after createAgentSession, closeSession() before dispose
 * (both below); without them the ledger never opens and summary.json is never written.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { checkFinding, type FindingCheck, type LineLint } from "../../core/findings.ts";
import { pinLine } from "../ttech/rst-verifier.ts";
import { createRstTester as vendorRstTester } from "../../../vendor/rst/index.ts";
import { maskQuotes, RULES } from "../../../vendor/rst/sheet.ts";

/** The sheet-lint rule a text's lines would trip once rendered into the sheet, if any. */
export function sheetLineProblem(text: string): string | undefined {
	for (const line of text.split(/\r?\n/))
		for (const r of RULES) if (r.kind === "line" && r.re.test(maskQuotes(line))) return `${r.id} (${r.why})`;
}

// rst_issue / rst_not_covered text is append-only and rst_end lints it into the sheet, so a tripping word
// locked the sheet for good (self-test run 11-12-16). Refuse it at record time, as rst_finding does.
const GUARDED = new Set(["rst_issue", "rst_not_covered"]);
type Tool = {
	name: string;
	description?: string;
	parameters?: { properties?: Record<string, unknown> } & Record<string, unknown>;
	execute: (id: string, p: { text?: unknown; check_only?: unknown }, ...rest: unknown[]) => unknown;
};

/** The line lint vendor/rst's rst_finding applies to each raw field before it records. */
export const vendorFindingLint: LineLint = (text) => {
	for (const r of RULES) if (r.kind === "line" && r.re?.test(text)) return `${r.id} (${r.why})`;
	return undefined;
};

/**
 * The verdict a record tool would give, with nothing recorded: the only way to test wording. Without
 * it, a tester who wants to know whether text passes has to record it, and every probe that passes
 * becomes a real finding (run 2026-12-14T20-31-58: 33 probe findings shown as ship-blockers).
 */
const CHECKS: Record<string, (p: Record<string, unknown>) => FindingCheck> = {
	rst_finding: (p) => checkFinding(p, vendorFindingLint),
	rst_issue: (p) => lintText(p.text),
	rst_not_covered: (p) => lintText(p.text),
};
function lintText(text: unknown): FindingCheck {
	if (String(text ?? "").trim() === "") return { ok: false, reason: "text must not be empty" };
	const why = sheetLineProblem(String(text));
	return why ? { ok: false, reason: `text trips ${why}` } : { ok: true };
}

const CHECK_ONLY_DOC =
	"Set check_only to true to test the wording: the harness answers whether it would be recorded and records nothing. Without it, every call that passes is recorded for good.";

function withCheckOnly(t: Tool): Tool {
	const check = CHECKS[t.name];
	if (!check) return t;
	return {
		...t,
		description: `${t.description ?? ""} ${CHECK_ONLY_DOC}`.trim(),
		parameters: {
			...t.parameters,
			properties: {
				...t.parameters?.properties,
				check_only: { type: "boolean", description: "Only check; record nothing." },
			},
		},
		execute: async (id, p, ...rest) => {
			const { check_only, ...args } = (p ?? {}) as Record<string, unknown>;
			if (check_only !== true) return t.execute(id, args, ...rest);
			const verdict = check(args);
			const text = verdict.ok
				? "check only: this would be recorded. Nothing was recorded."
				: `check only: this would be rejected: ${verdict.reason}. Nothing was recorded.`;
			return { content: [{ type: "text", text }], details: {} };
		},
	};
}

export function createRstTester(opts: Parameters<typeof vendorRstTester>[0] = {}): (pi: ExtensionAPI) => void {
	const make = vendorRstTester(opts);
	const guard = (t: Tool): Tool => ({
		...t,
		execute: async (id, p, ...rest) => {
			const why = sheetLineProblem(String(p?.text ?? ""));
			if (!why) return t.execute(id, p, ...rest);
			const text = `rejected: text trips ${why}; rst_end would render it into the sheet and refuse to close. Reword (or quote the term in backticks) and record again`;
			return { content: [{ type: "text", text }], details: {} };
		},
	});
	// vendor/rst ends a clean close with "You may stop now", but a swarm task is open until the tester
	// reports it: on 2026-12-16 a finished site-journey sheet was lost to the deadline unreported.
	// rst_end writes `closed` only when the sheet lints clean; pin that sheet so the verifier can refuse
	// one rewritten afterwards (e.g. by a later rst_end the lint rejected).
	const pin = (t: Tool): Tool => ({
		...t,
		execute: async (id, p, ...rest) => {
			const closed = opts.dir && join(opts.dir, "closed");
			const before = closed && existsSync(closed) ? readFileSync(closed, "utf8") : undefined;
			const out = await t.execute(id, p, ...rest);
			if (closed && existsSync(closed) && readFileSync(closed, "utf8") !== before) {
				const sheet = readFileSync(join(opts.dir as string, "sheet.md"), "utf8");
				appendFileSync(closed, `\n${pinLine(sheet)}\n`);
				const details = (out as { details?: unknown } | undefined)?.details ?? {};
				return { content: [{ type: "text", text: AFTER_CLOSE }], details };
			}
			return out;
		},
	});
	const wrap = (t: Tool) => withCheckOnly(GUARDED.has(t.name) ? guard(t) : t.name === "rst_end" ? pin(t) : t);
	return (pi) =>
		make(
			new Proxy(pi, {
				get(target, key) {
					if (key === "registerTool") return (t: Tool) => target.registerTool(wrap(t) as never);
					const v = Reflect.get(target, key);
					return typeof v === "function" ? v.bind(target) : v;
				},
			}),
		);
}

/** What rst_end says once the sheet closed clean: the task is still open until the tester reports it. */
export const AFTER_CLOSE =
	"session closed; sheet.md rendered. You are not done: call report with status done on your claimed task now. The harness verifier judges the sheet and replays its cited commands.";

/** The eight tools the rst extension registers; a tester's allowlist needs all of them. */
export const RST_TOOLS = [
	"rst_mode",
	"rst_note",
	"rst_finding",
	"rst_issue",
	"rst_not_covered",
	"rst_end",
	"rst_route",
	"rst_tool_propose",
] as const;

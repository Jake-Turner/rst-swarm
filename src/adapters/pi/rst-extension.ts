/**
 * RST tester extension for SDK hosts. vendor/rst is the user's pi extension (pinned in RST_PIN);
 * here it is loaded as an inline extension factory with explicit options instead of CLI flags.
 * Host lifecycle: bindSessionExtensions() after createAgentSession, closeSession() before dispose
 * (both below); without them the ledger never opens and summary.json is never written.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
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
	execute: (id: string, p: { text?: unknown }, ...rest: unknown[]) => unknown;
};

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
			}
			return out;
		},
	});
	const wrap = (t: Tool) => (GUARDED.has(t.name) ? guard(t) : t.name === "rst_end" ? pin(t) : t);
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

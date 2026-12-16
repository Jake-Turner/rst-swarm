/**
 * Why a sheet-lint problem was raised, with the token that raised it, so a tester can fix the
 * sheet instead of guessing which word tripped a rule. vendor/rst's lintSheet keeps only the
 * trimmed line; this replays the matching line rule over the same quote-masked text it linted.
 */
/** A lint rule as far as this module needs it: its id, its reason, and its regex when it has one. */
export type SheetLintRule = { id: string; why: string; re?: RegExp };
/** A lint problem: the rule, the line (1-based; 0 for a whole-sheet rule) and the line's text. */
export type SheetProblem = { rule: string; line: number; text: string };

/** What a rejection ends with: the one sentence that turns a red sheet green. */
export const LINT_EXEMPTION =
	"Quote product UI text in backticks or double quotes to exempt it; rewrite your own words.";

/**
 * Blank out quoted spans (backticks, straight and curly double quotes), as vendor/rst's maskQuotes
 * does before it lints: the product's own UI text is not the tester's to rewrite.
 */
export function maskQuoted(s: string): string {
	return s.replace(/`[^`]*`|"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, (m) => " ".repeat(m.length));
}

/**
 * One detail block per problem: a line rule names the token that matched and the rule's reason,
 * a whole-sheet rule keeps its text. Ends with LINT_EXEMPTION.
 */
export function sheetProblemDetail(problems: SheetProblem[], rules: SheetLintRule[], sheet: string): string {
	const lines = sheet.split(/\r?\n/);
	const blocks = problems.map((p) => {
		const where = `- ${p.rule}${p.line ? ` (line ${p.line})` : ""}`;
		// Only a rule with a regex has a word to name; a whole-sheet problem's text is all there is.
		const rule = p.line ? rules.find((r) => r.id === p.rule && r.re) : undefined;
		// The lint masks the line, not the problem's trimmed copy: an odd quote count differs between them.
		const token = rule?.re ? maskQuoted(lines[p.line - 1] ?? p.text).match(rule.re)?.[0] : undefined;
		if (!rule || !token) return `${where}: ${p.text}`;
		return `${where}: matched "${token}" — ${rule.why}. Line: ${p.text}`;
	});
	return [...blocks, LINT_EXEMPTION].join("\n");
}

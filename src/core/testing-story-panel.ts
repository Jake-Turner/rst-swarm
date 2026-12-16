/**
 * The Testing Story panel's rows (plan: portfolio control surface, cs15): the three stories RST asks
 * per canonical area, joined for display.
 *
 * The panel answers the same questions as testing_story (core/testing-story.ts), which joins the
 * Vault's notes, the coverage and the ranked moves. One model, two renderings: this module only
 * projects that report into rows the page can lay out, so the agentic text and the visual panel can
 * never disagree about an area. It reads and reports; it upgrades no evidence, so an area with no
 * note reads as "nothing was looked at", never as clean.
 *
 * Pure. No fs, process or DOM code: the report, its text and the evidence lines come in.
 */
import type { AreaTestingStory, TestingStoryReport } from "./testing-story.ts";

/** One grade's share of an area's risks, counted rather than listed. */
export interface TestingStoryGradeCount {
	evidence: string;
	count: number;
}

/** One grade as the panel tags it: the count, the word and the shape, never colour alone. */
export interface TestingStoryGradeTag extends TestingStoryGradeCount {
	label: string;
	shape: string;
}

/** One area's top ranked move, with the block a reader must lift first. */
export interface TestingStoryTopMove {
	kind: string;
	title: string;
	score: number;
	blockedBy?: string;
}

/** One canonical area as the panel shows it. */
export interface TestingStoryPanelRow {
	areaId: string;
	title: string;
	depth: string;
	/** The report's own rows, so a reader can check a count against the model behind it. */
	product: AreaTestingStory["product"];
	know: AreaTestingStory["know"];
	/** Risk counts by evidence grade, proven first: the order testing_story groups them in. */
	grades: TestingStoryGradeCount[];
	/** The same grades as tags: the word and the shape that carry the grade. */
	gradeTags: TestingStoryGradeTag[];
	openRisks: number;
	staleCount: number;
	refutedCount: number;
	/** The status line, as renderTestingStory prints it. */
	statusLine: string;
	/** What no note covered, spelled out rather than summarised away. */
	notLookedAtLine: string;
	/** How good the testing was: the depth, its claim, the coverage, the drag and the obstacles. */
	testingLine: string;
	/** The area's top move; undefined when nobody ranked one for it. */
	topMove?: TestingStoryTopMove;
}

/** The panel: the area rows plus the report's header and the text it was projected from. */
export interface TestingStoryPanel {
	project: string;
	areaCount: number;
	rows: TestingStoryPanelRow[];
	/** renderTestingStory's output: the panel's lines are fragments of it, never a rephrasing. */
	text: string;
	/** The evidence lines from the evidence renderers: the panel upgrades nothing by itself. */
	evidenceLines: string[];
}

/** A grade's one-word label and its shape: the pair that carries the grade without relying on colour. */
export interface GradeMark {
	label: string;
	shape: string;
}

/** Weakest first, so a grade's order is its strength: proven is a filled square, refuted a cross. */
const GRADE_MARKS: readonly { evidence: string; label: string; shape: string }[] = [
	{ evidence: "proven", label: "Proven", shape: "square" },
	{ evidence: "code-read", label: "Code-read", shape: "circle" },
	{ evidence: "weak-oracle", label: "Weak oracle", shape: "triangle" },
	{ evidence: "unknown", label: "Unknown", shape: "diamond" },
	{ evidence: "refuted", label: "Refuted", shape: "cross" },
];

/** The mark for a grade; a grade nobody declared still reads as itself, under the unknown shape. */
export function gradeMark(evidence: string): GradeMark {
	const found = GRADE_MARKS.find((mark) => mark.evidence === evidence);
	return found ? { label: found.label, shape: found.shape } : { label: evidence, shape: "diamond" };
}

/** The text after `prefix` on the first line of `text` that starts with it. */
function lineAfter(text: string, prefix: string): string {
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed !== prefix.trim() && trimmed.startsWith(prefix)) return trimmed.slice(prefix.length).trim();
	}
	return "";
}

/**
 * One area's block of the report text: from its `# <areaId> [depth] title` head to its `- next:`
 * line. A report rendered for another area keeps no block, and the row then carries the counts alone.
 */
function areaBlock(text: string, areaId: string): string {
	const lines = text.split("\n");
	const head = "# " + areaId + " [";
	const start = lines.findIndex((line) => line.startsWith(head));
	if (start === -1) return "";
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => line.startsWith("- next: "));
	return (end === -1 ? rest : rest.slice(0, end + 1)).join("\n");
}

/**
 * The panel for one testing story report, or undefined when the project has no area at all: nothing
 * modelled is not the same as nothing to show, so the page says which one it is.
 */
export function testingStoryPanel(
	report: TestingStoryReport,
	text = "",
	evidenceLines: readonly string[] = [],
): TestingStoryPanel | undefined {
	if (report.areas.length === 0) return undefined;
	const rows = report.areas.map((area): TestingStoryPanelRow => {
		const block = areaBlock(text, area.areaId);
		const grades = area.product.groups.map((group) => ({ evidence: group.evidence, count: group.risks.length }));
		const top = area.next[0];
		const counted = grades.map((grade) => grade.evidence + " " + grade.count).join(", ");
		return {
			areaId: area.areaId,
			title: area.title,
			depth: area.testing.depth,
			product: area.product,
			know: area.know,
			grades,
			gradeTags: grades.map((grade) => ({ ...grade, ...gradeMark(grade.evidence) })),
			openRisks: area.product.openRisks,
			staleCount: area.product.stale,
			refutedCount: area.product.refuted,
			// The report prints "no open risk on record" where the counts would be empty; so does the row.
			statusLine: block === "" ? counted : lineAfter(block, "- product: "),
			notLookedAtLine: lineAfter(block, "- not looked at: "),
			testingLine: lineAfter(block, "- testing: "),
			...(top === undefined
				? {}
				: {
						topMove: {
							kind: top.kind,
							title: top.title,
							score: top.score.total,
							...(top.blockedBy === undefined ? {} : { blockedBy: top.blockedBy }),
						},
					}),
		};
	});
	return {
		project: report.project,
		areaCount: report.areas.length,
		rows,
		text,
		evidenceLines: [...evidenceLines],
	};
}

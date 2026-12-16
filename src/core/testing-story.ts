/**
 * The testing story per area, in RST's three stories (plan: portfolio control surface, cs14).
 *
 * The PM could not say how the product stands without grepping run directories: the Notice Board
 * carries news, the debriefs carry evidence and the Vault carries the risks, each on its own. This
 * module joins what the Vault already recorded per canonical area into the three questions a
 * stakeholder asks — how's the product, how do we know, how good was the testing — plus what to do
 * next. It reads and reports; it never upgrades the evidence a note records, so an area with no
 * proven risk says so rather than claiming it was tested.
 *
 * Pure. No filesystem, no processes: the Vault notes, the area coverage and the ranked moves come
 * in as plain data.
 */
import type { AreaCoverage } from "./coverage.ts";
import {
	EVIDENCE_GRADES,
	type EvidenceGrade,
	type ProductElementNote,
	type QualityCriterion,
	QUALITY_CRITERIA,
	riskFreshness,
	SFDPOT_DIMENSIONS,
	type SfdpotDimension,
} from "./htsm-vault.ts";
import type { NextMove } from "./next-moves.ts";
import { DEFAULT_RISK_STALE_SESSIONS } from "./portfolio.ts";
import { canonicalSubsystemId, canonicalSubsystemTitle, knowledgeDepth, type KnowledgeDepth } from "./territory-map.ts";

/** The product question, grouped by how strongly the evidence behind each risk was established. */
export interface TestingStoryProduct {
	/** One row per evidence grade that has an open risk, proven first. */
	groups: { evidence: EvidenceGrade; risks: TestingStoryRisk[] }[];
	openRisks: number;
	/** Non-resolved risks no session re-checked within the Vault's staleness window. */
	stale: number;
	/** Risks this project's notes have since refuted. */
	refuted: number;
}

/** One open risk as the story shows it, with the note it came from. */
export interface TestingStoryRisk {
	id: string;
	risk: string;
	oracle: string;
	status: string;
	evidence: EvidenceGrade;
	stale: boolean;
	lastCheckedRun: string;
}

/** The knowledge question: what the best evidence is, and what was never looked at. */
export interface TestingStoryKnowledge {
	sessions: number;
	sessionList: string[];
	/** The sha the areas were last tested at, deduped. */
	lastTestedShas: string[];
	/** The strongest grade any open risk of the area was established at; undefined when it has none. */
	strongestEvidence?: EvidenceGrade;
	/** 'proven' only when an open risk carries proven evidence; a claim alone never earns it. */
	proven: boolean;
	notLookedAt: { sfdpot: SfdpotDimension[]; qualityCriteria: QualityCriterion[] };
	/** Notes behind the area: an area with none is dark, not clean. */
	notes: number;
}

/** The testing question: how deep the sessions went, what stopped them, what slowed them. */
export interface TestingStoryTesting {
	depth: KnowledgeDepth;
	/** The depth the notes claimed, before the proven-evidence rule capped it. */
	claimedDepth: string[];
	obstacles: string[];
	/** Setup share of session time where a note recorded it. */
	setupDragPct?: number;
	sfdpotCovered: SfdpotDimension[];
}

/** One canonical area's whole story. */
export interface AreaTestingStory {
	project: string;
	areaId: string;
	title: string;
	product: TestingStoryProduct;
	know: TestingStoryKnowledge;
	testing: TestingStoryTesting;
	next: NextMove[];
}

export interface TestingStoryInput {
	/** The project's Vault notes; a note for another project is ignored. */
	notes: readonly ProductElementNote[];
	/** The area coverage from core/coverage.ts, the same rows next_moves ranks against. */
	coverage: readonly AreaCoverage[];
	/** The ranked moves, already cut by rankNextMoves; each area keeps its own. */
	moves: readonly NextMove[];
	project: string;
	/** One canonical area id, as the Territory Map shows it; a raw note name is folded. */
	area?: string;
	/** How many next moves an area keeps; 3 by default. */
	limit?: number;
	staleAfterSessions?: number;
}

/** The three stories across the areas a project has: weakest evidence on the highest-value area first. */
export interface TestingStoryReport {
	project: string;
	areas: AreaTestingStory[];
}

/** The grade order risks are grouped in: proven first, then the descending strength of the claim. */
const GRADE_ORDER: readonly EvidenceGrade[] = EVIDENCE_GRADES;

/** How much we do not know, by fog: an untouched area carries the most. */
const GAP_RANK: Record<KnowledgeDepth, number> = { untouched: 0, blocked: 1, skimmed: 2, deep: 3 };

/** Per project value, as the portfolio weights it; an unweighted project is worth this much. */
const BASE_VALUE = 1;

/** Default next moves kept per area. */
const DEFAULT_MOVES = 3;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const unique = (values: readonly string[]): string[] => [...new Set(values.map(text).filter((v) => v !== ""))];

/** Open means anything the note has not resolved: a watching risk is still a risk. */
const isOpen = (risk: { status?: string }): boolean => risk.status !== "resolved";

/**
 * The strongest evidence an area has, ranked by grade order. 'refuted' never counts as evidence of
 * anything but harm, so it ranks below a read.
 */
const GRADE_RANK: Record<EvidenceGrade, number> = {
	proven: 0,
	"code-read": 1,
	"weak-oracle": 2,
	unknown: 3,
	refuted: 4,
};

/** What the coverage already knew about an area, joined on the canonical id. */
const coverageOf = (input: TestingStoryInput, project: string, areaId: string): AreaCoverage | undefined =>
	input.coverage.find((row) => row.project === project && row.areaId === areaId);

/**
 * The story of one canonical area: the notes folded onto it, their open risks by grade, the
 * dimensions no note covered, the depth and obstacles the sessions recorded, and its moves.
 */
function storyOf(
	input: TestingStoryInput,
	project: string,
	areaId: string,
	notes: readonly ProductElementNote[],
): AreaTestingStory {
	const staleAfter = input.staleAfterSessions ?? DEFAULT_RISK_STALE_SESSIONS;
	const open = notes.flatMap((note) =>
		(note.openRisks ?? []).filter(isOpen).map((risk) => ({
			id: text(risk.id),
			risk: text(risk.risk),
			oracle: text(risk.oracle),
			status: text(risk.status) || "open",
			evidence: risk.evidence ?? "unknown",
			// A note the gardener has not written yet still has to read: an unwritten session list is empty.
			stale: riskFreshness(risk, { sessions: note.sessions ?? [] }, staleAfter) === "stale",
			lastCheckedRun: text(risk.lastCheckedRun),
		})),
	);
	const refuted = notes
		.flatMap((note) => note.openRisks ?? [])
		.filter((risk) => risk.status === "resolved" && risk.evidence === "refuted").length;
	const groups = GRADE_ORDER.map((evidence) => ({
		evidence,
		risks: open.filter((risk) => risk.evidence === evidence).sort((a, b) => a.id.localeCompare(b.id)),
	})).filter((group) => group.risks.length > 0);

	const strongest = open
		.map((risk) => risk.evidence)
		.sort((a, b) => GRADE_RANK[a] - GRADE_RANK[b] || GRADE_ORDER.indexOf(a) - GRADE_ORDER.indexOf(b))[0];
	const proven = open.some((risk) => risk.evidence === "proven");

	// A dimension or criterion no note mentioned is dark: nobody looked, which is not the same as clean.
	const seenSfdpot = new Set<SfdpotDimension>();
	const seenCriteria = new Set<string>();
	for (const note of notes) {
		for (const dimension of SFDPOT_DIMENSIONS)
			if ((note.sfdpot?.[dimension] ?? []).length > 0) seenSfdpot.add(dimension);
		for (const [name, value] of Object.entries(note.qualityCriteria ?? {}))
			if (text(value) !== "") seenCriteria.add(name);
	}

	const obstacles = unique(notes.flatMap((note) => note.story?.howIsTheTesting?.obstacles ?? []));
	const claimedDepth = unique(notes.map((note) => note.story?.howIsTheTesting?.depth ?? ""));
	const setupDrags = notes
		.map((note) => note.story?.howIsTheTesting?.tbs?.sPct)
		.filter((pct): pct is number => typeof pct === "number" && Number.isFinite(pct));
	const depth = knowledgeDepth({
		depth: claimedDepth[0],
		obstacles,
		risks: notes.flatMap((note) => note.openRisks ?? []),
	});

	// The coverage knows the map's fog; a note that claims more depth than its risks prove is capped.
	const fog = coverageOf(input, project, areaId)?.depth ?? "untouched";
	const settled: KnowledgeDepth = GAP_RANK[depth] < GAP_RANK[fog] ? depth : fog;

	const moves = input.moves.filter((move) => move.project === project.toLowerCase() && areaOfMove(move) === areaId);

	return {
		project,
		areaId,
		title: canonicalSubsystemTitle(project, notes[0]?.title ?? areaId),
		product: { groups, openRisks: open.length, stale: open.filter((risk) => risk.stale).length, refuted },
		know: {
			sessions: unique(notes.flatMap((note) => note.sessions ?? [])).length,
			sessionList: unique(notes.flatMap((note) => note.sessions ?? [])),
			lastTestedShas: unique(notes.map((note) => note.lastTestedSha ?? "")),
			...(strongest === undefined ? {} : { strongestEvidence: strongest }),
			proven,
			notLookedAt: {
				sfdpot: SFDPOT_DIMENSIONS.filter((dimension) => !seenSfdpot.has(dimension)),
				qualityCriteria: QUALITY_CRITERIA.filter((criterion) => !seenCriteria.has(criterion)),
			},
			notes: notes.length,
		},
		testing: {
			depth: settled,
			claimedDepth,
			obstacles,
			...(setupDrags.length === 0 ? {} : { setupDragPct: Math.max(...setupDrags) }),
			sfdpotCovered: SFDPOT_DIMENSIONS.filter((dimension) => seenSfdpot.has(dimension)),
		},
		next: moves.slice(0, Math.max(1, input.limit ?? DEFAULT_MOVES)),
	};
}

/** A move's area: the gap explore's own suffix, else the note name its title folds to. */
function areaOfMove(move: NextMove): string {
	if (move.id.startsWith("gap:")) return text(move.id.split(":")[2]);
	return canonicalSubsystemId(move.project, move.title);
}

/** How weak an area's evidence is: nothing proven is weakest, a proven risk is strongest. */
function evidenceRank(story: AreaTestingStory): number {
	if (story.know.proven) return 2;
	return story.know.strongestEvidence === "code-read" ? 1 : 0;
}

/** What the portfolio says the area is worth, from the moves ranked for it. */
function valueOf(story: AreaTestingStory): number {
	return Math.max(BASE_VALUE, ...story.next.map((move) => move.score.weight));
}

/**
 * Rank the areas so the weakest evidence on the highest-value area comes first: an unproven area of
 * an important project is the most exposed one, a proven risk on a deep area the strongest position.
 * Evidence decides, then fog, then value: an area nobody looked at outranks a read area whatever it
 * is worth, but of two equally unproven areas the more valuable one leads.
 */
function compareWeakness(a: AreaTestingStory, b: AreaTestingStory): number {
	return (
		evidenceRank(a) - evidenceRank(b) ||
		GAP_RANK[a.testing.depth] - GAP_RANK[b.testing.depth] ||
		valueOf(b) - valueOf(a) ||
		a.areaId.localeCompare(b.areaId)
	);
}

/**
 * The testing story for one project: per canonical area, the three stories and its next moves,
 * weakest evidence on the highest-value area first. An area with no Vault note is still listed when
 * the coverage knows it, and says so: nothing was looked at, which is not the same as passing.
 */
export function testingStory(input: TestingStoryInput): TestingStoryReport {
	const project = text(input.project).toLowerCase();
	const wanted = text(input.area);
	const areaId = wanted === "" ? undefined : canonicalSubsystemId(project, wanted);

	// Fold the notes onto canonical areas exactly as the map and the coverage do.
	const notesByArea = new Map<string, ProductElementNote[]>();
	const add = (id: string, note: ProductElementNote) => {
		const list = notesByArea.get(id) ?? [];
		list.push(note);
		notesByArea.set(id, list);
	};
	const projectNotes = input.notes.filter(
		(note) =>
			text(note.project).toLowerCase() === project &&
			(areaId === undefined || canonicalSubsystemId(project, note.title || note.id) === areaId),
	);
	for (const note of projectNotes) add(canonicalSubsystemId(project, note.title || note.id), note);

	// The coverage already knows every area the map folded, explored or not.
	const known = new Set<string>(notesByArea.keys());
	for (const row of input.coverage) if (row.project === project) known.add(row.areaId);

	const areas = [...known]
		.filter((id) => areaId === undefined || id === areaId)
		.map((id) => storyOf(input, project, id, notesByArea.get(id) ?? []))
		.sort(compareWeakness);

	return { project, areas };
}

/** One risk as the story prints it: its grade, whether it is stale, and what it is. */
const riskLine = (risk: TestingStoryRisk): string =>
	"- [" +
	risk.evidence +
	(risk.stale ? " · stale" : "") +
	"] " +
	risk.id +
	": " +
	risk.risk +
	(risk.oracle ? " (" + risk.oracle + ")" : "");

/** What we know and how, printed so a reader can tell evidence from its absence. */
function knowledgeLine(story: AreaTestingStory): string {
	if (story.know.proven)
		return "how we know: " + story.know.strongestEvidence + " evidence, " + story.know.sessions + " session(s)";
	if (story.know.notes === 0) return "how we know: not looked at yet, no Vault note records this area";
	if (story.know.strongestEvidence === undefined)
		return "how we know: " + story.know.sessions + " session(s), no open risk carries evidence: nothing is proven";
	return (
		"how we know: " + story.know.strongestEvidence + " at best, never proven, " + story.know.sessions + " session(s)"
	);
}

/** The product line: counts, and the grade of the strongest open risk. */
function statusLine(story: AreaTestingStory): string {
	const product = story.product;
	const none = "no open risk on record" + (story.know.notes === 0 ? " (no session ever looked)" : "");
	if (product.groups.length === 0) return none;
	return (
		product.openRisks +
		" open risk(s) (" +
		product.groups.map((group) => group.evidence + " " + group.risks.length).join(", ") +
		")" +
		(product.stale > 0 ? ", " + product.stale + " stale" : "") +
		(product.refuted > 0 ? ", " + product.refuted + " refuted" : "")
	);
}

/** What no note covered, spelled out rather than summarised away. */
function notLookedAtLine(story: AreaTestingStory): string {
	const { sfdpot, qualityCriteria } = story.know.notLookedAt;
	const parts = [
		...sfdpot.map((dimension) => "SFDPOT " + dimension),
		...qualityCriteria.map((criterion) => "criterion " + criterion),
	];
	return parts.length === 0 ? "nothing: every SFDPOT dimension and criterion has a note" : parts.join(", ");
}

/** How good the testing was: the depth, what blocked it and what slowed it. */
function testingLine(story: AreaTestingStory): string {
	const testing = story.testing;
	const parts = [
		testing.depth + " fog",
		testing.claimedDepth.length === 0 ? "no depth claimed" : "claimed " + testing.claimedDepth.join("/"),
		testing.sfdpotCovered.length === 0 ? "no SFDPOT coverage" : "covered " + testing.sfdpotCovered.join("·"),
	];
	if (testing.setupDragPct !== undefined) parts.push("setup drag " + testing.setupDragPct + "%");
	if (testing.obstacles.length > 0) parts.push("obstacles: " + testing.obstacles.join(" | "));
	return parts.join(" · ");
}

/** What next: the area's top moves, with the block a reader must lift first. */
function nextLine(story: AreaTestingStory, limit: number): string {
	const moves = story.next.slice(0, limit);
	if (moves.length === 0) return "no ranked move for this area";
	return moves
		.map(
			(move) =>
				"[" +
				move.kind +
				"] " +
				move.title +
				" | score " +
				move.score.total +
				(move.blockedBy === undefined ? "" : " | BLOCKED: " + move.blockedBy),
		)
		.join("; ");
}

/**
 * The report as plain text, in the house style of renderNextMoves: a header, then per area its
 * status line, its risks by grade, how we know, how good the testing was and what to do next.
 */
export function renderTestingStory(report: TestingStoryReport, area?: string, limit = DEFAULT_MOVES): string {
	const wanted = text(area);
	const head =
		"testing story: " +
		report.project +
		" | " +
		report.areas.length +
		" area(s)" +
		(wanted === "" ? "" : " | area " + wanted);
	if (report.areas.length === 0) return head + "\nno areas: nothing is modelled for " + report.project;
	const blocks = report.areas.map((story) =>
		[
			"# " + story.areaId + " [" + story.testing.depth + "] " + story.title,
			"- product: " + statusLine(story),
			...story.product.groups.flatMap((group) => [
				group.evidence + " (" + group.risks.length + "):",
				...group.risks.map(riskLine),
			]),
			"- " + knowledgeLine(story),
			"- " +
				(story.know.lastTestedShas.length === 0
					? "last tested at: no sha recorded"
					: "last tested at: " + story.know.lastTestedShas.join(", ")),
			"- not looked at: " + notLookedAtLine(story),
			"- testing: " + testingLine(story),
			"- next: " + nextLine(story, limit),
		].join("\n"),
	);
	return [head, ...blocks].join("\n");
}

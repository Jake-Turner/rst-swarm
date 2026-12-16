/**
 * Next moves: the ranked, explained shortlist of what the factory should do next (plan: portfolio
 * control surface, Task 5).
 *
 * Pure and deterministic. It joins what the ledger says is still open, what the coverage view says
 * each area still hides, and what the founder's portfolio says an area is worth, into one list where
 * every line carries its score and a sentence saying why. Nothing here reads a file or spends a
 * cent: the caps are checked against figures the caller passes in.
 */
import { type AreaCoverage, coverageGaps } from "./coverage.ts";
import { type Portfolio, projectWeight, spendHeadroomEur } from "./portfolio.ts";
import { canonicalSubsystemId } from "./territory-map.ts";
import type { ItemValue, LedgerItem } from "./work-ledger.ts";

/** The score's parts, so a reader can see where a number came from. */
export interface MoveScore {
	weight: number;
	value: number;
	risk: number;
	unlock: number;
	cost: number;
	total: number;
}

/**
 * A tool request the toolsmith derived from finished explores (core/toolsmith-signals.ts): the
 * obstacle, the tester who hit it, the smallest tool that removes it, and the re-run that measures
 * whether it helped. It carries no judgement of its own: the founder approves or vetoes it like any move.
 */
export interface ToolRequestCard {
	/** `tool:<project>:<slug>`: the move's id, and the veto's key. */
	id: string;
	/** What justified the card: a repeated setup recipe, a debrief line, or the ledger itself. */
	source: "recipe" | "debrief" | "ledger";
	project: string;
	/** The line the move is listed under. */
	title: string;
	/** The charter(s) that hit the obstacle. */
	charterIds: string[];
	/** The charters and tester runs, as the card is shown: the tester is the client. */
	client: string;
	/** The obstacle, quoted. */
	obstacle: string;
	/** How many commands, explores or lines the obstacle is counted over. */
	count: number;
	/** What in the runs justifies the card, in one sentence. */
	why: string;
	/** The smallest helpful tool, or the testability change in the product that removes the need. */
	tool: string;
	kind: "fixture" | "probe" | "sink" | "testability-change";
	/** The oracle that the tool helped, measured on the re-run of the same charter. */
	oracle: string;
	/** When the tool is deleted: unused, or it moved nothing. */
	killRule: string;
	/** The estimate of what building it costs, in euros. */
	estCostEur: number;
}

/** One candidate: an open ledger item, a synthetic explore for an area nobody is looking at yet, or a tool request. */
export interface NextMove {
	id: string;
	source: "ledger" | "gap" | "tool";
	project: string;
	kind: string;
	title: string;
	estCostEur: number;
	score: MoveScore;
	why: string;
	/** Why the move is not approved as it stands; `held` is a person's hold, which no cap can lift. */
	blockedBy?: "share" | "cap" | "vetoed" | "held";
}

export interface RankNextMovesInput {
	ledger: LedgerItem[];
	coverage: AreaCoverage[];
	portfolio: Portfolio;
	spentTodayByKey: Record<string, number>;
	dailyCapEur: number;
	vetoed: Set<string>;
	/** The toolsmith's cards for the finished explores (core/toolsmith-signals.ts). */
	toolsmith?: ToolRequestCard[];
	limit?: number;
}

/** The constants of the score, exported so a test can state what it expects instead of re-deriving it. */
export const NEXT_MOVE_WEIGHTS = {
	/** A move that declares no value is still worth this much. */
	baseValue: 1,
	/** A move that serves one of the portfolio's mission steps. */
	missionBonus: 0.5,
	/** What waiting costs, by the item's own declaration. */
	costOfDelay: { low: 0, med: 0.5, high: 1 } as Record<NonNullable<ItemValue["costOfDelay"]>, number>,
	/** Risk factor of the item's area, by how well we know it. */
	risk: { untouched: 1.5, blocked: 1.3, skimmed: 1.2, deep: 0.8 } as Record<string, number>,
	/** A title that starts with Fix names a defect, which is a known risk. */
	fixBonus: 0.3,
	/** The unlock factor of a move that opens nothing. */
	baseUnlock: 1,
	/** Per project weight, for each area the move opens further (blocked or skimmed fog). */
	unlockingGap: 1,
	/** Per project weight, for each area the move only touches. */
	unlockingKnown: 0.3,
	/** Any cost below this is too small to be believable. */
	minCostEur: 0.5,
	/** What a move costs when nobody said. */
	defaultCostEur: 1.5,
	/** What a synthetic explore costs. */
	gapCostEur: 1.5,
	/** Synthetic explores come from the top of the ranked gaps only. */
	maxGaps: 3,
	/** Moves returned when the caller names no limit. */
	defaultLimit: 8,
} as const;

const OPEN: ReadonlySet<LedgerItem["state"]> = new Set<LedgerItem["state"]>(["held", "queued"]);
const EXPLORE_KIND = "explore";
/** The moves a toolsmith card becomes: a build of the tool, which the founder approves or vetoes. */
export const TOOLSMITH_KIND = "toolsmith";

const round2 = (n: number): number => Math.round(n * 100) / 100;

const finite = (n: number | undefined, fallback: number): number =>
	typeof n === "number" && Number.isFinite(n) ? n : fallback;

/** The gap id a synthetic explore carries; queue_work turns it into a row. */
export const gapMoveId = (project: string, areaId: string): string => `gap:${project}:${areaId}`;

/** How well we know an area; fog we never modelled is untouched. */
function areaOf(coverage: AreaCoverage[], project: string, areaId: string): AreaCoverage | undefined {
	const here = (id: string) => coverage.find((area) => area.project === project && area.areaId === id);
	// An unlock may name a vault note id rather than the canonical area the map folds it into.
	return here(areaId) ?? here(canonicalSubsystemId(project, areaId));
}

function depthOf(coverage: AreaCoverage[], project: string, areaId: string): string {
	return areaOf(coverage, project, areaId)?.depth ?? "untouched";
}

function areaTitleOf(coverage: AreaCoverage[], project: string, areaId: string): string {
	return areaOf(coverage, project, areaId)?.title ?? areaId;
}

function riskOf(depth: string, title: string): number {
	const risk = NEXT_MOVE_WEIGHTS.risk[depth] ?? NEXT_MOVE_WEIGHTS.risk.untouched;
	return risk + (title.startsWith("Fix") ? NEXT_MOVE_WEIGHTS.fixBonus : 0);
}

/** The base value plus the mission-step bonus and the cost of delay: what the move is worth if it lands. */
function valueOf(value: ItemValue | undefined, missionSteps: ReadonlySet<string>): number {
	let total = NEXT_MOVE_WEIGHTS.baseValue;
	const step = value?.missionStep;
	if (step !== undefined && missionSteps.has(step)) total += NEXT_MOVE_WEIGHTS.missionBonus;
	if (value?.costOfDelay !== undefined) total += NEXT_MOVE_WEIGHTS.costOfDelay[value.costOfDelay] ?? 0;
	return round2(total);
}

/** The base unlock plus what each area the move unlocks is worth once its fog lifts. */
function unlockOf(
	project: string,
	unlocks: readonly string[] | undefined,
	coverage: AreaCoverage[],
	portfolio: Portfolio,
): number {
	let total = NEXT_MOVE_WEIGHTS.baseUnlock;
	for (const areaId of unlocks ?? []) {
		const depth = depthOf(coverage, project, areaId);
		const opening = depth === "blocked" || depth === "skimmed";
		total +=
			projectWeight(portfolio, project) *
			(opening ? NEXT_MOVE_WEIGHTS.unlockingGap : NEXT_MOVE_WEIGHTS.unlockingKnown);
	}
	return round2(total);
}

/** A candidate with the area it belongs to, before its score is attached. */
interface Candidate {
	id: string;
	source: NextMove["source"];
	project: string;
	kind: string;
	title: string;
	estCostEur: number;
	areaId: string;
	value?: ItemValue;
	unlocks?: string[];
	/** A person held it (core/queue-hold.ts): ranked, so its cost is visible, but blocked by the hold. */
	held?: boolean;
}

/** One ledger item as a candidate; its area is the one its title names, folded as the map folds it. */
function candidateOf(item: LedgerItem): Candidate {
	return {
		id: item.id,
		source: "ledger",
		project: item.project,
		kind: item.kind,
		title: item.title,
		estCostEur: finite(item.estCostEur, NEXT_MOVE_WEIGHTS.defaultCostEur),
		areaId: canonicalSubsystemId(item.project, item.title || item.id),
		...(item.value === undefined ? {} : { value: item.value }),
		...(item.unlocks === undefined ? {} : { unlocks: item.unlocks }),
		// Held by nobody's word is waiting for approval, not blocked by a person: only a recorded hold blocks.
		...(item.state === "held" && item.heldBy !== undefined ? { held: true } : {}),
	};
}

/**
 * A card as a candidate: a build of the tool, in the charter's area. Its area is the first charter
 * it serves, folded as the map folds it, so its risk is the fog of what it unblocks.
 */
function toolCardOf(card: ToolRequestCard): Candidate {
	return {
		id: card.id,
		source: "tool",
		project: card.project,
		kind: TOOLSMITH_KIND,
		title: card.title,
		estCostEur: card.estCostEur,
		areaId: canonicalSubsystemId(card.project, card.charterIds[0] ?? card.title),
	};
}

/** The widest gaps that no open explore is already aimed at, as synthetic explore candidates. */
function gapCandidates(input: RankNextMovesInput): Candidate[] {
	const exploring = new Set(
		input.ledger
			.filter((item) => item.kind === EXPLORE_KIND && OPEN.has(item.state))
			.map((item) => item.project + "/" + canonicalSubsystemId(item.project, item.title || item.id)),
	);
	const out: Candidate[] = [];
	for (const gap of coverageGaps(input.coverage, (project) => projectWeight(input.portfolio, project))) {
		if (out.length >= NEXT_MOVE_WEIGHTS.maxGaps) break;
		if (exploring.has(gap.project + "/" + gap.areaId)) continue;
		out.push({
			id: gapMoveId(gap.project, gap.areaId),
			source: "gap",
			project: gap.project,
			kind: EXPLORE_KIND,
			title: "Explore " + gap.title,
			estCostEur: NEXT_MOVE_WEIGHTS.gapCostEur,
			areaId: gap.areaId,
		});
	}
	return out;
}

/** One line naming the two largest factors: "ttech ×3 · unlocks Portal (skimmed) · €1.5". */
function explain(candidate: Candidate, score: MoveScore, coverage: AreaCoverage[], portfolio: Portfolio): string {
	const weight = score.weight;
	const unlocks = (candidate.unlocks ?? []).map(
		(areaId) =>
			`unlocks ${areaTitleOf(coverage, candidate.project, areaId)} (${depthOf(coverage, candidate.project, areaId)})`,
	);
	const factors = [
		{ rank: weight, text: candidate.project + (weight === 1 ? "" : ` ×${weight}`) },
		{ rank: score.unlock - NEXT_MOVE_WEIGHTS.baseUnlock, text: unlocks.join(", ") },
		{ rank: score.risk, text: depthOf(coverage, candidate.project, candidate.areaId) + " fog" },
		{ rank: score.value - NEXT_MOVE_WEIGHTS.baseValue, text: `value ${score.value}` },
	];
	const named = factors
		.filter((factor) => factor.text !== "")
		.sort((a, b) => b.rank - a.rank || factors.indexOf(a) - factors.indexOf(b))
		.slice(0, 2)
		.map((factor) => factor.text);
	return [...named, `€${score.cost}`].join(" · ");
}

/**
 * Unblocked first, then by the cap, then a person's word: a veto or a hold sorts last, because the
 * founder said no and only the founder can say otherwise.
 */
const RANK: Record<string, number> = { share: 1, cap: 1, vetoed: 2, held: 2 };
const rankOf = (move: NextMove): number => (move.blockedBy === undefined ? 0 : (RANK[move.blockedBy] ?? 1));

/**
 * The ranked shortlist: the ledger's held and queued items plus the top gap explores, each scored
 * `weight × value × risk × unlock / cost`, blocked moves after unblocked ones, cut to `limit`.
 */
export function rankNextMoves(input: RankNextMovesInput): NextMove[] {
	const missionSteps = new Set(input.portfolio.mission.steps.map((step) => step.id));
	const candidates = [
		...input.ledger.filter((item) => OPEN.has(item.state)).map(candidateOf),
		...gapCandidates(input),
		...(input.toolsmith ?? []).map(toolCardOf),
	];
	const spentTotal = Object.values(input.spentTodayByKey).reduce((sum, spent) => sum + finite(spent, 0), 0);
	const cap = Math.max(0, finite(input.dailyCapEur, 0));

	const moves = candidates.map((candidate): NextMove => {
		const weight = projectWeight(input.portfolio, candidate.project);
		const value = valueOf(candidate.value, missionSteps);
		const risk = riskOf(depthOf(input.coverage, candidate.project, candidate.areaId), candidate.title);
		const unlock = unlockOf(candidate.project, candidate.unlocks, input.coverage, input.portfolio);
		const cost = Math.max(candidate.estCostEur, NEXT_MOVE_WEIGHTS.minCostEur);
		const score: MoveScore = {
			weight,
			value,
			risk,
			unlock,
			cost,
			total: round2((weight * value * risk * unlock) / cost),
		};
		const headroom = spendHeadroomEur(input.portfolio, candidate.project, input.spentTodayByKey, cap);
		// A hold and a veto are both a person's decision, so they come first: the caps would only hide it.
		const blockedBy: NextMove["blockedBy"] = input.vetoed.has(candidate.id)
			? "vetoed"
			: candidate.held
				? "held"
				: candidate.estCostEur > headroom
					? "share"
					: spentTotal + cost > cap
						? "cap"
						: undefined;
		return {
			id: candidate.id,
			source: candidate.source,
			project: candidate.project,
			kind: candidate.kind,
			title: candidate.title,
			estCostEur: candidate.estCostEur,
			score,
			why: explain(candidate, score, input.coverage, input.portfolio),
			...(blockedBy === undefined ? {} : { blockedBy }),
		};
	});

	const limit = Math.max(1, input.limit ?? NEXT_MOVE_WEIGHTS.defaultLimit);
	return moves
		.sort(
			(a, b) =>
				rankOf(a) - rankOf(b) ||
				b.score.total - a.score.total ||
				a.project.localeCompare(b.project) ||
				a.id.localeCompare(b.id),
		)
		.slice(0, limit);
}

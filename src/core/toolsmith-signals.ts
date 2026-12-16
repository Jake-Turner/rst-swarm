/**
 * Toolsmith signals: what the explores actually spent their commands on, and the tool requests those
 * obstacles justify (plan: power-up testing, "The Toolsmith"; cs25a).
 *
 * Pure. Per finished explore run, the caller passes in what the harness already recorded: the rst
 * ledger's commands (in order, with whether each errored), the debrief's "Not covered" and "How good
 * the testing was" lines, and the run's outcome (its stop reason and its refusals). Nothing here reads
 * a file or calls a model: the signals are computed, then turned into tool request cards by fixed
 * rules, so the same runs always yield the same cards. Whether a card is worth building stays the
 * founder's call, and whether the tool helped stays the re-run's.
 */
import type { ToolRequestCard } from "./next-moves.ts";

/** One command a tester ran, as the rst ledger recorded it. */
export interface LedgerCommand {
	/** The bash call's text, as issued. */
	command: string;
	/** The harness recorded the call as failed. */
	error?: boolean;
}

/** One finished explore: its charter, its tester's ledger, its debrief lines and its outcome. */
export interface ExploreRun {
	/** The run id (a runs/<id> directory name); the client of any card that cites it. */
	runId: string;
	project: string;
	/** The charter id and title: the area words come from these. */
	charterId: string;
	charterTitle: string;
	/** The project area the charter names, when the caller knows it; else the title's words are used. */
	areaWords?: string[];
	/** The tester whose session this was, when the run had one (it is the card's client). */
	tester?: string;
	ledger: LedgerCommand[];
	/** The debrief's "Not covered" lines, one per item. */
	notCovered: string[];
	/** The debrief's "How good the testing was" lines, one per sentence. */
	testingStory: string[];
	/** Why the run stopped: "deadline" and "budget" are the run being cut short. */
	stopReason?: string;
	/** The verifier's refusals in this run, by class. */
	refusals?: Array<{ class: string; detail?: string }>;
}

/** How much of one explore went on setup, and what went wrong. */
export interface ExploreSignals {
	runId: string;
	project: string;
	charterId: string;
	charterTitle: string;
	tester?: string;
	commands: number;
	/** Commands before the first one that touches the charter's named area. */
	setupCommands: number;
	/** The share of the ledger's commands that were setup, 0..1. */
	setupShare: number;
	/** Why there is a setup count, or why it is all of the ledger. */
	setupNote: string;
	erroredCommands: number;
	/** The command texts that errored, deduplicated, in first-run order. */
	errored: string[];
	/** deadline | budget when the run was cut short, else undefined. */
	cutShort?: "deadline" | "budget";
	/** Refusal classes seen in this run, deduplicated. */
	refusalClasses: string[];
	/** The "Not covered" lines that name an obstacle. */
	obstacleLines: string[];
	/** The testing-story sentences that name an obstacle. */
	testingObstacleLines: string[];
}

/**
 * A setup recipe seen in three or more explores of different charters: the command shape that
 * repeats, and which explores it took commands from.
 */
export interface RepeatedRecipe {
	/** The normalised command shape, e.g. "curl -X POST :url". */
	recipe: string;
	project: string;
	/** One per explore that ran it, at most one command each. */
	explores: Array<{ runId: string; charterId: string; command: string }>;
}

/** Every signal the toolsmith reads for one batch of finished explores. */
export interface ToolsmithSignals {
	runs: ExploreSignals[];
	/** Recipes that repeated in RECIPE_RUNS or more explores of different charters, most-shared first. */
	repeatedRecipes: RepeatedRecipe[];
}

/**
 * Commands that touch the charter's area are matched on the area's words: a file path or a route
 * that contains one of them. The three-character minimum keeps the word ui out of every .build.
 */
export const MIN_AREA_WORD_LENGTH = 3;

/** A recipe needs this many explores, each a different charter, before it is a shared problem. */
export const RECIPE_RUNS = 3;

/**
 * Words that mark a line as naming an obstacle rather than a gap in the product: what the tester
 * could not reach, and why.
 */
const OBSTACLE =
	/\b(?:needs?|needed|requires?|required|requires? a|no|not|without|cannot|can't|unable|blocked|backend|server|database|db|network|offline|credential|credentials|login|log in|auth|authenticated|api key|environment|sandbox|fixture|stub|mock|seed(?:ed)? data|missing|unavailable|setup|slow)\b/i;

/** A line that says nothing was in the way is not an obstacle. */
const NO_OBSTACLE = /\bnone\b|^\s*[-*]?\s*nothing\b|\bnot blocked\b|\bno obstacles?\b|^\s*$/i;

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/**
 * A charter title is prose, so its stop words would make any command look like it touched the
 * area: "the portal" must not match a command that only contains "the".
 */
const STOP_WORDS = new Set(
	(
		"the and for from that with this its our your their can how what when where which into onto " +
		"over under before after about not but all any each per via"
	).split(" "),
);

/** The words a command must contain to count as touching the charter's area. */
export function areaWordsOf(run: ExploreRun): string[] {
	const usable = (w: string) => w.length >= MIN_AREA_WORD_LENGTH && !STOP_WORDS.has(w);
	const given = (run.areaWords ?? []).map((w) => w.toLowerCase()).filter(usable);
	const fromTitle = words(run.charterTitle).filter(usable);
	return [...new Set([...given, ...fromTitle])];
}

/**
 * True when `command` mentions one of the area's words as a whole word, as a path segment or a
 * route segment: `src/portal/home.tsx` and `/portal/login` both name the portal.
 */
export function touchesArea(command: string, areaWords: readonly string[]): boolean {
	const lower = command.toLowerCase();
	// A host (portal.test) says where the app is served, not which area is under test, so a url
	// contributes only its path: /portal/login names the portal.
	const pathOnly = lower.replace(/[a-z]+:\/\/[^\s'"]*/g, (url) => url.replace(/^[a-z]+:\/\/[^/]*/, ""));
	const segments = pathOnly
		.split(/[\s/]/)
		.map((token) => token.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|html|css)$/, ""))
		.flatMap((token) => token.split(/[._:-]/));
	const seen = new Set([...words(pathOnly), ...segments]);
	return areaWords.some((word) => seen.has(word));
}

/**
 * The normal form of a command as a setup recipe: quotes, numbers, urls, ports and paths folded, so
 * two testers' login calls read as one recipe while two different calls do not.
 */
export function recipeOf(command: string): string {
	return (
		command
			.trim()
			.toLowerCase()
			.replace(/[\u2018\u2019'"]/g, "")
			// A url keeps its route: two logins on different hosts are one recipe, a login and a search are two.
			.replace(/https?:\/\/[^/\s'"]*/g, ":url")
			.replace(/\b[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|html|css)\b/g, ":file")
			.replace(/(?:^|\s)(?:\/|~\/)[^\s'"]*/g, " :path")
			.replace(/\b\d+(?:\.\d+)?\b/g, ":n")
			.replace(/\s+/g, " ")
			.trim()
	);
}

/** A line naming an obstacle, or undefined when it names none. */
function obstacleLineOf(line: string): string | undefined {
	const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s*/, "").trim();
	if (text === "" || NO_OBSTACLE.test(text)) return undefined;
	return OBSTACLE.test(text) ? text : undefined;
}

/** The sentences of a testing-story paragraph that name an obstacle. */
function obstacleSentences(lines: readonly string[]): string[] {
	const out: string[] = [];
	for (const line of lines) {
		for (const sentence of line.split(/(?<=[.!?])\s+/)) {
			const found = obstacleLineOf(sentence);
			if (found !== undefined) out.push(found);
		}
	}
	return out;
}

/** What one finished explore spent before it touched its charter's area, and what went wrong. */
export function exploreSignals(run: ExploreRun): ExploreSignals {
	const areaWords = areaWordsOf(run);
	const firstTouch = run.ledger.findIndex((entry) => touchesArea(entry.command, areaWords));
	const setupCommands = firstTouch === -1 ? run.ledger.length : firstTouch;
	const setupNote =
		firstTouch === -1
			? `no command named the charter's area ("${areaWords.join(", ")}"): all ${run.ledger.length} count as setup`
			: setupCommands === 0
				? "the first command touched the charter's area"
				: `${setupCommands} of ${run.ledger.length} commands before the first one touching the charter's area`;
	const errored: string[] = [];
	for (const entry of run.ledger) {
		if (entry.error && !errored.includes(entry.command)) errored.push(entry.command);
	}
	const refusalClasses = [...new Set((run.refusals ?? []).map((refusal) => refusal.class))].filter((c) => c !== "");
	return {
		runId: run.runId,
		project: run.project,
		charterId: run.charterId,
		charterTitle: run.charterTitle,
		...(run.tester === undefined ? {} : { tester: run.tester }),
		commands: run.ledger.length,
		setupCommands,
		setupShare: run.ledger.length === 0 ? 0 : Math.round((setupCommands / run.ledger.length) * 1000) / 1000,
		setupNote,
		erroredCommands: run.ledger.filter((entry) => entry.error).length,
		errored: errored.slice(0, 5),
		...(run.stopReason === "deadline" || run.stopReason === "budget" ? { cutShort: run.stopReason } : {}),
		refusalClasses,
		obstacleLines: [...new Set(run.notCovered.map(obstacleLineOf).filter((l): l is string => l !== undefined))],
		testingObstacleLines: [...new Set(obstacleSentences(run.testingStory))],
	};
}

/** The setup recipes that three or more explores of different charters ran: one entry per recipe. */
export function repeatedRecipes(runs: readonly ExploreRun[]): RepeatedRecipe[] {
	const found = new Map<string, RepeatedRecipe>();
	for (const run of runs) {
		const seenHere = new Set<string>();
		for (const entry of run.ledger) {
			const recipe = recipeOf(entry.command);
			// A navigation call is not a recipe anyone would build a tool for.
			if (recipe === "" || /^(?:cd|pushd|popd)(?:\s|$)/.test(recipe) || seenHere.has(recipe)) continue;
			seenHere.add(recipe);
			const key = run.project + "\u0000" + recipe;
			const existing = found.get(key) ?? { recipe, project: run.project, explores: [] };
			existing.explores.push({ runId: run.runId, charterId: run.charterId, command: entry.command.trim() });
			found.set(key, existing);
		}
	}
	return [...found.values()]
		.filter((recipe) => new Set(recipe.explores.map((explore) => explore.charterId)).size >= RECIPE_RUNS)
		.map((recipe) => ({
			recipe: recipe.recipe,
			project: recipe.project,
			explores: recipe.explores.slice(0, 10),
		}))
		.sort((a, b) => b.explores.length - a.explores.length || a.recipe.localeCompare(b.recipe));
}

/** Every signal for a batch of finished explores. */
export function toolsmithSignals(runs: readonly ExploreRun[]): ToolsmithSignals {
	return { runs: runs.map(exploreSignals), repeatedRecipes: repeatedRecipes(runs) };
}

/** The share of a run's commands spent on setup at which the setup itself is the obstacle. */
export const SETUP_SHARE_FLOOR = 0.5;
/** Below this many commands a run says nothing about how much setup costs. */
export const SETUP_COMMAND_FLOOR = 10;
/** What one tool is estimated to cost to build, in euros: the card's price, before it is cut. */
export const TOOL_EST_COST_EUR = 1.5;
/** A tool that finds nothing in this many explores of its area is deleted. */
export const KILL_AFTER_EXPLORES = 2;

const round2 = (n: number): number => Math.round(n * 100) / 100;

const slug = (text: string): string =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);

/** The oracle a card is measured by, always on the re-run of the same charter. */
export function oracleFor(kind: ToolRequestCard["kind"], setupCommands: number): string {
	const target = Math.max(0, setupCommands - 1);
	switch (kind) {
		case "fixture":
			return `the re-run of this charter reaches its area within ${target} setup commands, and its "Not covered" no longer names the obstacle`;
		case "probe":
			return `the re-run of this charter reaches its area within ${target} setup commands, with no errored probe standing in for a finding`;
		case "sink":
			return `the re-run of this charter's records what it exercised in the tool's log, and its findings cite that log instead of "could not observe"`;
		case "testability-change":
			return `the re-run of this charter reaches its area within ${target} setup commands without the seam, and its "Not covered" no longer names the obstacle`;
	}
}

/** The card's kind, by what the obstacle names: data to stand up, a way to look, or a product seam. */
export function kindFor(obstacle: string): ToolRequestCard["kind"] {
	if (
		/\b(?:backend|server|database|db|api|network|offline|login|log in|auth\w*|credential|seed\w*|fixture|data|post|save|store|state)\b/i.test(
			obstacle,
		)
	)
		return "fixture";
	if (/\b(?:log|logs|observe|observab\w*|monitor|trace|record|sink|snapshot|screenshot|visual\w*)\b/i.test(obstacle))
		return "sink";
	if (/\b(?:probe|oracle|check|assert|parse|inspect|measure)\b/i.test(obstacle)) return "probe";
	return "testability-change";
}

/** The smallest helpful tool this obstacle asks for, in the card's own words. */
function toolFor(kind: ToolRequestCard["kind"], obstacle: string): string {
	switch (kind) {
		case "fixture":
			return `a throwaway fixture that stands up what "${obstacle}" needs, so the charter's area is reachable without it`;
		case "probe":
			return `a small probe that answers "${obstacle}" for the tester, so the oracle is one command`;
		case "sink":
			return `a sink the product writes to (a log line, a stored record) that makes "${obstacle}" observable`;
		case "testability-change":
			return `the smallest product change that removes "${obstacle}" (a hook, a log line, a config seam)`;
	}
}

/** The client of a card: the charter and tester that hit the obstacle. */
function clientOf(run: ExploreSignals): string {
	const tester = run.tester === undefined ? "" : ` (${run.tester}, run ${run.runId})`;
	return `${run.project}/${run.charterId}: ${run.charterTitle}${tester}`;
}

/**
 * The tool request cards a batch of explores justifies, with no model in the loop. One card per
 * obstacle per charter: each repeated setup recipe (three or more charters), each "Not covered" or
 * testing-story line naming an obstacle, each run that spent most of its commands on setup, its
 * commands erroring or the run cut short. A run whose debrief names no obstacle and whose ledger shows
 * none yields nothing.
 */
export function toolRequestCards(signals: ToolsmithSignals): ToolRequestCard[] {
	const cards: ToolRequestCard[] = [];
	const seen = new Set<string>();
	const add = (card: Omit<ToolRequestCard, "id" | "estCostEur" | "killRule">) => {
		const id = `tool:${card.project}:${slug(card.charterIds.join("-"))}:${slug(card.title)}`;
		if (seen.has(id)) return;
		seen.add(id);
		cards.push({
			id,
			estCostEur: TOOL_EST_COST_EUR,
			killRule: `delete when ${KILL_AFTER_EXPLORES} explores of ${card.charterIds.join(", ")} do not use it, or its setup share does not fall`,
			...card,
		});
	};
	for (const recipe of signals.repeatedRecipes) {
		const charters = recipe.explores.map((explore) => explore.charterId);
		const clients = recipe.explores
			.map((explore) => `${recipe.project}/${explore.charterId} (${explore.runId})`)
			.join(", ");
		const kind = kindFor(recipe.recipe);
		add({
			source: "recipe",
			project: recipe.project,
			charterIds: charters,
			client: clients,
			obstacle: `\`${recipe.recipe}\` ran in ${charters.length} explores of different charters`,
			count: recipe.explores.length,
			kind,
			tool: `a throwaway tool that does "${recipe.recipe}" once per explore, ready before the charter starts`,
			oracle: oracleFor(kind, recipe.explores.length),
			title: `Tool for repeated setup: ${recipe.recipe.slice(0, 60)}`,
			why: `${recipe.explores.length} explores of ${charters.length} charters each ran this setup command`,
		});
	}
	for (const run of signals.runs) {
		for (const obstacle of [...run.obstacleLines, ...run.testingObstacleLines]) {
			const kind = kindFor(obstacle);
			add({
				source: "debrief",
				project: run.project,
				charterIds: [run.charterId],
				client: clientOf(run),
				obstacle: `"${obstacle}"`,
				count: 1,
				kind,
				tool: toolFor(kind, obstacle),
				oracle: oracleFor(kind, run.setupCommands),
				title: `Tool for: ${obstacle.slice(0, 60)}`,
				why: `the debrief of ${run.project}/${run.charterId} names this obstacle`,
			});
		}
		const heavySetup = run.commands >= SETUP_COMMAND_FLOOR && run.setupShare >= SETUP_SHARE_FLOOR;
		if (heavySetup) {
			const kind: ToolRequestCard["kind"] = run.errored.length > 0 ? "probe" : "fixture";
			add({
				source: "ledger",
				project: run.project,
				charterIds: [run.charterId],
				client: clientOf(run),
				obstacle: `${run.setupCommands} of ${run.commands} commands on setup before the charter's area`,
				count: run.setupCommands,
				kind,
				tool: toolFor(kind, "the setup before the charter's area"),
				oracle: oracleFor(kind, run.setupCommands),
				title: `Tool for setup: ${run.charterTitle.slice(0, 60)}`,
				why: `${Math.round(run.setupShare * 100)}% of the ledger was setup (${run.setupNote})`,
			});
		}
		if (run.cutShort !== undefined) {
			add({
				source: "ledger",
				project: run.project,
				charterIds: [run.charterId],
				client: clientOf(run),
				obstacle: `the run stopped on its ${run.cutShort} after ${run.commands} commands`,
				count: run.commands,
				kind: "probe",
				tool: toolFor("probe", `the ${run.cutShort} cutting the charter short`),
				oracle: oracleFor("probe", run.setupCommands),
				title: `Tool for: ${run.charterTitle.slice(0, 60)} cut short`,
				why: `run ${run.runId} reached its ${run.cutShort} with ${run.commands} commands issued`,
			});
		}
	}
	return cards;
}

/** Every card for a batch of finished explores: the signals, then the cards they justify. */
export function toolsmithCards(runs: readonly ExploreRun[]): ToolRequestCard[] {
	return toolRequestCards(toolsmithSignals(runs));
}

/**
 * toolsmith signals: what the explores spent their commands on, and the tool request cards those
 * obstacles justify (cs25a). Pure: every input is a fixture, so each rule is checked on its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Portfolio } from "../../src/core/portfolio.ts";
import { type ExploreRun, recipeOf, toolRequestCards, toolsmithSignals } from "../../src/core/toolsmith-signals.ts";
import { rankNextMoves, TOOLSMITH_KIND, type ToolRequestCard } from "../../src/core/next-moves.ts";

const PORTFOLIO: Portfolio = {
	weights: { ttech: 3 },
	defaultWeight: 0.3,
	spendShare: { ttech: 1 },
	mission: { title: "m", steps: [] },
	riskStaleSessions: 3,
};

/** A run whose ledger is `setup` logins, then a command on the charter's portal, then a probe. */
function run(over: Partial<ExploreRun> & Pick<ExploreRun, "runId" | "charterId">): ExploreRun {
	return {
		project: "ttech",
		charterTitle: "Portal",
		ledger: [],
		notCovered: [],
		testingStory: [],
		...over,
	};
}

const LOGIN = "curl -X POST https://portal.test/login -d 'user=root'";

test("toolsmith signals: setup counts the commands before the first that names the charter's area", () => {
	const signals = toolsmithSignals([
		run({
			runId: "explore-1",
			charterId: "portal",
			charterTitle: "Portal",
			ledger: [
				{ command: "cd /work/wt" },
				{ command: "npm install" },
				{ command: LOGIN },
				{ command: "curl https://t.test/portal/home" },
				{ command: "node probe.mjs" },
			],
		}),
	]);
	const [explore] = signals.runs;
	assert.equal(explore?.commands, 5);
	assert.equal(explore?.setupCommands, 3);
	assert.equal(explore?.setupShare, 0.6);
	assert.match(explore?.setupNote ?? "", /3 of 5 commands before the first one touching/);
});

test("toolsmith signals: a charter title's stop words do not make a command look like the area", () => {
	const [explore] = toolsmithSignals([
		run({
			runId: "explore-1b",
			charterId: "enquiries",
			charterTitle: "The enquiry form on the portal",
			ledger: [{ command: "cat the/notes.md" }, { command: "node enquiries/form.mjs" }],
		}),
	]).runs;
	assert.equal(explore?.setupCommands, 1);
});

test("toolsmith signals: a ledger that never names the area counts every command as setup", () => {
	const [explore] = toolsmithSignals([
		run({ runId: "explore-2", charterId: "billing", charterTitle: "Billing", ledger: [{ command: "ls" }] }),
	]).runs;
	assert.equal(explore?.setupCommands, 1);
	assert.match(explore?.setupNote ?? "", /no command named the charter's area/);
});

test("toolsmith signals: errored commands are counted and kept once each, in first-run order", () => {
	const [explore] = toolsmithSignals([
		run({
			runId: "explore-3",
			charterId: "portal",
			ledger: [
				{ command: "npm ci", error: true },
				{ command: "npm ci", error: true },
				{ command: "node portal/probe.mjs" },
			],
		}),
	]).runs;
	assert.equal(explore?.erroredCommands, 2);
	assert.deepEqual(explore?.errored, ["npm ci"]);
});

test("toolsmith signals: deadline and refusal class are read from the outcome", () => {
	const [explore] = toolsmithSignals([
		run({
			runId: "explore-4",
			charterId: "portal",
			stopReason: "deadline",
			refusals: [{ class: "unbacked-finding" }, { class: "unbacked-finding" }],
		}),
	]).runs;
	assert.equal(explore?.cutShort, "deadline");
	assert.deepEqual(explore?.refusalClasses, ["unbacked-finding"]);
});

test("toolsmith signals: 'Not covered' and testing-story lines that name an obstacle are kept, others dropped", () => {
	const [explore] = toolsmithSignals([
		run({
			runId: "explore-5",
			charterId: "portal",
			notCovered: ["- needs a backend to save an enquiry", "- negative numbers", "- None"],
			testingStory: [
				"Shallow; the login needed a fixture I did not have. I read the source instead.",
				"I found two problems in the editor.",
			],
		}),
	]).runs;
	assert.deepEqual(explore?.obstacleLines, ["needs a backend to save an enquiry"]);
	assert.deepEqual(explore?.testingObstacleLines, ["Shallow; the login needed a fixture I did not have."]);
});

test("toolsmith cards: a repeated login recipe across three charters becomes one card", () => {
	const charters = ["portal", "editor", "billing"];
	const runs = charters.map((id, i) =>
		run({
			runId: `explore-${i}`,
			charterId: id,
			tester: `tester-${id}`,
			ledger: [{ command: LOGIN }, { command: `node src/${id}/probe.mjs` }],
		}),
	);
	const cards = toolRequestCards(toolsmithSignals(runs));
	const recipeCards = cards.filter((card) => card.source === "recipe");
	assert.equal(recipeCards.length, 1);
	const [card] = recipeCards;
	assert.deepEqual(card?.charterIds, charters);
	assert.equal(card?.count, 3);
	assert.match(card?.client ?? "", /ttech\/portal \(explore-0\)/);
	assert.match(card?.obstacle ?? "", /curl -x post :url/);
	assert.equal(card?.kind, "fixture");
	assert.match(card?.oracle ?? "", /re-run/);
	assert.match(card?.killRule ?? "", /delete when/);
});

test("toolsmith cards: a recipe in two charters only is not yet a card", () => {
	const runs = ["portal", "editor"].map((id, i) =>
		run({ runId: `explore-${i}`, charterId: id, ledger: [{ command: LOGIN }] }),
	);
	assert.equal(toolRequestCards(toolsmithSignals(runs)).filter((card) => card.source === "recipe").length, 0);
});

test("toolsmith cards: a 'Not covered: needs a backend' line becomes a fixture card", () => {
	const cards = toolRequestCards(
		toolsmithSignals([
			run({
				runId: "explore-6",
				charterId: "enquiries",
				charterTitle: "Enquiry form",
				tester: "tester-enquiries",
				notCovered: ["needs a backend: the form posts to an API that is not running"],
			}),
		]),
	);
	const [card] = cards.filter((c) => c.source === "debrief");
	assert.ok(card);
	assert.equal(card.kind, "fixture");
	assert.equal(card.count, 1);
	assert.match(card.client, /Enquiry form/);
	assert.match(card.client, /tester-enquiries/);
	assert.match(card.obstacle, /needs a backend/);
	assert.match(card.tool, /fixture/);
	assert.equal(cards.length, 1, "a short ledger with no other obstacle yields no ledger card");
});

test("toolsmith cards: a run with no obstacle yields none", () => {
	const cards = toolRequestCards(
		toolsmithSignals([
			run({
				runId: "explore-7",
				charterId: "portal",
				ledger: [{ command: "node portal/probe.mjs" }],
				notCovered: ["- negative numbers"],
				testingStory: ["I found two problems in the editor."],
				stopReason: "done",
			}),
		]),
	);
	assert.deepEqual(cards, []);
});

test("toolsmith cards: a run that spent most commands on setup yields a ledger card", () => {
	const cards = toolRequestCards(
		toolsmithSignals([
			run({
				runId: "explore-8",
				charterId: "portal",
				ledger: [
					...Array.from({ length: 11 }, (_, i) => ({ command: `npm run step-${i}` })),
					{ command: "curl https://t.test/portal" },
				],
			}),
		]),
	);
	const [card] = cards.filter((c) => c.source === "ledger");
	assert.ok(card);
	assert.match(card.obstacle, /11 of 12 commands on setup/);
	assert.equal(card.count, 11);
	assert.equal(card.kind, "fixture");
});

test("toolsmith cards: the same obstacle in two charters is two cards, one per client", () => {
	const cards = toolRequestCards(
		toolsmithSignals(
			["a", "b"].map((id, i) => run({ runId: `explore-${i}`, charterId: id, notCovered: ["needs a backend"] })),
		),
	);
	assert.equal(cards.length, 2);
	assert.notEqual(cards[0]?.id, cards[1]?.id);
});

test("next moves: a tool request card is listed as a move of kind toolsmith, ranked with the rest", () => {
	const card: ToolRequestCard = {
		id: "tool:ttech:needs-a-backend",
		source: "debrief",
		project: "ttech",
		title: "Tool for: needs a backend",
		charterIds: ["enquiries"],
		client: "ttech/enquiries: Enquiry form (tester-enquiries, run explore-9)",
		obstacle: '"needs a backend"',
		count: 1,
		why: "the debrief names this obstacle",
		kind: "fixture",
		tool: "a throwaway fixture",
		oracle: "the re-run of this charter reaches its area",
		killRule: "delete when unused",
		estCostEur: 1.5,
	};
	const moves = rankNextMoves({
		ledger: [],
		coverage: [],
		portfolio: PORTFOLIO,
		spentTodayByKey: {},
		dailyCapEur: 40,
		vetoed: new Set<string>(),
		toolsmith: [card],
	});
	const move = moves.find((m) => m.id === card.id);
	assert.ok(move);
	assert.equal(move.kind, TOOLSMITH_KIND);
	assert.equal(move.kind, "toolsmith");
	assert.equal(move.source, "tool");
	assert.equal(move.project, "ttech");
	assert.equal(move.estCostEur, 1.5);
});

test("next moves: a vetoed card is ranked last, like any other move", () => {
	const card: ToolRequestCard = {
		id: "tool:ttech:x",
		source: "ledger",
		project: "ttech",
		title: "Tool for setup: portal",
		charterIds: ["portal"],
		client: "ttech/portal",
		obstacle: "setup",
		count: 9,
		why: "most of the ledger was setup",
		kind: "probe",
		tool: "a probe",
		oracle: "re-run",
		killRule: "delete",
		estCostEur: 1.5,
	};
	const moves = rankNextMoves({
		ledger: [{ id: "b", project: "ttech", kind: "build", title: "Fix billing", state: "queued" }],
		coverage: [],
		portfolio: PORTFOLIO,
		spentTodayByKey: {},
		dailyCapEur: 40,
		vetoed: new Set([card.id]),
		toolsmith: [card],
	});
	assert.equal(moves.at(-1)?.id, card.id);
	assert.equal(moves.at(-1)?.blockedBy, "vetoed");
});

test("recipeOf: urls, numbers and quotes fold, so two testers' login calls read as one recipe", () => {
	assert.equal(recipeOf(LOGIN), "curl -x post :url/login -d user=root");
	assert.equal(recipeOf(LOGIN), recipeOf("curl -X POST https://other.test/login -d 'user=root'"));
});

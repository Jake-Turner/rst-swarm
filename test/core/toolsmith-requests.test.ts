/**
 * The toolsmith's batch: the persona refines the cards the signals computed into at most three
 * requests. The limit and the "no card the runs do not support" rule are enforced here, not asked for
 * in the prompt (P1).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ToolRequestCard } from "../../src/core/next-moves.ts";
import { BATCH_SIZE, batchLine, REFINABLE_FIELDS, refineToolRequests } from "../../src/core/toolsmith-requests.ts";

const card = (n: number): ToolRequestCard => ({
	id: `tool:ttech:charter-${n}:setup`,
	source: "ledger",
	project: "ttech",
	title: `Tool for setup ${n}`,
	charterIds: [`charter-${n}`],
	client: `ttech/charter-${n} (tester-${n}, run ${n})`,
	obstacle: `${n} of 40 commands on setup`,
	count: n,
	why: "most of the ledger was setup",
	tool: "a fixture that stands up the login",
	kind: "fixture",
	oracle: "the re-run reaches its area within two setup commands",
	killRule: "delete when two explores do not use it",
	estCostEur: 1.5,
});

test("toolsmith requests: a batch never carries more than BATCH_SIZE requests", () => {
	const cards = [card(1), card(2), card(3), card(4), card(5)];
	assert.equal(refineToolRequests(cards).length, BATCH_SIZE);
	assert.equal(
		refineToolRequests(
			cards,
			cards.map((c) => ({ id: c.id })),
		).length,
		BATCH_SIZE,
	);
});

test("toolsmith requests: a refinement sharpens the card's wording and keeps its evidence", () => {
	const [request, ...rest] = refineToolRequests(
		[card(1)],
		[
			{
				id: card(1).id,
				title: "Stand up the login once",
				tool: "a throwaway login fixture",
				reason: "the tester set it up four times",
			},
		],
	);
	assert.equal(rest.length, 0);
	assert.equal(request!.card.title, "Stand up the login once");
	assert.equal(request!.card.tool, "a throwaway login fixture");
	assert.equal(request!.reason, "the tester set it up four times");
	// Nothing else moved: a refinement is wording, never the runs' facts.
	assert.equal(request!.card.obstacle, card(1).obstacle);
	assert.equal(request!.card.client, card(1).client);
	assert.equal(request!.card.count, card(1).count);
	assert.equal(request!.card.estCostEur, card(1).estCostEur);
	for (const field of REFINABLE_FIELDS) assert.ok(request!.card[field].length > 0, `${field} is still filled`);
});

test("toolsmith requests: a refinement naming a card the batch does not hold is refused", () => {
	const requests = refineToolRequests(
		[card(1)],
		[{ id: "tool:ttech:invented:setup", title: "A tool nobody asked for" }],
	);
	assert.deepEqual(
		requests.map((r) => r.card.id),
		[card(1).id],
		"the batch is the signals' card, not the invented one",
	);
});

test("toolsmith requests: a dropped card is dropped, and a blank refinement leaves the card alone", () => {
	const cards = [card(1), card(2)];
	const requests = refineToolRequests(cards, [
		{ id: card(1).id, keep: false },
		{ id: card(2).id, title: "   ", tool: "" },
	]);
	assert.deepEqual(
		requests.map((r) => r.card.id),
		[card(2).id],
	);
	assert.equal(requests[0]!.card.title, card(2).title);
	assert.equal(requests[0]!.reason, undefined);
});

test("toolsmith requests: a card the persona never mentions keeps the signals' request", () => {
	const requests = refineToolRequests([card(1), card(2)], [{ id: card(2).id, oracle: "a sharper oracle" }]);
	assert.deepEqual(
		requests.map((r) => r.card.id),
		[card(2).id, card(1).id],
		"the refined card leads, the untouched one still goes in",
	);
	assert.equal(requests[0]!.card.oracle, "a sharper oracle");
});

test("toolsmith requests: the batch line counts requests and clients, not cards", () => {
	const cards = [card(1), card(2)];
	assert.equal(batchLine(refineToolRequests(cards)), "2 tool requests for 2 clients");
	assert.equal(batchLine(refineToolRequests([card(1)])), "1 tool request for 1 client");
	assert.equal(batchLine([]), "0 tool requests for 0 clients");
});

test("toolsmith requests: the batch is named next_moves by the swarm that writes it", () => {
	const src = readFileSync(new URL("../../src/swarms/toolsmith.ts", import.meta.url), "utf8");
	assert.match(src, /next-moves\.json/);
	assert.match(src, /refineToolRequests\(/, "the swarm passes its answers through the core's limit");
});

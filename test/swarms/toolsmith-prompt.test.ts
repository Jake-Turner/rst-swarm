/**
 * The toolsmith persona's prompt: no example values (P7), the tester as client, and an answer shape the
 * harness can read back. The batch itself is the runs' cards; the prompt explains, it does not decide.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolRequestCard } from "../../src/core/next-moves.ts";
import { BATCH_SIZE } from "../../src/core/toolsmith-requests.ts";
import {
	parseToolsmithAnswer,
	renderCard,
	TOOLSMITH_RULES,
	toolsmithPrompt,
} from "../../src/swarms/toolsmith-prompt.ts";

const card = (n: number): ToolRequestCard => ({
	id: `tool:ttech:portal-${n}:login`,
	source: "debrief",
	project: "ttech",
	title: `Tool for portal ${n}`,
	charterIds: [`portal-${n}`],
	client: `ttech/portal-${n}: portal editing (tester-${n}, run r${n})`,
	obstacle: `${n} of 40 commands went on the login`,
	count: n * 10,
	why: "the debrief names the login as the obstacle",
	tool: "a throwaway fixture that logs one address in",
	kind: "fixture",
	oracle: "the re-run reaches the portal within two setup commands",
	killRule: "delete when two explores of portal do not use it",
	estCostEur: 1.5,
});

const cards = [card(1), card(2)];
const prompt = toolsmithPrompt(cards);

test("toolsmith prompt: names the tester as the client, in the rules and in every card", () => {
	assert.match(prompt, /consultant whose client is the tester/i);
	for (const c of cards) assert.ok(prompt.includes(c.client), `the prompt carries ${c.id} and its client`);
});

test("toolsmith prompt: no example values — no card, count, command or sha is invented for the model to copy", () => {
	const header = [prompt.slice(0, prompt.indexOf("### ")), ...TOOLSMITH_RULES].join("\n");
	const withoutLimit = header.replace(
		new RegExp(`at most \\d+ requests|a batch of \\d+ weak`, "g"),
		"the batch limit",
	);
	assert.doesNotMatch(withoutLimit, /\d/, "the rules and header carry no number, not even an example count");
	assert.doesNotMatch(header, /\b(?:e\.g\.|for example|such as|like "|e\.g\.)/i);
	assert.doesNotMatch(header, /\btool:/, "no example card id");
	assert.doesNotMatch(header, /[0-9a-f]{7,}/, "no example commit sha");
	// The batch header states the limit, which is the one number the model is meant to act on.
	assert.match(prompt, new RegExp(`at most ${BATCH_SIZE} requests`));
});

test("toolsmith prompt: carries the canon the persona is held to", () => {
	const rules = TOOLSMITH_RULES.join("\n");
	for (const canon of [
		/small, tactical tools/i,
		/testability first/i,
		/never judge/i,
		/kill rule|deleted, not defended/i,
		/re-run/i,
		/never call a tool good/i,
	]) {
		assert.match(rules, canon);
	}
});

test("toolsmith prompt: a card is shown with every field the answer must respect", () => {
	const shown = renderCard(card(1));
	for (const field of [
		"source",
		"client",
		"obstacle",
		"why",
		"smallest helpful tool",
		"oracle",
		"kill rule",
		"estimate",
	]) {
		assert.ok(shown.includes(field), `the card shows ${field}`);
	}
	assert.match(toolsmithPrompt([]), /justify no request this batch/, "an empty batch says so instead of asking");
});

test("toolsmith answer: one block per kept request, a blank line or a new id ending the block", () => {
	const answer = [
		"- id: tool:ttech:portal-1:login",
		"  title: Log in once, before the charter",
		"  tool: a fixture that seeds the login",
		"  reason: the tester re-did the login each session",
		"",
		"id: tool:ttech:portal-2:login",
		"oracle: the re-run reaches the portal within one setup command",
		"",
	].join("\n");
	const blocks = parseToolsmithAnswer(
		answer,
		cards.map((c) => c.id),
	);
	assert.deepEqual(blocks, [
		{
			id: "tool:ttech:portal-1:login",
			title: "Log in once, before the charter",
			tool: "a fixture that seeds the login",
			reason: "the tester re-did the login each session",
		},
		{ id: "tool:ttech:portal-2:login", oracle: "the re-run reaches the portal within one setup command" },
	]);
});

test("toolsmith answer: a block naming an id nobody handed in is dropped, not guessed at", () => {
	const blocks = parseToolsmithAnswer(
		"- id: tool:ttech:invented:tool\n- title: A tool\n",
		cards.map((c) => c.id),
	);
	assert.deepEqual(blocks, []);
	assert.deepEqual(parseToolsmithAnswer(""), []);
});

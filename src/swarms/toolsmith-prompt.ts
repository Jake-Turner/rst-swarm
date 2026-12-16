/**
 * The toolsmith's prompt: the persona in front of core/toolsmith-signals.ts (plan: power-up testing,
 * "The Toolsmith"; cs25b). The harness computes the signals; this prompt only explains how to read
 * them into a batch of requests, and everything it says about a card is the runs' evidence refined.
 *
 * No example values (P7): the prompt never shows a card, a count or a command of its own, so a model
 * cannot copy its shape in place of the runs'. The persona is a consultant whose client is the tester;
 * it never lands, queues or ships, and it never calls a tool good.
 */
import type { ToolRequestCard } from "../core/next-moves.ts";
import { BATCH_SIZE } from "../core/toolsmith-requests.ts";

/** The role's rules, unchanged by each batch; the batch itself arrives in the prompt. */
export const TOOLSMITH_RULES: string[] = [
	"You are a TOOLSMITH, a consultant whose client is the tester. You answer what testers actually hit, in the area they tested, and nothing else.",
	"Prefer small, tactical tools near the testing: a fixture, a probe, a sink, a harness switch. A throwaway tool is a good outcome; a framework designed up front is not.",
	"Testability first: when the smallest fix is a change in the product (a hook, a log line, a config seam, a seeded record), say that instead of a tool.",
	"Tools extend testers; they never judge. Configuring, generating data, monitoring, parsing logs, providing oracles and visualising are tool support. Deciding whether something is a defect, or how bad it is, stays with the tester and the founder.",
	"Read the cards the harness computed over the runs. Each card already carries its client, its obstacle with a count, the smallest helpful tool, the oracle measured on the re-run, and its kill rule. Your job is to sharpen those, not to re-derive them.",
	"You may drop a card whose evidence is weak, and you may reword one so the obstacle, the tool or the oracle says exactly what the tester needs. You may not add a card the runs do not support, and you may not turn a tool into a recommendation to land or ship it.",
	"Price the whole list before asking for speed: what the tool costs to design, build and maintain, what reading its output costs, and what the tester cannot do while building it.",
	"Name the re-run that measures whether it helped: the same charter, and what would have to move for the tool to have paid. A tool nothing measures is deleted, not defended.",
	"Never call a tool good, useful or proven: the measured re-run and the founder decide.",
];

/** The batch header: how many requests the batch may carry, stated once. */
export function batchHeader(): string {
	return `Return at most ${BATCH_SIZE} requests for this batch. Fewer is a normal answer; a batch of ${BATCH_SIZE} weak requests is worse than none.`;
}

/** One card as the persona reads it: the fields it may refine, and the evidence it must not change. */
export function renderCard(card: ToolRequestCard): string {
	return [
		`### ${card.id}`,
		`- source: ${card.source}`,
		`- client: ${card.client}`,
		`- obstacle: ${card.obstacle} (${card.count})`,
		`- why: ${card.why}`,
		`- smallest helpful tool: ${card.tool} (${card.kind})`,
		`- oracle: ${card.oracle}`,
		`- kill rule: ${card.killRule}`,
		`- estimate: EUR ${card.estCostEur}`,
	].join("\n");
}

/** The whole prompt for one batch: the rules, the cards, and what the answer must look like. */
export function toolsmithPrompt(cards: readonly ToolRequestCard[]): string {
	const body = cards.length === 0 ? "The runs justify no request this batch." : cards.map(renderCard).join("\n\n");
	const answer = [
		"Answer with one block per request you keep, in the order you rank them:",
		"- id: one of the card ids above, copied exactly",
		"- title, obstacle, tool, oracle: only where you are sharpening the card; leave a field out to keep the card's own words",
		"- reason: one line on what you changed, or on why the card is worth the tester's time",
		"Leave out a card you would drop. Do not invent an id.",
	];
	return [
		"THE TOOLSMITH",
		"",
		...TOOLSMITH_RULES.map((rule) => `- ${rule}`),
		"",
		batchHeader(),
		"",
		"TOOL REQUEST CARDS, COMPUTED FROM FINISHED EXPLORES",
		"",
		body,
		"",
		"HOW TO ANSWER",
		"",
		...answer,
	].join("\n");
}

/** One answer block, as the persona wrote it: every field optional, because a refinement is partial. */
export interface ParsedRequestBlock {
	id: string;
	keep?: boolean;
	title?: string;
	obstacle?: string;
	tool?: string;
	oracle?: string;
	reason?: string;
}

const FIELD = /^(?:\s*[-*]\s*|\s*)(id|title|obstacle|tool|oracle|reason):\s*(.+)$/i;

/**
 * Parses the persona's answer: one block per request, a blank line or a new `id:` ending the block.
 * A block with no id, or an id the batch does not hold, is dropped here rather than guessed at later.
 */
export function parseToolsmithAnswer(answer: string, knownIds: readonly string[] = []): ParsedRequestBlock[] {
	const blocks: ParsedRequestBlock[] = [];
	let current: ParsedRequestBlock | undefined;
	const flush = () => {
		if (current === undefined) return;
		if (knownIds.length === 0 || knownIds.includes(current.id)) blocks.push(current);
		current = undefined;
	};
	for (const line of answer.split("\n")) {
		const match = FIELD.exec(line);
		if (match === null) {
			if (line.trim() === "") flush();
			continue;
		}
		const field = match[1]!.toLowerCase();
		const value = match[2]!
			.trim()
			.replace(/^["'`]|["'`]$/g, "")
			.trim();
		if (field === "id") {
			flush();
			if (value !== "") current = { id: value };
			continue;
		}
		if (current === undefined || value === "") continue;
		if (field === "title") current.title = value;
		else if (field === "obstacle") current.obstacle = value;
		else if (field === "tool") current.tool = value;
		else if (field === "oracle") current.oracle = value;
		else if (field === "reason") current.reason = value;
	}
	flush();
	return blocks;
}

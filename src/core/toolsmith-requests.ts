/**
 * The toolsmith's batch: the cards core/toolsmith-signals.ts computed, refined by the persona into at
 * most three requests (plan: power-up testing, "The Toolsmith"; cs25b).
 *
 * The persona may rewrite a card's wording (a clearer obstacle, a smaller tool, a sharper oracle) and
 * may drop cards; it may not invent a card the runs do not support, and it may not return more than
 * BATCH_SIZE. Both refusals are enforced here, in code (P1): a prompt that asks for three is not a
 * limit. Nothing in this module judges whether a tool is good: the measured re-run and the founder do.
 */
import type { ToolRequestCard } from "./next-moves.ts";

/** Requests one batch carries: the persona refines cards, it does not open a backlog. */
export const BATCH_SIZE = 3;

/** The fields of a card a refinement may change: the persona's judgement is wording, never evidence. */
export const REFINABLE_FIELDS = ["title", "obstacle", "tool", "oracle"] as const;

/** What the persona returned for one card: the refined fields, or a refusal to keep it. */
export interface CardRefinement {
	/** The id of the card it refines, as the cards were handed in. */
	id: string;
	/** False when the persona drops the request; anything else keeps it. */
	keep?: boolean;
	title?: string;
	obstacle?: string;
	tool?: string;
	oracle?: string;
	/** Why it refined or dropped the card, in one line. */
	reason?: string;
}

/** One request of the batch, as it goes into next_moves. */
export interface ToolsmithRequest {
	card: ToolRequestCard;
	/** The persona's reason, when it wrote one. */
	reason?: string;
}

/** A refinement that only repeats the card is not a refinement. */
function unchanged(card: ToolRequestCard, field: (typeof REFINABLE_FIELDS)[number]): boolean {
	return typeof card[field] !== "string" || !card[field].trim();
}

/**
 * Refines the batch of cards into at most BATCH_SIZE requests, in the order the persona put them.
 *
 * A refinement naming a card that is not in the batch is refused; a refinement with nothing to say
 * (every field absent or blank) leaves the card as the signals had it; a dropped card is dropped. The
 * verdict is what was actually accepted, so the caller writes only requests that passed here.
 */
export function refineToolRequests(
	cards: readonly ToolRequestCard[],
	refinements: readonly CardRefinement[] = [],
): ToolsmithRequest[] {
	const byId = new Map(cards.map((card) => [card.id, card]));
	const out: ToolsmithRequest[] = [];
	const seen = new Set<string>();
	const add = (card: ToolRequestCard, reason?: string) => {
		if (seen.has(card.id) || out.length >= BATCH_SIZE) return;
		seen.add(card.id);
		out.push(reason === undefined ? { card } : { card, reason });
	};
	for (const refinement of refinements) {
		const card = byId.get(refinement.id);
		if (card === undefined) continue;
		if (refinement.keep === false) {
			seen.add(card.id);
			continue;
		}
		const refined: ToolRequestCard = { ...card };
		for (const field of REFINABLE_FIELDS) {
			const value = refinement[field];
			if (typeof value !== "string") continue;
			const text = value.trim();
			if (text === "" || unchanged(card, field)) continue;
			refined[field] = text;
		}
		add(refined, refinement.reason?.trim() || undefined);
	}
	// A card the persona said nothing about keeps the signals' wording: refinement is optional.
	for (const card of cards) add(card);
	return out;
}

/** The one line the batch is logged with: how many of the cards' requests the runs justify. */
export function batchLine(requests: readonly ToolsmithRequest[]): string {
	const clients = new Set(requests.map((request) => request.card.client));
	return `${requests.length} tool request${requests.length === 1 ? "" : "s"} for ${clients.size} client${clients.size === 1 ? "" : "s"}`;
}

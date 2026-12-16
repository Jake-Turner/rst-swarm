/**
 * Dispatch order (plan: control surface, cs18): the order the engine's queue-runner works its inbox
 * in, taken from next_moves instead of its own sort.
 *
 * Pure: candidates and ranked moves in, an order and a sentence per id out. The engine's queue has
 * more items waiting than the founder's shortlist has lines, so the two rules are joined rather
 * than substituted: a founder override (priority 0) runs first, the ranked moves then follow in
 * their ranked order, and the items the ranking never saw keep their own order at the end. Nothing
 * is dropped but a veto, which is a person saying no.
 */

/** One inbox item as the engine holds it: an id and, at most, the founder's override. */
export interface DispatchCandidate {
	id: string;
	/** 0 is the founder's override: it runs first whatever its score. */
	priority?: number;
}

/** One ranked move, as next_moves returned it: the ledger and gap moves the ranking covers. */
export interface DispatchMove {
	id: string;
	/** `share`, `cap`, `vetoed` or `held`; absent when the move is unblocked. */
	blockedBy?: string;
}

export interface DispatchOrderInput {
	candidates: DispatchCandidate[];
	moves: DispatchMove[];
}

export interface DispatchOrderResult {
	/** The candidates' ids, each once, in the order the engine works them; a vetoed id is absent. */
	order: string[];
	/** One short sentence per id in `candidates`, saying which rule placed it and at which rank. */
	why: Record<string, string>;
}

/** The blocker a person's veto records: the only one that removes a candidate from the order. */
const VETOED = "vetoed";
/** The blockers a cap records: the move waits behind unblocked work, but it is still queued. */
const PACED = new Set(["share", "cap"]);

/** Ranked, unblocked, then capped, then the items the ranking never covered; unknown blockers are paced. */
const GROUP = { ranked: 0, paced: 1, unranked: 2 } as const;

interface Placed {
	id: string;
	group: number;
	moveIndex: number;
	candidateIndex: number;
	why: string;
}

const moveById = (moves: DispatchMove[]): Map<string, number> => {
	const index = new Map<string, number>();
	moves.forEach((move, at) => {
		if (!index.has(move.id)) index.set(move.id, at);
	});
	return index;
};

/**
 * Ranked unblocked moves in moves order, then capped or held moves in moves order, then the
 * candidates no move names in candidate order. A priority-0 candidate jumps to the front, in
 * candidate order among the overrides. A vetoed candidate is left out, and `why` says so.
 */
export function dispatchOrder(input: DispatchOrderInput): DispatchOrderResult {
	const at = moveById(input.moves);
	const placed: Placed[] = [];
	const why: Record<string, string> = {};
	const overrides: Placed[] = [];

	input.candidates.forEach((candidate, candidateIndex) => {
		const moveIndex = at.get(candidate.id);
		const blockedBy = moveIndex === undefined ? undefined : input.moves[moveIndex]?.blockedBy;
		const position = moveIndex === undefined ? "" : ` at move #${moveIndex + 1}`;
		if (blockedBy === VETOED) {
			why[candidate.id] = `rule (e): vetoed${position}, so it is not dispatched`;
			return;
		}
		const override = candidate.priority === 0;
		const group = override
			? GROUP.ranked
			: moveIndex === undefined
				? GROUP.unranked
				: blockedBy === undefined
					? GROUP.ranked
					: GROUP.paced;
		const rule = override
			? `rule (a): priority 0 override${position ? `, ranked${position}` : ", not ranked"}`
			: group === GROUP.ranked
				? `rule (b): ranked move${position}`
				: group === GROUP.paced
					? `rule (c): ranked move blocked by ${blockedBy}${position}`
					: "rule (d): not in the ranking, so it keeps its queue place";
		const entry: Placed = {
			id: candidate.id,
			group,
			moveIndex: moveIndex ?? Number.MAX_SAFE_INTEGER,
			candidateIndex,
			why: rule,
		};
		(override ? overrides : placed).push(entry);
	});

	const byPosition = (a: Placed, b: Placed): number =>
		a.group - b.group || a.moveIndex - b.moveIndex || a.candidateIndex - b.candidateIndex;
	const ordered = [...overrides, ...placed.sort(byPosition)];
	const order = ordered.map((entry) => entry.id);
	const rankOf = new Map(order.map((id, index) => [id, index + 1]));
	for (const entry of ordered) {
		const rank = rankOf.get(entry.id);
		why[entry.id] = `${entry.why}; rank ${rank} of ${order.length}`;
	}
	return { order, why };
}

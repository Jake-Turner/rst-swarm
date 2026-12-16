/**
 * How long an explore may run (cs26b). An explore's binding limit was a hard-coded 15 minutes while 10
 * of 76 explores ended on it, one of them after it had finished its sheet. So the charter says: a
 * journey charter asks for 30 minutes, and the harness enforces its own cap whatever the row says.
 */
export interface ExploreMinutes {
	minutes: number;
	/** Why the number is what it is: when it was over the cap, and by how much. */
	note?: string;
}

/** The longest any explore may run, whatever its charter asks for. */
export const MAX_EXPLORE_MINUTES = 45;
/** What an explore runs for when neither its charter nor the run says. */
export const EXPLORE_MINUTES = 15;

const finite = (v: unknown): number | undefined =>
	typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;

/**
 * The minutes one explore runs for: the charter's own `minutes`, else the run's, else the default, and
 * never more than the cap. A charter that asks for more is capped and told so, not silently shortened.
 */
export function exploreMinutes(
	asked: { minutes?: number | undefined } | undefined,
	fallback: number | undefined,
): ExploreMinutes {
	const want = finite(asked?.minutes) ?? finite(fallback) ?? EXPLORE_MINUTES;
	if (want <= MAX_EXPLORE_MINUTES) return { minutes: want };
	return {
		minutes: MAX_EXPLORE_MINUTES,
		note: `charter asked for ${want} minutes; capped at ${MAX_EXPLORE_MINUTES}`,
	};
}

/** The minutes the longest-running charter needs: the run's deadline is set by its slowest explore. */
export function exploreRunMinutes(
	charters: ReadonlyArray<{ minutes?: number | undefined }>,
	fallback?: number,
): ExploreMinutes {
	const each = charters.map((c) => exploreMinutes(c, fallback));
	return each.reduce<ExploreMinutes>(
		(worst, m) => {
			if (m.minutes < worst.minutes) return worst;
			return m.note ? m : { minutes: m.minutes };
		},
		{ minutes: finite(fallback) ?? EXPLORE_MINUTES },
	);
}

/**
 * FEW HICCUPS oracle coverage (I1). Turns a run's findings into structured oracle coverage, so
 * outcome.json says which lenses the testers actually used and which ones were blind spots.
 * Pure: no files, no processes, no pi — the run's findings are passed in.
 *
 * The lens names are the ones the prompts ask testers to prefix an oracle with:
 * "[Familiarity]", "[Explainability]", "[World]", "[History]", "[Image]", "[Comparable]",
 * "[Claims]", "[User Expectations]", "[Product Consistency]", "[Purpose]", "[Statutes]".
 */

export interface HiccupsLens {
	/** The lens name as a prompt writes it inside the tag: "[Claims]" → "Claims". */
	name: string;
	/** Case-insensitive, non-global (a shared pattern is tested many times). */
	pattern: RegExp;
}

export interface OracleFinding {
	/** The oracle tag and its description, e.g. "[Familiarity] users see this shape elsewhere". */
	oracle?: string;
	/** The problem the oracle recognised. */
	problem?: string;
}

export interface OracleCoverage {
	/** One count per lens, keyed by lens name; a finding can count for more than one lens. */
	counts: Record<string, number>;
	/** Lens names with at least one finding, in lens order. */
	covered: string[];
	/** Lens names with no finding, in lens order: what this run did not look for. */
	blindSpots: string[];
	totalFindings: number;
}

export const HICCUPS_LENSES: ReadonlyArray<HiccupsLens> = [
	{ name: "Familiarity", pattern: /familiar|intuitiv|convention/i },
	{ name: "Explainability", pattern: /explain|understandab|self-explanatory|diagnos/i },
	{ name: "World", pattern: /\bworld\b|real-world|real world|in the wild/i },
	{ name: "History", pattern: /histor|regress|earlier version|used to (?:work|behave)|previously/i },
	{ name: "Image", pattern: /\bimage\b|\bbrand|reputation|embarrass/i },
	{ name: "Comparable", pattern: /comparab|\bcompetitor|rival|other products|similar product/i },
	{ name: "Claims", pattern: /\bclaim|advertis|\bpromis|marketing/i },
	{ name: "User Expectations", pattern: /expectation|\bexpect(?:ed|s)?\b|surpris/i },
	{ name: "Consistency", pattern: /consisten/i },
	{ name: "Purpose", pattern: /\bpurpose\b|\bmission\b|intended use|fitness for purpose/i },
	{ name: "Statutes", pattern: /statut|\blaw\b|legal|legislat|regulat|\bADR\b|\bGDPR\b|\bWCAG\b|contract term/i },
];

const textOf = (f: OracleFinding) => `${f.oracle ?? ""}\n${f.problem ?? ""}`;

/** Count every finding against every lens it mentions; uncovered lenses are this run's blind spots. */
export function classifyOracles(findings: ReadonlyArray<OracleFinding>): OracleCoverage {
	const counts: Record<string, number> = {};
	for (const lens of HICCUPS_LENSES) counts[lens.name] = 0;
	for (const finding of findings) {
		const text = textOf(finding);
		for (const lens of HICCUPS_LENSES) {
			if (lens.pattern.test(text)) counts[lens.name] = (counts[lens.name] ?? 0) + 1;
		}
	}
	return {
		counts,
		covered: HICCUPS_LENSES.filter((l) => (counts[l.name] ?? 0) > 0).map((l) => l.name),
		blindSpots: HICCUPS_LENSES.filter((l) => (counts[l.name] ?? 0) === 0).map((l) => l.name),
		totalFindings: findings.length,
	};
}

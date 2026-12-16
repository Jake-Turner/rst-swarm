/**
 * Which checks a build attempt runs, chosen by the risk the diff and the task carry (§3.6, P5).
 *
 * Pure. Of the failed gate verdicts in the build traces, most cost an attempt and found nothing: the
 * environment that could not run a check, or the same full chain run again. A check is an oracle chosen
 * for a risk, not a ritual, so this catalogue says what each check can reveal, which risk words select
 * it, and what it costs; selectChecks runs the cheap checks the diff calls for plus the heavy ones a
 * named risk or oracle calls for, and defers the rest to the integration branch's full chain (cs21).
 */

/** Every check id, in catalogue order: the cheap ones a diff runs, then the heavy ones. */
export type CheckId =
	| "targeted-unit"
	| "related-unit"
	| "syntax"
	| "lint-changed"
	| "raw-writes"
	| "typecheck"
	| "design-system"
	| "astro-check"
	| "astro-build"
	| "wcag"
	| "lockfile"
	| "audit"
	| "terraform"
	| "mutation"
	| "integration";

/** A cheap check runs on every diff that touches what it reads; a heavy one only when a risk selects it. */
export type CheckCost = "cheap" | "heavy";

export interface CheckInfo {
	/** The defect the check can reveal, in one line: a check without one is a ritual. */
	reveals: string;
	cost: CheckCost;
	/**
	 * What in the diff makes the check possible at all (a path pattern): a check whose files the diff
	 * does not touch has nothing to look at here, however heavy or selected it is.
	 */
	reads?: RegExp;
	/**
	 * What the diff itself selects the check for, when it is not a risk but the kind of change: a
	 * dependency edit changes the lockfile whether or not the task names a dependency risk.
	 */
	alsoBy?: RegExp;
	/** A check whose input lives outside the diff (named infrastructure) runs wherever the change is. */
	wherever?: boolean;
	/** The words a task writes for the check's risk: "a11y", "types", "dependencies". */
	keywords?: string[];
}

export const CHECKS: Readonly<Record<CheckId, CheckInfo>> = {
	"targeted-unit": {
		reveals: "the changed behaviour is wrong: the tests the diff adds or edits fail",
		cost: "cheap",
	},
	"related-unit": {
		reveals: "the change breaks a unit test that covers a changed source file",
		cost: "cheap",
		reads: /^(src|app|lib)\//,
	},
	syntax: {
		reveals: "a changed file does not parse, so nothing else can run",
		cost: "cheap",
	},
	"lint-changed": {
		reveals: "a changed file breaks the repo's lint rules (unused import, banned pattern)",
		cost: "cheap",
		reads: /\.(m|c)?(t|j)sx?$|\.astro$/,
	},
	"raw-writes": {
		reveals: "a source file writes bytes outside the repo's write helpers (an audit hole)",
		cost: "cheap",
		reads: /^src\//,
	},
	typecheck: {
		reveals: "the types disagree across files: a change breaks a caller it does not touch",
		cost: "heavy",
		keywords: ["type", "typing", "tsc", "contract", "interface", "port", "signature"],
	},
	"design-system": {
		reveals: "a template bypasses the shared components and classes, so the design drifts",
		cost: "heavy",
		reads: /(\.astro$|\.(css|scss)$)/,
		alsoBy: /\.astro$/,
		keywords: ["design", "style", "css", "template", "component", "layout"],
	},
	"astro-check": {
		reveals: "an Astro page or layout has a type or template error the build warns past",
		cost: "heavy",
		reads: /\.astro$/,
		keywords: ["astro", "page", "template", "component"],
	},
	"astro-build": {
		reveals: "the site does not build or a page serves the wrong content",
		cost: "heavy",
		reads: /(\.astro$|\.mdx?$)/,
		keywords: ["build", "page", "route", "render", "template"],
	},
	wcag: {
		reveals: "a page or component fails an accessibility rule a visitor depends on",
		cost: "heavy",
		reads: /(\.astro$|\.(tsx|jsx|html)$)/,
		alsoBy: /\.astro$/,
		keywords: ["accessib", "a11y", "wcag", "aria", "contrast", "colour", "color", "screen reader"],
	},
	lockfile: {
		reveals: "the dependency tree and the lockfile disagree, so installs differ by machine",
		cost: "heavy",
		reads: /(package\.json|package-lock\.json|npm-shrinkwrap\.json)$/,
		alsoBy: /^package(-lock)?\.json$|npm-shrinkwrap\.json$/,
		keywords: ["dependenc", "package", "install", "lockfile", "version", "upgrade"],
	},
	audit: {
		reveals: "a dependency version has a known advisory",
		cost: "heavy",
		reads: /(package\.json|package-lock\.json|npm-shrinkwrap\.json)$/,
		keywords: ["dependenc", "package", "advisory", "vulnerab", "security", "cve"],
	},
	terraform: {
		reveals: "the infrastructure the change names is not valid or plans a surprise",
		cost: "heavy",
		reads: /\.(tf|tfvars)$|(^|\/)terraform\//,
		keywords: ["terraform", "infra", "infrastructure", "cloud", "provision", "dns", "server"],
		// Named infra is the thing under test, so the check runs even where the diff is elsewhere.
		wherever: true,
	},
	mutation: {
		reveals: "the tests pass on broken code: deleting a guard breaks nothing",
		cost: "heavy",
		keywords: ["auth", "login", "permission", "security", "session", "token", "mutation"],
	},
	integration: {
		reveals: "a second system or the sandbox disagrees with the change",
		cost: "heavy",
		keywords: ["integration", "end-to-end", "e2e", "migration", "database", "webhook"],
	},
};

/** A check the gate could not run at all: the tool is missing, or the sandbox has no network. */
export interface NotRun {
	id: CheckId;
	reason: string;
}

export interface CheckSelection {
	/** The checks this attempt runs, in catalogue order. Always includes the targeted tests. */
	run: CheckId[];
	/** What to run again on the integration branch (the full chain, cs21), in catalogue order. */
	deferred: CheckId[];
	/** The checks the gate started but could not run, with the reason its output gave. */
	notRun: NotRun[];
	/** One line per decision: what ran and for which risk, and why each deferred check waits. */
	why: string[];
}

export interface SelectChecksInput {
	/** The files the diff changes, relative to the repo root. */
	files: readonly string[];
	/** The risks the task names (its spec or inbox row). */
	risks?: readonly string[];
	/** The oracles the task names: the heuristics it wants the change tested through. */
	oracles?: readonly string[];
}

const ORDER = Object.keys(CHECKS) as CheckId[];

/** The words a risk sentence uses instead of a check id: "a11y" and "accessibility" both mean wcag. */
const keywordOf = (id: CheckId): string[] => CHECKS[id].keywords ?? [];

/**
 * The checks a risk or oracle names. A risk sentence is matched on the catalogue's own words, so a
 * task names the risk ("contrast of the new form") and not the check id.
 */
export function checksForRisks(risks: readonly string[]): CheckId[] {
	const text = risks.join(" \n ").toLowerCase();
	if (text.trim() === "") return [];
	return ORDER.filter((id) => keywordOf(id).some((word) => text.includes(word)));
}

const touched = (id: CheckId, files: readonly string[], pattern?: RegExp): boolean => {
	const reads = pattern ?? CHECKS[id].reads;
	return reads === undefined ? true : files.some((f) => reads.test(f));
};

/**
 * The checks one build attempt runs: the targeted tests for the diff and the cheap file-scoped checks
 * (syntax; lint on the changed files; raw-writes when src changes), plus each heavy check the task's
 * risks or oracles select. Everything else is deferred to integration, with the reason.
 */
export function selectChecks(input: SelectChecksInput): CheckSelection {
	const files = [...input.files];
	const selected = checksForRisks([...(input.risks ?? []), ...(input.oracles ?? [])]);
	const why: string[] = [];
	const run: CheckId[] = [];
	const deferred: CheckId[] = [];
	for (const id of ORDER) {
		if (id === "targeted-unit") {
			run.push(id);
			why.push("targeted-unit: the tests the diff adds or edits");
			continue;
		}
		const byRisk = selected.includes(id) ? "a named risk" : undefined;
		const byDiff = !byRisk && CHECKS[id].alsoBy !== undefined && touched(id, files, CHECKS[id].alsoBy);
		if (!byRisk && !byDiff && CHECKS[id].cost === "heavy") {
			deferred.push(id);
			why.push(id + ": deferred to integration, no named risk asks for it");
			continue;
		}
		// A risk about types does not make the diff a TypeScript change: typecheck has no files of its
		// own, so it follows the source diff the way related-unit does.
		if (id === "typecheck" && !touched("related-unit", files)) {
			deferred.push(id);
			why.push(id + ": deferred, the diff changes no source file it could check");
			continue;
		}
		if (!CHECKS[id].wherever && !touched(id, files)) {
			deferred.push(id);
			why.push(id + ": deferred, the diff touches none of the files it reads");
			continue;
		}
		run.push(id);
		why.push(
			id +
				": " +
				(byRisk ??
					(byDiff
						? "the diff changes what it reads"
						: id === "related-unit"
							? "the diff changes src files"
							: "the diff touches its files")),
		);
	}
	return { run, deferred, notRun: [], why };
}

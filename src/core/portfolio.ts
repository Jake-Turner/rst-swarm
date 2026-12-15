/**
 * The founder's portfolio as one pure value: project weights, per-project spend shares and the
 * mission steps that work can serve (plan: portfolio control surface, Task 2).
 *
 * `parsePortfolio` never throws: a missing or broken config degrades to the pace policy weights,
 * so a ranking path can always run.
 */

export interface PortfolioMissionStep {
	id: string;
	title: string;
}

export interface PortfolioMission {
	title: string;
	steps: PortfolioMissionStep[];
}

export interface Portfolio {
	/** project -> multiplier */
	weights: Record<string, number>;
	/** any project not listed (a novelty) */
	defaultWeight: number;
	/** project -> max share of today's cap; key "other" covers unlisted projects */
	spendShare: Record<string, number>;
	mission: PortfolioMission;
}

const DEFAULT_WEIGHT = 1;
const DEFAULT_SHARE_KEY = "other";
const DEFAULT_SHARE = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(max, Math.max(min, value));
}

/** Weights below zero are meaningless; NaN and non-numbers are dropped. */
function parseWeights(raw: unknown): Record<string, number> {
	const out: Record<string, number> = {};
	if (!isRecord(raw)) return out;
	for (const [key, value] of Object.entries(raw)) {
		if (!key.trim() || typeof value !== "number" || !Number.isFinite(value)) continue;
		out[key.trim()] = Math.max(0, value);
	}
	return out;
}

/** Shares are fractions of the daily cap, so they clamp to [0, 1]. */
function parseSpendShare(raw: unknown): Record<string, number> {
	const out: Record<string, number> = {};
	if (!isRecord(raw)) return out;
	for (const [key, value] of Object.entries(raw)) {
		if (!key.trim() || typeof value !== "number" || !Number.isFinite(value)) continue;
		out[key.trim()] = clamp(value, 0, 1);
	}
	return out;
}

function parseMission(raw: unknown): PortfolioMission {
	if (!isRecord(raw)) return { title: "", steps: [] };
	const title = typeof raw.title === "string" ? raw.title.trim() : "";
	const steps: PortfolioMissionStep[] = [];
	if (Array.isArray(raw.steps)) {
		for (const step of raw.steps) {
			if (!isRecord(step)) continue;
			if (typeof step.id !== "string" || !step.id.trim()) continue;
			steps.push({ id: step.id.trim(), title: typeof step.title === "string" ? step.title.trim() : "" });
		}
	}
	return { title, steps };
}

function fallbackPortfolio(fallbackWeights?: Record<string, number>): Portfolio {
	const weights = parseWeights(fallbackWeights);
	const values = Object.values(weights);
	return {
		weights,
		defaultWeight: values.length > 0 ? Math.min(...values) : DEFAULT_WEIGHT,
		spendShare: {},
		mission: { title: "", steps: [] },
	};
}

/**
 * Reads the `portfolio` block. A block that is absent or unreadable falls back to the
 * pace policy's `projectWeights`, with `defaultWeight` set to the smallest of those weights.
 */
export function parsePortfolio(raw: unknown, fallbackWeights?: Record<string, number>): Portfolio {
	if (!isRecord(raw)) return fallbackPortfolio(fallbackWeights);
	const weights = parseWeights(raw.weights);
	const spendShare = parseSpendShare(raw.spendShare);
	if (Object.keys(weights).length === 0) {
		// An empty weights map says nothing usable: keep the policy ranking, take the rest.
		const fallback = fallbackPortfolio(fallbackWeights);
		return { ...fallback, spendShare, mission: parseMission(raw.mission) };
	}
	return {
		weights,
		defaultWeight:
			typeof raw.defaultWeight === "number" ? clamp(raw.defaultWeight, 0, Number.MAX_SAFE_INTEGER) : DEFAULT_WEIGHT,
		spendShare,
		mission: parseMission(raw.mission),
	};
}

/** A project not in `weights` is a novelty: it still scores, at `defaultWeight`. */
export function projectWeight(portfolio: Portfolio, project: string): number {
	const weight = portfolio.weights[project.trim()];
	return typeof weight === "number" && Number.isFinite(weight) ? weight : portfolio.defaultWeight;
}

/** The share bucket a project's spend counts against: its own key, or "other". */
export function shareKey(portfolio: Portfolio, project: string): string {
	const key = project.trim();
	return Object.hasOwn(portfolio.spendShare, key) ? key : DEFAULT_SHARE_KEY;
}

/** What is left of a project's share of today's cap: `cap × share − spent`, floored at 0. */
export function spendHeadroomEur(
	portfolio: Portfolio,
	project: string,
	spentTodayByKey: Record<string, number>,
	dailyCapEur: number,
): number {
	const key = shareKey(portfolio, project);
	const share = portfolio.spendShare[key] ?? DEFAULT_SHARE;
	const cap = Number.isFinite(dailyCapEur) ? Math.max(0, dailyCapEur) : 0;
	const spent = spentTodayByKey[key];
	const spentEur = typeof spent === "number" && Number.isFinite(spent) ? spent : 0;
	return Math.max(0, cap * share - spentEur);
}

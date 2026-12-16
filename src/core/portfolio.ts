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
	/** Later sessions an area may see without re-checking a risk before it reads as stale */
	riskStaleSessions: number;
}

const DEFAULT_WEIGHT = 1;
/** A risk left unchecked across three sessions is living on borrowed time. */
export const DEFAULT_RISK_STALE_SESSIONS = 3;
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
		riskStaleSessions: DEFAULT_RISK_STALE_SESSIONS,
	};
}

/** N below one would call every risk stale the moment it is read; keep it at least one. */
function parseRiskStaleSessions(raw: unknown): number {
	if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_RISK_STALE_SESSIONS;
	return Math.max(1, Math.floor(raw));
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
		return {
			...fallback,
			spendShare,
			mission: parseMission(raw.mission),
			riskStaleSessions: parseRiskStaleSessions(raw.riskStaleSessions),
		};
	}
	return {
		weights,
		defaultWeight:
			typeof raw.defaultWeight === "number" ? clamp(raw.defaultWeight, 0, Number.MAX_SAFE_INTEGER) : DEFAULT_WEIGHT,
		spendShare,
		mission: parseMission(raw.mission),
		riskStaleSessions: parseRiskStaleSessions(raw.riskStaleSessions),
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

/** Ledger states whose spend has happened (or is happening) today. */
const SPENDING = new Set(["running", "exited", "failed", "accepted", "rejected"]);

/** The key that holds spend the ledger cannot attribute to a project (manual runs, engine overhead). */
export const UNATTRIBUTED = "unattributed";

/**
 * Today's spend per share key, in EUR, from the ledger: every item that ran since `dayStartMs` adds
 * its run cost. Costs are recorded in USD and counted 1:1 as EUR, which overstates spend and so errs
 * towards blocking. When the engine reports a larger total for today, the difference is kept under
 * UNATTRIBUTED so the daily cap still sees it, without charging it to any project's share.
 */
export function spendTodayByShareKey(
	portfolio: Portfolio,
	ledger: readonly {
		project: string;
		state: string;
		costUsd?: number;
		/** When the queue finished the item, if it did. */
		finishedAt?: string;
		/** When the run started: the fallback when the queue recorded no finish. */
		startedAt?: string;
	}[],
	dayStartMs: number,
	engineTodayUsd?: number,
): Record<string, number> {
	const out: Record<string, number> = {};
	let total = 0;
	for (const item of ledger) {
		if (!SPENDING.has(item.state) || !(item.costUsd && item.costUsd > 0)) continue;
		// The queue's finish first, then the queue's start: a run that ran but was never marked
		// finished still spends. A run the ledger cannot date at all still counts, so a bookkeeping gap
		// cannot hide spend from the cap; queued work has not run, so it never counts.
		if (item.state !== "running") {
			const stamps = [item.finishedAt, item.startedAt].filter((stamp) => stamp !== undefined);
			const dated = stamps.map((stamp) => Date.parse(stamp as string));
			if (dated.length > 0 && !dated.some((ms) => ms >= dayStartMs)) continue;
		}
		const key = shareKey(portfolio, item.project);
		out[key] = (out[key] ?? 0) + item.costUsd;
		total += item.costUsd;
	}
	if (engineTodayUsd !== undefined && Number.isFinite(engineTodayUsd) && engineTodayUsd > total)
		out[UNATTRIBUTED] = engineTodayUsd - total;
	for (const key of Object.keys(out)) out[key] = Math.round(out[key] * 100) / 100;
	return out;
}

/** Midnight UTC of the day `nowMs` falls in: the engine's day for its today-spend counter. */
export const utcDayStart = (nowMs: number): number => nowMs - (nowMs % 86_400_000);

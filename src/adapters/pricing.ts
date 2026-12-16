/** The backend model the workers run on, and its shadow list price (the adapters' concern, not core's). */
export const WORKER_MODEL = {
	provider: "mistral",
	id: "deepseek-v4-1-flash-1017",
};

/**
 * Reasoning effort a role's model runs at, as pi and vibe name it.
 */
export type ReasoningLevel = "off" | "minimal" | "low" | "medium" | "high";

/** The roles the harness runs, each on a model and a reasoning level of its own (cs26a). */
export const ROLES = ["orchestrator", "toolsmith", "worker", "tester"] as const;
export type Role = (typeof ROLES)[number];

export interface RoleModel {
	provider: string;
	id: string;
	reasoning: ReasoningLevel;
}

export type RoleMap = Record<Role, RoleModel>;

/**
 * Today's configuration: the orchestrator on Mistral Large 4 (founder, 2026-12-16 decision 24a), every
 * other role on DeepSeek V4.1 Flash; no role has a reasoning level set.
 */
export const DEFAULT_ROLE_MODELS: RoleMap = Object.fromEntries(
	ROLES.map((role) => [
		role,
		{
			provider: "mistral",
			id: role === "orchestrator" ? "mistral-large-4-0" : "deepseek-v4-1-flash-1017",
			reasoning: "off",
		},
	]),
) as RoleMap;

/**
 * The role map in force: configured entries win over the default, missing ones stay on today's model.
 * Parsing is tolerant: a malformed entry is the default, not a crash.
 */
export function roleModels(configured?: Partial<Record<Role, Partial<RoleModel>>>): RoleMap {
	const map = { ...DEFAULT_ROLE_MODELS };
	for (const role of ROLES) {
		const entry = configured?.[role];
		if (!entry) continue;
		const id = typeof entry.id === "string" && entry.id.trim() ? entry.id : DEFAULT_ROLE_MODELS[role].id;
		const provider =
			typeof entry.provider === "string" && entry.provider.trim()
				? entry.provider
				: DEFAULT_ROLE_MODELS[role].provider;
		const reasoning = REASONING_LEVELS.includes(entry.reasoning as ReasoningLevel)
			? (entry.reasoning as ReasoningLevel)
			: DEFAULT_ROLE_MODELS[role].reasoning;
		map[role] = { provider, id, reasoning };
	}
	return map;
}

/** Reasoning levels a role may ask for, the same five pi's sessions accept. */
export const REASONING_LEVELS: ReasoningLevel[] = ["off", "minimal", "low", "medium", "high"];

/** The model a role runs on. */
export function modelForRole(role: Role, configured?: Partial<Record<Role, Partial<RoleModel>>>): RoleModel {
	return roleModels(configured)[role];
}

/** Shadow list price for DeepSeek V4.1 Flash ($0.30/M input, a tenth for cache hits, $1.20/M output). */
export function estimateDeepSeekFlashUsd(inputTokens: number, outputTokens: number, cachedTokens = 0): number {
	return ((inputTokens - cachedTokens) * 0.3 + cachedTokens * 0.03 + outputTokens * 1.2) / 1_000_000;
}

/** A model's shadow list price in dollars per million tokens. */
export interface ShadowPrice {
	inputPerM: number;
	/** Cache-hit input, the tenth-rate DeepSeek prices on its own. */
	cachedInputPerM: number;
	outputPerM: number;
}

/**
 * Shadow prices for the ids the Vibe subscription's catalog offers (docs/plans/2026-12-16-power-up-testing.md
 * §a). Only DeepSeek V4.1 Flash has a published list price behind it; the flagship-class ids do not, and
 * an estimate invented for them would be worse than none.
 */
export const SHADOW_PRICES: Record<string, ShadowPrice> = {
	"deepseek-v4-1-flash-1017": { inputPerM: 0.3, cachedInputPerM: 0.03, outputPerM: 1.2 },
};

/** Every model id the subscription's catalog offers today. */
export const CATALOG_MODELS = [
	"mistral-large-4-0",
	"zai-glm-5-3",
	"zai-glm-5-3-flash",
	"deepseek-v4-1-flash-1017",
] as const;

/**
 * A model's shadow cost, or undefined when the catalogue has no list price for it: an unpriced model is
 * reported as unpriced, never costed at zero (which would read as free).
 */
export function estimateModelUsd(
	id: string,
	inputTokens: number,
	outputTokens: number,
	cachedTokens = 0,
): number | undefined {
	const price = SHADOW_PRICES[id];
	if (!price) return undefined;
	return (
		((inputTokens - cachedTokens) * price.inputPerM +
			cachedTokens * price.cachedInputPerM +
			outputTokens * price.outputPerM) /
		1_000_000
	);
}

export type PricedModel =
	| { id: string; priced: true; price: ShadowPrice }
	| { id: string; priced: false; reason: "unpriced" };

/** What the harness can say about each catalogue id's price, unpriced ones said out loud. */
export function priceList(ids: readonly string[] = CATALOG_MODELS): PricedModel[] {
	return ids.map((id) => {
		const price = SHADOW_PRICES[id];
		return price ? { id, priced: true, price } : { id, priced: false, reason: "unpriced" };
	});
}

/** One line per unpriced id, for an outcome file or a report. Empty when every id is priced. */
export function unpricedNote(ids: readonly string[] = CATALOG_MODELS): string {
	const missing = ids.filter((id) => !SHADOW_PRICES[id]);
	return missing.length ? `unpriced (no shadow price, not zero): ${missing.join(", ")}` : "";
}

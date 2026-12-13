/** The backend model the workers run on, and its shadow list price (the adapters' concern, not core's). */
export const WORKER_MODEL = {
	provider: "mistral",
	id: "deepseek-v4-1-flash-1017",
};

/** Shadow list price for DeepSeek V4.1 Flash ($0.30/M input, a tenth for cache hits, $1.20/M output). */
export function estimateDeepSeekFlashUsd(inputTokens: number, outputTokens: number, cachedTokens = 0): number {
	return ((inputTokens - cachedTokens) * 0.3 + cachedTokens * 0.03 + outputTokens * 1.2) / 1_000_000;
}

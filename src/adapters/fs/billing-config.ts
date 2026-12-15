/**
 * Outbound config adapter for hexagonal billing buckets, default backend, pace policy, and goals.
 * Reads and updates `harness.config.json` (or HARNESS_CONFIG env path) with a safe fallback when absent.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type BillingBucket, type PaceGoal, type PacePolicy, selectActiveBucket } from "../../core/budget-pace.ts";
import { type Portfolio, parsePortfolio } from "../../core/portfolio.ts";
import type { Backend } from "../../core/worker-port.ts";

export interface HarnessBillingConfig {
	defaultBackend?: Backend;
	policy?: PacePolicy;
	portfolio?: Portfolio;
	buckets: BillingBucket[];
	goals: PaceGoal[];
}

const DEFAULT_CONFIG_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "harness.config.json");

export function resolveBillingConfigPath(configPath?: string): string {
	return configPath ?? process.env.HARNESS_CONFIG ?? DEFAULT_CONFIG_PATH;
}

export function loadBillingConfig(configPath?: string): HarnessBillingConfig {
	const p = resolveBillingConfigPath(configPath);
	if (!existsSync(p)) return { buckets: [], goals: [] };
	try {
		const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<HarnessBillingConfig>;
		const defaultBackend =
			raw.defaultBackend === "pi" || raw.defaultBackend === "vibe" ? raw.defaultBackend : undefined;
		const policy = raw.policy && typeof raw.policy === "object" ? raw.policy : undefined;
		return {
			defaultBackend,
			policy,
			portfolio: parsePortfolio(raw.portfolio, policy?.projectWeights),
			buckets: Array.isArray(raw.buckets) ? raw.buckets : [],
			goals: Array.isArray(raw.goals) ? raw.goals : [],
		};
	} catch {
		return { buckets: [], goals: [] };
	}
}

/**
 * Reads the founder's portfolio from the `portfolio` block in `harness.config.json`.
 * Absent or unreadable, it degrades to `policy.projectWeights` instead of throwing.
 */
export function loadPortfolio(configPath?: string): Portfolio {
	const p = resolveBillingConfigPath(configPath);
	let policyWeights: Record<string, number> | undefined;
	if (existsSync(p)) {
		try {
			const raw = JSON.parse(readFileSync(p, "utf8")) as { policy?: PacePolicy; portfolio?: unknown };
			policyWeights = raw.policy?.projectWeights;
			return parsePortfolio(raw.portfolio, policyWeights);
		} catch {
			// fall through to the defaults below
		}
	}
	return parsePortfolio(undefined, policyWeights);
}

/**
 * Persists a synced `spentEur` reading for a billing bucket in `harness.config.json`.
 * Returns the updated config, or null if the file or bucket does not exist.
 */
export function updateBucketSpent(
	bucketId: string,
	spentEur: number,
	configPath?: string,
): HarnessBillingConfig | null {
	if (!Number.isFinite(spentEur) || spentEur < 0) return null;
	const p = resolveBillingConfigPath(configPath);
	if (!existsSync(p)) return null;
	const cfg = loadBillingConfig(p);
	const bucket = cfg.buckets.find((b) => b.id === bucketId);
	if (!bucket) return null;
	bucket.spentEur = Math.round(spentEur * 100) / 100;
	writeFileSync(p, `${JSON.stringify(cfg, null, 2)}\n`);
	return cfg;
}

/**
 * Resolves the default backend from env → explicit config.defaultBackend → healthiest billing bucket → "pi".
 * Explicit CLI `--backend` flags always win over this default.
 */
export function resolveConfiguredBackend(
	env: Record<string, string | undefined> = process.env,
	configPath?: string,
	nowMs = Date.now(),
): Backend {
	if (env.HARNESS_BACKEND === "pi" || env.HARNESS_BACKEND === "vibe") return env.HARNESS_BACKEND;
	const cfg = loadBillingConfig(configPath);
	if (cfg.defaultBackend) return cfg.defaultBackend;
	const active = selectActiveBucket(cfg.buckets, nowMs);
	return active?.bucket.backend ?? "pi";
}

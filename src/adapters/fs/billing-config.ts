/**
 * Outbound config adapter for hexagonal billing buckets, default backend, and pace goals.
 * Reads `harness.config.json` (or HARNESS_CONFIG env path) with a safe fallback when absent.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type BillingBucket, type PaceGoal, selectActiveBucket } from "../../core/budget-pace.ts";
import type { Backend } from "../../core/worker-port.ts";

export interface HarnessBillingConfig {
	defaultBackend?: Backend;
	buckets: BillingBucket[];
	goals: PaceGoal[];
}

const DEFAULT_CONFIG_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "harness.config.json");

export function loadBillingConfig(configPath?: string): HarnessBillingConfig {
	const p = configPath ?? process.env.HARNESS_CONFIG ?? DEFAULT_CONFIG_PATH;
	if (!existsSync(p)) return { buckets: [], goals: [] };
	try {
		const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<HarnessBillingConfig>;
		const defaultBackend =
			raw.defaultBackend === "pi" || raw.defaultBackend === "vibe" ? raw.defaultBackend : undefined;
		return {
			defaultBackend,
			buckets: Array.isArray(raw.buckets) ? raw.buckets : [],
			goals: Array.isArray(raw.goals) ? raw.goals : [],
		};
	} catch {
		return { buckets: [], goals: [] };
	}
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

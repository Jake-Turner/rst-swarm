#!/usr/bin/env node
/**
 * Pace Planner CLI: computes daily token/€ pacing across billing buckets and suggests a
 * balanced Big / Large / Small activity mix aligned to your goals.
 *
 * Usage:
 *   node src/swarms/pace.ts [--json] [--config <path>]
 */
import { formatPaceBrief, planPace } from "../core/budget-pace.ts";
import { loadBillingConfig } from "../adapters/fs/billing-config.ts";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const cfgIdx = args.indexOf("--config");
const cfgPath = cfgIdx >= 0 ? args[cfgIdx + 1] : undefined;

const cfg = loadBillingConfig(cfgPath);
const plan = planPace({ buckets: cfg.buckets, goals: cfg.goals, nowMs: Date.now() });

if (asJson) {
	console.log(JSON.stringify({ plan, brief: formatPaceBrief(plan) }, null, 2));
} else {
	console.log(formatPaceBrief(plan));
}

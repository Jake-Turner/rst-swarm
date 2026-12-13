#!/usr/bin/env node
/**
 * Pace Planner CLI: computes daily token/€ pacing across billing buckets and suggests a
 * discipline-tilted wave (RST Four Frames + Round-Earth spheres + iterative builds & audits)
 * across projects.
 *
 * Usage:
 *   node src/swarms/pace.ts [--json] [--config <path>] [--spent <eur>] [--bucket <id>] [--min-explore <0..1>]
 */
import { loadBillingConfig, updateBucketSpent } from "../adapters/fs/billing-config.ts";
import { formatPaceBrief, planPace, selectActiveBucket } from "../core/budget-pace.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};

const asJson = args.includes("--json");
const cfgPath = flag("--config");
const spentArg = flag("--spent");
const bucketArg = flag("--bucket");
const minExploreArg = flag("--min-explore");

let cfg = loadBillingConfig(cfgPath);
const nowMs = Date.now();

if (spentArg !== undefined) {
	const parsed = Number.parseFloat(spentArg);
	const targetId = bucketArg ?? selectActiveBucket(cfg.buckets, nowMs)?.bucket.id;
	if (targetId && Number.isFinite(parsed) && parsed >= 0) {
		cfg = updateBucketSpent(targetId, parsed, cfgPath) ?? cfg;
	}
}

const minExploreOverride = minExploreArg !== undefined ? Number.parseFloat(minExploreArg) : undefined;
const policy = {
	...cfg.policy,
	...(minExploreOverride !== undefined && Number.isFinite(minExploreOverride)
		? { minExploreShare: minExploreOverride }
		: {}),
};

const plan = planPace({ buckets: cfg.buckets, goals: cfg.goals, nowMs, policy });

if (asJson) {
	console.log(JSON.stringify({ plan, brief: formatPaceBrief(plan) }, null, 2));
} else {
	console.log(formatPaceBrief(plan));
}

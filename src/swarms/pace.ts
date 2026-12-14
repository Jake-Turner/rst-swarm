#!/usr/bin/env node
/**
 * Pace Planner CLI: computes daily token/€ pacing across billing buckets and suggests a
 * discipline-tilted wave (RST Four Frames + Round-Earth spheres + iterative builds & audits)
 * across projects.
 *
 * Usage:
 *   node src/swarms/pace.ts [--json] [--config <path>] [--spent <eur>] [--bucket <id>] [--min-explore <0..1>]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadBillingConfig, updateBucketSpent } from "../adapters/fs/billing-config.ts";
import {
	deriveFeedbackGoals,
	type FeedbackOutlookCharter,
	type FeedbackVaultRisk,
	filterCompletedGoals,
	formatPaceBrief,
	planPace,
	selectActiveBucket,
} from "../core/budget-pace.ts";
import type { ProductElementNote } from "../core/htsm-vault.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};

const asJson = args.includes("--json");
const noDynamic = args.includes("--no-dynamic");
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

function loadSeenActivityIds(): Set<string> {
	const seen = new Set<string>();
	const inboxPath = process.env.ENGINE_INBOX_FILE ?? join(homedir(), "dev", "TTech-project", "engine", "inbox.jsonl");
	if (existsSync(inboxPath)) {
		for (const line of readFileSync(inboxPath, "utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				const row = JSON.parse(line) as { id?: string; project?: string };
				const id = String(row.id ?? "");
				if (!id) continue;
				seen.add(id);
				// Extract <activityId> from wave-<project>-<activityId>-<ts>
				const m = id.match(/^wave-[a-z0-9]+-(.+)-[a-z0-9]{6,10}$/);
				if (m?.[1]) seen.add(m[1]);
			} catch {
				// ignore
			}
		}
	}
	return seen;
}

function loadDynamicFeedback(): { vaultRisks: FeedbackVaultRisk[]; outlookCharters: FeedbackOutlookCharter[] } {
	const harnessRoot = resolve(import.meta.dirname, "..", "..");
	const vaultRoot = resolve(process.env.HARNESS_VAULT_DIR ?? join(harnessRoot, "vault"));
	const vaultRisks: FeedbackVaultRisk[] = [];
	if (existsSync(vaultRoot)) {
		for (const proj of readdirSync(vaultRoot).sort()) {
			const peDir = join(vaultRoot, proj, "product-elements");
			if (!existsSync(peDir) || !statSync(peDir).isDirectory()) continue;
			for (const f of readdirSync(peDir).sort()) {
				if (!f.endsWith(".json")) continue;
				try {
					const note = JSON.parse(readFileSync(join(peDir, f), "utf8")) as ProductElementNote;
					for (const r of note.openRisks ?? []) {
						if (r.status !== "open") continue;
						vaultRisks.push({
							project: note.project || proj,
							subsystemId: note.id,
							subsystemTitle: note.title,
							riskId: r.id,
							risk: r.risk,
							oracle: r.oracle,
						});
					}
				} catch {
					// ignore
				}
			}
		}
	}
	const outlookCharters: FeedbackOutlookCharter[] = [];
	const coachingPath = join(harnessRoot, "runs", "coaching-log.jsonl");
	if (existsSync(coachingPath)) {
		for (const line of readFileSync(coachingPath, "utf8").split("\n").reverse()) {
			if (!line.trim()) continue;
			try {
				const row = JSON.parse(line) as {
					runId?: string;
					tester?: string;
					outlook?: Array<{ title?: string; charter?: string; sfdpotDimension?: string; hiccupsLens?: string }>;
				};
				const tester = String(row.tester ?? "");
				const project = tester.includes("jobfind") ? "jobfind" : tester.includes("harness") ? "harness" : "ttech";
				for (const o of row.outlook ?? []) {
					if (!o.title || !o.charter) continue;
					outlookCharters.push({
						project,
						runId: String(row.runId ?? ""),
						title: o.title,
						charter: o.charter,
						sfdpotDimension: String(o.sfdpotDimension ?? "Function"),
						hiccupsLens: String(o.hiccupsLens ?? "Claims"),
					});
				}
			} catch {
				// ignore
			}
		}
	}
	return { vaultRisks, outlookCharters };
}

const minExploreOverride = minExploreArg !== undefined ? Number.parseFloat(minExploreArg) : undefined;
const policy = {
	...cfg.policy,
	...(minExploreOverride !== undefined && Number.isFinite(minExploreOverride)
		? { minExploreShare: minExploreOverride }
		: {}),
};

let goals = cfg.goals;
if (!noDynamic) {
	const seenIds = loadSeenActivityIds();
	const feedbackGoals = deriveFeedbackGoals(loadDynamicFeedback());
	const combined = filterCompletedGoals([...feedbackGoals, ...cfg.goals], seenIds);
	if (combined.length > 0) goals = combined;
}

const plan = planPace({ buckets: cfg.buckets, goals, nowMs, policy });

if (asJson) {
	console.log(JSON.stringify({ plan, brief: formatPaceBrief(plan) }, null, 2));
} else {
	console.log(formatPaceBrief(plan));
}

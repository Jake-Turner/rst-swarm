/**
 * Hexagonal budget & pace planner (pure core, zero I/O).
 * Decides which billing bucket (subscription vs metered API) to draw from and packs a
 * balanced Big / Large / Small activity mix to spend remaining allowance productively by reset date.
 */
import type { Backend } from "./worker-port.ts";

export type BillingKind = "subscription" | "metered";
export type ActivitySize = "big" | "large" | "small";
export type ActivityKind = "explore" | "build" | "bestof" | "harness" | "experiment";

export interface BillingBucket {
	id: string;
	label: string;
	backend: Backend;
	billing: BillingKind;
	model?: string;
	allowanceEur: number;
	spentEur: number;
	/** ISO date string (YYYY-MM-DD) when the allowance resets. */
	resetsOn: string;
	dailyCapEur?: number;
	enabled?: boolean;
}

export interface PaceActivity {
	id: string;
	size: ActivitySize;
	title: string;
	estCostEur: number;
	kind: ActivityKind;
	repeatable?: boolean;
}

export interface PaceGoal {
	id: string;
	title: string;
	weight: number;
	activities: PaceActivity[];
}

export interface BucketStatus {
	bucket: BillingBucket;
	remainingEur: number;
	daysLeft: number;
	targetDailyEur: number;
}

export interface PlannedActivity {
	goalId: string;
	goalTitle: string;
	activity: PaceActivity;
	count: number;
	totalEur: number;
}

export interface PacePlan {
	nowIso: string;
	buckets: BucketStatus[];
	activeBucket: BucketStatus | null;
	dailyBudgetEur: number;
	plannedEur: number;
	leftoverEur: number;
	picked: PlannedActivity[];
}

const MS_PER_DAY = 86_400_000;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function daysUntilReset(resetsOn: string, nowMs: number): number {
	const resetMs = Date.parse(resetsOn.includes("T") ? resetsOn : `${resetsOn}T00:00:00Z`);
	if (!Number.isFinite(resetMs)) return 1;
	return Math.max(1, Math.ceil((resetMs - nowMs) / MS_PER_DAY));
}

export function evaluateBucket(bucket: BillingBucket, nowMs: number): BucketStatus {
	const remainingEur = round2(Math.max(0, bucket.allowanceEur - bucket.spentEur));
	const daysLeft = daysUntilReset(bucket.resetsOn, nowMs);
	const rawDaily = remainingEur / daysLeft;
	const capped = bucket.dailyCapEur !== undefined ? Math.min(rawDaily, bucket.dailyCapEur) : rawDaily;
	return {
		bucket,
		remainingEur,
		daysLeft,
		targetDailyEur: round2(Math.max(0, capped)),
	};
}

/**
 * Selects the healthiest enabled bucket: subscription credits always outrank metered API
 * so flat-rate allowances are used before metered spend; ties break by remaining headroom.
 */
export function selectActiveBucket(buckets: readonly BillingBucket[], nowMs: number): BucketStatus | null {
	const candidates = buckets
		.filter((b) => b.enabled !== false)
		.map((b) => evaluateBucket(b, nowMs))
		.filter((s) => s.remainingEur > 0);
	if (candidates.length === 0) return null;
	candidates.sort((a, b) => {
		const aSub = a.bucket.billing === "subscription" ? 1 : 0;
		const bSub = b.bucket.billing === "subscription" ? 1 : 0;
		if (aSub !== bSub) return bSub - aSub;
		return b.remainingEur - a.remainingEur;
	});
	return candidates[0]!;
}

/**
 * Packs a balanced Big / Large / Small daily menu within the active bucket's daily target:
 * pass 1 picks at most one "big" activity, pass 2 picks up to one "large" per goal (by weight),
 * pass 3 fills remaining headroom with "small" activities across goals (respecting `repeatable`).
 */
export function planPace(input: {
	buckets: readonly BillingBucket[];
	goals: readonly PaceGoal[];
	nowMs: number;
}): PacePlan {
	const bucketStates = input.buckets.map((b) => evaluateBucket(b, input.nowMs));
	const activeBucket = selectActiveBucket(input.buckets, input.nowMs);
	const dailyBudgetEur = activeBucket ? activeBucket.targetDailyEur : 0;
	const sortedGoals = [...input.goals].sort((a, b) => b.weight - a.weight);

	const pickedMap = new Map<string, PlannedActivity>();
	let spent = 0;

	const tryAdd = (goal: PaceGoal, act: PaceActivity): boolean => {
		if (act.estCostEur <= 0) return false;
		if (round2(spent + act.estCostEur) > dailyBudgetEur) return false;
		const key = `${goal.id}:${act.id}`;
		const existing = pickedMap.get(key);
		if (existing && !act.repeatable) return false;
		if (existing) {
			existing.count += 1;
			existing.totalEur = round2(existing.totalEur + act.estCostEur);
		} else {
			pickedMap.set(key, {
				goalId: goal.id,
				goalTitle: goal.title,
				activity: act,
				count: 1,
				totalEur: round2(act.estCostEur),
			});
		}
		spent = round2(spent + act.estCostEur);
		return true;
	};

	// Pass 1: one anchor "big" activity from the highest-weighted goal that fits
	for (const g of sortedGoals) {
		const big = g.activities.find((a) => a.size === "big");
		if (big && tryAdd(g, big)) break;
	}

	// Pass 2: one "large" activity per goal in priority order
	for (const g of sortedGoals) {
		for (const act of g.activities.filter((a) => a.size === "large")) {
			if (tryAdd(g, act)) break;
		}
	}

	// Pass 3: round-robin "small" activities across goals until budget fills or no activity fits
	const maxSmallRounds = 12;
	for (let round = 0; round < maxSmallRounds; round++) {
		let addedAny = false;
		for (const g of sortedGoals) {
			for (const act of g.activities.filter((a) => a.size === "small")) {
				if (tryAdd(g, act)) {
					addedAny = true;
					break;
				}
			}
		}
		if (!addedAny) break;
	}

	return {
		nowIso: new Date(input.nowMs).toISOString(),
		buckets: bucketStates,
		activeBucket,
		dailyBudgetEur,
		plannedEur: round2(spent),
		leftoverEur: round2(Math.max(0, dailyBudgetEur - spent)),
		picked: [...pickedMap.values()],
	};
}

/** Formats a compact prompt brief for a small frontier decision turn to turn the pace plan into concrete tasks. */
export function formatPaceBrief(plan: PacePlan): string {
	const lines: string[] = [];
	if (!plan.activeBucket) {
		return "No enabled billing bucket has remaining allowance.";
	}
	const ab = plan.activeBucket;
	lines.push(
		`Active bucket: ${ab.bucket.label} (${ab.bucket.backend}/${ab.bucket.billing}) — €${ab.remainingEur.toFixed(2)} remaining over ${ab.daysLeft} day(s) → target €${plan.dailyBudgetEur.toFixed(2)}/day.`,
	);
	const other = plan.buckets.filter((b) => b.bucket.id !== ab.bucket.id);
	if (other.length) {
		lines.push(
			`Other buckets: ${other.map((b) => `${b.bucket.label}: €${b.remainingEur.toFixed(2)} left (${b.bucket.billing})`).join("; ")}.`,
		);
	}
	lines.push(`Suggested today's mix (€${plan.plannedEur.toFixed(2)} / €${plan.dailyBudgetEur.toFixed(2)}):`);
	for (const p of plan.picked) {
		const mult = p.count > 1 ? ` ×${p.count}` : "";
		lines.push(
			`- [${p.activity.size.toUpperCase()} · ${p.activity.kind}] ${p.activity.title}${mult} (~€${p.totalEur.toFixed(2)}) — Goal: ${p.goalTitle}`,
		);
	}
	return lines.join("\n");
}

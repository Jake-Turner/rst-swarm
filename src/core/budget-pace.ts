/**
 * Hexagonal budget & pace planner (pure core, zero I/O).
 *
 * Selects the healthiest billing bucket (subscription credits before metered API) and packs a
 * discipline-tilted daily wave grounded in Rapid Software Testing (Four Frames: Intention,
 * Discipline, Testability, Realization; Round-Earth Test Strategy: Surface, Subterranean,
 * Platform) paired with iterative value builds and prospect audits across projects.
 */
import { canonicalSubsystem } from "./decision-loop.ts";
import { canonicalSubsystemId } from "./territory-map.ts";
import type { ItemValue } from "./work-ledger.ts";
import type { Backend } from "./worker-port.ts";

export type BillingKind = "subscription" | "metered";
export type ActivitySize = "big" | "large" | "small";
export type ActivityKind = "explore" | "build" | "audit" | "polish";
export type RstFrame = "intention" | "discipline" | "testability" | "realization";
export type RoundEarthSphere = "surface" | "subterranean" | "platform";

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
	/** RST Four Frames lens (Bolton 2025). */
	frame?: RstFrame;
	/** Round-Earth Test Strategy sphere (Bach 2018): risk grows toward the user. */
	sphere?: RoundEarthSphere;
	/** Governing ADR or implementation plan path. */
	planRef?: string;
	/** Short boundary statement: what is in scope and what is explicitly excluded. */
	scope?: string;
	/** Named heuristic oracles used to recognise problems (never just "the spec"). */
	oracles?: string[];
	repeatable?: boolean;
	/** What the work is worth: which mission step it serves, who benefits, what waiting costs. */
	value?: ItemValue;
	/** Canonical area ids this activity would unblock (Task 3: testability work names its area). */
	unlocks?: string[];
}

export interface PaceGoal {
	id: string;
	title: string;
	/** Target repository / project key (e.g. "ttech", "harness", "jobfind"). */
	project?: string;
	/** Default governing plan or ADR path for this goal. */
	planRef?: string;
	/** High-level scope boundary for this goal. */
	scope?: string;
	weight: number;
	activities: PaceActivity[];
}

export interface PacePolicy {
	/**
	 * Minimum share of the daily budget reserved for deep RST exploration (`kind: "explore"`)
	 * before build/audit/polish items consume remaining headroom. Default: 0.45 (45%).
	 */
	minExploreShare?: number;
	/** Maximum number of `size: "big"` builds in one daily wave to protect review quality. Default: 1. */
	maxBigBuilds?: number;
	/**
	 * Business-impact multipliers per project key (e.g. `{ ttech: 3.0, harness: 1.0, jobfind: 0.5 }`).
	 * Applied uniformly to static goals and dynamic Vault/Debrief feedback goals.
	 */
	projectWeights?: Record<string, number>;
	/**
	 * Maximum number of open HTSM Vault risk-fix builds to pack in one wave (prioritised by
	 * effective project weight + open risk backlog). Default: 4.
	 */
	maxRiskFixes?: number;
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
	project: string;
	planRef?: string;
	scope?: string;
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
	exploreEur: number;
	exploreShare: number;
	byKind: Record<string, number>;
	byProject: Record<string, number>;
	byFrame: Record<string, number>;
	bySphere: Record<string, number>;
	picked: PlannedActivity[];
}

const MS_PER_DAY = 86_400_000;
const DEFAULT_MIN_EXPLORE_SHARE = 0.45;
const DEFAULT_MAX_BIG_BUILDS = 1;
const DEFAULT_MAX_RISK_FIXES = 4;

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
 * Packs a discipline-tilted daily wave within the active bucket's daily target:
 * - Pass 1 (Deep Exploration Floor): reserves `minExploreShare` (default 45%) for `explore`
 *   activities across goals, prioritising Round-Earth sphere diversity (`surface`, `subterranean`,
 *   `platform`) and RST Four Frames (`realization`, `testability`, `intention`, `discipline`).
 * - Pass 2 (Big Iterative Value Builds): picks at most `maxBigBuilds` (default 1) big build plus
 *   large builds across projects by goal weight.
 * - Pass 3 (Prospect Audits, Polish & Remaining Exploration): round-robins remaining non-big
 *   activities (including repeatable audits/polish/explore) across projects until budget fills.
 */
export function planPace(input: {
	buckets: readonly BillingBucket[];
	goals: readonly PaceGoal[];
	nowMs: number;
	policy?: PacePolicy;
}): PacePlan {
	const bucketStates = input.buckets.map((b) => evaluateBucket(b, input.nowMs));
	const activeBucket = selectActiveBucket(input.buckets, input.nowMs);
	const dailyBudgetEur = activeBucket ? activeBucket.targetDailyEur : 0;
	const projectWeights = input.policy?.projectWeights ?? {};
	const effectiveWeight = (g: PaceGoal): number => g.weight * (projectWeights[g.project ?? g.id] ?? 1);
	const sortedGoals = [...input.goals].sort((a, b) => effectiveWeight(b) - effectiveWeight(a));

	const minExploreShare = Math.min(1, Math.max(0, input.policy?.minExploreShare ?? DEFAULT_MIN_EXPLORE_SHARE));
	const maxBigBuilds = Math.max(0, input.policy?.maxBigBuilds ?? DEFAULT_MAX_BIG_BUILDS);
	const maxRiskFixes = Math.max(0, input.policy?.maxRiskFixes ?? DEFAULT_MAX_RISK_FIXES);
	const exploreFloorEur = round2(dailyBudgetEur * minExploreShare);

	const pickedMap = new Map<string, PlannedActivity>();
	let spent = 0;
	let exploreSpent = 0;
	let bigBuildsPicked = 0;

	const tryAdd = (goal: PaceGoal, act: PaceActivity): boolean => {
		if (act.estCostEur <= 0) return false;
		if (round2(spent + act.estCostEur) > dailyBudgetEur) return false;
		if (act.kind === "build" && act.size === "big" && bigBuildsPicked >= maxBigBuilds) return false;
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
				project: goal.project ?? goal.id,
				planRef: act.planRef ?? goal.planRef,
				scope: act.scope ?? goal.scope,
				activity: act,
				count: 1,
				totalEur: round2(act.estCostEur),
			});
		}
		spent = round2(spent + act.estCostEur);
		if (act.kind === "explore") exploreSpent = round2(exploreSpent + act.estCostEur);
		if (act.kind === "build" && act.size === "big") bigBuildsPicked += 1;
		return true;
	};

	// Pass 1: Deep RST exploration floor — sweep Round-Earth spheres & goals for coverage breadth
	const sphereOrder: (RoundEarthSphere | undefined)[] = ["surface", "subterranean", "platform", undefined];
	for (const targetSphere of sphereOrder) {
		if (exploreSpent >= exploreFloorEur) break;
		for (const g of sortedGoals) {
			if (exploreSpent >= exploreFloorEur) break;
			const match = g.activities.find(
				(a) =>
					a.kind === "explore" &&
					(targetSphere === undefined ? true : a.sphere === targetSphere) &&
					!pickedMap.has(`${g.id}:${a.id}`),
			);
			if (match) tryAdd(g, match);
		}
	}
	// Top up exploration floor if still short, using any remaining explore activities
	if (exploreSpent < exploreFloorEur) {
		for (let round = 0; round < 6 && exploreSpent < exploreFloorEur; round++) {
			let addedAny = false;
			for (const g of sortedGoals) {
				if (exploreSpent >= exploreFloorEur) break;
				for (const act of g.activities.filter((a) => a.kind === "explore")) {
					if (tryAdd(g, act)) {
						addedAny = true;
						break;
					}
				}
			}
			if (!addedAny) break;
		}
	}

	// Pass 2: Open HTSM Vault risk-fix builds first (weighted by business impact & backlog),
	// then big iterative value builds (capped by maxBigBuilds), then large builds across projects
	let riskFixesPicked = 0;
	for (const g of sortedGoals) {
		if (!g.id.startsWith("vault-risks-")) continue;
		for (const act of g.activities.filter((a) => a.kind === "build" && a.size === "large")) {
			if (riskFixesPicked >= maxRiskFixes) break;
			if (tryAdd(g, act)) riskFixesPicked += 1;
		}
		if (riskFixesPicked >= maxRiskFixes) break;
	}
	for (const g of sortedGoals) {
		const bigBuild = g.activities.find((a) => a.kind === "build" && a.size === "big");
		if (bigBuild && tryAdd(g, bigBuild)) break;
	}
	for (const g of sortedGoals) {
		if (g.id.startsWith("vault-risks-")) continue;
		for (const act of g.activities.filter((a) => a.kind === "build" && a.size === "large")) {
			if (tryAdd(g, act)) break;
		}
	}

	// Pass 3: Prospect audits, polish, small builds, and repeatable exploration round-robin across goals
	const maxFillRounds = 16;
	for (let round = 0; round < maxFillRounds; round++) {
		let addedAny = false;
		for (const g of sortedGoals) {
			const candidates = g.activities.filter(
				(a) =>
					a.kind === "audit" ||
					a.kind === "polish" ||
					(a.kind === "explore" && a.size !== "big") ||
					(a.kind === "build" && a.size === "small"),
			);
			for (const act of candidates) {
				if (tryAdd(g, act)) {
					addedAny = true;
					break;
				}
			}
		}
		if (!addedAny) break;
	}

	const picked = [...pickedMap.values()];
	const byKind: Record<string, number> = {};
	const byProject: Record<string, number> = {};
	const byFrame: Record<string, number> = {};
	const bySphere: Record<string, number> = {};
	for (const p of picked) {
		byKind[p.activity.kind] = round2((byKind[p.activity.kind] ?? 0) + p.totalEur);
		byProject[p.project] = round2((byProject[p.project] ?? 0) + p.totalEur);
		if (p.activity.frame) {
			byFrame[p.activity.frame] = round2((byFrame[p.activity.frame] ?? 0) + p.totalEur);
		}
		if (p.activity.sphere) {
			bySphere[p.activity.sphere] = round2((bySphere[p.activity.sphere] ?? 0) + p.totalEur);
		}
	}

	return {
		nowIso: new Date(input.nowMs).toISOString(),
		buckets: bucketStates,
		activeBucket,
		dailyBudgetEur,
		plannedEur: round2(spent),
		leftoverEur: round2(Math.max(0, dailyBudgetEur - spent)),
		exploreEur: round2(exploreSpent),
		exploreShare: spent > 0 ? round2(exploreSpent / spent) : 0,
		byKind,
		byProject,
		byFrame,
		bySphere,
		picked,
	};
}

function fmtMap(map: Record<string, number>): string {
	return Object.entries(map)
		.sort((a, b) => b[1] - a[1])
		.map(([k, v]) => `${k} €${v.toFixed(2)}`)
		.join(" · ");
}

/** Formats a compact RST-disciplined brief for a decision turn or operator wave approval. */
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
	const pct = Math.round(plan.exploreShare * 100);
	lines.push(
		`Discipline mix (€${plan.plannedEur.toFixed(2)} / €${plan.dailyBudgetEur.toFixed(2)}, exploration ${pct}%): ${fmtMap(plan.byKind)}`,
	);
	if (Object.keys(plan.byProject).length) {
		lines.push(`Cross-project: ${fmtMap(plan.byProject)}`);
	}
	if (Object.keys(plan.byFrame).length || Object.keys(plan.bySphere).length) {
		const parts: string[] = [];
		if (Object.keys(plan.byFrame).length) parts.push(`RST Frames: ${fmtMap(plan.byFrame)}`);
		if (Object.keys(plan.bySphere).length) parts.push(`Round-Earth: ${fmtMap(plan.bySphere)}`);
		lines.push(parts.join(" | "));
	}
	lines.push("Suggested wave:");
	for (const p of plan.picked) {
		const mult = p.count > 1 ? ` ×${p.count}` : "";
		const lens = [p.activity.frame, p.activity.sphere].filter(Boolean).join("/");
		const tag = [p.activity.size.toUpperCase(), p.activity.kind, p.project, lens].filter(Boolean).join(" · ");
		lines.push(`- [${tag}] ${p.activity.title}${mult} (~€${p.totalEur.toFixed(2)})`);
		const meta: string[] = [];
		if (p.planRef) meta.push(`plan: ${p.planRef}`);
		if (p.scope) meta.push(`scope: ${p.scope}`);
		if (p.activity.oracles?.length) meta.push(`oracles: ${p.activity.oracles.join(", ")}`);
		if (meta.length) lines.push(`    ${meta.join(" | ")}`);
	}
	lines.push(
		"RST discipline: every exploration session reports Problem / Example / Oracle + what was NOT looked at (limits); testing stops on judgement, not case count.",
	);
	return lines.join("\n");
}

export interface FeedbackVaultRisk {
	project: string;
	subsystemId: string;
	subsystemTitle: string;
	riskId: string;
	risk: string;
	oracle: string;
}

/** One active testing obstacle: the area it blocks and the seam that would unblock it. */
export interface FeedbackTestabilityObstacle {
	project: string;
	/** Raw or canonical subsystem name; folded with canonicalSubsystem. */
	subsystem: string;
	/** What cannot be observed right now ("unstyled preview iframe", "no offline fixture"). */
	obstacle: string;
	/** The seam to build first: what makes the blind spot observable. */
	seam?: string;
}

export interface FeedbackOutlookCharter {
	project: string;
	runId: string;
	title: string;
	charter: string;
	sfdpotDimension: string;
	hiccupsLens: string;
}

const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 36) || "item";

/**
 * The Seam-Before-Explore guard (docs/decision-loop.md §3.3, Blind spot × Testability): a subsystem
 * whose active testability obstacle keeps it blind is not worth re-exploring — the wave should build
 * the seam that makes it observable first. Returns one entry per blocked canonical subsystem.
 */
export function seamBeforeExplore(obstacles: readonly FeedbackTestabilityObstacle[]): Array<{
	project: string;
	subsystem: string;
	obstacle: string;
	seam?: string;
}> {
	const byArea = new Map<string, { project: string; subsystem: string; obstacle: string; seam?: string }>();
	for (const o of obstacles) {
		const project = o.project.trim();
		const obstacle = o.obstacle.trim();
		if (!project || !obstacle) continue;
		const subsystem = canonicalSubsystem(project, o.subsystem);
		const key = `${project.toLowerCase()}\u0000${subsystem}`;
		const seam = o.seam?.trim();
		const found = byArea.get(key);
		if (!found) {
			byArea.set(key, { project, subsystem, obstacle, ...(seam ? { seam } : {}) });
			continue;
		}
		// Several obstacles on one wall: the seam named in any of them is the one to build.
		if (!found.seam && seam) found.seam = seam;
	}
	return [...byArea.values()].sort(
		(a, b) => a.project.localeCompare(b.project) || a.subsystem.localeCompare(b.subsystem),
	);
}

/**
 * Turns live HTSM Vault open risks, PROOF Debrief outlook charters and active testability obstacles into
 * concrete PaceGoals so exploration results automatically feed forward into Today's Wave. A seam build
 * outranks the charters that would re-explore the very blind spot it unblocks, and no charter survives on
 * a blocked area, so the wave never spends budget on a place it cannot see (Blind spot × Testability).
 */
export function deriveFeedbackGoals(input: {
	vaultRisks: FeedbackVaultRisk[];
	outlookCharters: FeedbackOutlookCharter[];
	testabilityObstacles?: FeedbackTestabilityObstacle[];
}): PaceGoal[] {
	const goals: PaceGoal[] = [];
	const seams = seamBeforeExplore(input.testabilityObstacles ?? []);
	if (seams.length > 0) {
		const byProject = new Map<string, typeof seams>();
		for (const seam of seams) {
			const list = byProject.get(seam.project) ?? [];
			list.push(seam);
			byProject.set(seam.project, list);
		}
		for (const [project, list] of byProject) {
			goals.push({
				id: `testability-seams-${project}`,
				title: `Build Testability Seams (${project})`,
				project,
				planRef: `vault/${project}/INDEX.md`,
				scope: "Seams that make blocked subsystems observable, built before any further blind exploration",
				// A wall beats a risk fix (15+) and any project weighting applied to a lower-weight goal.
				weight: 30,
				activities: list.map((seam) => ({
					id: `seam-${slug(seam.subsystem).slice(0, 24)}`,
					size: "large" as const,
					kind: "build" as const,
					frame: "testability" as const,
					sphere: "surface" as const,
					title: `Build seam [${seam.subsystem}]: ${seam.seam ?? "make it observable"}`,
					estCostEur: 1.2,
					planRef: `vault/${project}/INDEX.md`,
					scope: seam.obstacle.slice(0, 260),
					oracles: [seam.obstacle.slice(0, 120)],
					repeatable: false,
					// The seam is worth building because it unlocks this area for deeper exploration.
					unlocks: [canonicalSubsystemId(project, seam.subsystem)],
				})),
			});
		}
	}
	const blocked = new Set(seams.map((s) => `${s.project.toLowerCase()}\u0000${s.subsystem}`));
	const isBlocked = (project: string, charter: string): boolean => {
		for (const area of blocked) {
			const [blockedProject, subsystem] = area.split("\u0000") as [string, string];
			if (blockedProject !== project.toLowerCase()) continue;
			if (canonicalSubsystem(project, charter) === subsystem) return true;
		}
		return false;
	};

	const risksByProj = new Map<string, FeedbackVaultRisk[]>();
	for (const r of input.vaultRisks) {
		const list = risksByProj.get(r.project) ?? [];
		list.push(r);
		risksByProj.set(r.project, list);
	}
	for (const [project, risks] of risksByProj) {
		goals.push({
			id: `vault-risks-${project}`,
			title: `Fix Open HTSM Vault Risks (${project})`,
			project,
			planRef: `vault/${project}/INDEX.md`,
			scope: "Targeted fixes with regression tests for open risks discovered by RST exploration",
			weight: round2(15 + Math.min(risks.length, 40) * 0.25),
			activities: risks.slice(0, 12).map((r) => ({
				id: `vault-fix-${slug(r.subsystemId).slice(0, 16)}-${slug(r.riskId).slice(0, 20)}`,
				size: "large" as const,
				kind: "build" as const,
				frame: "realization" as const,
				sphere: "surface" as const,
				title: `Fix [${r.subsystemTitle}]: ${r.riskId}`,
				estCostEur: 1.4,
				planRef: `vault/${r.project}/product-elements/${r.subsystemId}.md`,
				scope: r.risk.slice(0, 260),
				oracles: r.oracle ? [r.oracle] : [],
				repeatable: false,
			})),
		});
	}

	const outByProj = new Map<string, FeedbackOutlookCharter[]>();
	for (const o of input.outlookCharters) {
		// Seam first: a charter on a blocked area is a blind re-exploration, so it waits for the seam.
		if (isBlocked(o.project, `${o.title} ${o.charter}`)) continue;
		const list = outByProj.get(o.project) ?? [];
		list.push(o);
		outByProj.set(o.project, list);
	}
	for (const [project, charters] of outByProj) {
		goals.push({
			id: `debrief-outlook-${project}`,
			title: `PROOF Debrief Next Charters (${project})`,
			project,
			planRef: "runs/coaching-log.jsonl",
			scope: "Follow-up charters targeting SFDPOT dark areas and FEW HICCUPS blind spots",
			weight: 8,
			activities: charters.slice(0, 8).map((c) => ({
				id: `outlook-${slug(c.title)}`,
				size: "small" as const,
				kind: "explore" as const,
				frame: "discipline" as const,
				sphere: /time|platform|sandbox|clock/i.test(c.sfdpotDimension)
					? ("platform" as const)
					: ("surface" as const),
				title: `Explore [${c.sfdpotDimension}]: ${c.title}`,
				estCostEur: 0.75,
				planRef: `runs/${c.runId}/debrief.md`,
				scope: c.charter.slice(0, 260),
				oracles: [c.sfdpotDimension, c.hiccupsLens].filter(Boolean),
				repeatable: false,
			})),
		});
	}

	return goals;
}

/**
 * Filters out activities already queued, running, or recently completed so Today's Wave
 * continuously advances rather than re-suggesting the same static items.
 */
export function filterCompletedGoals(goals: PaceGoal[], seenActivityIds: Set<string>): PaceGoal[] {
	if (seenActivityIds.size === 0) return goals;
	return goals
		.map((g) => ({
			...g,
			activities: g.activities.filter((a) => !seenActivityIds.has(a.id)),
		}))
		.filter((g) => g.activities.length > 0);
}

/**
 * The Live Territory Map's data model (docs/decision-loop.md §5): a deterministic graph of
 * project -> canonical subsystem, folded from the per-run `wave-*-outlook-*` sprawl into real areas.
 * Pure: the UI adapter reads vault/ and queue-state.json and hands plain inputs in, this module
 * decides the shape, the fog-of-war fill and the satellite risk beacons. No fs, http or process code.
 */

import { type EvidenceGrade, riskFreshness, type VaultRisk } from "./htsm-vault.ts";
import { DEFAULT_RISK_STALE_SESSIONS } from "./portfolio.ts";

/** Fog of war: how much of a subsystem has actually been examined. */
export type KnowledgeDepth = "untouched" | "skimmed" | "deep" | "blocked";

/** Where a risk sits in the five-dimension factorisation (docs/decision-loop.md §2). */
export type Frame = "realization" | "intention" | "discipline" | "testability";

export type BeaconKind = "realization" | "intention" | "discipline" | "knot" | "calibration";

/** One red/amber/knot/shield satellite hung off a territory node. */
export interface Beacon {
	kind: BeaconKind;
	/** The one-line claim or finding this beacon stands for. */
	label: string;
}

/** A worker currently busy in queue-state.json, tethered to the subsystem it is working on. */
export interface Scout {
	worker: string;
	activity: string;
	elapsedMs: number;
}

/** A branch waiting on, or already using, the Shipping Runway. */
export interface RunwayTicket {
	id: string;
	branch: string;
	sha?: string;
	state: string;
	/** True only once the ticket is verified, i.e. this one can be clicked to ship. */
	shippable?: boolean;
}

/** ShipPort states that belong on the runway: ready to ship, or still in flight. */
const RUNWAY_STATES = new Set(["queued", "merging", "mr_pipeline", "verifying", "verified"]);

/** Whether a ShipPort ticket is runway news at all; terminal states never are. */
export function isOnRunway(state: string): boolean {
	return RUNWAY_STATES.has(state);
}

/** One canonical subsystem: the box on the map, its fog, its satellites. */
export interface TerritoryNode {
	id: string;
	title: string;
	depth: KnowledgeDepth;
	/** Unresolved risks no session has re-checked for a while (see riskFreshness). */
	staleRisks: number;
	beacons: Beacon[];
	scouts: Scout[];
}

export interface TerritoryProject {
	name: string;
	/** Set when a project is really the Shipping Runway rather than a vault-modelled territory. */
	kind: "territory" | "runway";
	nodes: TerritoryNode[];
	runway: RunwayTicket[];
}

export interface TerritoryGraph {
	projects: TerritoryProject[];
	/** Every scout across the map, so the header can show the live pulse without walking the tree. */
	scouts: Scout[];
}

/** One `wave-*-outlook-*` spec folded into a canonical subsystem id. */
export interface SpecFold {
	project: string;
	spec: string;
	title?: string;
}

/** One runtime worker from queue-state.json. */
export interface ScoutInput {
	worker: string;
	activity?: string;
	project?: string;
	/** The task's spec or title, folded to a subsystem like any other. */
	spec?: string;
	title?: string;
	startedAt?: string;
}

/** A row of vault/<project>/decisions.jsonl: a knotted deferral (core/decision-notes.ts). */
export interface DecisionInput {
	project?: string;
	subsystem?: string;
	findingTitle?: string;
}

/** A row of vault/<project>/calibrations.jsonl: a refuted oracle. */
export interface CalibrationInput {
	project?: string;
	subsystem?: string;
	refutedClaim?: string;
}

/** The vault note facts the map needs, in the shape readVault() already produces. */
export interface NodeInput {
	id: string;
	project: string;
	title: string;
	status?: string;
	openRisks?: {
		risk: string;
		oracle?: string;
		status?: string;
		evidence?: EvidenceGrade;
		lastCheckedRun?: string;
	}[];
	/** The sessions this area has had, oldest first: only the stale count reads them. */
	sessions?: string[];
	story?: {
		howIsTheTesting?: { depth?: string; tests?: { depth?: string }; obstacles?: string[] };
	};
}

export interface TerritoryInput {
	notes: NodeInput[];
	/** Specs (running or finished) whose names sprawl; the wave prefixes never become nodes. */
	specs?: SpecFold[];
	scouts?: ScoutInput[];
	decisions?: DecisionInput[];
	calibrations?: CalibrationInput[];
	runway?: RunwayTicket[];
	/** Epoch ms, so elapsed times stay replayable. */
	nowMs: number;
	/** Later sessions before a risk reads as stale; the portfolio's riskStaleSessions by default. */
	riskStaleSessions?: number;
}

/**
 * The canonical subsystems per project. A vault note whose title or id mentions a keyword folds
 * into that area; anything else keeps its own slug, so a new area appears without a code change.
 */
const AREAS: Record<string, { id: string; title: string; match: RegExp }[]> = {
	ttech: [
		{
			id: "portal-and-editor",
			title: "Portal & Editor",
			match: /portal|edit|act-as|role|auth|hero|colour|color|palette|photo|dock|sheet|publish|reload|claim|live-region|screen-reader|conflict|limiter|rate-limit|countdown|stale|composition|vitest|probe|testab|integrate/i,
		},
		{
			id: "public-sites-and-demos",
			title: "Public Sites & Demos",
			match: /site|demo|dental|church|tenant|landing|locale|copy|ark|donate|roof/i,
		},
		{
			id: "outreach-and-billing",
			title: "Outreach & Billing",
			match: /outreach|billing|invoice|pricing|prospect|crm|booking|pecr|audit|funnel|lead/i,
		},
	],
	harness: [
		{ id: "sandbox-and-probes", title: "Sandbox & Probes", match: /sandbox|bwrap|probe|browser|screenshot/i },
		{ id: "pace-and-vault", title: "Pace & Vault", match: /pace|budget|vault|garden|htsm/i },
		{ id: "shipport", title: "ShipPort", match: /ship|lane|merge|runway/i },
	],
	house: [
		{
			id: "cloud-and-api",
			title: "Cloud & API",
			match: /cloud|api|lambda|openapi|release|media|search|poll|transition/i,
		},
		{ id: "edge-and-mqtt", title: "Edge & MQTT", match: /edge|mqtt|wire|contract|dolby|playback|filter/i },
		{ id: "cli-and-ops", title: "CLI & Ops", match: /cli|smoke|infra|deploy|script|ops/i },
	],
	jobfind: [{ id: "pipeline-and-ui", title: "Pipeline & UI", match: /pipeline|sync|scor|ui|adapter|ats/i }],
};

/** Slug a free-text area name with the same rules as htsm-vault's slugify. */
export function slugArea(text: string): string {
	return (
		text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "general"
	);
}

/** `wave-<project>-<spec>-outlook-<stamp>` and friends all sprawl; none is a territory. */
export function isWaveSprawl(name: string): boolean {
	return /^wave-/i.test(name) || /-outlook-/i.test(name);
}

/**
 * Fold one subsystem name into its canonical area id. `wave-*` sprawl and anything unmodelled
 * fall back to their own slug, so the map never loses ground it was told about.
 */
export function canonicalSubsystemId(project: string, name: string): string {
	const clean = name.replace(/^wave-[a-z0-9]+-/i, "").replace(/-outlook-.*$/i, "");
	for (const area of AREAS[project.toLowerCase()] ?? []) {
		if (area.match.test(clean)) return area.id;
	}
	return slugArea(clean);
}

/** A subsystem's human title: the whitelisted area title when it folds, else title-cased. */
export function canonicalSubsystemTitle(project: string, name: string): string {
	const id = canonicalSubsystemId(project, name);
	for (const area of AREAS[project.toLowerCase()] ?? []) {
		if (area.id === id) return area.title;
	}
	return id
		.split("-")
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(" ");
}

const DEPTH_RANK: Record<KnowledgeDepth, number> = { untouched: 0, skimmed: 1, deep: 2, blocked: 3 };

/** A note risk in the shape the freshness rule reads; freshness only needs status and lastCheckedRun. */
const toVaultRisk = (risk: NonNullable<NodeInput["openRisks"]>[number]): VaultRisk => ({
	id: risk.risk,
	risk: risk.risk,
	oracle: risk.oracle ?? "",
	status: (risk.status === "watching" ? "watching" : "open") as VaultRisk["status"],
	evidence: risk.evidence ?? "unknown",
	lastCheckedRun: risk.lastCheckedRun ?? "",
	lastCheckedAt: "",
	firstSeen: "",
	lastSeen: "",
});

/**
 * Fog of war from a testing depth plus the obstacles that stopped observation. A self-reported
 * depth alone is only a claim: 'deep' needs at least one risk proven, or the latest session's
 * debrief to have proven a finding (the prompt's provenClaims already enforce the latter).
 */
export function knowledgeDepth(input: {
	depth?: string;
	obstacles?: string[];
	status?: string;
	/** The area's risks; evidence 'proven' is the only grade that earns 'deep'. */
	risks?: { status?: string; evidence?: EvidenceGrade }[];
}): KnowledgeDepth {
	if (input.status === "blocked" || input.status === "blocked-by-testability") return "blocked";
	if ((input.obstacles?.length ?? 0) > 0) return "blocked";
	if ((input.risks ?? []).some((r) => r.status !== "resolved" && r.evidence === "proven")) return "deep";
	if (input.depth === "deep") return "skimmed";
	if (input.depth === "moderate" || input.depth === "shallow") return "skimmed";
	return "untouched";
}

/** Red beats amber beats knot beats shield when a node can only blink one colour at once. */
const BEACON_RANK: Record<BeaconKind, number> = {
	realization: 0,
	intention: 1,
	discipline: 2,
	knot: 3,
	calibration: 4,
};

function pushBeacon(beacons: Beacon[], beacon: Beacon): void {
	if (beacon.label && !beacons.some((b) => b.kind === beacon.kind && b.label === beacon.label)) beacons.push(beacon);
}

function sortBeacons(beacons: Beacon[]): Beacon[] {
	return beacons.sort((a, b) => BEACON_RANK[a.kind] - BEACON_RANK[b.kind] || a.label.localeCompare(b.label));
}

/**
 * Build the deterministic TerritoryGraph: projects in a stable order, their canonical subsystems
 * deepest-first-then-alphabetical, each with its fog, beacons and live scouts. The runway is its
 * own project only when a ticket is ready or in flight.
 */
export function buildTerritoryGraph(input: TerritoryInput): TerritoryGraph {
	const nodes = new Map<string, Map<string, TerritoryNode>>();
	const projectOf = (name: string) => (name || "general").toLowerCase();
	const nodeFor = (project: string, areaName: string): TerritoryNode => {
		const p = projectOf(project);
		const map = nodes.get(p) ?? new Map<string, TerritoryNode>();
		nodes.set(p, map);
		const id = canonicalSubsystemId(p, areaName);
		const existing = map.get(id);
		if (existing) return existing;
		const node: TerritoryNode = {
			id,
			title: canonicalSubsystemTitle(p, areaName),
			depth: "untouched",
			staleRisks: 0,
			beacons: [],
			scouts: [],
		};
		map.set(id, node);
		return node;
	};

	const staleAfter = input.riskStaleSessions ?? DEFAULT_RISK_STALE_SESSIONS;
	for (const note of input.notes) {
		const node = nodeFor(note.project, note.title || note.id);
		const depth = knowledgeDepth({
			depth: note.story?.howIsTheTesting?.depth,
			obstacles: note.story?.howIsTheTesting?.obstacles,
			status: note.status,
			risks: note.openRisks,
		});
		if (DEPTH_RANK[depth] > DEPTH_RANK[node.depth]) node.depth = depth;
		const sessions = { sessions: note.sessions ?? [] };
		for (const risk of note.openRisks ?? []) {
			if (risk.status === "resolved") continue;
			const kind = /testab|observe|cannot/i.test(risk.risk) ? "discipline" : "realization";
			pushBeacon(node.beacons, { kind, label: risk.risk });
			if (riskFreshness(toVaultRisk(risk), sessions, staleAfter) === "stale") node.staleRisks += 1;
		}
	}

	for (const fold of input.specs ?? []) {
		nodeFor(fold.project ?? "", fold.spec || fold.title || "");
	}

	const scouts: Scout[] = (input.scouts ?? [])
		.map((s) => ({
			worker: s.worker,
			activity: s.activity ?? "",
			elapsedMs: elapsedMs(s.startedAt, input.nowMs),
		}))
		.sort((a, b) => a.worker.localeCompare(b.worker));
	for (const scout of input.scouts ?? []) {
		const node = nodeFor(scout.project ?? "", scout.spec || scout.title || scout.activity || "");
		node.scouts.push(scouts.find((s) => s.worker === scout.worker) as Scout);
	}

	for (const decision of input.decisions ?? []) {
		const node = nodeFor(decision.project ?? "", decision.subsystem || decision.findingTitle || "");
		pushBeacon(node.beacons, { kind: "knot", label: decision.findingTitle ?? "" });
	}

	for (const calibration of input.calibrations ?? []) {
		const node = nodeFor(calibration.project ?? "", calibration.subsystem || calibration.refutedClaim || "");
		pushBeacon(node.beacons, { kind: "calibration", label: calibration.refutedClaim ?? "" });
	}

	const projectRank = (p: string): number => {
		const idx = ["ttech", "harness", "house", "jobfind"].indexOf(p);
		return idx === -1 ? 99 : idx;
	};
	const projects: TerritoryProject[] = [...nodes.keys()]
		.sort((a, b) => projectRank(a) - projectRank(b) || a.localeCompare(b))
		.map((name) => {
			const map = nodes.get(name) as Map<string, TerritoryNode>;
			return {
				name,
				kind: "territory",
				nodes: [...map.values()].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)),
				runway: [],
			};
		});

	const runway = (input.runway ?? [])
		.filter((t) => isOnRunway(t.state))
		.map((t) => ({ ...t, shippable: t.state === "verified" }))
		.sort((a, b) => a.id.localeCompare(b.id));
	if (runway.length > 0) projects.push({ name: "ship", kind: "runway", nodes: [], runway });

	for (const project of projects) for (const node of project.nodes) node.beacons = sortBeacons(node.beacons);
	return { projects, scouts };
}

/** Elapsed time from an ISO start; 0 when the worker never said when it started. */
function elapsedMs(startedAt: string | undefined, nowMs: number): number {
	const started = startedAt ? Date.parse(startedAt) : Number.NaN;
	return Number.isNaN(started) ? 0 : Math.max(0, nowMs - started);
}

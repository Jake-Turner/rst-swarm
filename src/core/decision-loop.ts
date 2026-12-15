/**
 * Pure core for the Notice Board & Territory Map (docs/decision-loop.md §2–§5).
 *
 * RST factors every piece of testing information into five dimensions (Frame, Epistemic state, Founder
 * act, Medium, Re-entry trigger). This module is the domain half of that model: it names the frames,
 * decides when a knotted (deferred) risk wakes on a code change or milestone, folds the per-run
 * `wave-*` sprawl into a handful of canonical territory subsystems, and folds what the Vault, the
 * queue and the ShipPort runway know into one deterministic territory graph — geography for the blink
 * test, not a KPI dashboard.
 *
 * Pure TypeScript only: no filesystem, no processes, no adapters.
 */

export type Frame = "intention" | "discipline" | "testability" | "realization";
export type EpistemicState = "corroborated" | "intermittent" | "hunch" | "blind-spot";
export type FounderAct = "act" | "knot" | "refute";
export type KnowledgeDepth = "untouched" | "skimmed" | "deep" | "blocked";

/** When a knotted deferral comes back: a diff touching (some of) these paths, or a named milestone. */
export interface WakeTrigger {
	paths?: string[];
	milestone?: string;
}

/** One founder decision on one piece of news: frame, how well we know it, what was done, when it wakes. */
export interface DecisionRecord {
	id: string;
	project: string;
	/** A canonical or raw subsystem name; the graph folds it with canonicalSubsystem. */
	subsystem: string;
	frame: Frame;
	epistemic: EpistemicState;
	act: FounderAct;
	/** Impact-first headline, as the founder reads it. */
	title: string;
	/** The founder's or agent's 1-line rationale (why knot, why refute). */
	rationale?: string;
	wakeTrigger?: WakeTrigger;
	/** Who made the call ("agent" for MCP act-then-ratify, "founder" / "pm" for human). */
	by?: string;
	/** ISO timestamp. */
	ts: string;
}

/** Append-only undo event for an act-then-ratify decision (never mutates prior rows). */
export interface DecisionUndoRecord {
	kind: "undo";
	targetId: string;
	project: string;
	by: string;
	reason?: string;
	ts: string;
}

export interface AnnotatedDecision extends DecisionRecord {
	undone?: { by: string; reason?: string; ts: string };
}

/** Pure filter: removes any decision whose id appears in the undone set. */
export function activeDecisions(records: DecisionRecord[], undos: DecisionUndoRecord[]): DecisionRecord[] {
	const undone = new Set(undos.map((u) => u.targetId));
	return records.filter((r) => !undone.has(r.id));
}

/** Pure view for the PM Undo Log: annotates every decision with its undo record if reversed. */
export function annotateDecisions(records: DecisionRecord[], undos: DecisionUndoRecord[]): AnnotatedDecision[] {
	const byTarget = new Map<string, DecisionUndoRecord>();
	for (const u of undos) byTarget.set(u.targetId, u);
	return records.map((r) => {
		const u = byTarget.get(r.id);
		return u ? { ...r, undone: { by: u.by, ...(u.reason ? { reason: u.reason } : {}), ts: u.ts } } : { ...r };
	});
}

/** One refuted oracle: the 1-line correction future explore prompts carry (Refute × HTSM Vault). */
export interface OracleCalibration {
	project: string;
	subsystem: string;
	frame: Frame;
	/** What was wrongly held to be a defect ("Not a bug: …"). */
	note: string;
	/** The oracle text that should have been applied instead. */
	oracle?: string;
	/** ISO timestamp. */
	ts: string;
	/** A superseded calibration is kept in the Vault but no longer injected into prompts. */
	active?: boolean;
}

export interface FrameBeacon {
	frame: Frame;
	/** How many open (un-acted) headline decisions carry this frame. */
	count: number;
}

/** A worker running now, tethered to the ground it is on. */
export interface TerritoryScout {
	id: string;
	/** The activity or task the scout is running. */
	activityId: string;
	title: string;
	kind: "explore" | "build" | "test" | "audit" | "polish";
	/** The subsystem it works; the graph folds it with canonicalSubsystem. */
	subsystem: string;
	startedAt?: string;
}

export interface TerritorySubsystemNode {
	id: string;
	project: string;
	depth: KnowledgeDepth;
	frameBeacons: FrameBeacon[];
	/** Decisions still knotting this ground (deferred with a wake trigger). */
	knots: DecisionRecord[];
	/** Active oracle calibrations known for this ground. */
	calibrations: OracleCalibration[];
	/** Live scouts working this ground. */
	scouts: TerritoryScout[];
}

/** One verified branch, sha and decision waiting on the runway. */
export interface TerritoryRunwayItem {
	branch: string;
	sha?: string;
	title: string;
	subsystem?: string;
}

export interface TerritoryProjectNode {
	project: string;
	subsystems: TerritorySubsystemNode[];
}

export interface TerritoryGraph {
	projects: TerritoryProjectNode[];
	runway: TerritoryRunwayItem[];
}

/**
 * What the adapters hand the builder: projects to show, plus the Vault, the queue and the runway.
 * Notes arrive as unknown shape (the gardener's JSON) and are read defensively.
 */
export interface TerritoryGraphInput {
	projects: readonly string[];
	notes?: readonly unknown[];
	decisions?: readonly DecisionRecord[];
	calibrations?: readonly OracleCalibration[];
	scouts?: readonly TerritoryScout[];
	runway?: readonly TerritoryRunwayItem[];
}

/**
 * The canonical territory: the few real areas a founder reasons about, per project, in map order
 * (risk toward the user last). Everything the swarm names per run — wave-ttech-outlook-…,
 * dental-funnel-and-demos, ark-cutover-and-tenants — folds into one of these.
 */
const TERRITORY: Record<string, readonly string[]> = {
	ttech: ["Portal & Editor", "Public Sites & Demos", "Outreach & Billing"],
	harness: ["Sandbox & Probes", "Pace & Vault", "ShipPort"],
	jobfind: ["Pipeline & UI"],
};

/** Ground no fold rule fits (a first session on new scale, an area we never modelled). */
export const DEFAULT_SUBSYSTEM = "General";

/** First match wins, so the more specific area comes before the wider one it belongs to. */
const FOLD_RULES: Record<string, ReadonlyArray<readonly [RegExp, string]>> = {
	ttech: [
		[/dental|prospect|outreach|billing|stripe|invoice|lead|onboard|report and demo/, "Outreach & Billing"],
		[/ark|church|tenant|cutover|public|demo|landing|site/, "Public Sites & Demos"],
		[/portal|editor|act as|esp|photo|design|colour|palette|auth|role/, "Portal & Editor"],
	],
	harness: [
		[/ship|shipyard|merge|lane|land/, "ShipPort"],
		[/pace|budget|vault|htsm|debrief|decision|calibrat|notice|story|territory/, "Pace & Vault"],
		[/sandbox|bwrap|probe|lease|cache|clock|timer|timer|runtime|orchestrat|agent|swarm/, "Sandbox & Probes"],
	],
	jobfind: [[/pipeline|ui|scraper|sync|score/, "Pipeline & UI"]],
};

/** An unmodelled area keeps its name short: it is a fog patch on the map, not a thread. */
const FALLBACK_AREA_CHARS = 48;

const slug = (s: string): string =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48) || "general";

const words = (s: string): string =>
	s
		.toLowerCase()
		.replace(/[_/]+/g, " ")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

const comparable = (s: string): string => s.toLowerCase().replace(/[_\s./-]+/g, "");

/**
 * Folds any name the swarm uses for a piece of ground — a per-run spec (`wave-ttech-outlook-dental`),
 * a vault subsystem id (`portal-editing-and-auth`), a slash path for a project that is not known
 * (`portal/public/demos` → "Public" … "Demos"), or a canonical area already — into the project's
 * canonical territory subsystem. Unknown projects fold to DEFAULT_SUBSYSTEM.
 */
export function canonicalSubsystem(project: string, rawSubsystem: string): string {
	const key = project.trim().toLowerCase();
	const raw = (rawSubsystem ?? "").trim();
	const known = TERRITORY[key];
	if (!known) return DEFAULT_SUBSYSTEM;
	if (known.includes(raw)) return raw;
	const text = words(raw);
	if (text) {
		for (const [pattern, area] of FOLD_RULES[key] ?? []) if (pattern.test(text)) return area;
	}
	// Nothing modelled here: the name's first word is the closest thing to ground it has, once run
	// bookkeeping (`wave-`) is dropped. Folding that word again terminates: it has no separator left.
	const first = raw.split(/[_/\s]+/).filter((s) => s && s.toLowerCase() !== "wave")[0] ?? "";
	if (!first || first === raw) return first ? first.slice(0, FALLBACK_AREA_CHARS) : DEFAULT_SUBSYSTEM;
	return canonicalSubsystem(project, words(first).split(" ")[0] ?? "");
}

const stripDot = (p: string): string => p.trim().replace(/^\.\//, "");

/**
 * A trigger matches a changed path when either contains the other (so `src/core` wakes on
 * `src/core/board.ts` and `src/core/board.ts` wakes on `src/core`), when the `src/` prefix differs
 * between the two roots, or when the trigger is written as a subsystem id whose letters run through
 * the path (`portal-editor` wakes on `src/portal/Editor.tsx`).
 */
function pathMatches(changed: string, trigger: string): boolean {
	const a = stripDot(changed);
	const b = stripDot(trigger);
	if (!a || !b) return false;
	const trimSrc = (p: string): string => (p.startsWith("src/") ? p.slice(4) : p);
	for (const x of [a, trimSrc(a)]) {
		for (const y of [b, trimSrc(b)]) if (x.startsWith(y) || x.includes(y)) return true;
	}
	const id = comparable(a);
	const letters = comparable(b);
	return letters.length > 0 && id.includes(letters);
}

/**
 * A knotted (deferred) risk wakes when a diff touches one of its `paths`, or when its milestone is
 * the one now active (case-insensitive). Only `act: "knot"` records sleep: an acted or refuted
 * finding is already awake and never wakes anything.
 */
export function isKnotAwake(
	record: DecisionRecord,
	changedPaths: readonly string[],
	activeMilestone?: string,
): boolean {
	if (!record || record.act !== "knot") return false;
	const trigger = record.wakeTrigger;
	if (!trigger) return false;
	const milestone = trigger.milestone?.trim();
	if (milestone && activeMilestone && milestone.toLowerCase() === activeMilestone.trim().toLowerCase()) return true;
	const paths = (trigger.paths ?? []).filter((p) => typeof p === "string" && p.trim().length > 0);
	const changed = (changedPaths ?? []).filter((p) => typeof p === "string");
	return paths.some((t) => changed.some((p) => pathMatches(p, t)));
}

/** Depths compared as walls, not averages: one blocked note keeps the ground blocked. */
const DEPTH_RANK: Record<KnowledgeDepth, number> = { untouched: 0, blocked: 1, skimmed: 2, deep: 3 };

const weakest = (depths: readonly KnowledgeDepth[]): KnowledgeDepth => {
	if (depths.length === 0) return "untouched";
	return depths.reduce((worst, d) => (DEPTH_RANK[d] < DEPTH_RANK[worst] ? d : worst));
};

const BEACON_FRAMES: readonly Frame[] = ["realization", "intention", "discipline", "testability"];

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

/** A product element note folds in at its status: a blocked one is a testability wall, not knowledge. */
function depthOfNote(note: Record<string, unknown>): KnowledgeDepth {
	const status = str(note.status).toLowerCase();
	if (status === "blocked") return "blocked";
	if (status === "healthy") return "deep";
	if (status === "risks-open" || status === "fragile") return "skimmed";
	return asArray(note.sessions).length > 0 ? "skimmed" : "untouched";
}

/** One private key per (project, canonical area); \u0000 cannot appear in a project or area name. */
const keyOf = (project: string, subsystem: string): string =>
	`${project.trim().toLowerCase()}\u0000${canonicalSubsystem(project, subsystem)}`;

/**
 * Builds the territory graph: Project → canonical subsystems, each with its knowledge depth (fill),
 * frame beacons (satellites), sleeping knots, calibrations and live scouts, plus the ShipPort runway.
 * Deterministic: areas keep the canonical map order, then alphabetical; equal names tie-break by id,
 * so the same inputs always draw the same map.
 */
export function buildTerritoryGraph(input: TerritoryGraphInput): TerritoryGraph {
	const nodes = new Map<string, TerritorySubsystemNode>();
	const nodeFor = (project: string, subsystem: string): TerritorySubsystemNode => {
		const key = keyOf(project, subsystem);
		const found = nodes.get(key);
		if (found) return found;
		const node: TerritorySubsystemNode = {
			id: canonicalSubsystem(project, subsystem),
			project,
			depth: "untouched",
			frameBeacons: [],
			knots: [],
			calibrations: [],
			scouts: [],
		};
		nodes.set(key, node);
		return node;
	};

	// A known project shows all its canonical ground, explored or not: the fog is the point.
	for (const project of input.projects ?? []) {
		if (!project.trim()) continue;
		for (const area of TERRITORY[project.trim().toLowerCase()] ?? [""]) nodeFor(project, area);
	}

	const depths = new Map<string, KnowledgeDepth[]>();
	for (const raw of input.notes ?? []) {
		if (!raw || typeof raw !== "object") continue;
		const note = raw as Record<string, unknown>;
		const project = str(note.project);
		if (!project) continue;
		const key = keyOf(project, str(note.id) || str(note.title));
		const list = depths.get(key) ?? [];
		list.push(depthOfNote(note));
		depths.set(key, list);
	}
	for (const [key, list] of depths) {
		const [project, area] = key.split("\u0000") as [string, string];
		nodeFor(project, area).depth = weakest(list);
	}

	const counts = new Map<string, Map<Frame, number>>();
	const knots = new Map<string, DecisionRecord[]>();
	for (const record of input.decisions ?? []) {
		if (!record || typeof record !== "object") continue;
		const key = keyOf(str(record.project), str(record.subsystem));
		if (record.act !== "act" && record.act !== "knot") continue;
		const byFrame = counts.get(key) ?? new Map<Frame, number>();
		byFrame.set(record.frame, (byFrame.get(record.frame) ?? 0) + 1);
		counts.set(key, byFrame);
		if (record.act === "knot") {
			const list = knots.get(key) ?? [];
			list.push(record);
			knots.set(key, list);
		}
	}
	for (const [key, byFrame] of counts) {
		const [project, area] = key.split("\u0000") as [string, string];
		const node = nodeFor(project, area);
		node.frameBeacons = BEACON_FRAMES.filter((frame) => (byFrame.get(frame) ?? 0) > 0).map((frame) => ({
			frame,
			count: byFrame.get(frame) ?? 0,
		}));
		node.knots = [...(knots.get(key) ?? [])].sort(
			(a, b) => str(a.ts).localeCompare(str(b.ts)) || str(a.id).localeCompare(str(b.id)),
		);
	}

	for (const calibration of input.calibrations ?? []) {
		if (!calibration || typeof calibration !== "object") continue;
		// A superseded calibration stays in the Vault; it is not a shield on the map.
		if (calibration.active === false) continue;
		const node = nodeFor(str(calibration.project), str(calibration.subsystem));
		node.calibrations = [...node.calibrations, calibration].sort(
			(a, b) => str(a.ts).localeCompare(str(b.ts)) || str(a.note).localeCompare(str(b.note)),
		);
	}

	for (const scout of input.scouts ?? []) {
		if (!scout || typeof scout !== "object") continue;
		const project = str((scout as { project?: unknown }).project) || (input.projects ?? [])[0] || "";
		if (!project) continue;
		const node = nodeFor(project, str(scout.subsystem));
		node.scouts = [...node.scouts, scout].sort((a, b) => str(a.activityId).localeCompare(str(b.activityId)));
	}

	const bySubsystem = new Map<string, TerritorySubsystemNode[]>();
	for (const node of nodes.values()) {
		const list = bySubsystem.get(node.project) ?? [];
		list.push(node);
		bySubsystem.set(node.project, list);
	}
	const projects: TerritoryProjectNode[] = [];
	for (const [project, list] of bySubsystem) {
		const order = TERRITORY[project.trim().toLowerCase()] ?? [];
		const rank = (id: string): number => {
			const i = order.indexOf(id);
			return i >= 0 ? i : order.length;
		};
		const subsystems = [...list].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
		projects.push({ project, subsystems });
	}
	projects.sort((a, b) => a.project.localeCompare(b.project));

	return { projects, runway: [...(input.runway ?? [])] };
}

/**
 * Builds the calibration notes a prompt carries for one subsystem: the active ones that fold onto
 * that ground, oldest first, each one line (`[frame] note — apply oracle`), capped so a long history
 * cannot crowd out the charter. Empty when nothing is calibrated, so callers can append it blindly.
 */
export function formatCalibrationsBlock(
	calibrations: readonly OracleCalibration[],
	filter?: { project?: string; subsystem?: string },
): string {
	const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 280);
	const relevant = (calibrations ?? [])
		.filter((c) => c && typeof c === "object" && c.active !== false)
		.filter((c) => {
			if (filter?.project && c.project.trim().toLowerCase() !== filter.project.trim().toLowerCase()) return false;
			if (
				filter?.subsystem &&
				canonicalSubsystem(c.project, c.subsystem) !== canonicalSubsystem(c.project, filter.subsystem)
			)
				return false;
			return true;
		})
		.filter((c) => oneLine(c.note).length > 0)
		.sort((a, b) => str(a.ts).localeCompare(str(b.ts)) || oneLine(a.note).localeCompare(oneLine(b.note)))
		.slice(-MAX_CALIBRATIONS);
	if (relevant.length === 0) return "";
	const lines = [
		"CALIBRATED ORACLES (the founder refuted these before: do not report them again as defects):",
		...relevant.map((c) => {
			const where = [c.project, canonicalSubsystem(c.project, c.subsystem)].filter(Boolean).join("/");
			const oracle = oneLine(str(c.oracle));
			return `- [${c.frame}] ${where}: ${oneLine(c.note)}${oracle ? ` — apply oracle: ${oracle}` : ""}`;
		}),
	];
	return lines.join("\n");
}

/** A prompt carries the last few calibrations, never the whole Vault history. */
export const MAX_CALIBRATIONS = 8;

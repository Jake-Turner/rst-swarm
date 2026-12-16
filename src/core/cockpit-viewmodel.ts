/**
 * The cockpit's presentation model (docs/plans/2026-12-15-cockpit-ui-redesign.md §3): everything the
 * UI shows is shaped here first, so raw session slugs, 440-character debriefs and local file paths
 * never reach the HTML. Pure: no fs, http, process or DOM code.
 */
import type { Scout } from "./territory-map.ts";

export type RoundEarthRing = "bedrock" | "subterranean" | "surface";
export type SfdipotFactor = "Str" | "Fun" | "Dat" | "Int" | "Pla" | "Ope" | "Tim";
export type PetalState = "fog" | "wall" | "risk" | "clear";

export const SFDIPOT_FACTORS: readonly SfdipotFactor[] = ["Str", "Fun", "Dat", "Int", "Pla", "Ope", "Tim"];

export interface RoundEarthNode {
	id: string;
	project: string;
	title: string;
	ring: RoundEarthRing;
	petals: Record<SfdipotFactor, PetalState>;
	riskCount: number;
	/** How many of riskCount are stale; the map draws them dangling. */
	staleRiskCount: number;
	wallCount: number;
	/** What blocks observation here, for the Testability Wall card. */
	wallLabels: string[];
	activeScouts: Scout[];
	/** Explicit upstream -> downstream leak/dependency links (node ids). */
	connectsTo: string[];
}

export type DisciplineKind = "explore" | "build" | "audit" | "polish";

export interface DisciplineMixSlice {
	kind: DisciplineKind;
	label: string;
	eur: number;
	pct: number;
	color: string;
	/** SVG circle stroke-dasharray / stroke-dashoffset on a circle of `DONUT_RADIUS`. */
	dashArray: string;
	dashOffset: number;
}

interface AreaDef {
	title: string;
	ring: Exclude<RoundEarthRing, "bedrock">;
	match: RegExp;
}

/** Declared in match order: the first area whose pattern fits wins; `fallback` takes the rest. */
interface ProjectAreas {
	bedrock: string;
	areas: AreaDef[];
	fallback: string;
	/** upstream title -> downstream titles it feeds. */
	links: [string, string][];
}

const PROJECTS: Record<string, ProjectAreas> = {
	ttech: {
		bedrock: "AWS · CloudFront · Astro · DynamoDB",
		areas: [
			{
				title: "Outreach & Billing",
				ring: "surface",
				match: /outreach|billing|invoice|pricing|prospect|crm|booking|pecr|funnel|lead|email/i,
			},
			{
				title: "Public Sites & Demos",
				ring: "surface",
				match: /public|site|demo|dental|church|tenant|landing|locale|ark|donate|roof/i,
			},
			{
				title: "Portal & Editor",
				ring: "surface",
				match: /portal|edit|act-as|role|hero|colou?r|palette|photo|dock|sheet|publish|claim|live-region|screen-reader|conflict|countdown|composition/i,
			},
			{
				title: "Core & Platform",
				ring: "subterranean",
				match: /core|platform|dynamo|aws|cloudfront|lambda|infra|astro|deploy|api|data|testab|seam|auth|limiter|vitest|probe|integrat/i,
			},
		],
		fallback: "Core & Platform",
		links: [
			["Core & Platform", "Portal & Editor"],
			["Core & Platform", "Public Sites & Demos"],
			["Core & Platform", "Outreach & Billing"],
		],
	},
	harness: {
		bedrock: "pi · bwrap · node:test",
		areas: [
			{ title: "MCP & ShipPort", ring: "subterranean", match: /mcp|ship|lane|merge|runway|port/i },
			{ title: "Sandbox & Probes", ring: "subterranean", match: /sandbox|bwrap|probe|browser|screenshot|evidence/i },
			{
				title: "Swarm & Decision Loop",
				ring: "surface",
				match: /swarm|decision|loop|ui|pace|vault|notice|cockpit|map|wave|explore/i,
			},
		],
		fallback: "Swarm & Decision Loop",
		links: [
			["MCP & ShipPort", "Swarm & Decision Loop"],
			["Sandbox & Probes", "Swarm & Decision Loop"],
		],
	},
	house: {
		bedrock: "AWS IoT · Lambda · S3",
		areas: [
			{ title: "Edge & MQTT", ring: "subterranean", match: /edge|mqtt|wire|contract|dolby|playback|filter|device/i },
			{
				title: "Cloud & API",
				ring: "subterranean",
				match: /cloud|api|lambda|openapi|release|media|search|poll|transition/i,
			},
			{ title: "CLI & Ops", ring: "surface", match: /cli|smoke|infra|deploy|script|ops|command/i },
		],
		fallback: "CLI & Ops",
		links: [
			["Edge & MQTT", "Cloud & API"],
			["Cloud & API", "CLI & Ops"],
		],
	},
	jobfind: {
		bedrock: "Postgres · scrapers · ATS feeds",
		areas: [
			{
				title: "Scoring & Storage",
				ring: "subterranean",
				match: /scor|storage|store|db|database|rank|match|schema|persist/i,
			},
			{ title: "Pipeline & UI", ring: "surface", match: /pipeline|ui|sync|adapter|ats|view|page|list/i },
		],
		fallback: "Pipeline & UI",
		links: [["Scoring & Storage", "Pipeline & UI"]],
	},
};

/** Terms that belong to one project only; finding them under another project is a leak. */
const PROJECT_ONLY: Record<string, RegExp> = {
	ttech: /portal|act-as|\bdemos?\b|dental|church|pecr/i,
};

export const KNOWN_PROJECTS: readonly string[] = ["ttech", "harness", "house", "jobfind"];

/** Raw session slugs and titles carry prefixes that say nothing about the product. */
function cleanSlug(raw: string): string {
	return raw
		.replace(/^wave-[a-z0-9]+-/i, "")
		.replace(/-outlook-.*$/i, "")
		.replace(/^\s*(?:explore|build|audit|polish)\s*\[[^\]]*\]\s*:?\s*/i, "")
		.replace(/^\s*testability\s*#\d+\s*:?\s*/i, "")
		.replace(/[-_]+/g, " ")
		.trim();
}

/** Canonical product-area title for a raw slug or session title, or null for an unknown project or a cross-project leak. */
export function foldToCanonicalArea(project: string, rawSlugOrTitle: string): string | null {
	const key = project.toLowerCase();
	const def = PROJECTS[key];
	if (!def) return null;
	for (const [owner, pattern] of Object.entries(PROJECT_ONLY)) {
		if (owner !== key && pattern.test(rawSlugOrTitle)) return null;
	}
	const text = cleanSlug(rawSlugOrTitle);
	for (const area of def.areas) if (area.match.test(text)) return area.title;
	return def.fallback;
}

/** The canonical area titles of a project, surface-last so the inner rings read first. */
export function canonicalAreas(project: string): { title: string; ring: RoundEarthRing }[] {
	return (PROJECTS[project.toLowerCase()]?.areas ?? []).map((a) => ({ title: a.title, ring: a.ring }));
}

export function bedrockLabel(project: string): string {
	return PROJECTS[project.toLowerCase()]?.bedrock ?? "";
}

export const areaId = (title: string): string =>
	title
		.toLowerCase()
		.replace(/&/g, "and")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** Strip internal boilerplate (`Explore [Data]:`, `[Claims]`, `Testability #3:`) and any length artefact like `...(440)`. */
function stripBoilerplate(raw: string): string {
	let text = raw.replace(/\s+/g, " ").trim();
	for (;;) {
		const next = text
			.replace(/^(?:explore|build|audit|polish)\s*\[[^\]]*\]\s*:\s*/i, "")
			.replace(/^testability\s*#\d+\s*:\s*/i, "")
			.replace(/^(?:problem|finding)\s*:\s*/i, "")
			.replace(/^\[[^\]]+\]\s*:?\s*/, "");
		if (next === text) break;
		text = next;
	}
	return text.replace(/(?:\.{2,}|…)\s*\(\d+\)\s*$/, "").trim();
}

/** One-line headline: boilerplate stripped, cut at a sentence, clause or word boundary, never mid-word. */
export function summarizeHeadline(raw: string, maxChars = 90): string {
	const text = stripBoilerplate(raw);
	if (text.length <= maxChars) return text;
	const room = text.slice(0, maxChars - 1);
	const floor = Math.floor(maxChars * 0.4);
	const lastIndex = (re: RegExp): number => {
		let at = -1;
		for (const m of room.matchAll(re)) at = m.index ?? at;
		return at;
	};
	let cut = lastIndex(/[.!?](?=\s)/g);
	if (cut < floor) cut = lastIndex(/[,;:—–](?=\s)|\s[-–—]\s/g);
	if (cut < floor) cut = lastIndex(/\s/g);
	const body = (cut >= floor ? room.slice(0, cut) : room).replace(/[\s,;:.\-–—]+$/, "");
	return `${body}…`;
}

const FACTOR_RULES: [RegExp, SfdipotFactor][] = [
	[/time|timing|stale|expir|countdown|concurren|latency|schedul|race|delay/i, "Tim"],
	[/deploy|operat|admin|rate.?limit|monitor|rollback|incident|billing|outreach|release/i, "Ope"],
	[/browser|device|mobile|viewport|safari|chrome|platform|environment|\bos\b/i, "Pla"],
	[/api|interface|integrat|endpoint|webhook|mqtt|screen.?reader|aria|\bui\b|button|layout|contrast/i, "Int"],
	[/data|photo|image|persist|storage|store|\bdb\b|record|copy|consent/i, "Dat"],
	[/structure|component|module|architect|dependency/i, "Str"],
];

/** Best-effort SFDIPOT factor for free text; Function when nothing else fits. */
export function inferFactor(text: string, fallback: SfdipotFactor = "Fun"): SfdipotFactor {
	for (const [re, factor] of FACTOR_RULES) if (re.test(text)) return factor;
	return fallback;
}

/** `Structure`, `Interfaces`... or already `Str` -> the short factor. */
export function factorFromName(name: string): SfdipotFactor | null {
	const head = name.trim().slice(0, 3).toLowerCase();
	return SFDIPOT_FACTORS.find((f) => f.toLowerCase() === head) ?? null;
}

/** One observation about a product area and factor. */
export interface PetalSignal {
	/** Raw session slug or title; folded to a canonical area. */
	area: string;
	factor: SfdipotFactor;
	state: Exclude<PetalState, "fog">;
	label?: string;
	/** A risk no session has re-checked for a while: shown next to the risk, not hidden. */
	stale?: boolean;
}

export interface ScoutSignal {
	area: string;
	scout: Scout;
}

const PETAL_RANK: Record<PetalState, number> = { fog: 0, clear: 1, wall: 2, risk: 3 };

/** Round Earth nodes for one project: every canonical area appears, fogged until a signal says otherwise. */
export function buildRoundEarthModel(input: {
	project: string;
	signals: PetalSignal[];
	scouts?: ScoutSignal[];
}): RoundEarthNode[] {
	const project = input.project.toLowerCase();
	const def = PROJECTS[project];
	if (!def) return [];
	const nodes = new Map<string, RoundEarthNode>();
	for (const area of def.areas) {
		const petals = {} as Record<SfdipotFactor, PetalState>;
		for (const f of SFDIPOT_FACTORS) petals[f] = "fog";
		nodes.set(area.title, {
			id: areaId(area.title),
			project,
			title: area.title,
			ring: area.ring,
			petals,
			riskCount: 0,
			staleRiskCount: 0,
			wallCount: 0,
			wallLabels: [],
			activeScouts: [],
			connectsTo: [],
		});
	}
	for (const signal of input.signals) {
		const node = nodes.get(foldToCanonicalArea(project, signal.area) ?? "");
		if (!node) continue;
		if (PETAL_RANK[signal.state] > PETAL_RANK[node.petals[signal.factor]]) node.petals[signal.factor] = signal.state;
		if (signal.state === "risk") node.riskCount++;
		if (signal.state === "risk" && signal.stale) node.staleRiskCount++;
		if (signal.state === "wall") {
			node.wallCount++;
			if (signal.label && !node.wallLabels.includes(signal.label)) node.wallLabels.push(signal.label);
		}
	}
	for (const s of input.scouts ?? [])
		nodes.get(foldToCanonicalArea(project, s.area) ?? "")?.activeScouts.push(s.scout);
	for (const [from, to] of def.links) {
		const upstream = nodes.get(from);
		const downstream = nodes.get(to);
		if (upstream && downstream && !upstream.connectsTo.includes(downstream.id))
			upstream.connectsTo.push(downstream.id);
	}
	return [...nodes.values()];
}

/** A planned wave item as budget-pace produces it (structurally; this module imports nothing from adapters). */
export interface PaceWaveItem {
	project: string;
	planRef?: string;
	scope?: string;
	count?: number;
	totalEur?: number;
	activity: {
		title: string;
		kind: string;
		size?: string;
		sphere?: string;
		frame?: string;
		oracles?: string[];
	};
}

/** Drop local filesystem paths from card-surface text while preserving web routes like /demos/dental. */
export function stripPaths(text: string): string {
	return text
		.replace(/(?:^|(?<=[\s("']))(?:\/(?:home|Users|tmp|var|etc|opt|srv)\/|~\/|\.\.?\/|docs\/)[^\s,;)"']*/g, "")
		.replace(/\s+/g, " ")
		.replace(/\s+([,.;:])/g, "$1")
		.replace(/\(\s*\)/g, "")
		.trim();
}

/** Drop markdown backticks (surrounding or inline) so display titles read as plain prose. */
export function stripBackticks(text: string): string {
	return text
		.replace(/`{1,3}/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Groups findings that say the same thing across runs, keeping the newest of each and its seen count. */
export function deduplicateCards<
	T extends { project: string; areaId: string; kind: string; problem: string; ts?: string },
>(cards: T[]): (T & { seenCount: number })[] {
	const groups = new Map<string, T[]>();
	for (const card of cards) {
		const key = [
			card.project.toLowerCase(),
			card.areaId.toLowerCase(),
			card.kind.toLowerCase(),
			card.problem
				.replace(/^\s*try\s+[ab]\s*:\s*/i, "")
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, " ")
				.trim(),
		].join("|");
		const group = groups.get(key);
		if (group) group.push(card);
		else groups.set(key, [card]);
	}
	const out: (T & { seenCount: number })[] = [];
	for (const group of groups.values()) {
		let newest = group[0]!;
		for (const card of group) if ((card.ts ?? "") > (newest.ts ?? "")) newest = card;
		out.push({ ...newest, seenCount: group.length });
	}
	return out;
}

const VALUE_LEAD: Record<string, string> = {
	explore: "Retires customer risk:",
	build: "Unlocks:",
	audit: "Proves before ship:",
	polish: "Tightens the experience:",
};

const VALUE_MAX = 120;

/** Founder-value copy for a wave card; paths, scope and oracles move into the collapsed details. */
export function translatePaceValue(item: PaceWaveItem): {
	headline: string;
	valueLine: string;
	details: { planRef: string; scope: string; oracles: string[] };
} {
	const headline = summarizeHeadline(stripPaths(item.activity.title), 90);
	const scopeSentence = stripPaths(item.scope ?? "")
		.split(/(?<=[.!?])\s/)[0]
		?.replace(/[.\s]+$/, "");
	const lead = VALUE_LEAD[item.activity.kind] ?? "Moves forward:";
	const subject = scopeSentence || headline;
	const keepCase = subject.length > 1 && /[A-Z]/.test(subject.charAt(1));
	const lowered = keepCase ? subject : subject.charAt(0).toLowerCase() + subject.slice(1);
	return {
		headline,
		valueLine: summarizeHeadline(`${lead} ${lowered}`, VALUE_MAX),
		details: { planRef: item.planRef ?? "", scope: item.scope ?? "", oracles: [...(item.activity.oracles ?? [])] },
	};
}

export const DONUT_RADIUS = 45;
const KIND_STYLE: { kind: DisciplineKind; label: string; color: string }[] = [
	{ kind: "explore", label: "Explore", color: "#4f46e5" },
	{ kind: "build", label: "Build", color: "#059669" },
	{ kind: "audit", label: "Audit", color: "#d97706" },
	{ kind: "polish", label: "Polish", color: "#e11d48" },
];

/** Donut arcs for the discipline mix: percentages sum to exactly 100 (largest remainder). */
export function computeDisciplineMixDonut(plan: { byKind?: Record<string, number> }): {
	totalEur: number;
	circumference: number;
	slices: DisciplineMixSlice[];
} {
	const circumference = Math.round(2 * Math.PI * DONUT_RADIUS * 1000) / 1000;
	const eurs = KIND_STYLE.map((s) => Math.max(0, plan.byKind?.[s.kind] ?? 0));
	const totalEur = eurs.reduce((a, b) => a + b, 0);
	const exact = eurs.map((e) => (totalEur > 0 ? (e / totalEur) * 100 : 0));
	const pcts = exact.map((p) => Math.floor(p));
	let missing = totalEur > 0 ? 100 - pcts.reduce((a, b) => a + b, 0) : 0;
	const order = exact.map((p, i) => ({ i, r: p - Math.floor(p) })).sort((a, b) => b.r - a.r || a.i - b.i);
	for (const { i } of order) {
		if (missing <= 0) break;
		pcts[i]!++;
		missing--;
	}
	let offset = 0;
	const slices = KIND_STYLE.map((style, i) => {
		const length = totalEur > 0 ? ((eurs[i] ?? 0) / totalEur) * circumference : 0;
		const slice: DisciplineMixSlice = {
			...style,
			eur: Math.round((eurs[i] ?? 0) * 100) / 100,
			pct: pcts[i] ?? 0,
			dashArray: `${Math.round(length * 1000) / 1000} ${Math.round((circumference - length) * 1000) / 1000}`,
			dashOffset: offset === 0 ? 0 : Math.round(-offset * 1000) / 1000,
		};
		offset += length;
		return slice;
	});
	return { totalEur: Math.round(totalEur * 100) / 100, circumference, slices };
}

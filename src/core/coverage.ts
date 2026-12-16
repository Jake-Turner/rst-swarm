/**
 * Coverage per territory area: how well each area is actually known (plan: portfolio control
 * surface, Task 4).
 *
 * Pure. The Territory Map already says how deep the fog of war is and what risks hang off each
 * area; the work ledger already says which explores we ran. This module joins the two per
 * canonical area, so a consumer can weigh a yet deeper explore against a testability fix that
 * would unlock an area we cannot currently observe.
 */
import {
	canonicalSubsystemId,
	canonicalSubsystemTitle,
	knowledgeDepth,
	type KnowledgeDepth,
	type NodeInput,
	type TerritoryGraph,
} from "./territory-map.ts";
import type { LedgerItem } from "./work-ledger.ts";

/** One canonical area's fog, its exploration history and what would unlock more of it. */
export interface AreaCoverage {
	project: string;
	areaId: string;
	title: string;
	depth: KnowledgeDepth;
	explores: number;
	lastExploredAt?: string;
	openRisks: number;
	obstacles: string[];
	/** Ledger ids not yet finished whose unlocks include areaId. */
	unlockedBy: string[];
	pendingWork: number;
}

/** Fog of war rank; a deeper area carries less of a gap than a blocked one. */
const DEPTH_RANK: Record<KnowledgeDepth, number> = { untouched: 0, skimmed: 1, deep: 2, blocked: 3 };

/** How much of a gap an area still carries, by depth. */
const GAP_FACTOR: Record<KnowledgeDepth, number> = { untouched: 3, blocked: 2.5, skimmed: 1.5, deep: 0.5 };

const EXPLORE_KIND = "explore";

/** An explore only tells us about the area once it has finished, one way or the other. */
const FINISHED = new Set<LedgerItem["state"]>(["exited", "accepted", "rejected"]);

/** Work that is still in flight: it will move the area's fog without anything new being queued. */
const OPEN = new Set<LedgerItem["state"]>(["held", "queued", "running"]);

const projectOf = (name: string | undefined): string => (name ?? "").trim().toLowerCase();

interface Cell {
	project: string;
	areaId: string;
	title: string;
	depth: KnowledgeDepth;
	explores: number;
	lastExploredMs?: number;
	openRisks: number;
	obstacles: string[];
	unlockedBy: string[];
	pendingWork: number;
}

const cellFor = (cells: Map<string, Cell>, project: string, areaName: string, titleHint?: string): Cell => {
	const p = projectOf(project);
	const areaId = areaName ? canonicalSubsystemId(p, areaName) : slug(areaName, titleHint);
	const key = p + "/" + areaId;
	const existing = cells.get(key);
	if (existing) return existing;
	const cell: Cell = {
		project: p,
		areaId,
		title: canonicalSubsystemTitle(p, areaName),
		depth: "untouched",
		explores: 0,
		openRisks: 0,
		obstacles: [],
		unlockedBy: [],
		pendingWork: 0,
	};
	cells.set(key, cell);
	return cell;
};

/** An unnamed area still needs an id; fall back to the note title, then to the id. */
function slug(areaName: string, titleHint?: string): string {
	return canonicalSubsystemId("", areaName || titleHint || "general");
}

/**
 * One row per canonical area, from the territory graph and the notes it was folded from, joined
 * with the explore and in-flight ledger items that belong to it.
 */
export function areaCoverage(input: {
	graph: TerritoryGraph;
	notes: NodeInput[];
	ledger: LedgerItem[];
}): AreaCoverage[] {
	const cells = new Map<string, Cell>();

	// The note fold, exactly as buildTerritoryGraph does it: deepest fog wins, every unresolved
	// risk counts, and any obstacle blocks the area.
	for (const note of input.notes) {
		const areaName = note.title || note.id || "";
		const cell = cellFor(cells, note.project ?? "", areaName, note.title);
		const depth = knowledgeDepth({
			depth: note.story?.howIsTheTesting?.depth,
			obstacles: note.story?.howIsTheTesting?.obstacles,
			status: note.status,
			risks: note.openRisks,
		});
		if (DEPTH_RANK[depth] > DEPTH_RANK[cell.depth]) cell.depth = depth;
		for (const risk of note.openRisks ?? []) {
			if (risk.status === "resolved") continue;
			cell.openRisks += 1;
		}
		for (const obstacle of note.story?.howIsTheTesting?.obstacles ?? []) {
			const text = typeof obstacle === "string" ? obstacle.trim() : "";
			if (text !== "" && !cell.obstacles.includes(text)) cell.obstacles.push(text);
		}
	}

	// Every area the map already knows about appears, explored or not.
	for (const project of input.graph.projects) {
		if (project.kind !== "territory") continue;
		for (const node of project.nodes) {
			const cell = cellFor(cells, project.name, node.title || node.id);
			if (DEPTH_RANK[node.depth] > DEPTH_RANK[cell.depth]) cell.depth = node.depth;
		}
	}

	for (const item of input.ledger) {
		const isExplore = item.kind === EXPLORE_KIND;
		const pending = OPEN.has(item.state);
		if (!isExplore && !pending) continue;
		const cell = cellFor(cells, item.project, item.title || item.id);
		if (isExplore) {
			if (FINISHED.has(item.state)) {
				cell.explores += 1;
				const at = Date.parse(item.verdictAt ?? item.finishedAt ?? "");
				if (Number.isFinite(at) && (cell.lastExploredMs === undefined || at > cell.lastExploredMs))
					cell.lastExploredMs = at;
			}
		}
		if (OPEN.has(item.state)) cell.pendingWork += 1;
	}

	// An unfinished item that claims to unlock an area points at that area, even across projects.
	for (const item of input.ledger) {
		if (FINISHED.has(item.state)) continue;
		for (const areaId of item.unlocks ?? []) {
			for (const cell of cells.values()) {
				if (cell.project !== projectOf(item.project)) continue;
				// Unlocks may name a vault note id; the map folds those into canonical areas.
				if (cell.areaId !== areaId && cell.areaId !== canonicalSubsystemId(cell.project, areaId)) continue;
				if (!cell.unlockedBy.includes(item.id)) cell.unlockedBy.push(item.id);
			}
		}
	}

	return [...cells.values()].map((cell) => ({
		project: cell.project,
		areaId: cell.areaId,
		title: cell.title,
		depth: cell.depth,
		explores: cell.explores,
		...(cell.lastExploredMs === undefined ? {} : { lastExploredAt: new Date(cell.lastExploredMs).toISOString() }),
		openRisks: cell.openRisks,
		obstacles: [...cell.obstacles],
		unlockedBy: [...cell.unlockedBy].sort(),
		pendingWork: cell.pendingWork,
	}));
}

/** The areas with the most gap left for their project's weight, biggest first. */
export function coverageGaps(cov: AreaCoverage[], weightOf: (project: string) => number): AreaCoverage[] {
	const score = (area: AreaCoverage): number => {
		const weight = weightOf(area.project);
		const w = Number.isFinite(weight) ? Math.max(0, weight) : 0;
		return w * GAP_FACTOR[area.depth];
	};
	return [...cov].sort(
		(a, b) => score(b) - score(a) || a.project.localeCompare(b.project) || a.areaId.localeCompare(b.areaId),
	);
}

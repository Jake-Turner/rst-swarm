/**
 * The Review tab's facts (docs/design.md §3): what a reviewer sees per lane, and what an integration
 * came out as. Pure: the routes in src/swarms/ui-review.ts read the queue and the port, this module
 * decides what those facts are, so the HTTP surface has nothing to compute.
 *
 * Accepting is a ledger row and stops there (design P8: a human judges, the harness records). Nothing
 * here lands anything; only the integrate button calls the port.
 */
import type { IntegrationLandedEvent } from "./integration-trace.ts";
import { integrationLandedLine } from "./integration-trace.ts";
import type { Lane } from "./review-lanes.ts";

/** One reviewer-facing row of the panel: the lane, why it is there, its size and its age. */
export interface ReviewPanelItem {
	/** `runId:spec`, the id the decide route takes back. */
	id: string;
	runId: string;
	spec: string;
	title: string;
	lane: Lane;
	/** One line saying why this item sits in this lane. */
	reason: string;
	/** The staged diff's size when the run recorded one: files, added, deleted. */
	size?: { files?: number; added?: number; deleted?: number };
	/** Whole hours since the item appeared. */
	ageHours: number;
	/** The commit the gate verified, when the run recorded one: what integration would land. */
	sha?: string;
	/** Screenshots to look at, as `agent/file`. */
	images: string[];
}

/** A lane and its rows, oldest first, as the panel draws one section. */
export interface ReviewPanelLane {
	lane: Lane;
	items: ReviewPanelItem[];
}

/** The whole panel: every lane that has something pending, in the core's lane order. */
export interface ReviewPanel {
	project: string;
	/** How many items are pending across all lanes. */
	total: number;
	lanes: ReviewPanelLane[];
}

/** The lane's own name in the words a reviewer uses. */
export const LANE_TITLES: Readonly<Record<Lane, string>> = {
	testability: "Testability",
	claims: "Claims",
	look: "Look",
	"other-projects": "Other projects",
};

/** The lane order the panel draws: the core's order, so the panel never re-sorts what core sorted. */
export const LANE_ORDER: readonly Lane[] = ["testability", "claims", "look", "other-projects"];

/** What the integrate button shows: the outcome line plus the facts behind it. */
export interface IntegrateOutcome {
	/** False when the request was refused and nothing ran. */
	ok: boolean;
	/** One line for the panel: the refusal, or landed/conflicted and each check's verdict. */
	line: string;
	branch?: string;
	landed?: number;
	conflicted?: number;
	missing?: number;
	/** Each check the repo declares; an empty list means the repo declares none. */
	checks?: { name: string; status: string; reason?: string }[];
	/** True when no check failed; absent when no integration ran. */
	checksGreen?: boolean;
	/** The accepted items that did not land cleanly, with why. */
	failed?: { runId: string; spec: string; sha: string; outcome: string; detail: string }[];
}

/**
 * An integration's trace event as the panel shows it. The line is core/integration-trace.ts's, so the
 * button and the MCP tool never drift into two accounts of the same integration.
 */
export function integrateOutcomeOf(event: IntegrationLandedEvent): IntegrateOutcome {
	return {
		ok: true,
		line: integrationLandedLine(event),
		branch: event.branch,
		landed: event.landed,
		conflicted: event.conflicted,
		missing: event.missing,
		checks: event.checks,
		checksGreen: event.checksGreen,
		failed: event.failed,
	};
}

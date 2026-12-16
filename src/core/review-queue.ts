/**
 * Review queue for the Command Center (design P8: a human judges, the harness only gathers).
 * Pure: the UI adapter reads runs/ and decisions.jsonl, this module decides what a reviewer is
 * shown, in what order, and how a rejection is worded. No fs, http or process code here.
 */

/** One screenshot: runs/<runId>/evidence/<agent>/<file>. */
export interface EvidenceImage {
	agent: string;
	file: string;
}

/** One spec inside a run, from outcome.json plus the run's evidence directories. */
export interface RunSpecSummary {
	spec: string;
	title?: string;
	/** Board status of the build task ("verified", "open", "failed", …). */
	status?: string;
	/** The commit the gate verified. */
	sha?: string;
	worktree?: string;
	project?: string;
	images?: EvidenceImage[];
}

/** A finished run as the UI reads it: outcome.json facts plus the evidence files on disk. */
export interface RunSummary {
	runId: string;
	/** ISO timestamp, taken from the run directory name. */
	createdAt: string;
	mode?: string;
	/** The RST frame the run was filed under, when outcome.json records one. */
	frame?: string;
	specs: RunSpecSummary[];
}

export type Verdict = "accepted" | "rejected";
export type ReviewState = Verdict | "pending";

/** One row of runs/decisions.jsonl. Legacy rows carry no spec and match their whole run. */
export interface Decision {
	ts: string;
	runId: string;
	spec?: string;
	verdict: Verdict;
	note?: string;
	imageNotes?: Record<string, string>;
}

/** What the queue shows for one spec of one run. `id` is `${runId}:${spec}`. */
export interface ReviewItem {
	id: string;
	runId: string;
	spec: string;
	title: string;
	/** The project the work belongs to, when the run's outcome.json records one. */
	project?: string;
	/** The RST frame the work was filed under, when the run records one (core/review-lanes.ts reads it). */
	frame?: string;
	createdAt: string;
	mode?: string;
	sha?: string;
	worktree?: string;
	images: EvidenceImage[];
	state: ReviewState;
	decidedAt?: string;
	note?: string;
	imageNotes: Record<string, string>;
}

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}/;

/**
 * A run directory name starts with an ISO timestamp written with dashes; turn it back into one.
 * Anything unrecognised falls back to the caller's createdAt, so ordering never throws.
 */
export function runCreatedAt(dirName: string, fallback: string): string {
	const m = DATE_PREFIX.exec(dirName);
	if (!m) return fallback;
	const iso = `${m[0].replace(/T(\d{2})-(\d{2})-(\d{2})$/, "T$1:$2:$3")}.000Z`;
	const t = Date.parse(iso);
	return Number.isNaN(t) ? fallback : new Date(t).toISOString();
}

/** Match a decision to its review item: `runId:spec` first, then the legacy `runId:` form. */
function matches(decision: Decision, runId: string, spec: string): boolean {
	if (decision.runId !== runId) return false;
	const key = decision.spec ?? "";
	return key === spec || key === "";
}

/**
 * Flatten runs into one review item per verified or evidence-bearing spec, then attach the last
 * decision for each. Order: pending items with images first, then pending without images, then
 * decided ones, each newest first — so an unjudged screenshot is always at the top of the rail.
 */
export function buildReviewQueue(runs: RunSummary[], decisions: Decision[] = []): ReviewItem[] {
	const items: ReviewItem[] = [];
	for (const run of runs) {
		for (const spec of run.specs) {
			const images = spec.images ?? [];
			if (spec.status !== "verified" && images.length === 0) continue;
			items.push({
				id: `${run.runId}:${spec.spec}`,
				runId: run.runId,
				spec: spec.spec,
				title: spec.title ?? spec.spec,
				...(spec.project === undefined ? {} : { project: spec.project }),
				...(run.frame === undefined ? {} : { frame: run.frame }),
				createdAt: run.createdAt,
				mode: run.mode,
				sha: spec.sha,
				worktree: spec.worktree,
				images,
				state: "pending",
				imageNotes: {},
			});
		}
	}
	// Legacy decisions (no spec) apply first so a newer per-spec decision wins over them.
	const ordered = [...decisions.filter((d) => !d.spec), ...decisions.filter((d) => d.spec)];
	for (const item of items) {
		for (const d of ordered) {
			if (!matches(d, item.runId, item.spec)) continue;
			item.state = d.verdict;
			item.decidedAt = d.ts;
			item.note = d.note;
			item.imageNotes = d.imageNotes ?? {};
		}
	}
	const group = (item: ReviewItem) => (item.state !== "pending" ? 2 : item.images.length ? 0 : 1);
	return items.sort(
		(a, b) => group(a) - group(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id),
	);
}

/** One rejected image note caps at this many characters, the same limit the API enforces. */
export const REJECTION_NOTE_LIMIT = 4000;

/**
 * The note a reviewer sends back on rejection: their overall words, then one `[file]: note` line
 * per image. Short notes are kept verbatim (nothing is truncated below the limit); a note over
 * REJECTION_NOTE_LIMIT is clipped so the decision row stays well under the limit.
 */
export function compileRejectionNote(overallNote: string, imageNotes: Record<string, string> = {}): string {
	const lines: string[] = [];
	const overall = overallNote.trim();
	if (overall) lines.push(overall);
	for (const [file, note] of Object.entries(imageNotes)) {
		const text = (note ?? "").trim();
		if (text) lines.push(`[${file}]: ${text}`);
	}
	const text = lines.join("\n");
	return text.length <= REJECTION_NOTE_LIMIT ? text : text.slice(0, REJECTION_NOTE_LIMIT);
}

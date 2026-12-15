/**
 * Findings: a tester's recorded claim that something looks wrong. A finding is a hypothesis a human
 * judges (P3, P8), so this module owns three rules and nothing else:
 *
 *  - checkFinding: whether a draft may be recorded. Pure, so an agent can ask it without recording
 *    anything (rst_finding's check_only); a tester who wants to test the wording never has to write
 *    a finding to find out.
 *  - visibleFindings: what the cockpit shows. Only findings the store actually recorded, one per id,
 *    minus retractions; a refused or merely attempted call is never a finding.
 *  - retractFinding: a human withdraws a recorded finding that is not one. Append-only: the record
 *    stays, a retraction event hides it (P5).
 *
 * Side effects live behind FindingStore (adapters: fs, and the in-memory fake in test/core).
 */

export const FINDING_FIELDS = ["problem", "example", "oracle"] as const;
export type FindingField = (typeof FINDING_FIELDS)[number];

export type FindingDraft = Record<FindingField, string>;

export interface RecordedFinding extends FindingDraft {
	/** findingId(draft): stable across reads, so a retraction can name it. */
	id: string;
	agent: string;
	/** ISO time the store recorded it. */
	at: string;
}

export interface FindingRetraction {
	findingId: string;
	reason: string;
	/** Who withdrew it: a person, never an agent (P8). */
	by: string;
}

export type FindingCheck = { ok: true } | { ok: false; reason: string };

/** The line rule a text trips, if any. The store's own lint, injected so the check matches it exactly. */
export type LineLint = (text: string) => string | undefined;

export interface FindingStore {
	/** Every finding the store recorded for the run, in recording order. Empty for an unknown run. */
	recorded(runId: string): RecordedFinding[];
	/** Every retraction appended for the run, in order. */
	retractions(runId: string): FindingRetraction[];
	/** Append one retraction. Never changes recorded(). */
	appendRetraction(runId: string, retraction: FindingRetraction): void;
}

/** Whether a draft would be recorded: every field present, and no field trips the store's lint. */
export function checkFinding(draft: Partial<Record<FindingField, unknown>>, lint: LineLint): FindingCheck {
	for (const field of FINDING_FIELDS)
		if (String(draft[field] ?? "").trim() === "") return { ok: false, reason: `${field} must not be empty` };
	for (const field of FINDING_FIELDS) {
		const why = lint(String(draft[field]));
		if (why !== undefined) return { ok: false, reason: `${field} trips ${why}` };
	}
	return { ok: true };
}

/** FNV-1a over the trimmed fields, two seeds: 16 hex characters, the same for the same text anywhere. */
export function findingId(draft: FindingDraft): string {
	const text = FINDING_FIELDS.map((f) => draft[f].trim()).join("\u0000");
	const hash = (seed: number) => {
		let h = seed >>> 0;
		for (let i = 0; i < text.length; i++) {
			h ^= text.charCodeAt(i);
			h = Math.imul(h, 0x01000193) >>> 0;
		}
		return h.toString(16).padStart(8, "0");
	};
	return hash(0x811c9dc5) + hash(0x01000193);
}

/** Recorded findings, first of each id, minus every retracted id. */
export function visibleFindings(
	recorded: ReadonlyArray<RecordedFinding>,
	retractions: ReadonlyArray<FindingRetraction>,
): RecordedFinding[] {
	const retracted = new Set(retractions.map((r) => r.findingId));
	const seen = new Set<string>();
	const out: RecordedFinding[] = [];
	for (const finding of recorded) {
		if (retracted.has(finding.id) || seen.has(finding.id)) continue;
		seen.add(finding.id);
		out.push(finding);
	}
	return out;
}

/** A human withdraws one recorded finding. Refuses an unknown id, a missing reason or a missing name. */
export function retractFinding(
	store: FindingStore,
	runId: string,
	retraction: FindingRetraction,
): { ok: true } | { ok: false; error: string } {
	if (retraction.reason.trim() === "") return { ok: false, error: "a retraction needs a reason" };
	if (retraction.by.trim() === "") return { ok: false, error: "a retraction needs the name of who withdrew it" };
	if (!store.recorded(runId).some((f) => f.id === retraction.findingId))
		return { ok: false, error: `no recorded finding ${retraction.findingId} in run ${runId}` };
	if (store.retractions(runId).some((r) => r.findingId === retraction.findingId)) return { ok: true };
	store.appendRetraction(runId, {
		findingId: retraction.findingId,
		reason: retraction.reason.trim(),
		by: retraction.by.trim(),
	});
	return { ok: true };
}

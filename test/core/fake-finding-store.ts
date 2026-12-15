import {
	type FindingDraft,
	type FindingRetraction,
	type FindingStore,
	findingId,
	type RecordedFinding,
} from "../../src/core/findings.ts";

/** In-memory FindingStore: the fake that core and cockpit tests use instead of a runs/ directory. */
export class FakeFindingStore implements FindingStore {
	private readonly found = new Map<string, RecordedFinding[]>();
	private readonly withdrawn = new Map<string, FindingRetraction[]>();

	record(runId: string, agent: string, draft: FindingDraft, at: Date): void {
		const list = this.found.get(runId) ?? [];
		list.push({
			id: findingId(draft),
			agent,
			at: at.toISOString(),
			problem: draft.problem.trim(),
			example: draft.example.trim(),
			oracle: draft.oracle.trim(),
		});
		this.found.set(runId, list);
	}

	recorded(runId: string): RecordedFinding[] {
		return (this.found.get(runId) ?? []).map((f) => ({ ...f }));
	}

	retractions(runId: string): FindingRetraction[] {
		return (this.withdrawn.get(runId) ?? []).map((r) => ({ ...r }));
	}

	appendRetraction(runId: string, retraction: FindingRetraction): void {
		const list = this.withdrawn.get(runId) ?? [];
		list.push({ ...retraction });
		this.withdrawn.set(runId, list);
	}
}

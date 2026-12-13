/**
 * SHA-keyed result cache (Resource-Aware Swarm Orchestrator, slice 3). Pure: no files, no
 * processes, no pi — a git SHA and a kind go in, a relative path or a verdict comes out.
 *
 * A build, a gate run or a suite run is a function of the commit it ran on: the same SHA has the
 * same result forever, so a second worker asking for it is redirected to the recorded answer
 * instead of spending the machine again (the LeaseBroker's `cached` path points here). A SHA is
 * also untrusted input — it can arrive from a worker's message — so it is validated before it
 * ever becomes a path segment.
 */

/** The three results worth caching: compiling, running a repo's gate, running the whole suite. */
export type CacheKind = "build" | "gate" | "suite";

export const CACHE_KINDS: ReadonlyArray<CacheKind> = ["build", "gate", "suite"];

export interface CachedResult {
	kind: CacheKind;
	/** Full 40-hex git SHA the result belongs to. */
	sha: string;
	ok: boolean;
	/** When the result was recorded, so a hit can be aged out by policy. */
	recordedAtMs: number;
	/** One line a redirecting agent can read instead of re-running: "gate passed", "tsc: 2 errors". */
	summary: string;
	/** Full output tail, for the agent that gets redirected. */
	detail?: string;
	/** Who produced it: the holder name, so a hit can be attributed. */
	source?: string;
}

/** Hex git SHA lengths git may abbreviate to; 7 is git's default `--short`. */
const MIN_SHA_LENGTH = 7;
const MAX_SHA_LENGTH = 40;
const HEX_SHA = /^[0-9a-f]+$/;

/**
 * Validate and normalise a git SHA. Returns the lowercased SHA, or null when the input is not
 * 7-40 hex characters: anything that could escape a path segment (separators, dot-dot, spaces)
 * and any abbreviation shorter than git's own minimum. Nothing is trimmed: the result becomes a
 * file name, so a SHA with padding is a mistake to report, not to repair silently. Never throws,
 * so a caller can treat a malformed SHA as "no hit" instead of crashing on untrusted input.
 */
export function sanitizeSha(sha: string): string | null {
	if (typeof sha !== "string") return null;
	const normalised = sha.toLowerCase();
	if (!HEX_SHA.test(normalised)) return null;
	if (normalised.length < MIN_SHA_LENGTH || normalised.length > MAX_SHA_LENGTH) return null;
	return normalised;
}

/** The one relative path a result for `kind` on `sha` lives at. Throws on an invalid SHA. */
export function cacheRelativePath(kind: CacheKind, sha: string): string {
	const normalised = sanitizeSha(sha);
	if (normalised === null) throw new Error(`invalid git SHA: ${JSON.stringify(sha)}`);
	return `shared/${kind}/${normalised}.json`;
}

export function isCacheKind(kind: string): kind is CacheKind {
	return (CACHE_KINDS as ReadonlyArray<string>).includes(kind);
}

/**
 * Whether a recorded result may be served. A git SHA names immutable content, so without
 * `maxAgeMs` a hit is always fresh; with it, the record ages out and the work is redone. A record
 * stamped after `nowMs` is never served under a max age: a future timestamp cannot have a known
 * age, so it is clock skew or a forged entry, and redoing the work is the only safe answer.
 */
export function isCacheFresh(entry: CachedResult, nowMs: number, maxAgeMs?: number): boolean {
	if (maxAgeMs === undefined) return true;
	if (!Number.isFinite(entry.recordedAtMs) || !Number.isFinite(nowMs)) return false;
	const ageMs = nowMs - entry.recordedAtMs;
	if (ageMs < 0) return false;
	return ageMs <= maxAgeMs;
}

/** The line an agent sees instead of re-running: what happened, when, and where the detail is. */
export function formatCacheHit(entry: CachedResult): string {
	const verdict = entry.ok ? "passed" : "FAILED";
	const relative = cacheRelativePath(entry.kind, entry.sha);
	const when = new Date(entry.recordedAtMs).toISOString();
	const by = entry.source ? ` by ${entry.source}` : "";
	return `${entry.kind} ${verdict} for ${entry.sha} (${when}${by}): ${entry.summary} - read ${relative} instead of re-running`;
}

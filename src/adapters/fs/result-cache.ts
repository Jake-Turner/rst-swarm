/**
 * Outbound filesystem adapter for the SHA-keyed result cache (slice 3). Owns the only I/O in the
 * feature: the core decides *whether* a cached result applies and *what path* it lives at, this
 * adapter writes and reads it under `<runsDir>/shared/<kind>/<sha>.json`.
 *
 * A shared cache is written by several workers holding no lock, so it tolerates what that implies:
 * a missing file, a half-written file (JSON.parse throws) and an entry whose fields do not match.
 * A bad entry is treated as a miss - never as a pass - so a corrupt file cannot short-circuit work.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	CACHE_KINDS,
	type CacheKind,
	type CachedResult,
	cacheRelativePath,
	isCacheKind,
	sanitizeSha,
} from "../../core/result-cache.ts";

export interface ResultCacheFsOptions {
	/** Root the `shared/` tree lives under; normally the run's `runs/` directory. */
	runsDir: string;
}

/** `<runsDir>/shared/<kind>`: the directory holding one kind's entries. */
export function cacheKindDir(runsDir: string, kind: CacheKind): string {
	return resolve(runsDir, cacheRelativePath(kind, "0000000"), "..");
}

export class FsResultCache {
	private readonly runsDir: string;

	constructor(opts: ResultCacheFsOptions) {
		this.runsDir = resolve(opts.runsDir);
	}

	/** Absolute path of one entry. Throws on an invalid SHA, before any I/O happens. */
	pathFor(kind: CacheKind, sha: string): string {
		return join(this.runsDir, cacheRelativePath(kind, sha));
	}

	/** Write (or overwrite) the entry for its SHA. Creates the `shared/<kind>/` directory. */
	write(entry: CachedResult): string {
		const target = this.pathFor(entry.kind, entry.sha);
		const stored: CachedResult = { ...entry, sha: sanitizeSha(entry.sha) ?? entry.sha };
		mkdirSync(cacheKindDir(this.runsDir, entry.kind), { recursive: true });
		// Write beside the target then rename: a concurrent reader never sees a half-written entry.
		const temporary = `${target}.${process.pid}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(stored, null, 2)}\n`);
		renameSync(temporary, target);
		return target;
	}

	/** The entry for `kind`/`sha`, or null when it is missing, unreadable, corrupt or mistyped. */
	read(kind: CacheKind, sha: string): CachedResult | null {
		let target: string;
		try {
			target = this.pathFor(kind, sha);
		} catch {
			return null;
		}
		let raw: string;
		try {
			raw = readFileSync(target, "utf8");
		} catch {
			return null;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return null;
		}
		return parseEntry(parsed);
	}

	/**
	 * Every readable entry under `shared/`, for one kind or for all of them. Corrupt files are
	 * skipped, so a caller sees the entries it can act on and nothing else.
	 */
	list(kind?: CacheKind): CachedResult[] {
		const entries: CachedResult[] = [];
		for (const k of kind ? [kind] : [...CACHE_KINDS]) {
			for (const sha of this.shas(k)) {
				const entry = this.read(k, sha);
				if (entry) entries.push(entry);
			}
		}
		return entries;
	}

	/** The valid SHAs present for `kind`: the file names, minus anything that is not a SHA. */
	shas(kind: CacheKind): string[] {
		let names: string[];
		try {
			names = readdirSync(cacheKindDir(this.runsDir, kind));
		} catch {
			return [];
		}
		const shas: string[] = [];
		for (const name of names) {
			if (!name.endsWith(".json")) continue;
			const sha = sanitizeSha(name.slice(0, -".json".length));
			if (sha) shas.push(sha);
		}
		return shas.sort();
	}
}

/** A parsed JSON value, accepted only if it is a well-formed entry for its own SHA and kind. */
function parseEntry(value: unknown): CachedResult | null {
	if (!value || typeof value !== "object") return null;
	const record = value as Record<string, unknown>;
	const { kind, sha, ok, recordedAtMs, summary, detail, source } = record;
	if (typeof kind !== "string" || !isCacheKind(kind)) return null;
	if (typeof sha !== "string" || sanitizeSha(sha) !== sha) return null;
	if (typeof ok !== "boolean") return null;
	if (typeof recordedAtMs !== "number" || !Number.isFinite(recordedAtMs)) return null;
	if (typeof summary !== "string") return null;
	if (detail !== undefined && typeof detail !== "string") return null;
	if (source !== undefined && typeof source !== "string") return null;
	const entry: CachedResult = { kind, sha, ok, recordedAtMs, summary };
	if (detail !== undefined) entry.detail = detail;
	if (source !== undefined) entry.source = source;
	return entry;
}

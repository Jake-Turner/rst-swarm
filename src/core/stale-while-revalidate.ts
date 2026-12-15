/**
 * A cached async reader that never makes a warm caller wait: a fresh value is served as is, a stale
 * one is served at once while a single background load replaces it. Only a cold cache (or force)
 * waits. A failed background load keeps the last good value. Pure: time comes in as `now`.
 */
export interface CachedReader<T> {
	get(options?: { force?: boolean }): Promise<T>;
	/** The cached value and its age, without loading. */
	peek(): { value: T; ageMs: number } | undefined;
	invalidate(): void;
}

export function staleWhileRevalidate<T>(load: () => Promise<T>, ttlMs: number, now: () => number): CachedReader<T> {
	let cached: { value: T; at: number } | undefined;
	let inflight: Promise<T> | undefined;

	const refresh = (): Promise<T> => {
		inflight ??= load()
			.then((value) => {
				cached = { value, at: now() };
				return value;
			})
			.finally(() => {
				inflight = undefined;
			});
		return inflight;
	};

	return {
		get(options = {}) {
			if (options.force || !cached) return refresh();
			if (now() - cached.at > ttlMs) refresh().catch(() => {});
			return Promise.resolve(cached.value);
		},
		peek: () => (cached ? { value: cached.value, ageMs: now() - cached.at } : undefined),
		invalidate() {
			cached = undefined;
		},
	};
}

/**
 * Time as a port (design §3.0a): the run loop reads the clock and ticks through it, so
 * deadline and quiescence behaviour is testable without waiting in real time.
 */

export interface Clock {
	now(): number;
	/** Calls fn every ms; the returned function cancels the timer. */
	every(ms: number, fn: () => void): () => void;
}

/** A sampled active-time counter: elapsed time with suspend/sleep jumps clamped out (HB-4). */
export interface ActiveTime {
	/** Active ms credited so far. */
	elapsed(): number;
	/** Credit the wall-clock delta since the last sample; returns the new elapsed() value. */
	sample(): number;
}

export interface ActiveTimeOptions {
	/** One tick's worth of time: the most a jump may be credited. */
	tickMs: number;
	/** A delta larger than this is a suspend/sleep, not work. Defaults to max(tickMs * 10, 60s). */
	maxTickJumpMs?: number;
	/** Called when a jump is detected, with the raw delta and the time actually credited. */
	onJump?: (jumpedMs: number, creditedMs: number) => void;
}

/**
 * Suspend-safe elapsed time (HB-4): a laptop waking from sleep makes `now()` jump hours ahead,
 * which must not burn the whole deadline. Each sample credits the delta since the last sample,
 * except a delta over `maxTickJumpMs`, which is credited one tick at most and reported as a jump.
 * A clock that goes backwards credits nothing, and the sample after it must not credit the same
 * stretch of wall-clock time again: `last` only moves forward, so re-reaching the high-water mark
 * is worth nothing and only time past it counts.
 */
export function activeTime(clock: Clock, opts: ActiveTimeOptions): ActiveTime {
	const tickMs = opts.tickMs;
	const maxTickJumpMs = opts.maxTickJumpMs ?? Math.max(tickMs * 10, 60_000);
	// The high-water mark: never lowered, so a backwards jump cannot make the next sample re-credit time.
	let last = clock.now();
	let elapsed = 0;
	return {
		elapsed: () => elapsed,
		sample: () => {
			const now = clock.now();
			if (now <= last) return elapsed;
			const delta = now - last;
			last = now;
			if (delta > maxTickJumpMs) {
				const creditedMs = Math.min(delta, tickMs);
				opts.onJump?.(delta, creditedMs);
				return (elapsed += creditedMs);
			}
			return (elapsed += delta);
		},
	};
}

export const systemClock: Clock = {
	now: () => Date.now(),
	every: (ms, fn) => {
		const timer = setInterval(fn, ms);
		return () => clearInterval(timer);
	},
};

/**
 * Time as a port (design §3.0a): the run loop reads the clock and ticks through it, so
 * deadline and quiescence behaviour is testable without waiting in real time.
 */

export interface Clock {
	now(): number;
	/** Calls fn every ms; the returned function cancels the timer. */
	every(ms: number, fn: () => void): () => void;
}

export const systemClock: Clock = {
	now: () => Date.now(),
	every: (ms, fn) => {
		const timer = setInterval(fn, ms);
		return () => clearInterval(timer);
	},
};

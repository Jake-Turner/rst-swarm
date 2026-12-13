/**
 * The run loop. Wakes idle agents when they have unread mail or claimable work (the
 * notice goes in the prompt text itself: R1), enforces budget and deadline, and ends
 * when the board settles, the swarm goes quiet, or a limit is hit (P4).
 */
import type { AgentPort, AgentUsage } from "./agent-port.ts";
import type { Board, Verdict } from "./board.ts";
import { activeTime, type Clock, systemClock } from "./clock.ts";
import type { Mailbox } from "./mailbox.ts";
import type { TraceSink } from "./trace.ts";

export interface SwarmOptions {
	agents: AgentPort[];
	mailbox: Mailbox;
	board: Board;
	trace: TraceSink;
	briefs: Record<string, string>;
	budgetUsd: number;
	deadlineMs: number;
	/** Wakes with no new mail allowed per agent (guards against nudge loops). */
	maxNudges?: number;
	tickMs?: number;
	/** A clock delta over this is a suspend/sleep, credited one tick only (default max(tickMs*10, 60s)). */
	maxTickJumpMs?: number;
	quietMs?: number;
	/** Time source for the deadline, the quiescence window and durationMs. */
	clock?: Clock;
	done?: () => boolean;
	/** Extra status appended to every notice (e.g. the board view). */
	describe?: (agent: string) => string;
}

export type StopReason = "done" | "budget" | "deadline" | "quiescent";

export interface SwarmOutcome {
	reason: StopReason;
	costUsd: number;
	durationMs: number;
	perAgent: Record<string, AgentUsage>;
	errors: string[];
	/** Tasks still open at the end: not finished, and (allSettled) not runnable either. */
	unattempted: string[];
	/** Tasks claimed at the end with no report at all. */
	unreported: string[];
}

/** A retryable verdict is a refusal on a precondition: nothing was checked and no attempt was used. */
const verdictLabel = (v: Verdict): string =>
	v.ok
		? "ok"
		: v.retryable
			? `REFUSED (no attempt used): ${v.detail.slice(0, 400)}`
			: `FAILED: ${v.detail.slice(0, 400)}`;

/** The one formatter for the unread-mail line, in prompts and mid-turn tool results alike. */
export const unreadLine = (n: number): string => `[harness] Unread messages: ${n}${n ? " (call read_messages)" : ""}.`;

export async function runSwarm(o: SwarmOptions): Promise<SwarmOutcome> {
	const clock = o.clock ?? systemClock;
	const tickMs = o.tickMs ?? 1000;
	// Active time, not wall clock: a suspend would otherwise jump straight past the deadline (HB-4).
	const active = activeTime(clock, {
		tickMs,
		maxTickJumpMs: o.maxTickJumpMs,
		onJump: (jumpedMs, creditedMs) =>
			o.trace.write({ kind: "clock_jump", jumpedMs, creditedMs, elapsedMs: active.elapsed() }),
	});
	const maxNudges = o.maxNudges ?? 6;
	const nudges = new Map(o.agents.map((a) => [a.name, 0]));
	const byName = new Map(o.agents.map((a) => [a.name, a]));
	const errors: string[] = [];
	let stopping = false;
	let quietSince: number | undefined;
	const inFlight = new Set<string>();
	// Not done while any agent is mid-turn: a builder answering a tester after verification would lose its fix (H-fix-1).
	const done =
		o.done ??
		(() =>
			o.board.allSettled() &&
			o.mailbox.totalUnread() === 0 &&
			inFlight.size === 0 &&
			o.agents.every((a) => !a.isBusy()));
	const cost = () => o.agents.reduce((s, a) => s + a.usage().costUsd, 0);

	const notice = (name: string): string | undefined => {
		const unread = o.mailbox.unread(name);
		const claimable = o.board.claimable(name);
		const mine = o.board.list().filter((t) => t.owner === name && t.status === "claimed");
		if (unread === 0 && claimable.length === 0 && mine.length === 0) return undefined;
		if (unread === 0) {
			const n = nudges.get(name)! + 1;
			nudges.set(name, n);
			if (n > maxNudges) return undefined;
		}
		const lines = [unreadLine(unread)];
		if (mine.length)
			lines.push(
				`Your claimed tasks: ${mine.map((t) => `${t.id}${t.reports.at(-1)?.verdict ? ` (last verdict: ${verdictLabel(t.reports.at(-1)!.verdict!)})` : t.reports.length ? "" : " (NOT REPORTED: call report with status done or blocked)"}`).join("; ")}.`,
			);
		if (claimable.length) lines.push(`Claimable tasks: ${claimable.map((t) => `${t.id} "${t.title}"`).join("; ")}.`);
		const extra = o.describe?.(name);
		if (extra) lines.push(extra);
		return lines.join("\n");
	};

	// Budget, deadline and done, in that order; assigned once the run has something to finish with.
	let limited: () => StopReason | undefined = () => undefined;

	const wake = (agent: AgentPort, text: string, kind: string) => {
		o.trace.write({ kind: "wake", agent: agent.name, why: kind, text });
		inFlight.add(agent.name);
		agent
			.wake(text)
			.catch((e: Error) => {
				errors.push(`${agent.name}: ${e.message}`);
				o.trace.write({ kind: "error", agent: agent.name, error: e.message });
			})
			.finally(() => {
				inFlight.delete(agent.name);
				// No longer in flight: this is where a run's last settle becomes visible to done().
				if (stopping || limited()) return;
				setTimeout(() => schedule(agent.name), 0);
			});
	};

	const schedule = (name: string) => {
		if (stopping) return;
		const agent = byName.get(name);
		if (!agent || agent.isBusy() || inFlight.has(name)) return;
		const text = notice(name);
		if (text) wake(agent, text, "notice");
	};

	return await new Promise<SwarmOutcome>((resolve) => {
		const unsubs: Array<() => void> = [];
		let cancelTick: (() => void) | undefined;
		const finish = async (reason: StopReason) => {
			if (stopping) return;
			stopping = true;
			cancelTick?.();
			for (const u of unsubs) u();
			await Promise.all(o.agents.map((a) => a.stop().catch(() => ({ discarded: [] }))));
			const perAgent = Object.fromEntries(o.agents.map((a) => [a.name, a.usage()]));
			const tasks = o.board.list();
			const outcome: SwarmOutcome = {
				reason,
				costUsd: cost(),
				durationMs: active.sample(),
				perAgent,
				errors,
				unattempted: tasks.filter((t) => t.status === "open").map((t) => t.id),
				unreported: tasks.filter((t) => t.status === "claimed" && t.reports.length === 0).map((t) => t.id),
			};
			o.trace.write({ kind: "swarm_end", ...outcome });
			resolve(outcome);
		};
		let wrapUpSent = false;
		const limits = (): StopReason | undefined => {
			const spent = cost();
			if (spent >= o.budgetUsd) return "budget";
			if (!wrapUpSent && o.budgetUsd > 0 && spent >= o.budgetUsd * 0.75) {
				wrapUpSent = true;
				o.trace.write({
					kind: "budget_warning",
					pct: 75,
					costUsd: spent,
					budgetUsd: o.budgetUsd,
				});
				const activeOwners = new Set(
					o.board
						.list()
						.filter((t) => t.status === "claimed" && t.owner)
						.map((t) => t.owner as string),
				);
				for (const name of activeOwners) {
					o.mailbox.send(
						"harness",
						name,
						"BUDGET WARNING: 75% of session budget is spent. Stop opening new files, save any final $EVIDENCE_DIR screenshot, and call rst_end / report on your next turn.",
					);
				}
			}
			if (active.sample() >= o.deadlineMs) return "deadline";
			if (done()) return "done";
			return undefined;
		};
		// An agent settling between ticks is when budget, deadline or done can change: check before waking it again.
		limited = () => {
			const reason = limits();
			if (reason) void finish(reason);
			return reason;
		};
		for (const a of o.agents)
			unsubs.push(
				a.onSettled(() => {
					if (stopping || limited()) return;
					setTimeout(() => schedule(a.name), 0);
				}),
			);
		unsubs.push(
			o.mailbox.onDelivered((to) => {
				nudges.set(to, 0);
				setTimeout(() => schedule(to), 0);
			}),
		);
		unsubs.push(o.board.onChange(() => setTimeout(() => o.agents.forEach((a) => schedule(a.name)), 0)));
		cancelTick = clock.every(tickMs, () => {
			const now = active.sample();
			if (stopping || limited()) return;
			const quiet = inFlight.size === 0 && o.agents.every((a) => !a.isBusy()) && o.mailbox.totalUnread() === 0;
			if (!quiet) quietSince = undefined;
			else {
				quietSince ??= now;
				if (now - quietSince >= (o.quietMs ?? 3000)) {
					o.agents.forEach((a) => schedule(a.name));
					if (inFlight.size === 0) return void finish("quiescent");
				}
			}
		});
		o.trace.write({
			kind: "swarm_start",
			agents: o.agents.map((a) => a.name),
			budgetUsd: o.budgetUsd,
			deadlineMs: o.deadlineMs,
		});
		for (const a of o.agents) wake(a, o.briefs[a.name] ?? "Start.", "brief");
	});
}

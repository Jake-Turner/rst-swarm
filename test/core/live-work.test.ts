import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type LiveWorkInput, type RunInput, summariseLiveWork } from "../../src/core/live-work.ts";

const NOW = Date.parse("2026-12-15T20:00:00.000Z");
const MIN = 60_000;
const at = (minAgo: number) => NOW - minAgo * MIN;

const run = (over: Partial<RunInput> = {}): RunInput => ({
	runId: "2026-12-15T19-30-00-build-solo-aaaaaa",
	startedMs: at(30),
	lastEventMs: at(1),
	finished: false,
	lostToSuspendMs: 0,
	...over,
});

const EMPTY: LiveWorkInput = { dispatcher: null, engineItems: [], runs: [], nowMs: NOW };

describe("summariseLiveWork", () => {
	it("is Idle with an absent dispatcher when nothing is known", () => {
		const live = summariseLiveWork(EMPTY);
		assert.equal(live.headline, "Idle");
		assert.equal(live.dispatcher.state, "absent");
		assert.deepEqual(live.inFlight, []);
	});

	it("shows a run with no outcome and a recent event as active, with suspend time taken out", () => {
		const live = summariseLiveWork({
			...EMPTY,
			runs: [run({ startedMs: at(240), lastEventMs: at(0.5), lostToSuspendMs: 200 * MIN, title: "Fix consent" })],
		});
		assert.equal(live.inFlight.length, 1);
		const [item] = live.inFlight;
		assert.equal(item?.state, "active");
		assert.equal(item?.title, "Fix consent");
		assert.equal(item?.wallMin, 240);
		assert.equal(item?.activeMin, 39.5);
		assert.equal(live.headline, "1 running");
	});

	it("ignores finished runs and runs that started more than a day ago", () => {
		const live = summariseLiveWork({
			...EMPTY,
			runs: [run({ finished: true }), run({ runId: "old", startedMs: at(25 * 60), lastEventMs: at(1) })],
		});
		assert.deepEqual(live.inFlight, []);
		assert.equal(live.headline, "Idle");
	});

	it("grades a run by its last event: quiet after 10 minutes, abandoned after an hour", () => {
		const live = summariseLiveWork({
			...EMPTY,
			runs: [
				run({ runId: "a", lastEventMs: at(2) }),
				run({ runId: "q", lastEventMs: at(15) }),
				run({ runId: "x", lastEventMs: at(90), startedMs: at(120) }),
			],
		});
		assert.deepEqual(
			live.inFlight.map((i) => [i.id, i.state]),
			[
				["a", "active"],
				["q", "quiet"],
				["x", "abandoned"],
			],
		);
		assert.equal(live.headline, "1 running · 1 quiet · 1 abandoned");
	});

	it("matches an engine item to the run that started within 15 s of it and carries its id and pid", () => {
		const live = summariseLiveWork({
			...EMPTY,
			engineItems: [
				{ id: "tt-fix-x", status: "running", startedMs: at(30) - 2_000, pid: 42, pidAlive: true },
				{ id: "tt-old", status: "done", startedMs: at(30) },
			],
			runs: [run({ runId: "r1", budgetUsd: 3, deadlineMs: 45 * MIN })],
		});
		assert.equal(live.inFlight.length, 1);
		const [item] = live.inFlight;
		assert.equal(item?.id, "tt-fix-x");
		assert.equal(item?.runId, "r1");
		assert.equal(item?.pid, 42);
		assert.equal(item?.budgetUsd, 3);
		assert.equal(item?.deadlineMin, 45);
	});

	it("calls a run abandoned when its engine process is dead, however recent its last event", () => {
		const live = summariseLiveWork({
			...EMPTY,
			engineItems: [{ id: "tt-dead", status: "running", startedMs: at(30), pid: 7, pidAlive: false }],
			runs: [run({ runId: "r1", lastEventMs: at(1) })],
		});
		assert.equal(live.inFlight[0]?.state, "abandoned");
	});

	it("shows a running engine item with no run yet as active while its process lives", () => {
		const live = summariseLiveWork({
			...EMPTY,
			engineItems: [{ id: "tt-starting", status: "running", startedMs: at(0.2), pid: 9, pidAlive: true }],
		});
		assert.equal(live.inFlight[0]?.id, "tt-starting");
		assert.equal(live.inFlight[0]?.state, "active");
		assert.equal(live.inFlight[0]?.runId, undefined);
	});

	it("reads the dispatcher as running, paused, or stale on an old heartbeat or a dead pid", () => {
		const base = {
			pid: 1,
			pidAlive: true,
			heartbeatMs: at(0.1),
			paused: false,
			todaySpendUsd: 9.66,
			dailyCapEur: 50,
		};
		assert.equal(summariseLiveWork({ ...EMPTY, dispatcher: base }).dispatcher.state, "running");
		assert.equal(summariseLiveWork({ ...EMPTY, dispatcher: { ...base, paused: true } }).dispatcher.state, "paused");
		assert.equal(
			summariseLiveWork({ ...EMPTY, dispatcher: { ...base, heartbeatMs: at(5) } }).dispatcher.state,
			"stale",
		);
		assert.equal(summariseLiveWork({ ...EMPTY, dispatcher: { ...base, pidAlive: false } }).dispatcher.state, "stale");
		const live = summariseLiveWork({ ...EMPTY, dispatcher: base });
		assert.equal(live.dispatcher.todaySpendUsd, 9.66);
		assert.equal(live.dispatcher.dailyCapEur, 50);
		assert.equal(live.dispatcher.heartbeatAgeS, 6);
	});

	it("lists active work first, then quiet, then abandoned, newest first within each", () => {
		const live = summariseLiveWork({
			...EMPTY,
			runs: [
				run({ runId: "x", lastEventMs: at(90), startedMs: at(100) }),
				run({ runId: "a-old", startedMs: at(50) }),
				run({ runId: "a-new", startedMs: at(5) }),
			],
		});
		assert.deepEqual(
			live.inFlight.map((i) => i.id),
			["a-new", "a-old", "x"],
		);
	});
});

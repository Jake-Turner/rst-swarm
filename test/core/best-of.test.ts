import assert from "node:assert/strict";
import { test } from "node:test";
import { pickWinner } from "../../src/core/metrics.ts";

const ids = ["B1", "B2", "B3"];

test("pickWinner: the id whose gate_pass has the earliest time wins, not the first line", () => {
	const events = [
		{ kind: "gate_pass", id: "B3", t: 30 },
		{ kind: "gate_pass", id: "B2", t: 20 },
		{ kind: "gate_pass", id: "B1", t: 10 },
	];
	assert.equal(pickWinner(events, ids), "B1");
});

test("pickWinner: the earliest pass of a repeated id counts", () => {
	const events = [
		{ kind: "gate_pass", id: "B2", t: 5 },
		{ kind: "gate_pass", id: "B2", t: 50 },
		{ kind: "gate_pass", id: "B1", t: 10 },
	];
	assert.equal(pickWinner(events, ids), "B2");
});

test("pickWinner: events for other ids, other kinds and no id are ignored", () => {
	const events = [
		{ kind: "gate_pass", id: "X1", t: 1 },
		{ kind: "gate_pass", id: "B7", t: 2 },
		{ kind: "gate_start", id: "B1", t: 3 },
		{ kind: "report", t: 4 },
		{ kind: "gate_pass", id: "B3", t: 12 },
	];
	assert.equal(pickWinner(events, ids), "B3");
});

test("pickWinner: null when no attempt's gate passed, and when there are no events", () => {
	assert.equal(pickWinner([{ kind: "gate_start", id: "B1", t: 1 }], ids), null);
	assert.equal(pickWinner([], ids), null);
});

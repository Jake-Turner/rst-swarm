/**
 * The dispatch order: the engine's inbox, worked in next_moves' order (plan: control surface, cs18).
 * Pure rules in test one, rows in rows out; the CLI's own path is checked in
 * test/swarms/next-moves-cli.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dispatchOrder } from "../../src/core/dispatch-order.ts";

const id = (s: string) => s;

test("dispatch order: a priority-0 candidate runs first whatever its score", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "build-a" }, { id: "explore-b", priority: 0 }, { id: "build-c" }],
		// The ranking puts build-a and build-c ahead of explore-b, which is exactly what the override beats.
		moves: [{ id: "build-a" }, { id: "build-c" }, { id: "explore-b" }],
	});
	assert.deepEqual(order, ["explore-b", "build-a", "build-c"]);
	assert.match(why["explore-b"]!, /rule \(a\): priority 0 override/);
	assert.match(why["explore-b"]!, /rank 1 of 3/);
	assert.equal(Object.keys(why).length, 3);
});

test("dispatch order: two overrides keep candidate order, and the rest follow the moves", () => {
	const { order } = dispatchOrder({
		candidates: [{ id: "ranked-1", priority: 0 }, { id: "ranked-2" }, { id: "ranked-3", priority: 0 }],
		moves: [{ id: "ranked-1" }, { id: "ranked-2" }, { id: "ranked-3" }],
	});
	assert.deepEqual(order, ["ranked-1", "ranked-3", "ranked-2"]);
});

test("dispatch order: ranked unblocked moves keep moves order, not candidate order", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "third" }, { id: "first" }, { id: "second" }],
		moves: [{ id: "first" }, { id: "second" }, { id: "third" }],
	});
	assert.deepEqual(order, ["first", "second", "third"]);
	assert.match(why["second"]!, /rule \(b\): ranked move at move #2/);
	assert.match(why["second"]!, /rank 2 of 3/);
});

test("dispatch order: a move blocked by share or cap waits behind every unblocked ranked move", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "capped" }, { id: "shared" }, { id: "free-1" }, { id: "free-2" }],
		moves: [
			{ id: "capped", blockedBy: "cap" },
			{ id: "shared", blockedBy: "share" },
			{ id: "free-1" },
			{ id: "free-2" },
		],
	});
	assert.deepEqual(order, ["free-1", "free-2", "capped", "shared"]);
	assert.match(why["capped"]!, /rule \(c\): ranked move blocked by cap at move #1/);
	assert.match(why["shared"]!, /rule \(c\): ranked move blocked by share/);
});

test("dispatch order: candidates no move names come last, in candidate order", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "ranked" }, { id: "unranked-1" }, { id: "unranked-2" }],
		moves: [{ id: "ranked" }],
	});
	assert.deepEqual(order, ["ranked", "unranked-1", "unranked-2"]);
	assert.match(why["unranked-2"]!, /rule \(d\): not in the ranking/);
	assert.match(why["unranked-2"]!, /rank 3 of 3/);
});

test("dispatch order: a vetoed candidate is left out of the order and why says so", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "vetoed", priority: 0 }, { id: "kept" }],
		moves: [{ id: "vetoed", blockedBy: "vetoed" }, { id: "kept" }],
	});
	assert.deepEqual(order, ["kept"]);
	assert.match(why["vetoed"]!, /rule \(e\): vetoed at move #1/);
	assert.match(why["vetoed"]!, /not dispatched/);
	assert.match(why["kept"]!, /rank 1 of 1/);
});

test("dispatch order: every candidate that is not vetoed appears exactly once", () => {
	const candidates = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
	const { order } = dispatchOrder({
		candidates,
		moves: [{ id: "c" }, { id: "d", blockedBy: "share" }, { id: "a" }],
	});
	assert.equal(order.length, candidates.length);
	assert.deepEqual([...order].sort(), ["a", "b", "c", "d", "e"]);
	assert.equal(new Set(order).size, order.length);
});

test("dispatch order: ids in moves that are not candidates are ignored", () => {
	const { order, why } = dispatchOrder({
		candidates: [{ id: "inbox-1" }],
		// The ranking also names gap explores and tool cards; they are not inbox items.
		moves: [{ id: "gap:ttech:portal" }, { id: "inbox-1" }, { id: "tool:ttech:portal:login" }],
	});
	assert.deepEqual(order, ["inbox-1"]);
	assert.deepEqual(Object.keys(why), ["inbox-1"]);
});

test("dispatch order: no moves returns the candidates in candidate order", () => {
	const { order, why } = dispatchOrder({ candidates: [{ id: id("z") }, { id: "y" }, { id: "x" }], moves: [] });
	assert.deepEqual(order, ["z", "y", "x"]);
	assert.match(why["x"]!, /rule \(d\)/);
});

test("dispatch order: the core module imports nothing from node or the adapters", () => {
	const src = readFileSync("src/core/dispatch-order.ts", "utf8");
	assert.doesNotMatch(src, /\bfrom\s*["']node:/);
	assert.doesNotMatch(src, /\bfrom\s*["']\.\.\//);
	assert.doesNotMatch(src, /\bimport\s*\(/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { MockShipAdapter } from "../../src/adapters/ship/mock-ship.ts";
import {
	classifyShipOutcome,
	parseShipListOutput,
	parseShipStatusOutput,
	type ShipRequest,
	validateShipRequest,
} from "../../src/core/ship-port.ts";

const VALID_REQ: ShipRequest = {
	project: "ttech",
	branch: "feat/fix-report-and-demo",
	sha: "6ad4c0b9d47d",
	summary: "Fix 3-point audit report & dental demo",
	approval: {
		by: "jake",
		at: "2026-12-14T19:15:00Z",
		sha: "6ad4c0b9d47d",
	},
};

test("validateShipRequest: accepts a complete approved feature-branch request", () => {
	assert.deepEqual(validateShipRequest(VALID_REQ), []);
});

test("validateShipRequest: refuses main/master, mismatched approval SHA, and missing approval", () => {
	const errs = validateShipRequest({
		...VALID_REQ,
		branch: "main",
		approval: { by: "", at: "", sha: "deadbeef" },
	});
	assert.ok(errs.some((e) => /main\/master/i.test(e)));
	assert.ok(errs.some((e) => /approval\.by/i.test(e)));
	assert.ok(errs.some((e) => /approval\.sha/i.test(e)));
});

test("MockShipAdapter: submits approved request, tracks state transitions and lists tickets", async () => {
	const ship = new MockShipAdapter();
	const ticket = await ship.submit(VALID_REQ);
	assert.equal(ticket.id, "SHIP-0001");
	assert.equal(ticket.state, "queued");
	assert.equal(ship.submitted.length, 1);

	ship.setState(ticket.id, "verified");
	const st = await ship.status(ticket.id);
	assert.equal(st.state, "verified");
	assert.equal(classifyShipOutcome(st).action, "landed");

	const all = await ship.list();
	assert.equal(all.length, 1);
});

test("MockShipAdapter: rejects unapproved SHA mismatch", async () => {
	const ship = new MockShipAdapter();
	await assert.rejects(
		ship.submit({ ...VALID_REQ, approval: { ...VALID_REQ.approval, sha: "0000000" } }),
		/Invalid ship request/,
	);
});

test("classifyShipOutcome: distinguishes conflict, curl flake, port 4399 lock, gate and test failures", () => {
	assert.equal(
		classifyShipOutcome({ id: "SHIP-1", branch: "b", state: "rejected", detail: "conflicts with main" }).action,
		"rebase-needed",
	);
	assert.equal(
		classifyShipOutcome({
			id: "SHIP-2",
			branch: "b",
			state: "rejected",
			logTail: "error: RPC failed; curl 56 OpenSSL SSL_read: unexpected eof",
		}).action,
		"retry-flake",
	);
	assert.equal(
		classifyShipOutcome({
			id: "SHIP-3",
			branch: "b",
			state: "rejected",
			logTail: "Error: http://localhost:4399 is already used",
		}).action,
		"retry-flake",
	);
	assert.equal(
		classifyShipOutcome({
			id: "SHIP-4",
			branch: "b",
			state: "rejected",
			failedJob: "e2e_playwright",
			detail: "MR pipeline failed: e2e_playwright",
		}).action,
		"fix-required",
	);
});

test("parseShipListOutput and parseShipStatusOutput: parse TTech ship.mjs CLI output", () => {
	const list = parseShipListOutput(`
owner: orchestrator pid 2314339 on Ghost, heartbeat 6s ago
SHIP-0040  merging                  waas       feat/fix-colours-lane-layout
SHIP-0041  queued                   waas       feat/fix-esp-hero-photo
`);
	assert.equal(list.length, 2);
	assert.equal(list[0]?.id, "SHIP-0040");
	assert.equal(list[0]?.state, "merging");
	assert.equal(list[1]?.branch, "feat/fix-esp-hero-photo");

	const st = parseShipStatusOutput(`
SHIP-0043  rejected (conflict)  waas  feat/adr0089-slice4a-consent-and-hygiene @ 4dab537ee00d
  message    ADR 0089 Slice 4a
  MR         https://gitlab.com/ttech-group1/TTech-project/-/merge_requests/491
  detail     conflicts with main in: src/components/portal/design/ColoursLane.tsx
`);
	assert.equal(st.id, "SHIP-0043");
	assert.equal(st.state, "rejected");
	assert.equal(st.sha, "4dab537ee00d");
	assert.equal(classifyShipOutcome(st).action, "rebase-needed");
});

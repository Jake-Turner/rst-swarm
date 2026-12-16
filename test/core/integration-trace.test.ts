import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcceptedItem, CheckStatus } from "../../src/core/integration-plan.ts";
import type { IntegrateResult, LandCheck, LandReport } from "../../src/core/integration-port.ts";
import { integrationLandedEvent, integrationLandedLine } from "../../src/core/integration-trace.ts";

const item = (over: Partial<AcceptedItem> = {}): AcceptedItem => ({
	runId: "R1",
	spec: "s1",
	sha: "abc1234",
	lane: "testability",
	ranAt: "2026-12-01T00:00:00Z",
	...over,
});

const result = (report: Partial<LandReport>): IntegrateResult => ({
	reportPath: "/runs/integrations/land-x/report.json",
	report: { project: "ttech", repo: "/dev/ttech", branch: "land/x", outcomes: [], ...report },
});

const check = (name: string, status: CheckStatus, reason?: string): LandCheck => ({
	name,
	status,
	...(reason ? { reason } : {}),
});

const event = (report: Partial<LandReport>) =>
	integrationLandedEvent({ project: "ttech", branch: "land/x", by: "founder", base: "main", result: result(report) });

test("integration event: landed, conflicted and missing are counted, and a conflict names its item", () => {
	const e = event({
		outcomes: [
			{ item: item(), outcome: "landed", detail: "landed as abc1234" },
			{ item: item({ runId: "R2", spec: "s2" }), outcome: "conflicted", detail: "conflict, pick aborted: a.txt" },
			{ item: item({ runId: "R3", spec: "s3" }), outcome: "missing", detail: "no such commit" },
		],
	});
	assert.equal(e.kind, "integration_landed");
	assert.equal(e.by, "founder");
	assert.equal(e.base, "main");
	assert.deepEqual([e.landed, e.conflicted, e.missing], [1, 1, 1]);
	assert.deepEqual(
		e.failed.map((f) => f.outcome + " " + f.runId + ":" + f.spec),
		["conflicted R2:s2", "missing R3:s3"],
	);
	assert.match(integrationLandedLine(e), /landed 1, conflicted 1, missing 1/);
	assert.match(integrationLandedLine(e), /conflicted R2:s2/);
});

test("integration event: each check is one line, and a check that never ran is not green", () => {
	const green = event({ checks: [check("typecheck", "pass"), check("test", "pass")] });
	assert.equal(green.checksGreen, true);
	assert.deepEqual(
		green.checks.map((c) => c.name + " " + c.status),
		["typecheck pass", "test pass"],
	);
	assert.match(integrationLandedLine(green), /checks green \(typecheck pass, test pass\)/);

	const red = event({ checks: [check("typecheck", "pass"), check("test", "FAIL", "1 failing / exit 1")] });
	assert.equal(red.checksGreen, false);
	assert.deepEqual(red.checks[1], { name: "test", status: "FAIL", reason: "1 failing / exit 1" });
	assert.match(integrationLandedLine(red), /checks red/);
});

test("integration event: a check that did not run keeps its reason and is reported, not omitted", () => {
	const e = event({ checks: [check("typecheck", "not run", "not run: a tool is missing (pnpm)")] });
	assert.equal(e.checksGreen, true, "no check failed, the branch is simply not proven");
	assert.equal(e.checks.length, 1);
	assert.match(integrationLandedLine(e), /typecheck not run/);
	assert.match(integrationLandedLine(e), /land-x\/report.json/);
});

test("integration event: a lander that died before reporting is a failure, never a quiet success", () => {
	const e = event({ failure: "fatal: no such base: main" });
	assert.equal(e.failure, "fatal: no such base: main");
	assert.equal(e.landed, 0);
	assert.deepEqual(e.outcomes, undefined);
	assert.match(integrationLandedLine(e), /lander failed: fatal: no such base: main/);
});

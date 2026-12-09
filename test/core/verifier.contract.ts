/**
 * Contract every Verifier adapter must meet. A verdict that refused on a precondition checked
 * nothing yet, so it must be retryable (it spends no attempt); and a verifier that can tell the
 * board what its verdict depends on must answer with the same fingerprint while nothing changed,
 * so an unchanged re-report is refused without re-verifying.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Report, Task, Verifier } from "../../src/core/board.ts";

export interface VerifierRig {
	verifier: Verifier;
	task: Task;
	report: Report;
	/** Leave the work in a state the verifier has not checked yet (e.g. an empty worktree, no closed session). */
	unmetPrecondition(): void;
	/** Make a change the verdict depends on (a worktree edit for the gates, a sheet edit for rst). */
	change(): void;
}

export function verifierContract(label: string, make: () => VerifierRig) {
	test(`${label}: a precondition refusal is retryable and spends no attempt`, async () => {
		const rig = make();
		rig.unmetPrecondition();
		const v = await rig.verifier.verify(rig.task, rig.report);
		assert.equal(v.ok, false);
		assert.equal(v.retryable, true, `precondition refusal is not retryable: ${v.detail}`);
	});

	test(`${label}: the fingerprint is defined and stable for an unchanged report and work`, () => {
		const rig = make();
		assert.ok(rig.verifier.fingerprint, "no fingerprint: an unchanged re-report would burn an attempt");
		const first = rig.verifier.fingerprint(rig.task, rig.report);
		assert.equal(typeof first, "string");
		assert.equal(rig.verifier.fingerprint(rig.task, rig.report), first);
	});

	test(`${label}: the fingerprint changes when the work the verdict depends on changes`, () => {
		const rig = make();
		assert.ok(rig.verifier.fingerprint, "no fingerprint: an unchanged re-report would burn an attempt");
		const before = rig.verifier.fingerprint(rig.task, rig.report);
		rig.change();
		assert.notEqual(
			rig.verifier.fingerprint(rig.task, rig.report),
			before,
			"a change the verdict depends on left the fingerprint the same",
		);
	});
}

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	appendDecision,
	appendDecisionUndo,
	readDecisionHistory,
	readDecisions,
} from "../../src/adapters/vault/decisions.ts";
import { activeDecisions, annotateDecisions } from "../../src/core/decision-loop.ts";
import { startUi } from "../../src/swarms/ui.ts";

describe("Decision Undo & Agent Activity Log (Hole 1)", () => {
	it("pure activeDecisions filters undone ids while annotateDecisions keeps the audit trail", () => {
		const records = [
			{
				id: "dec-1",
				project: "ttech",
				subsystem: "portal",
				frame: "realization" as const,
				epistemic: "hunch" as const,
				act: "knot" as const,
				title: "Agent knotted paper-cut",
				by: "agent",
				ts: "2026-12-15T10:00:00.000Z",
			},
			{
				id: "dec-2",
				project: "ttech",
				subsystem: "portal",
				frame: "realization" as const,
				epistemic: "hunch" as const,
				act: "act" as const,
				title: "Agent queued fix",
				by: "agent",
				ts: "2026-12-15T10:05:00.000Z",
			},
		];
		const undos = [
			{
				kind: "undo" as const,
				targetId: "dec-1",
				project: "ttech",
				by: "pm",
				reason: "Actually blocks dental launch",
				ts: "2026-12-15T11:00:00.000Z",
			},
		];
		assert.deepEqual(
			activeDecisions(records, undos).map((r) => r.id),
			["dec-2"],
		);
		const annotated = annotateDecisions(records, undos);
		assert.equal(annotated[0]!.undone?.by, "pm");
		assert.equal(annotated[0]!.undone?.reason, "Actually blocks dental launch");
		assert.equal(annotated[1]!.undone, undefined);
	});

	it("POST /api/decision/undo hides undone deferral from active list while preserving it in memory.activity", async () => {
		const root = mkdtempSync(join(tmpdir(), "ui-undo-"));
		const runsDir = join(root, "runs");
		const vaultDir = join(root, "vault");
		const prevVault = process.env.VAULT_DIR;
		process.env.VAULT_DIR = vaultDir;
		const { url, server } = await startUi(runsDir, 0);
		try {
			appendDecision(vaultDir, {
				id: "knot-1",
				project: "ttech",
				subsystem: "portal",
				frame: "realization",
				epistemic: "hunch",
				act: "knot",
				title: "Defer dark-mode tweak",
				rationale: "Not launch-blocking",
				wakeTrigger: { paths: ["src/components/portal/"] },
				by: "agent",
				ts: "2026-12-15T10:00:00.000Z",
			});
			assert.equal(readDecisions(vaultDir, "ttech").length, 1);

			const undoRes = await fetch(`${url}api/decision/undo`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ project: "ttech", id: "knot-1", by: "pm", reason: "Fix before Batch 1" }),
			});
			assert.equal(undoRes.status, 200);
			assert.equal(readDecisions(vaultDir, "ttech").length, 0);
			const hist = readDecisionHistory(vaultDir, "ttech");
			assert.equal(hist.length, 1);
			assert.equal(hist[0]!.undone?.by, "pm");

			const cockpit = (await (await fetch(`${url}api/cockpit`)).json()) as {
				memory: {
					activity: Array<{ id: string; by: string; undone?: { by: string; reason?: string } }>;
					deferrals: unknown[];
				};
			};
			assert.equal(cockpit.memory.deferrals.length, 0);
			assert.equal(cockpit.memory.activity.length, 1);
			assert.equal(cockpit.memory.activity[0]!.id, "knot-1");
			assert.equal(cockpit.memory.activity[0]!.by, "agent");
			assert.equal(cockpit.memory.activity[0]!.undone?.reason, "Fix before Batch 1");
		} finally {
			server.close();
			if (prevVault === undefined) delete process.env.VAULT_DIR;
			else process.env.VAULT_DIR = prevVault;
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("appendDecisionUndo rejects unsafe project segments", () => {
		const dir = mkdtempSync(join(tmpdir(), "ui-undo-safe-"));
		try {
			assert.throws(() =>
				appendDecisionUndo(dir, {
					project: "../escape",
					targetId: "knot-1",
					by: "pm",
					ts: "2026-12-15T10:00:00.000Z",
				}),
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

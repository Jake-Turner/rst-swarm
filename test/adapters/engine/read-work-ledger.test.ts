import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readRunRows, readWorkLedger } from "../../../src/adapters/engine/read-work-ledger.ts";
import { engineSafeId } from "../../../src/core/work-ledger.ts";

const T0 = Date.parse("2026-12-15T19:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function withDirs(fn: (dirs: { engineDir: string; runsDir: string }) => void): void {
	const root = mkdtempSync(join(tmpdir(), "work-ledger-"));
	try {
		const engineDir = join(root, "engine");
		const runsDir = join(root, "runs");
		mkdirSync(engineDir, { recursive: true });
		mkdirSync(runsDir, { recursive: true });
		fn({ engineDir, runsDir });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

const jsonl = (rows: unknown[], torn = false): string =>
	rows.map((r) => JSON.stringify(r)).join("\n") + "\n" + (torn ? '{"id":"torn' : "");

describe("read-work-ledger adapter", () => {
	it("folds inbox, queue state, decisions and runs into one item per id", () => {
		withDirs(({ engineDir, runsDir }) => {
			writeFileSync(
				join(engineDir, "inbox.jsonl"),
				jsonl([
					{ id: "payments/1", kind: "build", frame: "product", title: "Fix consent", project: "ttech" },
					{ id: "harness-2", kind: "explore", title: "Explore ledger", source: "pace-wave" },
				]),
			);
			writeFileSync(
				join(engineDir, "queue-state.json"),
				JSON.stringify({
					items: {
						"payments/1": { status: "done", startedAt: iso(T0), finishedAt: iso(T0 + 600_000) },
					},
				}),
			);
			writeFileSync(
				join(engineDir, "decisions.jsonl"),
				jsonl([{ ts: iso(T0 + 700_000), spec: engineSafeId("payments/1"), verdict: "accepted" }]),
			);
			const runId = "2026-12-15T19-00-05-build-solo-abc";
			mkdirSync(join(runsDir, runId));
			writeFileSync(join(runsDir, runId, "outcome.json"), JSON.stringify({ costUsd: 2.25 }));

			const items = readWorkLedger({ runsDir, engineDir });
			const payments = items.find((i) => i.id === "payments/1");
			assert.equal(payments?.state, "accepted");
			assert.equal(payments?.runId, runId);
			assert.equal(payments?.costUsd, 2.25);
			assert.equal(payments?.title, "Fix consent");
			const harness = items.find((i) => i.id === "harness-2");
			assert.equal(harness?.state, "queued");
			assert.equal(harness?.project, "harness");
		});
	});

	it("skips torn JSON lines and treats a missing file as empty", () => {
		withDirs(({ engineDir, runsDir }) => {
			writeFileSync(join(engineDir, "inbox.jsonl"), jsonl([{ id: "kept", title: "Kept" }], true));
			const items = readWorkLedger({ runsDir, engineDir });
			assert.deepEqual(
				items.map((i) => i.id),
				["kept"],
			);
			assert.equal(items[0]?.state, "held");
		});
	});

	it("honours the per-file env overrides", () => {
		withDirs(({ engineDir, runsDir }) => {
			const inboxFile = join(engineDir, "other-inbox.jsonl");
			writeFileSync(inboxFile, jsonl([{ id: "from-override", source: "explore-findings" }]));
			const items = readWorkLedger({
				runsDir,
				engineDir,
				env: { ENGINE_INBOX_FILE: inboxFile },
			});
			assert.deepEqual(
				items.map((i) => i.id),
				["from-override"],
			);
			assert.equal(items[0]?.state, "queued");
		});
	});

	it("reads the queue's runId and a run's specs, so one run's cost reaches every item it carried", () => {
		withDirs(({ engineDir, runsDir }) => {
			writeFileSync(
				join(engineDir, "inbox.jsonl"),
				jsonl([
					{ id: "spec-a", project: "harness", title: "A" },
					{ id: "spec-b", project: "harness", title: "B" },
				]),
			);
			writeFileSync(
				join(engineDir, "queue-state.json"),
				JSON.stringify({
					items: {
						"spec-a": { status: "done", runId: "2026-12-15T19-00-00-build-solo-ab" },
						"spec-b": { status: "done", runId: "2026-12-15T19-00-00-build-solo-ab" },
					},
				}),
			);
			const runId = "2026-12-15T19-00-00-build-solo-ab";
			mkdirSync(join(runsDir, runId));
			writeFileSync(join(runsDir, runId, "payload.json"), JSON.stringify({ specs: ["spec-a", "spec-b"] }));
			writeFileSync(join(runsDir, runId, "outcome.json"), JSON.stringify({ costUsd: 2 }));

			const rows = readRunRows(runsDir);
			assert.deepEqual(rows[0]?.specs, ["spec-a", "spec-b"]);

			const items = readWorkLedger({ runsDir, engineDir });
			const a = items.find((i) => i.id === "spec-a");
			const b = items.find((i) => i.id === "spec-b");
			assert.equal(a?.runId, runId);
			assert.equal(b?.runId, runId);
			assert.equal(a?.runShared, true);
			assert.equal(a?.costUsd, 1);
			assert.equal(b?.costUsd, 1);
		});
	});

	it("leaves a row with no project, plan or id word to unknown, not ttech", () => {
		withDirs(({ engineDir, runsDir }) => {
			writeFileSync(
				join(engineDir, "inbox.jsonl"),
				jsonl([
					{ id: "wave-7f3a", title: "Polish the release notes" },
					{ id: "nm-m7abc", planRef: "vault/ttech/INDEX.md", title: "Explore Portal" },
				]),
			);
			const items = readWorkLedger({ runsDir, engineDir });
			assert.equal(items.find((i) => i.id === "wave-7f3a")?.project, "unknown");
			assert.equal(items.find((i) => i.id === "nm-m7abc")?.project, "ttech");
		});
	});

	it("reads a run's start from its directory name and its cost from outcome.json", () => {
		withDirs(({ runsDir }) => {
			mkdirSync(join(runsDir, "2026-12-15T19-30-00-build-solo-xyz"));
			writeFileSync(join(runsDir, "2026-12-15T19-30-00-build-solo-xyz", "outcome.json"), '{"costUsd": 1}');
			mkdirSync(join(runsDir, "2026-12-15T20-00-00-explore-abc"));
			mkdirSync(join(runsDir, "not-a-run"));
			const rows = readRunRows(runsDir);
			assert.deepEqual(
				rows.map((r) => r.runId),
				["2026-12-15T19-30-00-build-solo-xyz", "2026-12-15T20-00-00-explore-abc"],
			);
			assert.equal(rows[0]?.startedMs, Date.parse("2026-12-15T19:30:00Z"));
			assert.equal(rows[0]?.costUsd, 1);
			assert.equal(rows[1]?.costUsd, undefined);
		});
	});

	it("reads a held row as held: a paced build a person held is not queued", () => {
		withDirs(({ engineDir, runsDir }) => {
			writeFileSync(
				join(engineDir, "inbox.jsonl"),
				jsonl([
					{ id: "paced", source: "pace-wave", kind: "build", project: "ttech" },
					{
						id: "paced",
						source: "pace-wave",
						kind: "build",
						project: "ttech",
						status: "closed",
						heldBy: "founder",
						heldWhy: "slots go to exploration",
						heldAt: iso(T0),
					},
				]),
			);
			const items = readWorkLedger({ runsDir, engineDir });
			assert.equal(items.find((i) => i.id === "paced")?.state, "held", "the last row holds it");
		});
	});
});

/**
 * The EngineInbox contract, run against the fake and the file adapter. The file adapter is exercised on
 * a temp dir: append-then-read round-trips, appends never rewrite, and a torn trailing line (a writer
 * killed mid-row) is skipped rather than swallowing the file or failing the read.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { defaultEngineInboxFile, fsEngineInbox } from "../../../src/adapters/engine/fs-engine-inbox.ts";
import { engineInboxContract, queuedRow, type EngineInboxRig } from "./engine-inbox.contract.ts";
import { FakeEngineInbox } from "./fake-engine-inbox.ts";

/** One temp inbox file per rig, removed when the file's tests are done. */
function tempInboxFile(): { file: string; clean: () => void } {
	const root = mkdtempSync(join(tmpdir(), "engine-inbox-"));
	return { file: join(root, "engine", "inbox.jsonl"), clean: () => rmSync(root, { recursive: true, force: true }) };
}

describe("engine inbox contract", () => {
	engineInboxContract("fake", () => {
		const fake = new FakeEngineInbox();
		return {
			inbox: () => fake,
			// A torn row: no usable id, so it is what a killed writer leaves half-written.
			damageTail: () => fake.rows.push({ id: "" } as never),
			healTail: () => fake.rows.pop(),
		};
	});

	const torn = () => {
		const { file, clean } = tempInboxFile();
		after(clean);
		const rig: EngineInboxRig = {
			inbox: () => fsEngineInbox(file),
			damageTail: () => {
				// Exactly what a killed writer leaves: no newline, half a row.
				writeFileSync(file, readFileSync(file, "utf8") + '{"id":"half-written","status":"op');
			},
			healTail: () => appendFileSync(file, "\n"),
			raw: () => readFileSync(file, "utf8"),
		};
		return rig;
	};
	engineInboxContract("fs", torn);

	describe("fs adapter", () => {
		it('appends one JSON line with the "a" flag and never rewrites what is there', () => {
			const { file, clean } = tempInboxFile();
			try {
				fsEngineInbox(file).append(queuedRow({ id: "first" }));
				const before = readFileSync(file, "utf8");
				fsEngineInbox(file).append(queuedRow({ id: "second" }));
				const afterText = readFileSync(file, "utf8");
				assert.ok(afterText.startsWith(before), "the first row is untouched");
				assert.equal(afterText, before + JSON.stringify(queuedRow({ id: "second" })) + "\n");
				assert.equal(afterText.trimEnd().split("\n").length, 2);
			} finally {
				clean();
			}
		});

		it("is the file ENGINE_INBOX_FILE names, else ENGINE_DIR/inbox.jsonl", () => {
			assert.equal(defaultEngineInboxFile({ ENGINE_INBOX_FILE: "/tmp/x.jsonl" }), "/tmp/x.jsonl");
			assert.equal(defaultEngineInboxFile({ ENGINE_DIR: "/tmp/engine" }), join("/tmp/engine", "inbox.jsonl"));
		});
	});
});

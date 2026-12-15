import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { startUi } from "../../src/swarms/ui.ts";

describe("UI /api/health & top bar", () => {
	it("serves GET /api/health, accepts POST /api/health/ack, and renders health pill in HTML", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ui-health-"));
		const { url, server } = await startUi(dir, 0, {
			readHealth: async () => ({
				overall: "blocked",
				advisory: true,
				checkedAt: "2026-12-15T09:50:00.000Z",
				anomalies: [
					{
						id: "ship:ttech:SHIP-0046",
						severity: "critical",
						category: "ship",
						project: "ttech",
						headline: "SHIP-0046 rejected on feat/palette",
						detail: "e2e failed",
						actionHint: "Ack or supersede",
						ackId: "SHIP-0046",
					},
				],
				summaryLine: "Process health: blocked (1 critical, 0 warn) — SHIP-0046 rejected on feat/palette",
				backlog: [],
			}),
		});
		try {
			const res = await fetch(`${url}api/health`);
			assert.equal(res.status, 200);
			const body = (await res.json()) as { overall: string; anomalies: unknown[] };
			assert.equal(body.overall, "blocked");
			assert.equal(body.anomalies.length, 1);

			const ack = await fetch(`${url}api/health/ack`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: "SHIP-0046", by: "jake" }),
			});
			assert.equal(ack.status, 200);
			assert.equal(JSON.parse(readFileSync(join(dir, "health-acks.jsonl"), "utf8")).id, "SHIP-0046");
			const bad = await fetch(`${url}api/health/ack`, { method: "POST", body: "{}" });
			assert.equal(bad.status, 400);

			const html = await (await fetch(url)).text();
			assert.match(html, /id="health-pill"/);
			assert.match(html, /id="health-pop"/);
		} finally {
			server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

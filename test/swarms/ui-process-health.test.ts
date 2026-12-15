import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { HealthAnomaly, HealthOverall, ProcessHealthReport } from "../../src/core/process-health.ts";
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

/** The page's inline script, run against a make-do DOM; sleeping lets its fetch chain land. */
function pageDriver(html: string, payload: Record<string, unknown>) {
	const els = new Map<string, Record<string, any>>();
	const listeners: Record<string, ((e: Record<string, any>) => void)[]> = {};
	const el = (id: string) => {
		let e = els.get(id);
		if (!e) {
			e = { id, innerHTML: "", textContent: "", className: "", hidden: false, style: {}, setAttribute() {} };
			els.set(id, e);
		}
		return e;
	};
	const keys = Object.keys(listeners);
	const doc = {
		getElementById: el,
		querySelectorAll: () => [],
		addEventListener(type: string, fn: (e: Record<string, any>) => void) {
			listeners[type] = [...(listeners[type] ?? []), fn];
		},
	};
	const fetcher = () => Promise.resolve({ json: () => Promise.resolve(payload), ok: true });
	const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
	new Function("document", "fetch", "setInterval", "prompt", script)(
		doc,
		fetcher,
		() => 0,
		() => null,
	);
	const fire = (type: string, event: Record<string, any>) => {
		for (const fn of listeners[type] ?? []) fn(event);
		for (const fn of [] as ((e: Record<string, any>) => void)[]) fn(event);
	};
	return { el, fire };
}

const HEALTH = (overall: HealthOverall, anomalies: HealthAnomaly[] = []): ProcessHealthReport => ({
	overall,
	advisory: true,
	checkedAt: "2026-12-15T09:50:00.000Z",
	anomalies,
	summaryLine: `Process health: ${overall}`,
	backlog: [],
});
const ANOMALY: HealthAnomaly = {
	id: "ship:ttech:SHIP-0046",
	severity: "critical",
	category: "ship",
	project: "ttech",
	headline: "SHIP-0046 rejected",
	detail: "e2e failed",
	actionHint: "Ack or supersede",
	ackId: "SHIP-0046",
};

describe("UI health pill", () => {
	it("names the factory state in words and never counts zero anomalies as a state", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ui-health-pill-"));
		const options = { readHealth: async () => HEALTH("degraded", [ANOMALY]) };
		const blocked = await startUi(dir, 0, { readHealth: async () => HEALTH("blocked", [ANOMALY, ANOMALY]) });
		const healthy = await startUi(dir, 0, { readHealth: async () => HEALTH("healthy") });
		const quiet = await startUi(dir, 0, { readHealth: async () => HEALTH("degraded") });
		try {
			const html = await (await fetch(blocked.url)).text();
			const cases: [string, string][] = [
				[blocked.url, "2 blocked"],
				[healthy.url, "Factory: OK"],
				[quiet.url, "Factory: warn"],
			];
			for (const [url, expected] of cases) {
				const page = pageDriver(
					await (await fetch(url)).text(),
					(await fetch(`${url}api/health`).then((r) => r.json())) as Record<string, unknown>,
				);
				await new Promise((r) => setTimeout(r, 0));
				assert.equal(page.el("health-pill").textContent, expected, `pill for ${expected}`);
			}
			assert.ok(!/Factory: 0/.test(html), "a count of zero never stands in for a state word");
			assert.ok(html.includes('id="health-pill"'), "the pill is in the page");
			assert.ok(options.readHealth, "fixture sanity");
		} finally {
			for (const s of [blocked, healthy, quiet]) s.server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("dismisses the health popover on Escape and on a click outside it", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ui-health-pop-"));
		const { url, server } = await startUi(dir, 0, { readHealth: async () => HEALTH("blocked", [ANOMALY]) });
		try {
			const html = await (await fetch(url)).text();
			const page = pageDriver(
				await (await fetch(url)).text(),
				(await fetch(`${url}api/health`).then((r) => r.json())) as Record<string, unknown>,
			);
			await new Promise((r) => setTimeout(r, 0));
			assert.ok(html.includes("health-pill"), "the page was fetched");
			const pop = page.el("health-pop");
			page.el("lightbox").hidden = true;

			pop.hidden = false;
			page.fire("keydown", { key: "Escape" });
			assert.equal(pop.hidden, true, "Escape closes the popover");

			pop.hidden = false;
			page.fire("click", {
				target: { closest: (sel: string) => (sel === "#health-pop,#health-pill" ? null : null) },
			});
			assert.equal(pop.hidden, true, "a click elsewhere closes the popover");

			pop.hidden = false;
			page.fire("click", { target: { closest: (sel: string) => (sel === "#health-pop,#health-pill" ? {} : null) } });
			assert.equal(pop.hidden, false, "a click on the pill or the popover itself leaves it open");
		} finally {
			server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

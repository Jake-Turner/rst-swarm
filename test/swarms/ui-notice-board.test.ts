/**
 * The Notice Board + Live Territory Map (docs/decision-loop.md §4–§5). Three things are checked:
 * the page renders a real SVG map and offers no Accept/Reject on news; the inline script parses;
 * and the knot/refute writes land in the project's Vault as append-only JSONL.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startUi, type UiOptions } from "../../src/swarms/ui.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const RUN = "2026-12-13T12-00-56-explore-solo";

/** A runs dir with one explore run on the ttech portal, whose vault sprawls into wave-*-outlook-* notes. */
function fixture(): { root: string; vaultDir: string } {
	const root = mkdtempSync(join(tmpdir(), "notice-board-"));
	const runDir = join(root, RUN);
	mkdirSync(join(runDir, "evidence", "solo"), { recursive: true });
	writeFileSync(join(runDir, "evidence", "solo", "hero.png"), PNG);
	writeFileSync(
		join(runDir, "outcome.json"),
		JSON.stringify({
			reason: "done",
			mode: "explore",
			costUsd: 0.01,
			durationMs: 20_000,
			summary: [{ spec: "wave-ttech-portal-outlook-20261214", title: "Portal outlook", build: { status: "open" } }],
		}),
	);
	writeFileSync(join(runDir, "trace.jsonl"), `${JSON.stringify({ t: 1, kind: "run_start", agent: "solo" })}\n`);
	const vaultDir = join(root, "vault");
	const elementsDir = join(vaultDir, "ttech", "product-elements");
	mkdirSync(elementsDir, { recursive: true });
	const note = (id: string, title: string, depth: string, obstacles: string[]) => ({
		id,
		project: "ttech",
		title,
		updatedAt: "2026-12-13T12:30:00.000Z",
		lastTestedSha: "abc1234",
		status: "risks-open",
		sfdpot: {},
		qualityCriteria: {},
		openRisks: [{ id: "hero", risk: "hero photo stale", oracle: "[Claims] copy", status: "open" }],
		sessions: [RUN],
		story: { howIsTheTesting: { depth, obstacles } },
	});
	writeFileSync(
		join(elementsDir, "a.json"),
		JSON.stringify(note("wave-ttech-portal-outlook-1", "Portal editing", "deep", [])),
	);
	writeFileSync(
		join(elementsDir, "b.json"),
		JSON.stringify(note("wave-ttech-outlook-2", "Public sites", "shallow", [])),
	);
	writeFileSync(
		join(elementsDir, "c.json"),
		JSON.stringify(note("wave-ttech-outlook-3", "Demos", "deep", ["no offline fixture"])),
	);
	writeFileSync(
		join(root, "queue-state.json"),
		JSON.stringify({
			workers: [
				{
					worker: "vibe-1",
					project: "ttech",
					spec: "wave-ttech-portal-outlook-1",
					activity: "explore",
					startedAt: "2026-12-13T12:00:00.000Z",
				},
				{ worker: "vibe-2", status: "done" },
			],
		}),
	);
	return { root, vaultDir };
}

async function withUi(fn: (base: string, root: string, vaultDir: string) => Promise<void>, options: UiOptions = {}) {
	const { root, vaultDir } = fixture();
	const previous = process.env.HARNESS_VAULT_DIR;
	process.env.HARNESS_VAULT_DIR = vaultDir;
	const { url, server } = await startUi(root, 0, options);
	try {
		await fn(url, root, vaultDir);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
		if (previous === undefined) delete process.env.HARNESS_VAULT_DIR;
		else process.env.HARNESS_VAULT_DIR = previous;
	}
}

const json = async (res: Response) => (await res.json()) as Record<string, any>;

test("ui: the page renders the SVG territory map and no Accept/Reject control on news", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		assert.match(html, /<svg id="map"/, "the map is a real inline SVG");
		assert.ok(html.includes("Territory Map"));
		assert.ok(html.includes("Notice Board"));
		assert.ok(html.includes("Shipping Runway"));
		assert.ok(html.includes("Build seam"));
		for (const forbidden of ["Accept (A)", "Reject (R)", ">Accept<", ">Reject<", "Pending ("])
			assert.ok(!html.includes(forbidden), `the board must not offer ${forbidden}`);
		assert.ok(!/id="accept"|id="reject"/.test(html), "the old verdict controls are gone");
		assert.ok(html.includes('data-act="knot"') || html.includes("Knot / Defer"), "knotting is offered");
		assert.ok(html.includes("prefers-reduced-motion"), "the map animation respects reduced motion");
	});
});

test("ui: the extracted <script> compiles cleanly", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		const script = html.match(/<script>([\s\S]*?)<\/script>/);
		assert.ok(script, "inline script is present");
		assert.doesNotThrow(() => new Function(script[1]!), "inline script parses");
		for (const fn of ["renderMap", "renderBoard", "renderRunway", "renderBlindSpots", "act"])
			assert.ok(script[1]!.includes(`function ${fn}`), `${fn} is wired`);
	});
});

test("ui: /api/territory-map folds wave sprawl into canonical areas with fog, beacons and scouts", async () => {
	await withUi(
		async (base) => {
			const graph = await json(await fetch(`${base}api/territory-map`));
			const ttech = graph.projects.find((p: { name: string }) => p.name === "ttech");
			assert.ok(ttech, "the vault project is a territory");
			const ids = ttech.nodes.map((n: { id: string }) => n.id);
			assert.deepEqual(ids, ["portal-and-editor", "public-sites-and-demos"], "wave-*-outlook-* sprawl folds away");
			assert.ok(!ids.some((id: string) => id.startsWith("wave-")), "no wave node survives");
			const portal = ttech.nodes.find((n: { id: string }) => n.id === "portal-and-editor");
			assert.equal(portal.title, "Portal & Editor");
			assert.equal(portal.depth, "deep");
			assert.deepEqual(
				portal.beacons.map((b: { kind: string }) => b.kind),
				["realization"],
			);
			assert.equal(portal.scouts.length, 1, "the live worker is a scout on its subsystem");
			assert.equal(portal.scouts[0].worker, "vibe-1");
			const demos = ttech.nodes.find((n: { id: string }) => n.id === "public-sites-and-demos");
			assert.equal(demos.depth, "blocked", "an obstacle turns the node into testability-blocked ground");
			assert.ok(
				graph.scouts.some((s: { worker: string }) => s.worker === "vibe-1"),
				"the pulse lists live scouts",
			);
			assert.ok(
				!graph.scouts.some((s: { worker: string }) => s.worker === "vibe-2"),
				"finished workers are not scouts",
			);
			const ship = graph.projects.find((p: { kind: string }) => p.kind === "runway");
			assert.deepEqual(
				ship.runway.map((t: { id: string }) => t.id),
				["SHIP-0040"],
				"only the verified ticket waits on the runway; the rejected one is not shipping news",
			);
		},
		{
			readRunway: async () => [
				{ id: "SHIP-0040", branch: "feat/hero", sha: "abc1234", state: "verified" },
				{ id: "SHIP-0041", branch: "feat/old", sha: "deadbee", state: "rejected" },
			],
		},
	);
});

test("ui: a review item's area is the very map node its headline must filter to", async () => {
	await withUi(async (base) => {
		const state = await json(await fetch(`${base}api/state`));
		const item = state.queue.find((q: { spec: string }) => q.spec.startsWith("wave-ttech"));
		assert.ok(item, "the wave spec is still news");
		assert.deepEqual(item.area, { project: "ttech", id: "portal-and-editor", title: "Portal & Editor" });
		const graph = await json(await fetch(`${base}api/territory-map`));
		const key = `${item.area.project}/${item.area.id}`;
		const node = graph.projects
			.flatMap((p: { name: string; nodes: { id: string }[] }) => p.nodes.map((n) => `${p.name}/${n.id}`))
			.includes(key);
		assert.ok(node, `clicking ${key} on the map finds this headline's node`);
	});
});

test("ui: a verified ShipPort ticket puts the branch on the runway and nothing else does", async () => {
	const runwayOf = async (tickets: { id: string; branch: string; sha?: string; state: string }[]) => {
		let seen: { id: string; branch: string; state: string }[] = [];
		await withUi(
			async (base) => {
				const graph = await json(await fetch(`${base}api/territory-map`));
				const runway = graph.projects.find((p: { kind: string }) => p.kind === "runway");
				seen = runway ? runway.runway : [];
			},
			{ readRunway: async () => tickets },
		);
		return seen;
	};
	assert.deepEqual(await runwayOf([{ id: "SHIP-0040", branch: "feat/hero", sha: "abc1234", state: "verified" }]), [
		{ id: "SHIP-0040", branch: "feat/hero", sha: "abc1234", state: "verified" },
	]);
	assert.deepEqual(await runwayOf([{ id: "SHIP-0041", branch: "feat/old", state: "rejected" }]), []);
});

test("ui: POST /api/decision/knot appends a knotted deferral to vault/<project>/decisions.jsonl", async () => {
	await withUi(async (base, _root, vaultDir) => {
		const body = {
			project: "ttech",
			subsystem: "portal-and-editor",
			findingTitle: "hero photo stale",
			rationale: "not the top blocker this week",
			wakeTrigger: "src/portal/**",
		};
		const res = await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		assert.equal(res.status, 200);
		const second = await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		assert.equal(second.status, 200);
		const path = join(vaultDir, "ttech", "decisions.jsonl");
		assert.ok(existsSync(path), "the knot lands in the project's Vault");
		const rows = readFileSync(path, "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l) as Record<string, string>);
		assert.equal(rows.length, 2, "knots are append-only");
		assert.notEqual(rows[0]!.id, rows[1]!.id, "two knots in the same millisecond still get distinct ids");
		assert.deepEqual(
			{ ...rows[0]!, ts: "T", id: "ID" },
			{
				id: "ID",
				ts: "T",
				project: "ttech",
				subsystem: "portal-and-editor",
				findingTitle: "hero photo stale",
				rationale: "not the top blocker this week",
				wakeTrigger: "src/portal/**",
			},
		);
		assert.ok(!Number.isNaN(Date.parse(rows[0]!.ts!)), "the row carries a real timestamp");
		const graph = await json(await fetch(`${base}api/territory-map`));
		const portal = graph.projects
			.find((p: { name: string }) => p.name === "ttech")
			.nodes.find((n: { id: string }) => n.id === "portal-and-editor");
		assert.ok(
			portal.beacons.some((b: { kind: string }) => b.kind === "knot"),
			"the knot's beacon reaches the map",
		);
	});
});

test("ui: POST /api/decision/knot refuses a knot with no wake-up trigger", async () => {
	await withUi(async (base, _root, vaultDir) => {
		const res = await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ project: "ttech", subsystem: "portal-and-editor", findingTitle: "x", rationale: "y" }),
		});
		assert.equal(res.status, 400);
		assert.match((await json(res)).error, /wakeTrigger/);
		assert.equal(existsSync(join(vaultDir, "ttech", "decisions.jsonl")), false);
	});
});

test("ui: POST /api/decision/refute appends an oracle calibration to vault/<project>/calibrations.jsonl", async () => {
	await withUi(async (base, _root, vaultDir) => {
		const res = await fetch(`${base}api/decision/refute`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				project: "ttech",
				subsystem: "portal-and-editor",
				refutedClaim: "hero photo is stale",
				correction: "Not a bug: ADR 0089 allows the archived photo",
			}),
		});
		assert.equal(res.status, 200);
		const path = join(vaultDir, "ttech", "calibrations.jsonl");
		const rows = readFileSync(path, "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l) as Record<string, string>);
		assert.equal(rows.length, 1);
		assert.deepEqual(
			{ ...rows[0]!, ts: "T", id: "ID" },
			{
				id: "ID",
				ts: "T",
				project: "ttech",
				subsystem: "portal-and-editor",
				refutedClaim: "hero photo is stale",
				correction: "Not a bug: ADR 0089 allows the archived photo",
			},
		);
	});
});

test("ui: the decision-note endpoints refuse a traversal project or an empty correction", async () => {
	await withUi(async (base, _root, vaultDir) => {
		const traversal = await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				project: "../etc",
				subsystem: "portal-and-editor",
				findingTitle: "x",
				rationale: "y",
				wakeTrigger: "z",
			}),
		});
		assert.equal(traversal.status, 400);
		const empty = await fetch(`${base}api/decision/refute`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				project: "ttech",
				subsystem: "portal-and-editor",
				refutedClaim: "x",
				correction: "  ",
			}),
		});
		assert.equal(empty.status, 400);
		assert.equal(existsSync(join(vaultDir, "ttech", "decisions.jsonl")), false);
		assert.equal(existsSync(join(vaultDir, "ttech", "calibrations.jsonl")), false);
	});
});

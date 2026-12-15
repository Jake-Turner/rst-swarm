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
import { recordFinding } from "../adapters/fs/record-finding.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const RUN = "2026-12-13T12-00-56-explore-solo";

/** A runs dir with one explore run on the ttech portal, whose vault sprawls into wave-*-outlook-* notes. */
async function fixture(): Promise<{ root: string; vaultDir: string }> {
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
	writeFileSync(
		join(runDir, "trace.jsonl"),
		[
			{ t: 1, kind: "run_start", agent: "solo" },
			{
				t: 2,
				kind: "tool",
				tool: "rst_finding",
				agent: "solo",
				input: {
					problem: `Explore [Data]: hero photo shows an archived image after publish. ${"It confuses visitors. ".repeat(12)}`,
					example: "Publish, reload, see the old hero",
					oracle: "Realization: Product Consistency",
				},
			},
		]
			.map((r) => `${JSON.stringify(r)}\n`)
			.join(""),
	);
	// The trace row above is the call; the finding is what the recorder wrote.
	await recordFinding(join(runDir, "rst", "solo"), {
		problem: `Explore [Data]: hero photo shows an archived image after publish. ${"It confuses visitors. ".repeat(12)}`,
		example: "Publish, reload, see the old hero",
		oracle: "Realization: Product Consistency",
	});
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
	const { root, vaultDir } = await fixture();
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

test("ui: the page renders the three-tab cockpit with an SVG Round Earth map and no Accept/Reject on news", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		assert.match(html, /<svg id="map"/, "the map is a real inline SVG");
		for (const label of ["Territory &amp; Attention", "Vault Memory", "Pace &amp; Wave"])
			assert.ok(html.includes(label), `tab ${label}`);
		for (const text of [
			"Territory Map",
			"Notice Board",
			"Shipping Runway",
			"Build seam",
			"Knot / Defer",
			"Refute oracle",
		])
			assert.ok(html.includes(text), text);
		for (const token of [
			"#f4f6f9",
			"#ffffff",
			"border-left:4px solid",
			"min(560px,92vw)",
			"52fr",
			"48fr",
			"max-width:1023px",
		])
			assert.ok(html.includes(token), `design token ${token}`);
		for (const forbidden of ["Accept (A)", "Reject (R)", ">Accept<", ">Reject<", "Pending ("])
			assert.ok(!html.includes(forbidden), `the board must not offer ${forbidden}`);
		assert.ok(!/id="accept"|id="reject"/.test(html), "the old verdict controls are gone");
		assert.ok(html.includes("prefers-reduced-motion"), "the map animation respects reduced motion");
		assert.ok(html.includes("Approve &amp; Queue Wave") && html.includes("Queue seam"), "pace and vault actions");
		assert.ok(!html.includes("<table"), "the dot spreadsheet is gone");
	});
});

test("ui: the extracted <script> compiles cleanly", async () => {
	await withUi(async (base) => {
		const html = await (await fetch(base)).text();
		const script = html.match(/<script>([\s\S]*?)<\/script>/);
		assert.ok(script, "inline script is present");
		assert.doesNotThrow(() => new Function(script[1]!), "inline script parses");
		for (const fn of ["renderMap", "renderBoard", "renderRunway", "renderDrawer", "renderVault", "renderPace", "act"])
			assert.ok(script[1]!.includes(`function ${fn}`), `${fn} is wired`);
	});
});

/** A just-enough DOM: elements remember innerHTML/hidden/className so the page's render functions can run. */
function runPage(script: string, base: string) {
	const els = new Map<string, Record<string, any>>();
	const el = (id: string) => {
		let e = els.get(id);
		if (!e) {
			e = { id, innerHTML: "", textContent: "", className: "", hidden: false, style: {}, setAttribute() {} };
			els.set(id, e);
		}
		return e;
	};
	const doc = {
		getElementById: el,
		querySelectorAll: () => [],
		addEventListener() {},
	};
	const fetcher = (path: string, init?: RequestInit) => fetch(new URL(path, base), init);
	new Function("document", "fetch", "setInterval", "prompt", script)(
		doc,
		fetcher,
		() => 0,
		() => null,
	);
	return el;
}

test("ui: the script runs against live endpoints and draws the Round Earth map, cards, vault memory and pace donut", async () => {
	await withUi(async (base, _root, vaultDir) => {
		mkdirSync(join(vaultDir, "jobfind", "product-elements"), { recursive: true });
		writeFileSync(
			join(vaultDir, "jobfind", "product-elements", "x.json"),
			JSON.stringify({
				id: "p",
				project: "jobfind",
				title: "Portal Editing, Roles & Act-As",
				openRisks: [],
				sessions: [],
			}),
		);
		await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				project: "ttech",
				subsystem: "portal-and-editor",
				findingTitle: "hero photo stale",
				rationale: "not the top blocker",
				wakeTrigger: "src/portal/**",
			}),
		});
		await fetch(`${base}api/decision/knot`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				project: "jobfind",
				subsystem: "portal-editing",
				findingTitle: "leaked from ttech",
				rationale: "x",
				wakeTrigger: "src/",
			}),
		});
		const html = await (await fetch(base)).text();
		const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
		const el = runPage(script, base);
		await new Promise((r) => setTimeout(r, 400));
		const map = el("map").innerHTML as string;
		assert.ok(map.includes("Bedrock") && map.includes("Subterranean") && map.includes("Surface"), "concentric rings");
		assert.ok(map.includes("Portal &amp; Editor") && map.includes("Core &amp; Platform"), "canonical areas only");
		assert.ok(!map.includes("wave-ttech"), "no session sprawl on the map");
		assert.equal((map.match(/data-act="petal"/g) ?? []).length, 4 * 7, "7 SFDIPOT petals on each of 4 areas");
		for (const f of ["Str", "Fun", "Dat", "Int", "Pla", "Ope", "Tim"])
			assert.ok(map.includes(`data-factor="${f}"`), f);
		assert.ok(map.includes('class="leak'), "curved leak arcs");
		assert.ok(map.includes('class="pulse"'), "the live scout pulses on its node");
		assert.ok(map.includes('data-state="risk"') && map.includes('data-state="fog"'), "risk and fog petals");
		const front = el("front").innerHTML as string;
		assert.ok(
			front.includes("SHIP-BLOCKER") && front.includes("Fix before ship") && front.includes("Inspect"),
			"attention card",
		);
		assert.ok(front.includes("k-blocker"), "semantic left border class");
		assert.ok(
			!front.includes("It confuses visitors. It confuses visitors. It confuses visitors. It confuses visitors."),
			"no wall of text",
		);
		assert.ok(!/\(\d{3}\)/.test(front), "no length suffix artefacts");
		assert.ok((el("filters").innerHTML as string).includes("Ship-Blockers ("), "filter counts");
		const vault = await json(await fetch(`${base}api/cockpit`));
		assert.deepEqual(
			vault.memory.deferrals.map((d: { project: string }) => d.project),
			["ttech"],
			"the knot that leaked into jobfind is dropped",
		);
	});
});

test("ui: /api/cockpit serves the ViewModel: every canonical area, folded risks, value-first wave without raw paths", async () => {
	await withUi(async (base) => {
		const cockpit = await json(await fetch(`${base}api/cockpit`));
		assert.deepEqual(cockpit.projects, ["ttech", "harness", "house", "jobfind"]);
		const ttech = cockpit.roundEarth.ttech;
		assert.match(ttech.bedrock, /AWS/);
		assert.deepEqual(ttech.nodes.map((n: { id: string }) => n.id).sort(), [
			"core-and-platform",
			"outreach-and-billing",
			"portal-and-editor",
			"public-sites-and-demos",
		]);
		const portal = ttech.nodes.find((n: { id: string }) => n.id === "portal-and-editor");
		assert.ok(portal.riskCount >= 1, "vault risks and the finding land on Portal & Editor");
		assert.equal(portal.activeScouts[0].worker, "vibe-1");
		assert.ok(
			ttech.nodes.find((n: { id: string }) => n.id === "public-sites-and-demos").wallCount >= 1,
			"the obstacle is a wall",
		);
		assert.equal(cockpit.roundEarth.jobfind.nodes.length, 2);
		const pace = cockpit.pace;
		assert.equal(pace.donut.slices.length, 4);
		for (const w of pace.wave) {
			assert.ok(!/\/home\/|docs\/plans/.test(`${w.headline} ${w.valueLine}`), "no raw paths on the card surface");
			assert.ok(w.valueLine.length <= 120);
			assert.ok(w.details && "planRef" in w.details && "oracles" in w.details);
		}
		const state = await json(await fetch(`${base}api/state`));
		const item = state.queue.find((q: { spec: string }) => q.spec.startsWith("wave-ttech"));
		assert.equal(item.cockpitArea, "Portal & Editor");
		assert.ok(item.findings[0].headline.length <= 90 && !/\(\d+\)/.test(item.findings[0].headline));
		assert.ok(!item.findings[0].headline.startsWith("Explore ["));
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
		{ id: "SHIP-0040", branch: "feat/hero", sha: "abc1234", state: "verified", shippable: true },
	]);
	assert.deepEqual(await runwayOf([{ id: "SHIP-0041", branch: "feat/old", state: "rejected" }]), []);
	assert.deepEqual(await runwayOf([{ id: "SHIP-0042", branch: "feat/merged", sha: "deadbee", state: "merged" }]), []);
});

test("ui: queued and in-flight ShipPort tickets show on the runway as not shippable", async () => {
	let seen: { id: string; state: string; shippable?: boolean }[] = [];
	await withUi(
		async (base) => {
			const graph = await json(await fetch(`${base}api/territory-map`));
			const runway = graph.projects.find((p: { kind: string }) => p.kind === "runway");
			seen = runway ? runway.runway : [];
		},
		{
			readRunway: async () => [
				{ id: "SHIP-0047", branch: "feat/queued", sha: "abc0047", state: "queued" },
				{ id: "SHIP-0048", branch: "feat/merging", sha: "abc0048", state: "merging" },
				{ id: "SHIP-0049", branch: "feat/verified", sha: "abc0049", state: "verified" },
				{ id: "SHIP-0050", branch: "feat/failed", sha: "abc0050", state: "failed" },
			],
		},
	);
	assert.deepEqual(
		seen.map((t) => [t.id, t.shippable]),
		[
			["SHIP-0047", false],
			["SHIP-0048", false],
			["SHIP-0049", true],
		],
		"queued and merging tickets are in flight on the runway; the failed one is terminal and stays off it",
	);
});

test("ui: only a verified ticket draws a Ship button on the runway", async () => {
	await withUi(
		async (base) => {
			const html = await (await fetch(base)).text();
			const el = runPage(html.match(/<script>([\s\S]*?)<\/script>/)![1]!, base);
			await new Promise((r) => setTimeout(r, 400));
			const strip = el("runway").innerHTML as string;
			assert.ok(
				strip.includes("SHIP-0047") && strip.includes("SHIP-0049"),
				"in-flight and verified tickets both show",
			);
			assert.ok(!strip.includes('data-act="ship" data-id="SHIP-0047"'), "a queued ticket offers no Ship button");
			assert.ok(strip.includes('data-act="ship" data-id="SHIP-0049"'), "the verified ticket can be shipped");
		},
		{
			readRunway: async () => [
				{ id: "SHIP-0047", branch: "feat/queued", sha: "abc0047", state: "queued" },
				{ id: "SHIP-0049", branch: "feat/verified", sha: "abc0049", state: "verified" },
			],
		},
	);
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

test("ui: retracting a finding hides it from the board and keeps it in the run's record", async () => {
	await withUi(async (base, root) => {
		const state = await json(await fetch(`${base}api/state`));
		const item = state.queue[0];
		const finding = item.findings[0];
		assert.ok(finding.id, "findings carry the core id a retraction names");
		const post = (body: object) =>
			fetch(`${base}api/finding/retract`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		assert.equal((await post({ runId: item.runId, findingId: "nope", reason: "x", by: "me" })).status, 400);
		assert.equal((await post({ runId: item.runId, findingId: finding.id, reason: "", by: "me" })).status, 400);
		assert.equal((await post({ runId: item.runId, findingId: finding.id, reason: "a probe", by: "me" })).status, 200);
		const after = await json(await fetch(`${base}api/state`));
		const again = after.queue.find((q: { runId: string }) => q.runId === item.runId);
		assert.ok(again, JSON.stringify(after.queue.map((q: { runId: string; state: string }) => [q.runId, q.state])));
		assert.equal((again.findings ?? []).length, 0, "the retracted finding is hidden");
		const md = readFileSync(join(root, item.runId, "rst", "solo", "findings.md"), "utf8");
		assert.match(md, /hero photo/, "the record is untouched");
		assert.match(readFileSync(join(root, item.runId, "trace.jsonl"), "utf8"), /"kind":"finding_retracted"/);
	});
});

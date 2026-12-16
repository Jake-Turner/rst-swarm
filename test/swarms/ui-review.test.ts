/**
 * The Cockpit's Review tab (docs/design.md §3, P8): GET /api/review lays the queue out in lanes,
 * POST /api/review/decide is core/review-decisions.ts's verdict, POST /api/review/integrate drives
 * the integration port. No git and no network: the port is a fake, and the layout check drives the
 * real page in a browser at 1024 and 1440 wide. Temp dirs under os.tmpdir() only.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	type BrowserDriver,
	chromiumDriver,
	findAgentBrowser,
	findPlaywrightChrome,
} from "../../src/adapters/sandbox/page-probe.ts";
import type { AcceptedItem } from "../../src/core/integration-plan.ts";
import type { AcceptedIntegrationPort, IntegrateResult, LandReport } from "../../src/core/integration-port.ts";
import { startUi } from "../../src/swarms/ui.ts";

const RUN = "2026-12-16T09-00-00-build-solo";
const RUN2 = "2026-12-16T07-00-00-build-solo";

/** Records each integration and answers with the report the test set: no process, no git. */
class FakeIntegration implements AcceptedIntegrationPort {
	readonly calls: { project: string; repo: string; branch: string; base: string; items: readonly AcceptedItem[] }[] =
		[];
	report: Partial<LandReport> = {};
	integrate(input: {
		project: string;
		repo: string;
		branch: string;
		base: string;
		items: readonly AcceptedItem[];
	}): IntegrateResult {
		this.calls.push(input);
		return {
			reportPath: "/runs/integrations/report.json",
			report: {
				project: input.project,
				repo: input.repo,
				branch: input.branch,
				base: input.base,
				outcomes: input.items.map((item) => ({ item, outcome: "landed" as const, detail: "landed" })),
				...this.report,
			},
		};
	}
}

/**
 * Three verified specs, one per lane signal: testability wording, a claims oracle, and an auth gate
 * that needs a look. Two carry a sha, so only those can land.
 */
function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "ui-review-"));
	const write = (runId: string, specs: unknown[]) =>
		writeFileSync(
			join(root, runId, "outcome.json"),
			JSON.stringify({ reason: "done", mode: "solo", summary: specs }),
		);
	mkdirSync(join(root, RUN), { recursive: true });
	mkdirSync(join(root, RUN2), { recursive: true });
	write(RUN, [
		{
			spec: "fixture-harness",
			title: "Testability harness fixture",
			build: { status: "verified" },
			drift: { verifiedSha: "abc1234" },
		},
		{ spec: "no-false-claims", title: "Add a no-false-claims oracle", build: { status: "verified" } },
	]);
	write(RUN2, [
		{
			spec: "auth-gate",
			title: "Tighten the auth gate",
			build: { status: "verified" },
			drift: { verifiedSha: "def5678" },
		},
	]);
	return root;
}

async function withUi(
	fn: (base: string, root: string, port: FakeIntegration) => Promise<void>,
	options: { integration?: boolean } = { integration: true },
): Promise<void> {
	const root = fixture();
	const port = new FakeIntegration();
	const { url, server } = await startUi(root, 0, {
		...(options.integration === false ? {} : { integration: port, projectRepo: () => "/tmp/repo" }),
	});
	try {
		await fn(url, root, port);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((ok) => server.close(() => ok()));
		rmSync(root, { recursive: true, force: true });
	}
}

const rowsOf = (file: string): Record<string, unknown>[] => {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	return text
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as Record<string, unknown>);
};

const post = (base: string, path: string, body: unknown) =>
	fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("GET /api/review: the pending queue as lanes, each row with its reason and age", async () => {
	await withUi(async (base) => {
		const res = await fetch(base + "api/review?project=solo");
		assert.equal(res.status, 200);
		const panel = (await res.json()) as {
			project: string;
			total: number;
			lanes: { lane: string; items: { id: string; reason: string; ageHours: number }[] }[];
		};
		assert.equal(panel.project, "solo");
		assert.equal(panel.total, 3);
		assert.deepEqual(
			panel.lanes.map((lane) => lane.lane),
			["testability", "claims", "look"],
			"the core's lane order",
		);
		for (const lane of panel.lanes) {
			assert.equal(lane.items.length, 1, lane.lane);
			assert.ok(lane.items[0]!.reason.length > 0, lane.lane + " carries its reason");
			assert.ok(lane.items[0]!.ageHours >= 0, lane.lane + " carries its age");
		}
	});
});

test("GET /api/review: no project is refused, and a project with nothing pending gets no lanes", async () => {
	await withUi(async (base) => {
		const missing = await fetch(base + "api/review");
		assert.equal(missing.status, 200);
		assert.deepEqual(await missing.json(), { error: "project required" });
		// A project asked for by name gets that name back, even when its lanes are empty.
		const other = (await (await fetch(base + "api/review?project=jobfind")).json()) as { project: string };
		assert.equal(other.project, "jobfind");
	});
});

test("POST /api/review/decide: an accept writes the ledger row the queue already reads", async () => {
	await withUi(async (base, root) => {
		const res = await post(base, "api/review/decide", {
			project: "solo",
			ids: [RUN + ":fixture-harness"],
			verdict: "accept",
			note: "good",
			by: "founder",
		});
		assert.equal(res.status, 200);
		const answer = (await res.json()) as { ok: boolean; answer: string };
		assert.equal(answer.ok, true);
		assert.match(answer.answer, /accepted .*by founder/);
		const rows = rowsOf(join(root, "decisions.jsonl"));
		assert.equal(rows.length, 1);
		assert.equal(rows[0]!.runId, RUN);
		assert.equal(rows[0]!.spec, "fixture-harness");
		assert.equal(rows[0]!.verdict, "accepted");
		assert.equal(rows[0]!.by, "founder");
		assert.equal(rows[0]!.note, "good");
		const panel = (await (await fetch(base + "api/review?project=solo")).json()) as { total: number };
		assert.equal(panel.total, 2, "the panel no longer offers the judged item");
	});
});

test("POST /api/review/decide: a verdict without by is refused and records nothing", async () => {
	await withUi(async (base, root) => {
		const res = await post(base, "api/review/decide", {
			project: "solo",
			ids: [RUN + ":fixture-harness"],
			verdict: "accept",
		});
		assert.equal(res.status, 400);
		const answer = (await res.json()) as { ok: boolean; reason: string };
		assert.equal(answer.ok, false);
		assert.equal(answer.reason, "no-reviewer");
		assert.deepEqual(rowsOf(join(root, "decisions.jsonl")), [], "nothing anonymous is recorded");
	});
});

test("POST /api/review/decide: an unknown id is refused by core, too", async () => {
	await withUi(async (base) => {
		const res = await post(base, "api/review/decide", {
			project: "solo",
			ids: ["nope:nothing"],
			verdict: "accept",
			by: "founder",
		});
		assert.equal(res.status, 400);
		assert.equal(((await res.json()) as { reason: string }).reason, "unknown-item");
	});
});

test("POST /api/review/integrate: the accepted, unlanded builds go to the port, with by required", async () => {
	await withUi(async (base, root, port) => {
		const accepted = await post(base, "api/review/decide", {
			project: "solo",
			ids: [RUN + ":fixture-harness"],
			verdict: "accept",
			by: "founder",
		});
		assert.equal(accepted.status, 200);

		const refused = await post(base, "api/review/integrate", { project: "solo" });
		assert.equal(refused.status, 400);
		assert.equal(((await refused.json()) as { ok: boolean }).ok, false);
		assert.equal(port.calls.length, 0, "nothing lands anonymously");

		const res = await post(base, "api/review/integrate", { project: "solo", by: "founder" });
		assert.equal(res.status, 200);
		const outcome = (await res.json()) as { ok: boolean; landed: number };
		assert.equal(outcome.ok, true);
		assert.equal(outcome.landed, 1);
		assert.equal(port.calls.length, 1);
		assert.equal(port.calls[0]!.branch, "solo-review");
		assert.equal(port.calls[0]!.base, "main");
		assert.deepEqual(
			port.calls[0]!.items.map((item) => item.spec),
			["fixture-harness"],
			"only the accepted item with a sha lands",
		);
		const events = rowsOf(join(root, "integration-trace.jsonl"));
		assert.equal(events.length, 1);
		assert.equal(events[0]!.kind, "integration_landed");
		assert.equal(events[0]!.by, "founder");
	});
});

test("POST /api/review/integrate: with no port configured it refuses, and nothing lands", async () => {
	await withUi(
		async (base) => {
			const res = await post(base, "api/review/integrate", { project: "solo", by: "founder" });
			assert.equal(res.status, 400);
			assert.match(((await res.json()) as { line: string }).line, /no integration port/);
		},
		{ integration: false },
	);
});

/**
 * The layout half: the real page in a browser, the Review tab at 1024 and 1440 wide. Three lanes
 * render first, then the page's own guard reports overlaps and spills; a sideways-scrolling page is
 * a failure of its own. The server runs in a child process, because chromiumDriver blocks this one.
 */
const UI = fileURLToPath(new URL("../../src/swarms/ui.ts", import.meta.url));
const servers = new Set<ChildProcess>();
after(() => {
	for (const child of servers) child.kill();
});
process.on("exit", () => {
	for (const child of servers) child.kill();
});

const chrome = findPlaywrightChrome();
const agentBrowser = findAgentBrowser();
const skip = chrome === null || agentBrowser === null ? "needs agent-browser and a Playwright Chromium" : false;

async function startChildServer(root: string): Promise<{ url: string; stop(): void }> {
	const script = `import { startUi } from ${JSON.stringify(pathToFileURL(UI).href)};
const { url } = await startUi(${JSON.stringify(root)}, 0);
console.log(url);`;
	const file = join(root, "server.mjs");
	writeFileSync(file, script);
	const child = spawn(process.execPath, [file], {
		env: { ...process.env, HARNESS_VAULT_DIR: join(root, "vault") },
		stdio: ["ignore", "pipe", "inherit"],
	});
	servers.add(child);
	child.on("exit", () => servers.delete(child));
	const url = await new Promise<string>((ok, fail) => {
		let out = "";
		child.stdout.on("data", (chunk: Buffer) => {
			out += String(chunk);
			const line = out.split("\n").find((l) => l.startsWith("http"));
			if (line !== undefined) ok(line.trim());
		});
		child.on("exit", (code) => fail(new Error(`ui server exited with ${code}`)));
	});
	child.unref();
	child.stdout.destroy();
	return { url, stop: () => child.kill() };
}

/** Waits for the lanes, then reports the page's guard plus any element or page spilling sideways. */
const CHECK = `new Promise(function(done){
var tries=0;(function wait(){
var lanes=document.querySelectorAll("[data-rv=body] .lane");
if(lanes.length===0&&tries++<100){setTimeout(wait,50);return}
setTimeout(function(){
var out=layoutViolations().slice();
var doc=document.documentElement;
if(doc.scrollWidth>doc.clientWidth+1)out.push("page scrolls sideways: "+doc.scrollWidth+">"+doc.clientWidth);
done(JSON.stringify(out))},120)})()})`;

function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const deadline = new Promise<never>((_, fail) => {
		timer = setTimeout(() => fail(new Error(`${what} took longer than ${ms}ms`)), ms);
	});
	return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

test("ui review tab: the lanes render at 1024 and 1440 wide with no overflow", { skip, timeout: 180_000 }, async () => {
	const root = fixture();
	const server = await startChildServer(root);
	const driver: BrowserDriver = await chromiumDriver(
		agentBrowser as string,
		`ui-review-${process.pid}`,
		chrome as string,
	);
	try {
		await driver.navigate(server.url);
		for (const width of [1024, 1440]) {
			await driver.viewport({ width, height: 900 });
			await within(
				20_000,
				"tab click",
				driver.evaluate('(function(){document.getElementById("tab-review-lanes").click();return "ok"})()'),
			);
			const found = JSON.parse(await within(20_000, "layout check", driver.evaluate(CHECK))) as string[];
			assert.deepEqual(found, [], `${width}px: the Review tab does not overlap or spill`);
			const lanes = await within(
				10_000,
				"lane count",
				driver.evaluate('String(document.querySelectorAll("[data-rv=body] .lane").length)'),
			);
			assert.equal(Number(lanes), 3, `${width}px: three lanes drew`);
		}
	} finally {
		server.stop();
		await within(30_000, "browser close", driver.close()).catch(() => undefined);
		rmSync(root, { recursive: true, force: true });
	}
});

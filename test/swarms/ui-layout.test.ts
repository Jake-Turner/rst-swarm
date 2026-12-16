/**
 * The cockpit's component-level layout guard, run in a real browser. The page carries one function,
 * layoutViolations(), that walks every layout container it names and reports two things: in-flow
 * children that overlap each other, and children that spill out of a container that does not scroll
 * or clip. This test loads the real page at phone, tablet and desktop widths on every tab and needs
 * zero violations; it also plants an overlap to prove the guard sees one.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

import { recordFinding } from "../adapters/fs/record-finding.ts";

const UI = fileURLToPath(new URL("../../src/swarms/ui.ts", import.meta.url));

const RUN = "2026-12-13T12-00-56-explore-solo";

/** A runs dir whose one explore run reports enough findings that the board is taller than a phone. */
async function fixture(): Promise<string> {
	const root = mkdtempSync(join(tmpdir(), "ui-layout-"));
	const runDir = join(root, RUN);
	mkdirSync(runDir, { recursive: true });
	writeFileSync(
		join(runDir, "outcome.json"),
		JSON.stringify({ reason: "done", mode: "explore", costUsd: 0.01, durationMs: 20_000, summary: [] }),
	);
	const findings = Array.from({ length: 40 }, (_, i) => ({
		t: i + 2,
		kind: "tool",
		tool: "rst_finding",
		agent: "solo",
		input: {
			problem: `Explore [Data]: finding ${i} where a long headline keeps going past the width of a phone screen.`,
			example: `Step ${i}`,
			oracle: "Realization: Product Consistency",
		},
	}));
	writeFileSync(
		join(runDir, "trace.jsonl"),
		[{ t: 1, kind: "run_start", agent: "solo" }, ...findings].map((r) => `${JSON.stringify(r)}\n`).join(""),
	);
	for (const f of findings) await recordFinding(join(runDir, "rst", "solo"), f.input);
	return root;
}

function browser(): { bin: string; chrome: string } | null {
	const bin = findAgentBrowser();
	const chrome = findPlaywrightChrome();
	return bin === null || chrome === null ? null : { bin, chrome };
}

const skip = browser() === null ? "needs agent-browser and a Playwright Chromium on this host" : false;

const VIEWPORTS = [
	{ width: 360, height: 740 },
	{ width: 390, height: 844 },
	{ width: 768, height: 1024 },
	{ width: 863, height: 1100 },
	{ width: 1280, height: 800 },
];

/**
 * Waits for the board to render, then asks the page's own guard. Timers only, no requestAnimationFrame:
 * headless Chrome may stop painting a page that is not in front, and getBoundingClientRect forces layout.
 */
const VIOLATIONS = `new Promise(function(done){
var tries=0;(function wait(){
if(document.querySelectorAll("#front .card").length===0&&tries++<100){setTimeout(wait,50);return}
setTimeout(function(){try{done(JSON.stringify(layoutViolations()))}
catch(e){done(JSON.stringify(["guard error at "+location.href+": "+e]))}},50)})()})`;

/** A page call that cannot hang the run: CDP evaluate has no deadline of its own. */
function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const deadline = new Promise<never>((_, fail) => {
		timer = setTimeout(() => fail(new Error(`${what} took longer than ${ms}ms`)), ms);
	});
	return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

const STATE = `JSON.stringify({href:location.href,cards:document.querySelectorAll("#front .card").length,visibility:document.visibilityState,ready:document.readyState})`;

/** A bounded page call; on a stall it says what the page looked like, so the failure is diagnosable. */
async function ask(driver: BrowserDriver, expression: string): Promise<string> {
	try {
		return await within(20_000, "page script", driver.evaluate(expression));
	} catch (error) {
		const state = await within(5_000, "page state", driver.evaluate(STATE)).catch((e: Error) => e.message);
		throw new Error(`${(error as Error).message} (${expression.slice(0, 40)}...); page: ${state}`);
	}
}

const showTab = (tab: string) => `(function(){document.getElementById("tab-${tab}").click();return "ok"})()`;

/**
 * The UI server runs in a child process: chromiumDriver drives agent-browser with execFileSync, which
 * blocks this process's event loop, so a server started here could never answer the browser.
 */
const servers = new Set<ChildProcess>();
after(() => {
	for (const child of servers) child.kill();
});
process.on("exit", () => {
	for (const child of servers) child.kill();
});

async function startServer(root: string): Promise<{ url: string; stop(): void }> {
	const script = `import { startUi } from ${JSON.stringify(pathToFileURL(UI).href)};
const { url } = await startUi(${JSON.stringify(root)}, 0);
console.log(url);`;
	// A temp .mjs file, not --input-type: Node refuses that flag for a script it resolves from disk.
	const entry = join(root, "ui-server.mjs");
	writeFileSync(entry, script);
	const child = spawn(process.execPath, [entry], {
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
	// The server must never keep this file's process alive, even when a timed-out test skips its finally.
	child.unref();
	child.stdout.destroy();
	return { url, stop: () => child.kill() };
}

async function withPage(fn: (driver: BrowserDriver, url: string) => Promise<void>) {
	const engine = browser();
	assert.ok(engine);
	const server = await startServer(await fixture());
	const driver = await chromiumDriver(engine.bin, `ui-layout-${process.pid}`, engine.chrome);
	try {
		await driver.navigate(server.url);
		await fn(driver, server.url);
	} finally {
		server.stop();
		await within(30_000, "browser close", driver.close()).catch(() => undefined);
	}
}

test(
	"ui layout: no component overlaps or spills at phone, tablet and desktop widths, on any tab",
	{ skip, timeout: 180_000 },
	async () => {
		await withPage(async (driver) => {
			const failures: string[] = [];
			for (const viewport of VIEWPORTS) {
				await driver.viewport(viewport);
				for (const tab of ["review", "vault", "pace"]) {
					await ask(driver, showTab(tab));
					const found = JSON.parse(await ask(driver, VIOLATIONS)) as string[];
					for (const v of found) failures.push(`${viewport.width}x${viewport.height} ${tab}: ${v}`);
				}
				await ask(driver, showTab("review"));
			}
			assert.deepEqual(failures, []);
		});
	},
);

test("ui layout: the guard reports a planted overlap and a planted spill", { skip, timeout: 120_000 }, async () => {
	await withPage(async (driver) => {
		await driver.viewport({ width: 390, height: 844 });
		assert.deepEqual(JSON.parse(await ask(driver, VIOLATIONS)), [], "the page starts clean");
		await ask(
			driver,
			`(function(){var s=document.createElement("style");s.id="plant";s.textContent="#mapPane{margin-bottom:-240px}";document.head.appendChild(s);return "ok"})()`,
		);
		const overlap = JSON.parse(await ask(driver, VIOLATIONS)) as string[];
		assert.ok(
			overlap.some((v) => v.includes("overlaps") && v.includes("#mapPane") && v.includes("#boardPane")),
			JSON.stringify(overlap),
		);
		await ask(
			driver,
			`(function(){document.getElementById("plant").textContent="#mapPane{height:120px;overflow:visible}";return "ok"})()`,
		);
		const spill = JSON.parse(await ask(driver, VIOLATIONS)) as string[];
		assert.ok(
			spill.some((v) => v.includes("spills out of") && v.includes("#mapPane")),
			JSON.stringify(spill),
		);
	});
});

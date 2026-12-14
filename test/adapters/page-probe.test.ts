import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	buildReport,
	capture,
	chromiumDriver,
	decodePng,
	findAgentBrowser,
	findPlaywrightChrome,
	main as probeMain,
	parseAxe,
	pageSnapshotScript,
	parseProbeArgs,
	ProbeError,
	probePage,
	type BrowserDriver,
	type PageSnapshot,
} from "../../src/adapters/sandbox/page-probe.ts";
import {
	classifyFindings,
	classifyPngDigest,
	type PageAuditReport,
	type PngPixelDigest,
} from "../../src/core/page-audit-contract.ts";
import { png } from "../core/page-audit-contract.test.ts";

/** A page with a deliberate 20px button and a 20px link, a loaded stylesheet, a footer and a hidden disclaimer. */
function fixtureSnapshot(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		forcedColorsActive: false,
		stylesheets: { links: 1, loaded: 1, failed: [] },
		controls: [
			{
				selector: "#tiny",
				tag: "button",
				text: "x",
				box: { x: 16, y: 16, width: 20, height: 20 },
				styles: { color: "rgb(0, 0, 0)", "background-color": "rgb(238, 238, 238)" },
			},
			{
				selector: "#ok",
				tag: "button",
				text: "Continue",
				box: { x: 40, y: 16, width: 120, height: 48 },
				styles: { color: "rgb(255, 255, 255)", "background-color": "rgb(0, 102, 204)" },
			},
		],
		slots: [{ name: "company", selector: "#company", text: "Acme Ltd" }],
		disclaimers: [
			{
				selector: "#disc",
				text: "Prices include VAT",
				style: { display: "none", visibility: "visible", opacity: "1", fontSizePx: 12, width: 200, height: 20 },
			},
		],
		...overrides,
	};
}

test("page-probe: args default to both viewports and screenshot only when an evidence dir exists", () => {
	const plain = parseProbeArgs(["http://127.0.0.1:4310/"], {});
	assert.deepEqual(plain.viewports, [
		{ width: 390, height: 844 },
		{ width: 1280, height: 800 },
	]);
	assert.equal(plain.screenshot, false);
	assert.equal(plain.audit, true);
	assert.deepEqual(plain.slots, []);

	const full = parseProbeArgs(
		[
			"http://127.0.0.1:4310/",
			"--viewports",
			"390x844",
			"--slot",
			"company=#company",
			"--disclaimer",
			"#disc",
			"--no-axe",
			"--no-screenshot",
		],
		{ EVIDENCE_DIR: "/tmp/evidence" },
	);
	assert.deepEqual(full.viewports, [{ width: 390, height: 844 }]);
	assert.deepEqual(full.slots, [{ name: "company", selector: "#company" }]);
	assert.deepEqual(full.disclaimers, ["#disc"]);
	assert.equal(full.audit, false);
	assert.equal(full.screenshot, false);
	assert.equal(full.evidenceDir, "/tmp/evidence");
	assert.equal(parseProbeArgs(["u"], { EVIDENCE_DIR: "/tmp/e" }).screenshot, true);

	assert.throws(() => parseProbeArgs([]), /usage/);
	assert.throws(() => parseProbeArgs(["u", "--slot", "company"]), /expected NAME=SELECTOR/);
	assert.throws(() => parseProbeArgs(["u", "--viewports", "390"]), /bad viewport/);
	assert.throws(() => parseProbeArgs(["u", "--nope"]), /unknown flag --nope/);
});

test("page-probe: a 20px button next to a real one is a touch-target violation with its spacing", () => {
	const report = buildReport("http://127.0.0.1:4310/", {
		viewport: { width: 390, height: 844 },
		normal: fixtureSnapshot(),
		forced: fixtureSnapshot({
			controls: fixtureSnapshot().controls.map((control) => ({
				...control,
				styles: { ...control.styles, color: "rgb(0, 0, 0)" },
			})),
		}),
		png: { bytes: 40_000, width: 390, height: 844, nonBlankRatio: 0.35 },
		axe: [],
	});
	assert.equal(report.touchTargetViolations.length, 1);
	assert.equal(report.touchTargetViolations[0]?.selector, "#tiny");
	assert.equal(report.touchTargetViolations[0]?.width, 20);
	// The 20px button's right edge is at 36 and the 48px-tall one starts at 40: 4px apart.
	assert.equal(report.touchTargetViolations[0]?.nearestNeighbourPx, 4);
	assert.equal(report.stylesheetLoaded, true);
	assert.equal(report.pngDigest?.blank, false);
	assert.equal(report.hiddenDisclaimers.length, 1);
	assert.equal(report.hiddenDisclaimers[0]?.reason, "display: none");
	assert.deepEqual(classifyFindings(report).failed, ["touch-target", "hidden-disclaimer"]);
});

test("page-probe: a failed stylesheet, a flat capture and stuck forced colours are all findings", () => {
	const blank = png(120, 80, () => [255, 255, 255, 255]);
	const report = buildReport("http://127.0.0.1:4310/", {
		viewport: { width: 1280, height: 800 },
		normal: fixtureSnapshot({
			stylesheets: { links: 2, loaded: 0, failed: ["/app.css", "/theme.css"] },
			disclaimers: [],
		}),
		// A page that pins its own colours: forced colours emulation runs, and every colour stays put.
		forced: fixtureSnapshot({ forcedColorsActive: true }),
		png: { bytes: blank.length, width: 120, height: 80, nonBlankRatio: 0 },
		axe: [
			{
				id: "color-contrast",
				impact: "serious",
				help: "Elements must meet minimum color contrast ratio thresholds",
				targets: ["#tiny"],
			},
		],
	});
	assert.equal(report.stylesheetLoaded, false);
	assert.match(report.stylesheetDetail, /0 of 2 stylesheets loaded: \/app\.css, \/theme\.css/);
	assert.equal(report.pngDigest?.blank, true);
	// Forced colours changed nothing: the emulation proved nothing about this page.
	assert.equal(report.forcedColorsIneffective, true);
	assert.deepEqual(classifyFindings(report).failed, [
		"stylesheet",
		"blank-screenshot",
		"touch-target",
		"forced-colours-ineffective",
		"axe",
	]);
});

test("page-probe: the probe navigates once, sets viewport before screenshots, and always closes", async () => {
	const calls: string[] = [];
	const screenshot = png(120, 80, (x, y) => [(x * 7) % 256, (y * 11) % 256, 128, 255]);
	const dir = mkdtempSync(join(tmpdir(), "probe-"));
	let normalCalls = 0;
	const driver: BrowserDriver = {
		async navigate(url) {
			calls.push(`navigate ${url}`);
		},
		async viewport(viewport) {
			calls.push(`viewport ${viewport.width}x${viewport.height}`);
		},
		async evaluate() {
			normalCalls++;
			return JSON.stringify(fixtureSnapshot());
		},
		async screenshot(path) {
			calls.push(`screenshot ${path.includes("1280x800-normal.png") ? "1280x800" : "other"}`);
			writeFileSync(path, screenshot);
		},
		async forcedColors(active) {
			calls.push(`forced-colors ${active}`);
		},
		async axe() {
			return [];
		},
		async close() {
			calls.push("close");
		},
	};
	const summary = await probePage(
		{
			url: "http://127.0.0.1:4310/",
			viewports: [
				{ width: 390, height: 844 },
				{ width: 1280, height: 800 },
			],
			screenshot: true,
			evidenceDir: dir,
			slots: [],
			disclaimers: [],
			audit: true,
		},
		driver,
	);
	assert.equal(summary.reports.length, 2);
	// The capture must happen before forced colours are turned on, or every PNG would be a high-contrast one.
	assert.deepEqual(calls.slice(0, 7), [
		"navigate http://127.0.0.1:4310/",
		"viewport 390x844",
		"screenshot other",
		"forced-colors true",
		"forced-colors false",
		"viewport 1280x800",
		"screenshot 1280x800",
	]);
	assert.ok(calls.includes("screenshot 1280x800"), "each viewport's capture is named after it");
	assert.equal(calls.at(-1), "close");
	assert.equal(normalCalls, 4, "two snapshots per viewport: normal and forced");
	assert.ok(existsSync(join(dir, "390x844-normal.png")));
	assert.ok(
		!pageSnapshotScript([], []).includes("PROPERTIES"),
		"the page script is substituted, never shipped with placeholders",
	);
});

test("page-probe: an error in one viewport closes the browser and does not report a pass", async () => {
	let closed = false;
	const driver: BrowserDriver = {
		async navigate() {},
		async viewport() {},
		async evaluate() {
			throw new ProbeError("page script failed: boom");
		},
		async screenshot() {},
		async forcedColors() {},
		async axe() {
			return [];
		},
		async close() {
			closed = true;
		},
	};
	await assert.rejects(
		probePage(
			{
				url: "http://127.0.0.1:1/",
				viewports: [{ width: 390, height: 844 }],
				screenshot: false,
				slots: [],
				disclaimers: [],
				audit: true,
			},
			driver,
		),
		/boom/,
	);
	assert.equal(closed, true);
});

test("page-probe: a capture's digest tells a flat PNG from a drawn one", async () => {
	const dir = mkdtempSync(join(tmpdir(), "capture-"));
	const flat = png(120, 80, () => [255, 255, 255, 255]);
	const noisy = png(120, 80, (x, y) => [(x * 37) % 256, (y * 91) % 256, (x * y) % 256, 255]);
	const driver = (bytes: Buffer): BrowserDriver => ({
		async navigate() {},
		async viewport() {},
		async evaluate() {
			return "{}";
		},
		async screenshot(path) {
			writeFileSync(path, bytes);
		},
		async forcedColors() {},
		async axe() {
			return [];
		},
		async close() {},
	});
	const flatDigest = await capture(dir, { width: 120, height: 80 }, driver(flat));
	assert.equal(flatDigest?.nonBlankRatio, 0);
	assert.equal(flatDigest?.width, 120);
	assert.equal(classifyPngDigest(flatDigest as PngPixelDigest).blank, true);
	const noisyDigest = await capture(dir, { width: 120, height: 80 }, driver(noisy));
	assert.equal(classifyPngDigest(noisyDigest as PngPixelDigest).blank, false);
	assert.ok((noisyDigest?.nonBlankRatio ?? 0) > 0.9);
	assert.deepEqual(await decodePng(noisy), { width: 120, height: 80, nonBlankRatio: noisyDigest?.nonBlankRatio ?? 0 });
	await assert.rejects(decodePng(Buffer.from("not a png")), /unsupported image format|png/i);
});

test("page-probe: axe output is reduced to id, impact, help and targets", () => {
	const raw = JSON.stringify({
		success: true,
		data: {
			violations: [
				{
					id: "document-title",
					impact: "serious",
					help: "Documents must have <title>",
					nodes: [{ target: ["html"] }, { target: ["#a"] }],
				},
			],
		},
	});
	assert.deepEqual(parseAxe(raw), [
		{ id: "document-title", impact: "serious", help: "Documents must have <title>", targets: ["html", "#a"] },
	]);
	assert.deepEqual(parseAxe(JSON.stringify({ violations: [] })), []);
	assert.throws(() => parseAxe("<html>"), /not JSON/);
});

/** The browser this host has, or null: the smoke test is skipped where neither is installed. */
function browser(): { bin: string; chrome: string } | null {
	const bin = findAgentBrowser();
	const chrome = findPlaywrightChrome();
	return bin === null || chrome === null ? null : { bin, chrome };
}

/** The bwrap binary the wrapper papers over, or null when this host has no browser to drive. */
function smokeSkip(): string | false {
	return browser() === null ? "needs agent-browser and a Playwright Chromium on this host" : false;
}

const FIXTURE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Probe fixture</title>
<link rel="stylesheet" href="/app.css">
</head><body>
<h1>Prices</h1>
<button id="tiny" style="width:20px;height:20px">x</button>
<button id="ok" style="width:120px;height:48px;margin-left:40px">Continue</button>
<p id="disc" style="display:none">Prices include VAT</p>
<footer><span id="company">Acme Ltd</span></footer>
</body></html>`;

test(
	"page-probe: against a local fixture, reports the 20px button, the missing CSS and the hidden disclaimer",
	{ skip: smokeSkip() },
	async () => {
		const engine = browser();
		assert.ok(engine);
		const dir = mkdtempSync(join(tmpdir(), "probe-smoke-"));
		const root = join(dir, "site");
		mkdirSync(root, { recursive: true });
		writeFileSync(join(root, "index.html"), FIXTURE);
		// Deliberately no app.css beside the fixture: that link must resolve to a failure.
		const url = `file://${join(root, "index.html")}`;
		const driver = await chromiumDriver(engine.bin, `probe-smoke-${process.pid}`, engine.chrome, {
			allowFileAccess: true,
		});
		const summary = await probePage(
			{
				url,
				viewports: [{ width: 390, height: 844 }],
				screenshot: true,
				evidenceDir: dir,
				slots: [
					{ name: "company", selector: "#company" },
					{ name: "register", selector: "#register" },
				],
				disclaimers: ["#disc"],
				audit: false,
			},
			driver,
		);
		const report = summary.reports[0] as PageAuditReport;
		assert.equal(summary.ok, false);
		assert.equal(report.viewport.height, 844);
		assert.equal(report.stylesheetLoaded, false, report.stylesheetDetail);
		assert.ok(
			report.touchTargetViolations.some((violation) => violation.selector === "#tiny"),
			JSON.stringify(report.touchTargetViolations),
		);
		assert.ok(report.touchTargetViolations.every((violation) => violation.width < 48 || violation.height < 48));
		assert.deepEqual(
			report.statutorySlots.map((slot) => `${slot.name}:${slot.present}`),
			["company:true", "register:false"],
		);
		assert.equal(report.hiddenDisclaimers[0]?.selector, "#disc");
		assert.equal(report.hiddenDisclaimers[0]?.reason, "display: none");
		// A mostly-white page with real text is not blank: the check must not cry blank on a plain design.
		assert.equal(report.pngDigest?.blank, false, JSON.stringify(report.pngDigest));
		assert.ok((report.pngDigest?.nonBlankRatio ?? 0) > 0, "some pixels differ, so the canvas was drawn");
		assert.equal(report.pngDigest?.width, 390);
		assert.ok(existsSync(join(dir, "390x844-normal.png")));
		assert.equal(summary.failed.includes("touch-target"), true);
		assert.equal(summary.failed.includes("stylesheet"), true);
	},
);

test("page-probe: main refuses without agent-browser instead of inventing a passing report", async () => {
	const previousPath = process.env.PATH;
	const previousHome = process.env.HOME;
	process.env.PATH = "/nonexistent";
	process.env.HOME = "/nonexistent";
	try {
		assert.equal(findAgentBrowser(), null);
		await assert.rejects(probeMain(["http://127.0.0.1:4310/"]), /agent-browser not found/);
	} finally {
		process.env.PATH = previousPath;
		process.env.HOME = previousHome;
	}
});

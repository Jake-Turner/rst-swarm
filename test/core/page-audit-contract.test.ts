import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import {
	annotateNearestNeighbours,
	BLANK_PNG_BYTES_PER_PIXEL,
	boxGap,
	classifyFindings,
	classifyHiddenDisclaimer,
	classifyPngDigest,
	classifyStatutorySlot,
	classifyStylesheetLoad,
	diffComputedStyles,
	formatFindingLine,
	formatViewport,
	isTouchTargetViolation,
	MIN_NON_BLANK_RATIO,
	parseViewports,
	type PageAuditReport,
	summarizeAudit,
	TOUCH_TARGET_MIN_PX,
} from "../../src/core/page-audit-contract.ts";

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
	const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

/**
 * A real PNG of width x height RGBA pixels, written with node:zlib. A flat image compresses to a
 * few hundred bytes; noise does not, which is what the blank-screenshot check keys on.
 */
export function png(
	width: number,
	height: number,
	pixel: (x: number, y: number) => [number, number, number, number],
): Buffer {
	const raw = Buffer.alloc(height * (1 + width * 4));
	let offset = 0;
	for (let y = 0; y < height; y++) {
		raw[offset++] = 0;
		for (let x = 0; x < width; x++) {
			const [r, g, b, a] = pixel(x, y);
			raw[offset++] = r;
			raw[offset++] = g;
			raw[offset++] = b;
			raw[offset++] = a;
		}
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 6;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(raw)),
		chunk("IEND", new Uint8Array(0)),
	]);
}

test("page-audit-contract: viewport specs parse, and a bad one says what was wrong", () => {
	assert.deepEqual(parseViewports("390x844,1280x800"), [
		{ width: 390, height: 844 },
		{ width: 1280, height: 800 },
	]);
	assert.deepEqual(parseViewports(" 360X640 "), [{ width: 360, height: 640 }]);
	assert.throws(() => parseViewports("390,844"), /bad viewport "390"/);
	assert.throws(() => parseViewports("390x0"), /must be positive/);
	assert.throws(() => parseViewports(""), /no viewports/);
	assert.equal(formatViewport({ width: 390, height: 844 }), "390x844");
});

test("page-audit-contract: a stylesheet that failed to load is a finding, none linked is not", () => {
	assert.equal(classifyStylesheetLoad({ links: 2, loaded: 2, failed: [] }).stylesheetLoaded, true);
	const partial = classifyStylesheetLoad({ links: 2, loaded: 1, failed: ["/app.css"] });
	assert.equal(partial.stylesheetLoaded, false);
	assert.match(partial.detail, /1 of 2 stylesheets failed: \/app\.css/);
	assert.equal(classifyStylesheetLoad({ links: 1, loaded: 0, failed: ["/app.css"] }).stylesheetLoaded, false);
	assert.equal(classifyStylesheetLoad({ links: 0, loaded: 0, failed: [] }).stylesheetLoaded, true);
});

test("page-audit-contract: a flat PNG is blank by pixels and by size, a real capture is not", () => {
	const flat = png(120, 80, () => [255, 255, 255, 255]);
	const flatDigest = { width: 120, height: 80, bytes: flat.length, nonBlankRatio: 0 };
	assert.equal(classifyPngDigest(flatDigest).blank, true);
	assert.match(classifyPngDigest(flatDigest).reason, /0\.00% of sampled pixels/);

	// The measured shapes from the adapter's live runs: a real page is ~0.02-0.15 bytes/px.
	for (const digest of [
		{ width: 390, height: 844, bytes: 6_971, nonBlankRatio: 0.0227 },
		{ width: 1_280, height: 800, bytes: 60_795, nonBlankRatio: 0.2857 },
	]) {
		assert.equal(classifyPngDigest(digest).blank, false, JSON.stringify(digest));
	}
	assert.ok(classifyPngDigest({ width: 390, height: 844, bytes: 6_971, nonBlankRatio: 0.0227 }).reason.includes("%"));

	const noisy = png(120, 80, (x, y) => [(x * 37) % 256, (y * 91) % 256, (x * y) % 256, 255]);
	assert.equal(
		classifyPngDigest({ width: 120, height: 80, bytes: noisy.length, nonBlankRatio: MIN_NON_BLANK_RATIO }).blank,
		false,
	);

	// A varied image too small for its own size is blank anyway: not every "not flat" PNG is evidence.
	const small = classifyPngDigest({
		width: 1280,
		height: 800,
		bytes: BLANK_PNG_BYTES_PER_PIXEL * 1280 * 800 - 1,
		nonBlankRatio: 0.9,
	});
	assert.equal(small.blank, true);
	assert.match(small.reason, /bytes\/px, under the/);
	assert.equal(classifyPngDigest({ width: 8, height: 8, bytes: 0, nonBlankRatio: 0 }).blank, true);
});

test("page-audit-contract: 48px is the minimum, either side counts", () => {
	assert.equal(TOUCH_TARGET_MIN_PX, 48);
	assert.equal(isTouchTargetViolation(20, 20), true);
	assert.equal(isTouchTargetViolation(48, 200), false);
	assert.equal(isTouchTargetViolation(200, 47), true);
});

test("page-audit-contract: nearest-neighbour distance is edge-to-edge, 0 when boxes overlap", () => {
	const a = { x: 0, y: 0, width: 10, height: 10 };
	assert.equal(boxGap(a, { x: 0, y: 0, width: 10, height: 10 }), 0);
	assert.equal(boxGap(a, { x: 40, y: 0, width: 10, height: 10 }), 30);
	assert.equal(boxGap(a, { x: 0, y: 13, width: 10, height: 10 }), 3);
	assert.equal(boxGap(a, { x: 3, y: 4, width: 10, height: 10 }), 0);
});

test("page-audit-contract: a 20px button 2px from its neighbour gets both size and spacing", () => {
	const controls = annotateNearestNeighbours([
		{ selector: "#tiny", box: { x: 0, y: 0, width: 20, height: 20 } },
		{ selector: "#fine", box: { x: 22, y: 0, width: 100, height: 48 } },
		{ selector: "#far", box: { x: 500, y: 0, width: 60, height: 60 } },
	]);
	assert.equal(controls[0]?.nearestNeighbourPx, 2);
	assert.equal(controls[1]?.nearestNeighbourPx, 2);
	assert.equal(controls[2]?.nearestNeighbourPx, 378);
	assert.equal(
		annotateNearestNeighbours([{ selector: "#only", box: { x: 0, y: 0, width: 20, height: 20 } }])[0]
			?.nearestNeighbourPx,
		null,
	);
});

test("page-audit-contract: forced colours that changed nothing are reported as ineffective", () => {
	const normal = [
		{ selector: "#link", styles: { color: "rgb(0, 0, 238)", "background-color": "rgb(255, 255, 255)" } },
		{ selector: "#cta", styles: { color: "rgb(255, 255, 255)", "background-color": "rgb(0, 102, 204)" } },
	];
	const effective = diffComputedStyles(normal, [
		{ selector: "#link", styles: { color: "rgb(0, 0, 0)", "background-color": "rgb(255, 255, 255)" } },
		{ selector: "#cta", styles: { color: "rgb(0, 0, 0)", "background-color": "rgb(255, 255, 255)" } },
	]);
	assert.equal(effective.ineffective, false);
	assert.deepEqual(
		effective.diffs.map((diff) => `${diff.selector} ${diff.property}`),
		["#link color", "#cta color", "#cta background-color"],
	);

	// A page that pins its colours: forced colours emulation is on, but nothing changed.
	const stuck = diffComputedStyles(normal, normal);
	assert.equal(stuck.diffs.length, 0);
	assert.equal(stuck.ineffective, true);
});

test("page-audit-contract: footer slots are present only when they render text", () => {
	assert.deepEqual(classifyStatutorySlot("company", "#company", "Acme Ltd"), {
		name: "company",
		present: true,
		text: "Acme Ltd",
	});
	assert.equal(classifyStatutorySlot("vat", "#vat", "  ").present, false);
	assert.match(classifyStatutorySlot("vat", "#vat", null).text, /no visible text in #vat/);
});

test("page-audit-contract: a disclaimer hidden with CSS is a finding with the trick named", () => {
	const visible = { display: "block", visibility: "visible", opacity: "1", fontSizePx: 12, width: 200, height: 20 };
	assert.equal(classifyHiddenDisclaimer("#disc", "Prices include VAT", visible), null);
	for (const [style, reason] of [
		[{ ...visible, display: "none" }, /display: none/],
		[{ ...visible, visibility: "hidden" }, /visibility: hidden/],
		[{ ...visible, opacity: "0" }, /opacity: 0/],
		[{ ...visible, fontSizePx: 0 }, /font-size: 0px/],
		[{ ...visible, width: 0 }, /box collapsed to 0x20/],
	] as Array<[typeof visible, RegExp]>) {
		const hidden = classifyHiddenDisclaimer("#disc", "Prices include VAT", style);
		assert.ok(hidden, JSON.stringify(style));
		assert.match(hidden.reason, reason);
		assert.equal(hidden.text, "Prices include VAT");
	}
});

function report(overrides: Partial<PageAuditReport> = {}): PageAuditReport {
	return {
		url: "http://127.0.0.1:4310/",
		viewport: { width: 390, height: 844 },
		stylesheetLoaded: true,
		stylesheetDetail: "1 stylesheets loaded",
		pngDigest: {
			width: 390,
			height: 844,
			bytes: 40_000,
			nonBlankRatio: 0.4,
			blank: false,
			blankReason: "40.0% of pixels differ, 40000 bytes",
		},
		touchTargetViolations: [],
		forcedColorsDiffs: [
			{ selector: "#cta", property: "background-color", normal: "rgb(0,0,0)", forced: "rgb(255,255,255)" },
		],
		forcedColorsIneffective: false,
		statutorySlots: [],
		hiddenDisclaimers: [],
		axeViolations: [],
		...overrides,
	};
}

test("page-audit-contract: findings name every check that found something, in a fixed order", () => {
	assert.deepEqual(classifyFindings(report()).failed, []);
	const bad = classifyFindings(
		report({
			stylesheetLoaded: false,
			touchTargetViolations: [{ selector: "#tiny", text: "x", width: 20, height: 20, nearestNeighbourPx: 2 }],
			statutorySlots: [
				{ name: "company", present: true, text: "Acme Ltd" },
				{ name: "register", present: false, text: "no visible text in #reg" },
			],
			hiddenDisclaimers: [{ selector: "#disc", text: "Prices include VAT", reason: "opacity: 0" }],
			axeViolations: [
				{
					id: "color-contrast",
					impact: "serious",
					help: "Elements must meet minimum color contrast ratio thresholds",
					targets: ["#cta"],
				},
			],
		}),
	);
	assert.deepEqual(bad.failed, ["stylesheet", "touch-target", "statutory-slot", "hidden-disclaimer", "axe"]);
	assert.deepEqual(bad.missingStatutorySlots, ["register"]);
	assert.equal(bad.touchTargetCount, 1);
	assert.equal(bad.axeViolationCount, 1);
});

test("page-audit-contract: the summary fails when any viewport fails, and the line names the checks", () => {
	const one = report();
	const other = report({
		viewport: { width: 1280, height: 800 },
		pngDigest: { width: 1280, height: 800, bytes: 100, nonBlankRatio: 0, blank: true, blankReason: "flat" },
	});
	assert.equal(summarizeAudit(one.url, [one]).ok, true);
	const summary = summarizeAudit(one.url, [one, other]);
	assert.equal(summary.ok, false);
	assert.deepEqual(summary.failed, ["blank-screenshot"]);
	assert.equal(summary.reports.length, 2);
	assert.equal(formatFindingLine(one), "http://127.0.0.1:4310/ 390x844 ok");
	assert.equal(formatFindingLine(other), "http://127.0.0.1:4310/ 1280x800 FAIL: blank-screenshot");
});
